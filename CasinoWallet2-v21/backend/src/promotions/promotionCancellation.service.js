import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import walletTransactionsRepository from "../gateway/walletTransactions.repository.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   CANCELACIÓN SEGURA DE UNA ASIGNACIÓN PROMOCIONAL

   Recibe cliente, asignación, administrador y motivo. Devuelve
   la asignación cancelada, después de un único COMMIT.

   No cancela una promoción cuyos fondos puedan estar dentro de
   una máquina, reservados o pendientes de resolución. El principal
   fuera de máquina se retira según la política existente, dejando
   movimiento y fotografía de auditoría. No modifica otras carteras,
   wagering histórico ni libera/confisca ganancias bloqueadas.
========================================================= */
export const cancelPromotionAssignment = ({
    clientId,
    clientPromotionId,
    actorId,
    reason,
}) => {
    const conflict = (message) => {
        const error = new Error(message);
        error.status = 409;
        return error;
    };
    return runWriteTransaction(() => {
        // Se relee dentro del bloqueo, no se utiliza una fotografía previa.
        const promotion =
            clientPromotionsRepository.findById(clientPromotionId);
        if (!promotion) {
            throw conflict("CLIENT_PROMOTION_NOT_FOUND");
        }
        if (Number(promotion.client_id) !== Number(clientId)) {
            throw conflict("CLIENT_PROMOTION_NOT_OWNED");
        }
        if (!["active", "available"].includes(promotion.status)) {
            throw conflict("CLIENT_PROMOTION_NOT_CANCELLABLE");
        }
        const wasActive = promotion.status === "active";
        const activeSession = db
            .prepare(
                `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            client_id = ?
            AND status = 'active'
            AND (
                client_promotion_id = ?
                OR ? = 1
            )
        LIMIT
            1
        `,
            )
            .get(clientId, clientPromotionId, Number(wasActive));
        const pendingLocked = db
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
            .get(clientPromotionId);
        const pendingLoad = db
            .prepare(
                `
        SELECT
            machine_fund_loads.id
        FROM
            machine_fund_loads
            INNER JOIN machine_sessions ON machine_sessions.id = machine_fund_loads.machine_session_id
        WHERE
            machine_sessions.client_id = ?
            AND (
                machine_sessions.client_promotion_id = ?
                OR ? = 1
            )
            AND machine_fund_loads.status IN ('pending', 'processing')
        LIMIT
            1
        `,
            )
            .get(clientId, clientPromotionId, Number(wasActive));
        const recovery =
            wasActive &&
            db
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
        const resolution =
            wasActive &&
            db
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
        if (
            activeSession ||
            pendingLocked ||
            pendingLoad ||
            recovery ||
            resolution
        ) {
            throw conflict("PROMOTION_CANCELLATION_REQUIRES_SETTLED_FUNDS");
        }
        const client = db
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
            .get(clientId);
        if (!client) {
            throw conflict("CLIENT_NOT_FOUND");
        }
        const { date, time, timestamp } = getCurrentDateTime();
        if (
            clientPromotionsRepository.cancel({
                id: clientPromotionId,
                reason,
            }).changes !== 1
        ) {
            throw new Error("CLIENT_PROMOTION_CANCEL_FAILED");
        }
        if (wasActive) {
            const update = db
                .prepare(
                    `
        UPDATE clients
        SET
            promotion_balance = 0,
            updated_date = ?,
            updated_time = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                )
                .run(date, time, timestamp, clientId);
            if (update.changes !== 1) {
                throw new Error("CLIENT_PROMOTION_BALANCE_UPDATE_FAILED");
            }

            // La retirada del principal promocional no es una pérdida de
            // juego ni una devolución SAS. Se contabiliza como ajuste.
            if (Number(client.promotion_balance) > 0) {
                walletTransactionsRepository.create({
                    client_id: clientId,
                    client_promotion_id: clientPromotionId,
                    transaction_type: "adjustment_debit",
                    wallet_type: "promotion",
                    amount: client.promotion_balance,
                    balance_before: client.balance,
                    promotion_balance_before: client.promotion_balance,
                    promotion_withdrawable_balance_before:
                        client.promotion_withdrawable_balance,
                    courtesy_balance_before: client.courtesy_balance,
                    balance_after: client.balance,
                    promotion_balance_after: 0,
                    promotion_withdrawable_balance_after:
                        client.promotion_withdrawable_balance,
                    courtesy_balance_after: client.courtesy_balance,
                    reference: `PROMOTION_CANCEL:${clientPromotionId}`,
                    description: `Cancelación autorizada del capital promocional: ${reason}`,
                });
            }
        }
        const cancelled =
            clientPromotionsRepository.findById(clientPromotionId);
        const after = {
            ...client,
            promotion_balance: wasActive ? 0 : client.promotion_balance,
        };
        db.prepare(
            `
        INSERT INTO
            promotion_cancellation_audit (
                client_promotion_id,
                client_id,
                actor_id,
                reason,
                before_json,
                after_json,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?)
        `,
        ).run(
            clientPromotionId,
            clientId,
            actorId ?? null,
            reason,
            JSON.stringify({
                promotion,
                client,
            }),
            JSON.stringify({
                promotion: cancelled,
                client: after,
            }),
            timestamp,
        );
        return cancelled;
    });
};
