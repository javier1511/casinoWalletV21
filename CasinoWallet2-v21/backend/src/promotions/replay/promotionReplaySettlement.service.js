import { getCampaignState } from "../promotionCampaign.service.js";
import { replayWalletProposal } from "../../recovery/sessionResolution.logic.js";
import db from "../../database/db.js";
import machineSessionsRepository from "../../gateway/machineSessions.repository.js";
import clientPromotionsRepository from "../clientPromotions.repository.js";
import { registerPromotionWagerProgress } from "../promotionWagerProgress.service.js";
import { getCurrentDateTime } from "../../utils/dateTime.js";
import { recordReplayEvent } from "./promotionReplay.service.js";
import {
    REPLAY_SOURCES,
    toCents,
    totalSources,
    validateReplayAllocation,
} from "./promotionReplay.logic.js";

/* =========================================================
   LIQUIDAR UNA SESIÓN CON GANANCIAS REUTILIZABLES

   Requiere una transacción SQLite abierta por closeSession.
   La respuesta AFT ya fue validada y preservada fuera de ella.
   Si falla este COMMIT no se pierde ese recibo ni se reenvía.

   - Principal promocional vuelve a promotion_balance.
   - Ganancias no liberadas vuelven a locked_winnings_amount.
   - Sólo apuestas promocionales elegibles aportan wagering.
   - Se libera únicamente el saldo restante, nunca el bruto.
========================================================= */
export const settleReplaySession = ({
    session,
    attribution,
    returnedAmount,
    cashout,
    coinInAmount,
    coinOutAmount,
    coinInEnd,
    coinOutEnd,
    gamesPlayedEnd,
    coinInDelta,
    coinOutDelta,
    gamesPlayedDelta,
    accountingValue,
    creditWallet,
    resolution,
}) => {
    if (!db.inTransaction) {
        throw new Error("PROMOTION_REPLAY_REQUIRES_TRANSACTION");
    }
    const progressRow = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotion_replay_session_activity
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    if (
        !progressRow ||
        progressRow.status !== "open" ||
        progressRow.session_created_at !== session.created_at ||
        progressRow.client_promotion_id !== session.client_promotion_id ||
        session.promotion_replay_version !== 1
    ) {
        throw new Error("PROMOTION_REPLAY_SESSION_IDENTITY_MISMATCH");
    }
    let promotion = clientPromotionsRepository.findById(
        session.client_promotion_id,
    );
    if (promotion) {
        promotion.campaign_expired = getCampaignState(promotion).expired;
    }
    if (
        !promotion ||
        promotion.client_id !== session.client_id ||
        !["active", "completed"].includes(promotion.status)
    ) {
        throw new Error("PROMOTION_REPLAY_NOT_SETTLEABLE");
    }
    if (!attribution?.coinInComplete || !attribution?.coinOutComplete) {
        throw new Error("SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING");
    }
    const loaded = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, toCents(session[`${source}_used`] || 0)];
        }),
    );
    const wagered = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, toCents(attribution.coinInBySource[source] || 0)];
        }),
    );
    const won = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, toCents(attribution.coinOutBySource[source] || 0)];
        }),
    );
    const result = validateReplayAllocation({
        loaded,
        wagered,
        won,
        expectedReturned: toCents(returnedAmount),
    });
    if (
        totalSources(wagered) !== toCents(coinInAmount) ||
        totalSources(won) !== toCents(coinOutAmount)
    ) {
        throw new Error("PROMOTION_REPLAY_METERS_TOTALS_MISMATCH");
    }
    for (const source of REPLAY_SOURCES) {
        if (
            toCents(attribution.endingCreditBySource?.[source] || 0) !==
            result.ending[source]
        ) {
            throw new Error("PROMOTION_REPLAY_ENDING_CREDIT_MISMATCH");
        }
    }
    const existingLoads = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotion_locked_loads
        WHERE
            session_id = ?
            AND state <> 'cancelled'
        `,
        )
        .all(session.id);
    if (
        existingLoads.some((load) => {
            return (
                load.state !== "loaded" ||
                load.client_promotion_id !== promotion.id
            );
        }) ||
        existingLoads.reduce((sum, load) => {
            return sum + load.amount_cents;
        }, 0) !== loaded.promotion_locked
    ) {
        throw new Error("PROMOTION_LOCKED_LOADS_NOT_SETTLEABLE");
    }

    // La vigencia puede cambiar mientras se consulta SAS. Una aprobación
    // nunca autoriza liberar un saldo distinto al que mostró la propuesta.
    if (resolution) {
        const currentClient = db
            .prepare(
                `
        SELECT
            *
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(session.client_id);
        const progress = db
            .prepare(
                `
        SELECT
            *
        FROM
            promotion_wager_session_progress
        WHERE
            session_id = ?
            AND client_promotion_id = ?
        `,
            )
            .get(session.id, promotion.id);
        const expected = replayWalletProposal({
            client: currentClient,
            promotion,
            progress,
            allocation: {
                wagered: result.wagered,
                ending: result.ending,
            },
        });
        if (
            JSON.stringify(expected) !== JSON.stringify(resolution.plan.wallets)
        ) {
            throw new Error("RESOLUTION_PROMOTION_POLICY_CHANGED");
        }
    }
    const priorLocked = toCents(promotion.locked_winnings_amount);
    const stamp = getCurrentDateTime();
    const sources = [
        "balance",
        "promotion",
        "courtesy",
        "promotion_withdrawable",
    ];
    const wallet = () => {
        const row = db
            .prepare(
                `
        SELECT
            id,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(session.client_id);
        return {
            id: row.id,
            balance: row.balance,
            promotion: row.promotion_balance,
            promotionWithdrawable: row.promotion_withdrawable_balance,
            courtesy: row.courtesy_balance,
        };
    };

    // Devuelve el principal no consumido y sólo los premios que sobrevivieron.
    // Los $60 que nunca salieron, por ejemplo, ya están en la cartera y no
    // aparecen como una nueva entrada de esta sesión.
    for (const source of sources) {
        const principal = result.principalRemaining[source];
        const availableWinnings = result.ending[source] - principal;
        const common = {
            clientId: session.client_id,
            machineId: session.machine_id,
            sessionId: session.id,
            clientPromotionId: source === "promotion" ? promotion.id : null,
            walletType: source,
            reference: `SESSION:${session.id}`,
        };
        if (principal > 0) {
            creditWallet({
                ...common,
                amount: principal / 100,
                transactionType: `return_${source}_from_machine`,
                description: `Capital ${source} recuperado; política promocional v1`,
            });
        }
        if (availableWinnings > 0) {
            creditWallet({
                ...common,
                amount: availableWinnings / 100,
                transactionType: `${source}_winnings`,
                description: `Premios ${source} disponibles después de reapuestas`,
            });
        }
    }
    const nextLocked = priorLocked + result.ending.promotion_locked;
    const updatePromotion = db
        .prepare(
            `
        UPDATE client_promotions
        SET
            locked_winnings_amount = ?,
            gross_winnings_amount = ROUND(gross_winnings_amount + ?, 2),
            replayed_winnings_amount = ROUND(replayed_winnings_amount + ?, 2),
            winnings_status = CASE
                WHEN ? > 0 THEN 'locked'
                ELSE winnings_status
            END,
            updated_date = ?,
            updated_time = ?
        WHERE
            id = ?
            AND locked_winnings_amount = ?
        `,
        )
        .run(
            nextLocked / 100,
            result.lockedGenerated / 100,
            result.lockedReplayed / 100,
            nextLocked,
            stamp.date,
            stamp.time,
            promotion.id,
            promotion.locked_winnings_amount,
        );
    if (updatePromotion.changes !== 1) {
        throw new Error("PROMOTION_LOCKED_SETTLEMENT_FAILED");
    }
    recordReplayEvent({
        operationKey: `SETTLE:${session.id}:${session.created_at}`,
        promotionId: promotion.id,
        sessionId: session.id,
        type:
            resolution?.mode === "administrative_credit"
                ? "administrative_return"
                : "cashout_return",
        amountCents: result.ending.promotion_locked,
        beforeCents: priorLocked,
        afterCents: nextLocked,
        actorId: resolution?.approved_by || null,
        detail: {
            cashoutTransactionId: cashout.transactionId,
            cashoutAmount: returnedAmount,
            loaded: loaded.promotion_locked,
            wagered: wagered.promotion_locked,
            newPrizes: result.lockedGenerated,
            principalWagered: wagered.promotion,
            principalPrizes: won.promotion,
            attribution: attribution.administrative
                ? "administrative"
                : "verified_timeline",
            policyVersion: 1,
        },
    });
    registerPromotionWagerProgress({
        sessionId: session.id,
        promotionId: promotion.id,
        attributedAmount: result.eligibleWagered / 100,
        principalAmount: wagered.promotion / 100,
        lockedAmount: wagered.promotion_locked / 100,
        coinInEnd,
        accountingValue,
        evidenceSource: resolution
            ? "ADMINISTRATIVE_SESSION_SETTLEMENT"
            : "SESSION_FINAL_SETTLEMENT",
    });
    promotion = clientPromotionsRepository.findById(promotion.id);
    const expiredAtSettlement = getCampaignState(promotion, {
        clock: stamp,
    }).expired;
    if (
        !expiredAtSettlement &&
        promotion.status === "active" &&
        toCents(promotion.remaining_amount) === 0
    ) {
        if (
            clientPromotionsRepository.markCompleted(promotion.id).changes !== 1
        ) {
            throw new Error("PROMOTION_COMPLETE_FAILED");
        }
        promotion = clientPromotionsRepository.findById(promotion.id);
    }
    db.prepare(
        `
        UPDATE promotion_locked_loads
        SET
            state = 'settled',
            updated_at = ?
        WHERE
            session_id = ?
            AND state = 'loaded'
        `,
    ).run(stamp.timestamp, session.id);

    // No liberar cuando la promoción venció durante el juego. El flujo
    // de expiración posterior conserva la política de confiscación vigente.
    const expired = getCampaignState(promotion, {
        clock: stamp,
    }).expired;
    const anotherLoad = db
        .prepare(
            `
        SELECT
            fund_load_id
        FROM
            promotion_locked_loads
        WHERE
            client_promotion_id = ?
            AND state IN ('reserved', 'loaded')
        LIMIT
            1
        `,
        )
        .get(promotion.id);
    const anotherSession = db
        .prepare(
            `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            client_id = ?
            AND status = 'active'
            AND id <> ?
        LIMIT
            1
        `,
        )
        .get(session.client_id, session.id);
    let releasedCents = 0;
    if (
        !expired &&
        !anotherLoad &&
        !anotherSession &&
        promotion.status === "completed" &&
        toCents(wallet().promotion) === 0 &&
        nextLocked > 0
    ) {
        releasedCents = nextLocked;
        creditWallet({
            clientId: session.client_id,
            machineId: session.machine_id,
            sessionId: session.id,
            clientPromotionId: promotion.id,
            walletType: "promotion_withdrawable",
            transactionType: "promotion_winnings",
            amount: releasedCents / 100,
            reference: `PROMOTION-RELEASE:${promotion.id}:SESSION:${session.id}`,
            description:
                "Saldo promocional restante liberado; no es un premio adicional",
        });
        if (
            clientPromotionsRepository.releaseLockedWinnings({
                id: promotion.id,
                amount: releasedCents / 100,
            }).changes !== 1
        ) {
            throw new Error("PROMOTION_WINNINGS_RELEASE_FAILED");
        }
        recordReplayEvent({
            operationKey: `RELEASE:${session.id}:${session.created_at}`,
            promotionId: promotion.id,
            sessionId: session.id,
            type: "released",
            amountCents: releasedCents,
            beforeCents: nextLocked,
            afterCents: 0,
            detail: {
                destination: "promotion_withdrawable",
                newAward: false,
            },
        });
    }
    const after = wallet();
    const fields = {};
    for (const source of sources) {
        fields[`${source}_coin_in_amount`] = wagered[source] / 100;
        fields[`${source}_machine_win`] =
            result.consumedPrincipal[source] / 100;
        fields[`${source}_winnings`] = won[source] / 100;
    }
    const closed = machineSessionsRepository.closeSession({
        id: session.id,
        ...fields,
        final_balance: after.balance,
        final_promotion_balance: after.promotion,
        final_promotion_withdrawable_balance: after.promotionWithdrawable,
        final_courtesy_balance: after.courtesy,
        coin_in_amount: coinInAmount,
        coin_out_amount: coinOutAmount,
        machine_win: Number((coinInAmount - coinOutAmount).toFixed(2)),
        cashout_amount: cashout.administrative ? null : returnedAmount,
        cashout_transaction_id: cashout.transactionId,
        coin_in_end: coinInEnd,
        coin_out_end: coinOutEnd,
        games_played_end: gamesPlayedEnd,
        coin_in_delta: coinInDelta,
        coin_out_delta: coinOutDelta,
        games_played_delta: gamesPlayedDelta,
    });
    if (closed.changes !== 1) {
        throw new Error("SESSION_CLOSE_FAILED");
    }
    db.prepare(
        `
        UPDATE machine_sessions
        SET
            promotion_locked_coin_in_amount = ?,
            promotion_locked_machine_win = ?,
            promotion_locked_winnings = ?,
            final_promotion_locked_balance = ?
        WHERE
            id = ?
        `,
    ).run(
        wagered.promotion_locked / 100,
        result.consumedPrincipal.promotion_locked / 100,
        won.promotion_locked / 100,
        (nextLocked - releasedCents) / 100,
        session.id,
    );

    // Sincronizar con la evidencia atribuida, no con premios brutos restados
    // a un saldo final: parte de esos premios pudo ser reutilizada.
    for (const source of sources) {
        db.prepare(
            `
        INSERT INTO
            session_fund_activity (
                machine_session_id,
                fund_type,
                amount_loaded,
                amount_wagered,
                amount_won,
                amount_returned,
                created_date,
                created_time,
                updated_date,
                updated_time,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (machine_session_id, fund_type) DO UPDATE
        SET
            amount_loaded = excluded.amount_loaded,
            amount_wagered = excluded.amount_wagered,
            amount_won = excluded.amount_won,
            amount_returned = excluded.amount_returned,
            updated_date = excluded.updated_date,
            updated_time = excluded.updated_time,
            updated_at = excluded.updated_at
        `,
        ).run(
            session.id,
            source,
            loaded[source] / 100,
            wagered[source] / 100,
            won[source] / 100,
            result.ending[source] / 100,
            stamp.date,
            stamp.time,
            stamp.date,
            stamp.time,
            stamp.timestamp,
            stamp.timestamp,
        );
    }
    db.prepare(
        `
        UPDATE promotion_replay_session_activity
        SET
            loaded_cents = ?,
            wagered_cents = ?,
            won_cents = ?,
            returned_cents = ?,
            principal_wagered_cents = ?,
            principal_won_cents = ?,
            locked_generated_cents = ?,
            locked_replayed_cents = ?,
            released_cents = ?,
            status = 'settled',
            source_json = ?,
            updated_at = ?
        WHERE
            session_id = ?
            AND status = 'open'
        `,
    ).run(
        loaded.promotion_locked,
        wagered.promotion_locked,
        won.promotion_locked,
        result.ending.promotion_locked,
        wagered.promotion,
        won.promotion,
        result.lockedGenerated,
        result.lockedReplayed,
        releasedCents,
        JSON.stringify(result),
        stamp.timestamp,
        session.id,
    );
    if (session.had_incident && !resolution) {
        db.prepare(
            `
        UPDATE machine_sessions
        SET
            reconciliation_status = 'resolved',
            resolution_kind = CASE
                WHEN resolution_kind = 'evidence_recovery' THEN resolution_kind
                ELSE 'sas_recovery'
            END,
            incident_resolved_at = ?
        WHERE
            id = ?
        `,
        ).run(stamp.timestamp, session.id);
    }
    const finalPromotion = clientPromotionsRepository.findById(promotion.id);
    return {
        fundSource: "promotion_replay_v1",
        totalLoaded: totalSources(loaded) / 100,
        returnedAmount,
        principalReturned: totalSources(result.principalRemaining) / 100,
        conventionalWinnings: totalSources(won) / 100,
        consumed: totalSources(result.consumedPrincipal) / 100,
        wagering: {
            amount: coinInAmount,
            promotionRemaining: finalPromotion.remaining_amount,
        },
        promotionCompleted: finalPromotion.status === "completed",
        promotion: finalPromotion,
        returned: {
            balance: result.ending.balance / 100,
            promotion: result.ending.promotion / 100,
            promotionLocked: result.ending.promotion_locked / 100,
            promotionWithdrawable: result.ending.promotion_withdrawable / 100,
            courtesy: result.ending.courtesy / 100,
        },
        winnings: {
            balance: won.balance / 100,
            promotion: won.promotion / 100,
            promotionLocked: won.promotion_locked / 100,
            promotionWithdrawable: won.promotion_withdrawable / 100,
            courtesy: won.courtesy / 100,
        },
        promotionWinningsReleased: releasedCents / 100,
        wagerBySource: Object.fromEntries(
            REPLAY_SOURCES.map((source) => {
                return [source, wagered[source] / 100];
            }),
        ),
        winBySource: Object.fromEntries(
            REPLAY_SOURCES.map((source) => {
                return [source, won[source] / 100];
            }),
        ),
        client: after,
    };
};
