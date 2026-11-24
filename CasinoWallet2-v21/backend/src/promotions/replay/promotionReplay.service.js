import { campaignAllowsLockedReplay } from "../promotionCampaign.service.js";
import { randomUUID } from "node:crypto";
import db from "../../database/db.js";
import { hasRole, ROLES } from "../../config/roles.js";
import clientPromotionsRepository from "../clientPromotions.repository.js";
import { getCurrentDateTime } from "../../utils/dateTime.js";
import { REPLAY_POLICY_VERSION, toCents } from "./promotionReplay.logic.js";

/* =========================================================
   ESTADO Y VIGENCIA DEL SUBSALDO PROMOCIONAL

   El saldo disponible sigue siendo locked_winnings_amount.
   Las reservas no se debitan hasta confirmar el AFT original.
   Un fallo HTTP no libera una reserva cuyo envío es incierto.
========================================================= */
export const replayIsEligible = (promotion) => {
    if (
        !promotion ||
        Number(promotion.reuse_locked_winnings) !== 1 ||
        !["active", "completed"].includes(promotion.status)
    ) {
        return false;
    }
    return campaignAllowsLockedReplay(promotion);
};

/* Devuelve saldo disponible y reservado sin conceder ni liberar dinero. */
export const getReplayBalance = (promotionId) => {
    const promotion = promotionId
        ? clientPromotionsRepository.findById(Number(promotionId))
        : null;
    if (!promotion) {
        return {
            availableCents: 0,
            reservedCents: 0,
            inMachineCents: 0,
            eligible: false,
        };
    }
    const totals = db
        .prepare(
            `
        SELECT
            COALESCE(
                SUM(
                    CASE
                        WHEN state = 'reserved' THEN amount_cents
                        ELSE 0
                    END
                ),
                0
            ) AS reserved_cents,
            COALESCE(
                SUM(
                    CASE
                        WHEN state = 'loaded' THEN amount_cents
                        ELSE 0
                    END
                ),
                0
            ) AS in_machine_cents
        FROM
            promotion_locked_loads
        WHERE
            client_promotion_id = ?
        `,
        )
        .get(promotion.id);
    const lockedCents = toCents(promotion.locked_winnings_amount);
    return {
        clientPromotionId: promotion.id,
        lockedCents,
        availableCents: Math.max(0, lockedCents - totals.reserved_cents),
        reservedCents: totals.reserved_cents,
        // Importe originalmente cargado; no equivale al crédito físico actual.
        inMachineCents: totals.in_machine_cents,
        eligible: replayIsEligible(promotion),
        policyVersion: Number(promotion.replay_policy_version || 0),
    };
};

/* =========================================================
   AUDITORÍA INMUTABLE DEL SUBORIGEN

   operationKey es estable por carga/cierre/liberación para
   impedir que un reintento contabilice el mismo hecho dos veces.
   Debe ejecutarse dentro de la transacción financiera que modifica
   el saldo. Los datos originales no se reescriben.
========================================================= */
export const recordReplayEvent = ({
    operationKey,
    promotionId,
    sessionId = null,
    fundLoadId = null,
    type,
    amountCents = 0,
    beforeCents,
    afterCents,
    actorId = null,
    detail = {},
}) => {
    return db
        .prepare(
            `
        INSERT INTO
            promotion_replay_events (
                operation_key,
                client_promotion_id,
                session_id,
                fund_load_id,
                event_type,
                amount_cents,
                locked_before_cents,
                locked_after_cents,
                actor_id,
                detail_json,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
            operationKey,
            promotionId,
            sessionId,
            fundLoadId,
            type,
            amountCents,
            beforeCents,
            afterCents,
            actorId,
            JSON.stringify(detail),
            getCurrentDateTime().timestamp,
        );
};

/* =========================================================
   HABILITAR PARA UNA ASIGNACIÓN EXISTENTE

   Una sola aprobación administrativa en la ruta protegida.
   No aplica retroactivamente la regla ni reconstruye wagering.
   No permite cambiar de política con una sesión o AFT abiertos.
========================================================= */
export const setReplayPolicy = ({
    clientId,
    promotionId,
    enabled,
    actorId,
}) => {
    if (![1, true].includes(enabled)) {
        throw new Error("PROMOTION_REPLAY_POLICY_INVALID");
    }
    return db
        .transaction(() => {
            const actor = db
                .prepare(
                    `
        SELECT
            role
        FROM
            users
        WHERE
            id = ?
        `,
                )
                .get(actorId);
            if (!hasRole(actor?.role, [ROLES.ADMIN])) {
                throw new Error("ADMIN_REQUIRED");
            }
            const promotion = clientPromotionsRepository.findById(
                Number(promotionId),
            );
            if (!promotion || promotion.client_id !== Number(clientId)) {
                throw new Error("PROMOTION_REPLAY_CLIENT_MISMATCH");
            }
            if (
                !["available", "active", "completed"].includes(promotion.status)
            ) {
                throw new Error("PROMOTION_REPLAY_NOT_AVAILABLE");
            }
            const hasSession = db
                .prepare(
                    `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            client_id = ?
            AND status = 'active'
        LIMIT
            1
        `,
                )
                .get(clientId);
            const hasLoad = db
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
                .get(promotionId);
            const hasResolution = db
                .prepare(
                    `
        SELECT
            id
        FROM
            session_resolutions
        WHERE
            client_id = ?
            AND status NOT IN ('settled')
        LIMIT
            1
        `,
                )
                .get(clientId);
            const hasRecovery = db
                .prepare(
                    `
        SELECT
            id
        FROM
            financial_recoveries
        WHERE
            client_id = ?
            AND status <> 'completed'
        LIMIT
            1
        `,
                )
                .get(clientId);
            if (hasSession || hasLoad || hasResolution || hasRecovery) {
                throw new Error(
                    "PROMOTION_REPLAY_CHANGE_REQUIRES_CLOSED_SESSION",
                );
            }
            const flag = Number(enabled);
            if (Number(promotion.reuse_locked_winnings) === flag) {
                return {
                    promotion,
                    balance: getReplayBalance(promotionId),
                    alreadyApplied: true,
                };
            }
            const stamp = getCurrentDateTime().timestamp;
            db.prepare(
                `
        UPDATE client_promotions
        SET
            reuse_locked_winnings = ?,
            replay_policy_version = ?,
            replay_enabled_at = ?,
            replay_enabled_by = ?
        WHERE
            id = ?
        `,
            ).run(
                flag,
                flag ? REPLAY_POLICY_VERSION : 0,
                stamp,
                actorId,
                promotionId,
            );
            const locked = toCents(promotion.locked_winnings_amount);
            recordReplayEvent({
                operationKey: `POLICY:${promotionId}:${randomUUID()}`,
                promotionId,
                type: flag ? "policy_enabled" : "policy_disabled",
                beforeCents: locked,
                afterCents: locked,
                actorId,
                detail: {
                    previousWagered: promotion.wagered_amount,
                    previousRemaining: promotion.remaining_amount,
                    historicalWageringUnchanged: true,
                    appliesToNewSessions: true,
                    policyVersion: flag ? REPLAY_POLICY_VERSION : 0,
                },
            });
            return {
                promotion: clientPromotionsRepository.findById(promotionId),
                balance: getReplayBalance(promotionId),
                alreadyApplied: false,
            };
        })
        .immediate();
};

/* =========================================================
   ADOPTAR LA POLÍTICA NUEVA SIN REESCRIBIR EL PASADO

   Parámetro: cliente cuyos fondos se van a consultar/activar.
   Devuelve el número de asignaciones actualizadas. Una sesión, reserva,
   recuperación o resolución abierta DIFEREN la adopción. No se recalcula
   wagering, no se abona dinero y no se toca la versión de una sesión.
========================================================= */
export const upgradeReplayPolicyForClient = (clientId) => {
    return db
        .transaction(() => {
            const hasSession = db
                .prepare(
                    `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            client_id = ?
            AND status = 'active'
        LIMIT
            1
        `,
                )
                .get(clientId);
            const hasRecovery = db
                .prepare(
                    `
        SELECT
            id
        FROM
            financial_recoveries
        WHERE
            client_id = ?
            AND status <> 'completed'
        LIMIT
            1
        `,
                )
                .get(clientId);
            const hasResolution = db
                .prepare(
                    `
        SELECT
            id
        FROM
            session_resolutions
        WHERE
            client_id = ?
            AND status <> 'settled'
        LIMIT
            1
        `,
                )
                .get(clientId);
            if (hasSession || hasRecovery || hasResolution) {
                return 0;
            }
            const assignments = db
                .prepare(
                    `
        SELECT
            cp.*
        FROM
            client_promotions AS cp
        WHERE
            cp.client_id = ?
            AND cp.status IN ('available', 'active', 'completed')
            AND (
                cp.reuse_locked_winnings <> 1
                OR cp.replay_policy_version <> 1
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    promotion_locked_loads AS loads
                WHERE
                    loads.client_promotion_id = cp.id
                    AND loads.state IN ('reserved', 'loaded')
            )
        `,
                )
                .all(clientId);
            for (const promotion of assignments) {
                const locked = toCents(promotion.locked_winnings_amount);
                const timestamp = getCurrentDateTime().timestamp;
                db.prepare(
                    `
        UPDATE client_promotions
        SET
            reuse_locked_winnings = 1,
            replay_policy_version = 1,
            replay_enabled_at = ?
        WHERE
            id = ?
        `,
                ).run(timestamp, promotion.id);
                recordReplayEvent({
                    operationKey: `NEW-POLICY:${promotion.id}`,
                    promotionId: promotion.id,
                    type: "policy_enabled",
                    beforeCents: locked,
                    afterCents: locked,
                    detail: {
                        reason: "only_current_policy",
                        previousPolicy: promotion.replay_policy_version,
                        previousWagered: promotion.wagered_amount,
                        previousRemaining: promotion.remaining_amount,
                        historicalWageringUnchanged: true,
                        appliesToNewSessions: true,
                    },
                });
            }
            return assignments.length;
        })
        .immediate();
};

/* Fotografía inmutable de política al abrir; sesiones anteriores quedan en versión 0. */
export const captureReplaySession = (session) => {
    const promotion = session.client_promotion_id
        ? clientPromotionsRepository.findById(session.client_promotion_id)
        : null;
    if (!replayIsEligible(promotion)) {
        return false;
    }
    return db.transaction(() => {
        const current = db
            .prepare(
                `
        SELECT
            *
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
            )
            .get(session.id);
        if (
            !current ||
            current.created_at !== session.created_at ||
            current.status !== "active"
        ) {
            throw new Error("PROMOTION_REPLAY_SESSION_MISMATCH");
        }
        db.prepare(
            `
        UPDATE machine_sessions
        SET
            promotion_replay_version = ?,
            initial_promotion_locked_balance = ?
        WHERE
            id = ?
            AND promotion_replay_version = 0
        `,
        ).run(
            REPLAY_POLICY_VERSION,
            promotion.locked_winnings_amount,
            session.id,
        );
        const stamp = getCurrentDateTime().timestamp;
        db.prepare(
            `
        INSERT OR IGNORE INTO
            promotion_replay_session_activity (
                session_id,
                client_promotion_id,
                session_created_at,
                policy_version,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
        ).run(
            session.id,
            promotion.id,
            session.created_at,
            REPLAY_POLICY_VERSION,
            stamp,
            stamp,
        );
        return true;
    })();
};

/* Reserva exacta vinculada a una carga, sin tocar las cuatro carteras. */
export const reserveLockedLoad = ({ session, loadId, amount }) => {
    if (!db.inTransaction) {
        throw new Error("PROMOTION_REPLAY_REQUIRES_TRANSACTION");
    }
    const promotion = clientPromotionsRepository.findById(
        session.client_promotion_id,
    );
    const balance = getReplayBalance(session.client_promotion_id);
    const amountCents = toCents(amount);
    if (
        session.promotion_replay_version !== REPLAY_POLICY_VERSION ||
        !promotion ||
        promotion.client_id !== session.client_id ||
        !balance.eligible ||
        amountCents <= 0 ||
        amountCents > balance.availableCents
    ) {
        throw new Error("PROMOTION_LOCKED_FUNDS_NOT_AVAILABLE");
    }
    const stamp = getCurrentDateTime().timestamp;
    db.prepare(
        `
        INSERT INTO
            promotion_locked_loads (
                fund_load_id,
                session_id,
                client_promotion_id,
                amount_cents,
                state,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, 'reserved', ?, ?)
        `,
    ).run(loadId, session.id, promotion.id, amountCents, stamp, stamp);
    recordReplayEvent({
        operationKey: `RESERVE:${loadId}`,
        promotionId: promotion.id,
        sessionId: session.id,
        fundLoadId: loadId,
        type: "load_reserved",
        amountCents,
        beforeCents: balance.lockedCents,
        afterCents: balance.lockedCents,
        detail: {
            noWalletDebit: true,
            source: "promotion_locked",
        },
    });
};

/* =========================================================
   CONTABILIZAR UNA CARGA BLOQUEADA CONFIRMADA

   Se llama después de validar el recibo AFT original y dentro
   del mismo COMMIT que marca carga/comando completados.
   No aumenta wagering: cargar dinero no equivale a apostarlo.
========================================================= */
export const accountLockedFundLoad = ({
    session,
    fundLoad,
    commandPayload,
}) => {
    if (!db.inTransaction) {
        throw new Error("PROMOTION_REPLAY_REQUIRES_TRANSACTION");
    }
    const reserved = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotion_locked_loads
        WHERE
            fund_load_id = ?
        `,
        )
        .get(fundLoad.id);
    const promotion = clientPromotionsRepository.findById(
        session.client_promotion_id,
    );
    const amountCents = toCents(fundLoad.promotion_locked_amount);
    if (
        !reserved ||
        reserved.state !== "reserved" ||
        reserved.session_id !== session.id ||
        reserved.client_promotion_id !== session.client_promotion_id ||
        reserved.amount_cents !== amountCents ||
        !promotion ||
        promotion.client_id !== session.client_id ||
        commandPayload.clientPromotionId !== promotion.id ||
        session.promotion_replay_version !== REPLAY_POLICY_VERSION
    ) {
        throw new Error("PROMOTION_LOCKED_LOAD_IDENTITY_MISMATCH");
    }
    const before = toCents(promotion.locked_winnings_amount);
    if (before < amountCents) {
        throw new Error("PROMOTION_LOCKED_BALANCE_INSUFFICIENT");
    }
    const update = db
        .prepare(
            `
        UPDATE client_promotions
        SET
            locked_winnings_amount = ?
        WHERE
            id = ?
            AND locked_winnings_amount = ?
        `,
        )
        .run(
            (before - amountCents) / 100,
            promotion.id,
            promotion.locked_winnings_amount,
        );
    if (update.changes !== 1) {
        throw new Error("PROMOTION_LOCKED_DEBIT_FAILED");
    }
    const stamp = getCurrentDateTime().timestamp;
    db.prepare(
        `
        UPDATE promotion_locked_loads
        SET
            state = 'loaded',
            updated_at = ?
        WHERE
            fund_load_id = ?
            AND state = 'reserved'
        `,
    ).run(stamp, fundLoad.id);
    const sessionUpdate = db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            promotion_locked_used = ROUND(promotion_locked_used + ?, 2)
        WHERE
            id = ?
            AND status = 'active'
        `,
        )
        .run(amountCents / 100, session.id);
    const activityUpdate = db
        .prepare(
            `
        UPDATE promotion_replay_session_activity
        SET
            loaded_cents = loaded_cents + ?,
            updated_at = ?
        WHERE
            session_id = ?
            AND status = 'open'
        `,
        )
        .run(amountCents, stamp, session.id);
    if (sessionUpdate.changes !== 1 || activityUpdate.changes !== 1) {
        throw new Error("PROMOTION_LOCKED_SESSION_UPDATE_FAILED");
    }
    recordReplayEvent({
        operationKey: `LOAD:${fundLoad.id}`,
        promotionId: promotion.id,
        sessionId: session.id,
        fundLoadId: fundLoad.id,
        type: "load_confirmed",
        amountCents,
        beforeCents: before,
        afterCents: before - amountCents,
        detail: {
            source: "promotion_locked",
            commandId: fundLoad.gateway_command_id,
        },
    });
};

/* Devuelve el diario completo del subsaldo para API y expediente. */
export const replayHistory = (promotionId) => {
    return {
        balance: getReplayBalance(promotionId),
        // Aporte verificado por sesión, incluyendo sesiones aún abiertas.
        // applied_cents ya descuenta apuestas contabilizadas previamente;
        // no se recalcula el progreso ni se modifican saldos al consultar.
        progress: db
            .prepare(
                `
        SELECT
            session_id,
            principal_attributed_cents,
            locked_attributed_cents,
            attributed_cents,
            applied_cents,
            evidence_source,
            confirmed_at
        FROM
            promotion_wager_session_progress
        WHERE
            client_promotion_id = ?
        ORDER BY
            session_id
        `,
            )
            .all(promotionId),
        events: db
            .prepare(
                `
        SELECT
            *
        FROM
            promotion_replay_events
        WHERE
            client_promotion_id = ?
        ORDER BY
            id
        `,
            )
            .all(promotionId),
        sessions: db
            .prepare(
                `
        SELECT
            *
        FROM
            promotion_replay_session_activity
        WHERE
            client_promotion_id = ?
        ORDER BY
            session_id
        `,
            )
            .all(promotionId),
    };
};

/* Libera una reserva sólo al recibir un not_sent validado por dispatch.service. */
export const cancelUndispatchedLockedLoad = (loadId) => {
    if (!db.inTransaction) {
        throw new Error("PROMOTION_REPLAY_REQUIRES_TRANSACTION");
    }
    const load = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotion_locked_loads
        WHERE
            fund_load_id = ?
        `,
        )
        .get(loadId);
    if (!load || load.state === "cancelled") {
        return;
    }
    if (load.state !== "reserved") {
        throw new Error("PROMOTION_LOCKED_DISPATCH_CONFLICT");
    }
    const balance = getReplayBalance(load.client_promotion_id);
    db.prepare(
        `
        UPDATE promotion_locked_loads
        SET
            state = 'cancelled',
            updated_at = ?
        WHERE
            fund_load_id = ?
            AND state = 'reserved'
        `,
    ).run(getCurrentDateTime().timestamp, loadId);
    recordReplayEvent({
        operationKey: `NOT-SENT:${loadId}`,
        promotionId: load.client_promotion_id,
        sessionId: load.session_id,
        fundLoadId: loadId,
        type: "load_not_sent",
        amountCents: load.amount_cents,
        beforeCents: balance.lockedCents,
        afterCents: balance.lockedCents,
        detail: {
            noWalletCredit: true,
        },
    });
};
