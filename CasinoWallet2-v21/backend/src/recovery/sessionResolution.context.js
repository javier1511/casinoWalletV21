import { AsyncLocalStorage } from "node:async_hooks";
import db from "../database/db.js";
const context = new AsyncLocalStorage();
export const withSessionResolution = (id, token, task) => {
    return context.run(
        {
            id,
            token,
        },
        task,
    );
};
export function approvedSessionResolution(sessionId) {
    const current = context.getStore();
    if (!current) {
        return null;
    }
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
            AND session_id = ?
        `,
        )
        .get(current.id, sessionId);
    if (
        !row ||
        row.status !== "running" ||
        row.lease_token !== current.token ||
        row.lease_until <= Date.now() ||
        !row.approved_by
    ) {
        throw new Error("RESOLUTION_LEASE_LOST");
    }
    return {
        ...row,
        plan: JSON.parse(row.plan_json),
    };
}
export function assertMachineNotRetained(machineId) {
    const hold = db
        .prepare(
            `
        SELECT
            resolution_id
        FROM
            machine_resolution_holds
        WHERE
            machine_id = ?
            AND status = 'held'
        `,
        )
        .get(machineId);
    if (hold && hold.resolution_id !== context.getStore()?.id) {
        throw new Error("MACHINE_RETAINED_FOR_RESOLUTION");
    }
}
