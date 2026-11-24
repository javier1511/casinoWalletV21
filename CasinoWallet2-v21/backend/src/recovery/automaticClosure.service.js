import db from "../database/db.js";
import sessions from "../gateway/machineSessions.service.js";
import { accountingForSession } from "../operations/telemetry.service.js";
import { buildMeterSourceAttribution } from "../operations/sourceAttribution.js";
import { assertAutomaticClosureAllowed } from "./closureLock.service.js";
let running = false;
let timer = null;
function saveAttempt(session, state, cause, completed = false) {
    db.prepare(
        `
        INSERT INTO
            automatic_session_closures (
                session_id,
                session_created_at,
                state,
                cause_code,
                attempts,
                updated_at,
                retry_at
            )
        VALUES
            (?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT (session_id) DO UPDATE
        SET
            session_created_at = excluded.session_created_at,
            state = excluded.state,
            cause_code = excluded.cause_code,
            attempts = automatic_session_closures.attempts + 1,
            updated_at = excluded.updated_at,
            retry_at = excluded.retry_at
        WHERE
            automatic_session_closures.state <> 'completed'
            OR excluded.state = 'completed'
            OR automatic_session_closures.session_created_at <> excluded.session_created_at
        `,
    ).run(
        session.id,
        session.created_at,
        state,
        cause,
        new Date().toISOString(),
        completed ? 0 : Date.now() + 30000,
    );
}

/* La revisión local es pura respecto a saldos. Sólo si la evidencia ya
   demuestra la distribución llamamos al cierre normal, con el mismo AFT.
   No asignamos premios por porcentaje ni por prioridad administrativa. */
export async function resumePendingClosures() {
    if (running) {
        return {
            inspected: 0,
            completed: 0,
        };
    }
    running = true;
    const result = {
        inspected: 0,
        completed: 0,
    };
    try {
        const candidates = db
            .prepare(
                `
        SELECT
            s.*
        FROM
            machine_sessions s
            LEFT JOIN automatic_session_closures a ON a.session_id = s.id
            AND a.session_created_at = s.created_at
        WHERE
            s.status = 'active'
            AND (s.last_incident_code IN ('SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING', 'SESSION_RECEIPT_AMOUNT_REVIEW')
                OR (s.last_incident_code IS NULL AND EXISTS (
                    SELECT 1 FROM sas_cashout_dispatch_audit c
                    WHERE c.transaction_id=s.cashout_transaction_id AND c.machine_session_id=s.id
                      AND c.machine_id=s.machine_id AND c.state='sas_response_received'
                )))
            AND COALESCE(a.retry_at, 0) <= ?
        ORDER BY
            COALESCE(a.retry_at, 0),
            s.id
        LIMIT
            20
        `,
            )
            .all(Date.now());
        for (const session of candidates) {
            result.inspected++;
            try {
                assertAutomaticClosureAllowed(session.id);
                if (session.last_incident_code !== "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING") {
                    await sessions.resumeConfirmedSession(session.id);
                    saveAttempt(session, "completed", null, true);
                    result.completed++;
                    continue;
                }
                const snapshot = db
                    .prepare(
                        `
        SELECT
            meters_json
        FROM
            session_cashout_snapshots
        WHERE
            session_id = ?
        `,
                    )
                    .get(session.id);
                const meters = JSON.parse(snapshot.meters_json);
                const accounting = accountingForSession(session);
                const loads = db
                    .prepare(
                        `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status = 'completed'
        ORDER BY
            id
        `,
                    )
                    .all(session.id);
                let cause = "SOURCE_HISTORY_INCOMPLETE";
                const attribution = buildMeterSourceAttribution({
                    session,
                    fundLoads: loads,
                    coinInEnd: meters.coinIn,
                    coinOutEnd: meters.coinOut,
                    denomination: accounting.value,
                    onReview: (detail) => {
                        cause = detail.code;
                    },
                });
                if (
                    !attribution?.coinInComplete ||
                    !attribution?.coinOutComplete ||
                    !attribution.endingCreditBySource
                ) {
                    saveAttempt(session, "awaiting_evidence", cause);
                    continue;
                }
                await sessions.resumeConfirmedSession(session.id);
                saveAttempt(session, "completed", null, true);
                result.completed++;
            } catch (error) {
                const cause = /^[A-Z0-9_]{1,120}$/.test(error.message)
                    ? error.message
                    : "AUTOMATIC_CLOSURE_RETRY_REQUIRED";
                saveAttempt(session, "pending", cause);
            }
        }
        return result;
    } finally {
        running = false;
    }
}
export function startAutomaticClosures() {
    if (timer) {
        return timer;
    }
    const run = () => {
        return resumePendingClosures().catch((error) => {
            console.error("[CIERRE AUTOMÁTICO]", error.message);
        });
    };
    timer = setInterval(run, 10000);
    timer.unref();
    void run();
    return timer;
}
