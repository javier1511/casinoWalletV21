import { parentPort, workerData } from "node:worker_threads";

const run = async () => {
    let production;
    try {
        ({ default: production } = await import("../database/db.js"));
        const { synchronizeAudit } = await import("./auditStore.service.js");
        return { ok: true, data: await synchronizeAudit(workerData.actor, { automatic: workerData.automatic }) };
    } catch (error) {
        return {
            ok: false,
            error: { message: error.message, code: error.code, status: error.status },
        };
    } finally {
        production?.close();
    }
};

parentPort.postMessage(await run());
