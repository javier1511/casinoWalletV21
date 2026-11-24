import { Worker } from "node:worker_threads";
import Database from "better-sqlite3";
import { databasePath } from "../config/databasePath.js";
import { auditError } from "./auditSnapshot.js";

let runningWorker;

export async function runAuditSync(actor, { automatic = false } = {}) {
    if (runningWorker) {
        throw auditError(409, "AUDIT_SYNC_IN_PROGRESS", "Ya se está sincronizando la copia de auditoría.");
    }
    const worker = new Worker(new URL("./auditSync.worker.js", import.meta.url), {
        workerData: { actor: { id: actor?.id, username: actor?.username }, automatic },
        execArgv: [],
    });
    runningWorker = worker;
    return new Promise((resolve, reject) => {
        let result;
        let failure;
        worker.once("message", (message) => { result = message; });
        worker.once("error", (error) => { failure = error; });
        worker.once("exit", (exitCode) => {
            runningWorker = undefined;
            if (failure) {
                reject(failure);
            } else if (exitCode !== 0 || !result) {
                reject(auditError(503, "AUDIT_SYNC_INTERRUPTED", "La sincronización se interrumpió. Puedes reintentarla."));
            } else if (result.ok) {
                resolve(result.data);
            } else {
                const { message, code, status } = result.error;
                reject(auditError(status ?? 500, code, message));
            }
        });
    });
}

export function startAutomaticAuditSync(intervalMs = 5000) {
    let observer;
    let observedVersion;
    let timer;
    let pending;
    let lastError;
    let stopped = false;

    async function synchronizeChanges() {
        if (runningWorker) return;
        try {
            observer ??= new Database(databasePath, { readonly: true, fileMustExist: true });
            const currentVersion = observer.pragma("data_version", { simple: true });
            if (currentVersion !== observedVersion) {
                await runAuditSync(null, { automatic: true });
                // Una escritura posterior sigue pendiente aunque ocurra durante la copia.
                observedVersion = currentVersion;
            }
            lastError = undefined;
        } catch (error) {
            const code = error.code ?? "AUDIT_AUTO_SYNC_FAILED";
            if (code !== lastError) console.error("[Audit] No se pudo actualizar B:", code);
            lastError = code;
        }
    }

    function schedule() {
        if (stopped) return;
        timer = setTimeout(() => {
            pending = synchronizeChanges().finally(schedule);
        }, intervalMs);
        timer.unref();
    }

    schedule();
    return async () => {
        stopped = true;
        clearTimeout(timer);
        await pending;
        observer?.close();
        observer = undefined;
    };
}
