import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import db from "../database/db.js";
const closingContext = new AsyncLocalStorage();
const leaseDuration = 120000;

/* Un mismo cierre puede llegar por RFID, API o recuperación automática.
   El bloqueo se comparte entre procesos y se comprueba antes del asiento.
   Un proceso detenido puede perder su turno; nunca conserva permiso para
   liquidar sólo porque todavía tenga una promesa HTTP pendiente. */
export async function withSessionClosing(sessionId, callback) {
    const token = randomUUID();
    const now = Date.now();
    const result = db
        .prepare(
            `
        INSERT INTO
            session_closing_leases (session_id, token, expires_at)
        VALUES
            (?, ?, ?)
        ON CONFLICT (session_id) DO UPDATE
        SET
            token = excluded.token,
            expires_at = excluded.expires_at
        WHERE
            session_closing_leases.expires_at <= ?
        `,
        )
        .run(sessionId, token, now + leaseDuration, now);
    if (result.changes !== 1) {
        throw new Error("SESSION_CLOSING_IN_PROGRESS");
    }
    const timer = setInterval(() => {
        try {
            db.prepare(
                `
        UPDATE session_closing_leases
        SET
            expires_at = ?
        WHERE
            session_id = ?
            AND token = ?
            AND expires_at > ?
        `,
            ).run(Date.now() + leaseDuration, sessionId, token, Date.now());
        } catch (error) {
            console.warn(
                "[CIERRE] No se pudo renovar el bloqueo:",
                error.message,
            );
        }
    }, 10000);
    timer.unref();
    try {
        return await closingContext.run(
            {
                sessionId,
                token,
            },
            callback,
        );
    } finally {
        clearInterval(timer);
        db.prepare(
            `
        DELETE FROM session_closing_leases
        WHERE
            session_id = ?
            AND token = ?
        `,
        ).run(sessionId, token);
    }
}
export function assertSessionClosing(sessionId) {
    const context = closingContext.getStore();
    const lease = db
        .prepare(
            `
        SELECT
            token,
            expires_at
        FROM
            session_closing_leases
        WHERE
            session_id = ?
        `,
        )
        .get(sessionId);
    if (
        !context ||
        context.sessionId !== sessionId ||
        lease?.token !== context.token ||
        lease.expires_at <= Date.now()
    ) {
        throw new Error("SESSION_CLOSING_LEASE_LOST");
    }
}

/* Sólo reanudar un retiro confirmado que espera evidencia de carteras.
   Una retención, otra recuperación o una propuesta administrativa siempre
   conserva la prioridad del operador. No se genera autorización ficticia. */
export function assertAutomaticClosureAllowed(sessionId) {
    const session = db
        .prepare(
            `
        SELECT
            s.id
        FROM
            machine_sessions s
            JOIN sas_cashout_dispatch_audit a ON a.transaction_id = s.cashout_transaction_id
            AND a.machine_session_id = s.id
            AND a.machine_id = s.machine_id
            JOIN session_cashout_snapshots c ON c.session_id = s.id
            AND c.session_created_at = s.created_at
        WHERE
            s.id = ?
            AND s.status = 'active'
            AND (s.last_incident_code IS NULL OR s.last_incident_code IN
                ('SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING', 'SESSION_RECEIPT_AMOUNT_REVIEW'))
            AND a.state = 'sas_response_received'
            AND a.response_json IS NOT NULL
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    machine_fund_loads f
                WHERE
                    f.machine_session_id = s.id
                    AND f.status IN ('pending', 'processing')
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    financial_recoveries r
                WHERE
                    r.session_id = s.id
                    AND r.status <> 'completed'
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    session_resolutions r
                WHERE
                    r.session_id = s.id
                    AND r.session_created_at = s.created_at
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    machine_resolution_holds h
                WHERE
                    h.machine_id = s.machine_id
                    AND h.status = 'held'
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    machine_sessions n
                WHERE
                    n.machine_id = s.machine_id
                    AND n.id <> s.id
                    AND julianday(n.created_at) >= julianday(s.created_at)
            )
        `,
        )
        .get(sessionId);
    if (!session) {
        throw new Error("AUTOMATIC_CLOSURE_NOT_ELIGIBLE");
    }
}
