import { AsyncLocalStorage } from "node:async_hooks";
import db from "../database/db.js";
const context = new AsyncLocalStorage();
export const withRecovery = (recoveryId, callback) => {
    return context.run(recoveryId, callback);
};
export function assertSessionNotRecovering(sessionId) {
    const job = db
        .prepare(
            `
        SELECT
            id,
            status
        FROM
            financial_recoveries
        WHERE
            session_id = ?
        `,
        )
        .get(sessionId);
    if (job && job.status !== "completed" && context.getStore() !== job.id) {
        throw new Error("SESSION_RECOVERY_IN_PROGRESS");
    }
}
export function assertMachineNotRecovering(machineId) {
    const job = db
        .prepare(
            `
        SELECT
            id
        FROM
            financial_recoveries
        WHERE
            machine_id = ?
            AND status <> 'completed'
        LIMIT
            1
        `,
        )
        .get(machineId);
    if (job && context.getStore() !== job.id) {
        throw new Error("MACHINE_RECOVERY_IN_PROGRESS");
    }
}
export function assertNoUnsettledMachineHistory(
    machineId,
    exceptSessionId = null,
) {
    const abandoned = db
        .prepare(
            `
        SELECT
            s.id
        FROM
            machine_sessions s
        WHERE
            s.machine_id = ?
            AND s.id <> COALESCE(?, -1)
            AND s.status <> 'completed'
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    exceptional_resolutions er
                WHERE
                    er.session_id = s.id
                    AND er.session_created_at = s.created_at
                    AND er.status = 'resolved'
            )
            AND (
                s.cashout_transaction_id IS NOT NULL
                OR EXISTS (
                    SELECT
                        1
                    FROM
                        machine_fund_loads f
                    WHERE
                        f.machine_session_id = s.id
                        AND (
                            f.status IN ('processing', 'completed')
                            OR (
                                f.gateway_command_id IS NOT NULL
                                AND NOT EXISTS (
                                    SELECT
                                        1
                                    FROM
                                        gateway_command_dispatches d
                                    WHERE
                                        d.command_id = f.gateway_command_id
                                        AND d.phase = 'not_sent'
                                )
                            )
                        )
                )
            )
        LIMIT
            1
        `,
        )
        .get(machineId, exceptSessionId);
    if (abandoned) {
        throw new Error(
            `MACHINE_PREVIOUS_SESSION_REQUIRES_REVIEW_${abandoned.id}`,
        );
    }
}
