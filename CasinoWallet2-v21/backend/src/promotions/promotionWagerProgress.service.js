import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import { calculatePromotionWagerDelta } from "./promotionWagerProgress.logic.js";

/*
 * Cada sesión sólo puede aportar el DELTA de su wagering promocional.
 * El total atribuido puede superar el requisito; sólo se aplica lo que
 * queda pendiente. No confundir este avance con premios o saldo retirable.
 *
 * Transacción SQLite única: acumulado + origen de sesión + medidor.
 */
const moneyToCents = (value) => {
    return Math.round(Number(value) * 100);
};
export function registerPromotionWagerProgress({
    sessionId,
    promotionId,
    attributedAmount,
    coinInEnd,
    accountingValue,
    evidenceSource,
    principalAmount = attributedAmount,
    lockedAmount = 0,
}) {
    const cents = moneyToCents(attributedAmount);
    const principalCents = moneyToCents(principalAmount);
    const lockedCents = moneyToCents(lockedAmount);
    if (
        ![principalCents, lockedCents].every((value) => {
            return Number.isSafeInteger(value) && value >= 0;
        }) ||
        principalCents + lockedCents !== cents
    ) {
        throw new Error("PROMOTION_WAGER_SOURCE_MISMATCH");
    }
    if (
        !Number.isSafeInteger(cents) ||
        cents < 0 ||
        !Number.isSafeInteger(Number(coinInEnd)) ||
        Number(coinInEnd) < 0 ||
        !Number.isFinite(Number(accountingValue)) ||
        Number(accountingValue) <= 0 ||
        ![
            "VERIFIED_METER_ATTRIBUTION",
            "SESSION_FINAL_SETTLEMENT",
            "ADMINISTRATIVE_SESSION_SETTLEMENT",
        ].includes(evidenceSource)
    ) {
        throw new Error("PROMOTION_WAGER_EVIDENCE_INVALID");
    }
    return runWriteTransaction(() => {
        const session = db
            .prepare(
                `
        SELECT
            id,
            client_id,
            client_promotion_id,
            created_at,
            status,
            promotion_replay_version
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
            )
            .get(sessionId);
        const promotion = clientPromotionsRepository.findById(promotionId);
        if (
            !session ||
            Number(session.client_promotion_id) !== Number(promotionId) ||
            !promotion ||
            Number(promotion.client_id) !== Number(session.client_id) ||
            !["active", "completed"].includes(promotion.status)
        ) {
            throw new Error("PROMOTION_WAGER_SESSION_MISMATCH");
        }
        if (
            lockedCents > 0 &&
            Number(
                db
                    .prepare(
                        `
        SELECT
            promotion_replay_version
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
                    )
                    .get(sessionId)?.promotion_replay_version,
            ) !== 1
        ) {
            throw new Error("PROMOTION_REPLAY_POLICY_NOT_SNAPSHOTTED");
        }
        const previous = db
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
            .get(sessionId, promotionId);
        if (
            session.status !== "active" &&
            (!previous || previous.attributed_cents !== cents)
        ) {
            throw new Error("PROMOTION_WAGER_CLOSED_SESSION_REQUIRES_AUDIT");
        }
        if (
            previous &&
            (Number(coinInEnd) < previous.coin_in_end ||
                (previous.replay_policy_version === 1 &&
                    (principalCents < previous.principal_attributed_cents ||
                        lockedCents < previous.locked_attributed_cents)))
        ) {
            throw new Error("PROMOTION_WAGER_REGRESSED");
        }
        if (
            previous?.session_created_at &&
            previous.session_created_at !== session.created_at
        ) {
            throw new Error("PROMOTION_WAGER_SESSION_IDENTITY_CHANGED");
        }
        const { appliedCents } = calculatePromotionWagerDelta({
            previousAttributedCents: previous?.attributed_cents ?? 0,
            newAttributedCents: cents,
            remainingCents: moneyToCents(promotion.remaining_amount),
            promotionStatus: promotion.status,
        });
        if (appliedCents > 0) {
            const updated = clientPromotionsRepository.addWager({
                id: promotionId,
                amount: appliedCents / 100,
            });
            if (updated.changes !== 1) {
                throw new Error("PROMOTION_WAGER_UPDATE_FAILED");
            }
        }
        const now = new Date().toISOString();
        db.prepare(
            `
        INSERT INTO
            promotion_wager_session_progress (
                session_id,
                client_promotion_id,
                session_created_at,
                attributed_cents,
                applied_cents,
                coin_in_end,
                accounting_value,
                evidence_source,
                confirmed_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (session_id, client_promotion_id) DO UPDATE
        SET
            attributed_cents = excluded.attributed_cents,
            applied_cents = promotion_wager_session_progress.applied_cents + excluded.applied_cents,
            coin_in_end = excluded.coin_in_end,
            accounting_value = excluded.accounting_value,
            evidence_source = excluded.evidence_source,
            confirmed_at = excluded.confirmed_at
        `,
        ).run(
            sessionId,
            promotionId,
            session.created_at,
            cents,
            appliedCents,
            Number(coinInEnd),
            Number(accountingValue),
            evidenceSource,
            now,
        );
        db.prepare(
            `
        UPDATE promotion_wager_session_progress
        SET
            principal_attributed_cents = ?,
            locked_attributed_cents = ?,
            replay_policy_version = ?
        WHERE
            session_id = ?
            AND client_promotion_id = ?
        `,
        ).run(
            principalCents,
            lockedCents,
            Number(
                session.promotion_replay_version ||
                    previous?.replay_policy_version ||
                    0,
            ),
            sessionId,
            promotionId,
        );
        return {
            sessionId,
            promotionId,
            attributedCents: cents,
            appliedCents,
            totalAppliedCents: (previous?.applied_cents ?? 0) + appliedCents,
        };
    });
}
