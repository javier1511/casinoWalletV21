import { cancelUndispatchedLockedLoad } from "../promotions/replay/promotionReplay.service.js";
import { moneyToCents } from "../security/aftEvidence.js";
import db from "../database/db.js";
import {
    dispatchIdentity,
    sameDispatchIdentity,
} from "../security/dispatchIdentity.js";
const now = () => {
    return new Date().toISOString();
};
const parse = (value) => {
    if (typeof value === "string") {
        return JSON.parse(value);
    } else {
        return value;
    }
};
const getCommand = (id) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_commands
        WHERE
            id = ?
        `,
        )
        .get(id);
};
function checkReceipt(command, receipt) {
    if (
        receipt?.version !== 3 ||
        typeof receipt.storeId !== "string" ||
        !receipt.storeId ||
        ![
            "received",
            "authorized",
            "dispatching",
            "not_sent",
            "confirmed",
        ].includes(receipt.phase) ||
        !sameDispatchIdentity(dispatchIdentity(command), receipt.identity)
    ) {
        throw new Error("DISPATCH_RECEIPT_INVALID");
    }
    const previous = db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_command_dispatches
        WHERE
            command_id = ?
        `,
        )
        .get(command.id);
    if (
        previous &&
        (previous.store_id !== receipt.storeId ||
            !sameDispatchIdentity(
                parse(previous.identity_json),
                receipt.identity,
            ))
    ) {
        throw new Error("DISPATCH_STORAGE_OR_IDENTITY_CHANGED");
    }
    return previous;
}
function save(command, receipt) {
    const timestamp = now();
    db.prepare(
        `
        INSERT INTO
            gateway_command_dispatches (
                command_id,
                gateway_id,
                store_id,
                identity_json,
                phase,
                receipt_json,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (command_id) DO UPDATE
        SET
            phase = excluded.phase,
            receipt_json = excluded.receipt_json,
            updated_at = excluded.updated_at
        `,
    ).run(
        command.id,
        command.gateway_id,
        receipt.storeId,
        JSON.stringify(receipt.identity),
        receipt.phase,
        JSON.stringify(receipt),
        timestamp,
        timestamp,
    );
}
export function recordDispatchGrant(command, receipt) {
    // Se ejecuta dentro de la transacción que concede el permiso de despacho.
    checkReceipt(command, receipt);
    if (receipt.phase !== "received") {
        throw new Error("DISPATCH_RECEIPT_NOT_READY");
    }
    save(command, {
        ...receipt,
        phase: "authorized",
    });
}
export function getDispatchReport(commandId) {
    const row = db
        .prepare(
            `
        SELECT
            receipt_json
        FROM
            gateway_command_dispatches
        WHERE
            command_id = ?
        `,
        )
        .get(commandId);
    if (row) {
        return parse(row.receipt_json);
    } else {
        return null;
    }
}
export function cancelledWithoutDispatch(load) {
    return (
        load.status === "cancelled" &&
        getDispatchReport(load.gateway_command_id)?.phase === "not_sent"
    );
}
export function closeSessionWithoutDispatch(sessionId) {
    // Cierra solamente una sesión que nunca cargó fondos. No hace cashout ni abona.
    // Cancelar una operación incierta con el mismo procedimiento está prohibido.
    return db
        .transaction(() => {
            const session = db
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
                .get(sessionId);
            if (
                !session ||
                session.status !== "active" ||
                session.cashout_transaction_id
            ) {
                return false;
            }
            const loads = db
                .prepare(
                    `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
        `,
                )
                .all(sessionId);
            if (!loads.length || !loads.every(cancelledWithoutDispatch)) {
                return false;
            }
            if (
                [
                    "balance_used",
                    "promotion_used",
                    "promotion_locked_used",
                    "promotion_withdrawable_used",
                    "courtesy_used",
                ].some((key) => {
                    return Number(session[key]) !== 0;
                })
            ) {
                throw new Error("UNSENT_SESSION_HAS_LOADED_FUNDS");
            }
            if (
                db
                    .prepare(
                        `
        SELECT
            1
        FROM
            wallet_transactions
        WHERE
            machine_session_id = ?
        LIMIT
            1
        `,
                    )
                    .get(sessionId) ||
                db
                    .prepare(
                        `
        SELECT
            1
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
            AND (
                amount_loaded <> 0
                OR amount_wagered <> 0
                OR amount_won <> 0
                OR amount_returned <> 0
            )
        `,
                    )
                    .get(sessionId)
            ) {
                throw new Error("UNSENT_SESSION_HAS_FINANCIAL_ACTIVITY");
            }
            const client = db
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
            if (!client) {
                throw new Error("CLIENT_NOT_FOUND");
            }
            const timestamp = now();
            const date = new Intl.DateTimeFormat("en-CA", {
                timeZone: "America/Mexico_City",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
            }).format(new Date());
            const time = new Intl.DateTimeFormat("en-GB", {
                timeZone: "America/Mexico_City",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hourCycle: "h23",
            }).format(new Date());
            db.prepare(
                `
        UPDATE machine_sessions
        SET
            status = 'cancelled',
            ended_date = ?,
            ended_time = ?,
            final_balance = ?,
            final_promotion_balance = ?,
            final_promotion_withdrawable_balance = ?,
            final_courtesy_balance = ?,
            updated_date = ?,
            updated_time = ?,
            updated_at = ?
        WHERE
            id = ?
            AND status = 'active'
        `,
            ).run(
                date,
                time,
                client.balance,
                client.promotion_balance,
                client.promotion_withdrawable_balance,
                client.courtesy_balance,
                date,
                time,
                timestamp,
                sessionId,
            );
            const job = db
                .prepare(
                    `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            session_id = ?
        `,
                )
                .get(sessionId);
            if (job && job.status !== "completed") {
                const result = {
                    outcome: "not_sent",
                    sessionId,
                    businessDate: session.business_date,
                    amountRemoved: 0,
                    amountCredited: 0,
                    message:
                        "Carga no enviada: reserva liberada; el saldo del cliente no cambió",
                };
                db.prepare(
                    `
        UPDATE financial_recoveries
        SET
            status = 'completed',
            result_json = ?,
            last_error = NULL,
            lease_token = NULL,
            lease_until = NULL,
            updated_at = ?
        WHERE
            id = ?
        `,
                ).run(JSON.stringify(result), timestamp, job.id);
                db.prepare(
                    `
        INSERT INTO
            financial_recovery_events (recovery_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
                ).run(
                    job.id,
                    "completed_without_dispatch",
                    JSON.stringify(result),
                    timestamp,
                );
            }
            return true;
        })
        .immediate();
}
export function acceptDispatchReport(commandId, gatewayId, receipt) {
    return db
        .transaction(() => {
            const command = getCommand(commandId);
            if (
                !command ||
                command.gateway_id !== Number(gatewayId) ||
                command.command !== "SAS_CREDIT_TRANSFER"
            ) {
                throw new Error("DISPATCH_COMMAND_NOT_FOUND");
            }
            const previous = checkReceipt(command, receipt);
            // Una respuesta "no enviado" solo vale si el permiso había quedado ligado
            // a este almacén, o si todavía no se concedió ningún permiso en el central.
            if (receipt.phase === "not_sent") {
                if (!previous && command.status !== "pending") {
                    throw new Error("LEGACY_DISPATCH_WITHOUT_EVIDENCE");
                }
                if (
                    ["dispatching", "confirmed"].includes(previous?.phase) ||
                    command.status === "completed"
                ) {
                    throw new Error("DISPATCH_RESULT_CONFLICT");
                }
                const payload = parse(command.payload);
                const load = db
                    .prepare(
                        `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            id = ?
            AND gateway_command_id = ?
        `,
                    )
                    .get(payload.fundLoadId, command.id);
                if (
                    !load ||
                    load.machine_session_id !== receipt.identity.sessionId ||
                    load.client_id !== receipt.identity.clientId ||
                    load.machine_id !== receipt.identity.machineId ||
                    load.gateway_id !== gatewayId ||
                    moneyToCents(load.requested_amount) !==
                        receipt.identity.amountCents ||
                    !["pending", "processing", "cancelled"].includes(
                        load.status,
                    )
                ) {
                    throw new Error("DISPATCH_LOAD_CONFLICT");
                }
                const session = db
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
                    .get(load.machine_session_id);
                if (
                    !session ||
                    session.created_at !== receipt.identity.sessionCreatedAt ||
                    session.machine_id !== load.machine_id ||
                    session.client_id !== load.client_id
                ) {
                    throw new Error("DISPATCH_SESSION_IDENTITY_CONFLICT");
                }
                if (
                    db
                        .prepare(
                            `
        SELECT
            1
        FROM
            wallet_transactions
        WHERE
            (reference = ? OR reference GLOB ?)
        `,
                        )
                        .get(`FUND_LOAD:${load.id}`, `FUND_LOAD:${load.id}:*`)
                ) {
                    throw new Error("DISPATCH_LOAD_ALREADY_ACCOUNTED");
                }
                save(command, receipt);
                const reason = `NOT_SENT: ${String(receipt.error || "PREFLIGHT_REJECTED").slice(0, 450)}`;
                db.prepare(
                    `
        UPDATE gateway_commands
        SET
            status = 'failed',
            error_message = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                ).run(reason, now(), command.id);
                db.prepare(
                    `
        UPDATE machine_fund_loads
        SET
            status = 'cancelled',
            error_message = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                ).run(reason, now(), load.id);
                cancelUndispatchedLockedLoad(load.id);
                closeSessionWithoutDispatch(load.machine_session_id);
            } else {
                if (!previous) {
                    throw new Error("DISPATCH_GRANT_NOT_RECORDED");
                }
                if (previous.phase === "not_sent") {
                    throw new Error("DISPATCH_RESULT_CONFLICT");
                }
                // No retroceder un recibo terminal por mensajes retrasados.
                const rank = {
                    received: 0,
                    authorized: 1,
                    dispatching: 2,
                    confirmed: 3,
                };
                if (rank[receipt.phase] >= rank[previous.phase]) {
                    save(command, receipt);
                }
                if (receipt.error && command.status !== "completed") {
                    db.prepare(
                        `
        UPDATE gateway_commands
        SET
            error_message = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                    ).run(
                        String(receipt.error).slice(0, 500),
                        now(),
                        command.id,
                    );
                }
            }
            return {
                accepted: true,
                commandId: command.id,
                phase: receipt.phase,
                commandStatus: getCommand(command.id).status,
            };
        })
        .immediate();
}
