import db from "../database/db.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import { dispatchIdentity } from "../security/dispatchIdentity.js";
import { acceptDispatchReport, getDispatchReport } from "./dispatch.service.js";
export const diagnosticMessages = {
    SESSION_ACCOUNTING_BASELINE_REQUIRED: [
        "Falta la unidad contable de apertura",
        "La sesión es anterior a la captura LP 1F. No se convierte su juego usando la denominación actual. El expediente y las transferencias confirmadas se conservan.",
    ],
    SESSION_ACCOUNTING_UNIT_CHANGED: [
        "Cambio de unidad contable",
        "Los contadores requieren conciliación por tramo. No se liquida usando una única denominación.",
    ],
    HISTORICAL_ACCOUNTING_CASHOUT_MISMATCH: [
        "Retiro y medidores no coinciden",
        "La reconstrucción histórica no cuadra con el comprobante AFT. Se conserva el bloqueo sin modificar carteras.",
    ],
    HISTORICAL_ACCOUNTING_CREDIT_NOT_ZERO: [
        "Crédito físico pendiente de verificar",
        "Antes de liquidar, el gateway debe confirmar crédito cero y una lectura reciente de SAS 74.",
    ],
    HISTORICAL_ACCOUNTING_METERS_CHANGED: [
        "Cambios posteriores al retiro",
        "Los medidores actuales ya no coinciden con la reserva de cierre. No atribuir juegos adicionales a esta sesión.",
    ],
    HISTORICAL_ACCOUNTING_OTHER_SESSION_DETECTED: [
        "Hay actividad de otra sesión",
        "No es seguro usar la lectura contable actual para reconstruir esta sesión histórica.",
    ],
    HISTORICAL_ACCOUNTING_MULTIPLE_WALLETS: [
        "Atribución de carteras pendiente",
        "No se regularizan automáticamente sesiones históricas con fondos de distintas carteras.",
    ],
    HISTORICAL_ACCOUNTING_READING_STALE: [
        "Actualizar unidad contable",
        "La lectura LP 1F no es reciente. Vuelve a consultar la máquina y no alteres saldos.",
    ],
    CASHOUT_ACCOUNTING_PENDING: [
        "Retiro confirmado, devolución pendiente",
        "Existe un recibo de salida. Reanuda la recuperación para contabilizarlo sin volver a retirar.",
    ],
    CASHOUT_METERS_REVIEW: [
        "Retiro confirmado, medidores por verificar",
        "El recibo existe, pero faltan las fotografías anterior y posterior o no coinciden. No se abona sin conciliarlas.",
    ],
    CASHOUT_RESULT_UNKNOWN: [
        "Retiro con resultado incierto",
        "Se registró intención de salida. Recupera la operación original, nunca un segundo retiro.",
    ],
    CASHOUT_INTENT_MISSING: [
        "Retiro reservado, sin intención localizada",
        "El backend reservó un retiro, pero no existe intención en este almacén. No se autoriza repetirlo ni suponer un saldo cero.",
    ],
    PENDING_DISPATCH: [
        "Pendiente de despacho",
        "El backend todavía no ha concedido permiso para esta carga.",
    ],
    PREFLIGHT_IN_PROGRESS: [
        "Comprobaciones previas",
        "La Raspberry recibió el comando y aún no ha registrado un envío al motor.",
    ],
    NOT_SENT: [
        "Carga no enviada",
        "Existe un recibo durable de no envío. Se libera la reserva sin abonar ni descontar dinero.",
    ],
    CONFIRMATION_PENDING: [
        "Confirmación pendiente de contabilizar",
        "La Raspberry conserva evidencia AFT. Reanudar la recuperación aplica la operación original una sola vez.",
    ],
    AFT_RESULT_UNKNOWN: [
        "Resultado AFT incierto",
        "Hay una intención de envío. Se requiere consultar esa transferencia, nunca reenviarla.",
    ],
    INTENT_MISSING: [
        "Permiso concedido, sin intención localizada",
        "La Raspberry no conserva evidencia del despacho para este ID. La ausencia no demuestra que no llegó dinero. La recuperación intentará consultar la operación exacta.",
    ],
    GATEWAY_UNREACHABLE: [
        "Gateway no accesible",
        "Se conserva el estado financiero. Comprueba energía, servicio, red y dirección autorizada del gateway.",
    ],
    AUTHENTICATION_FAILED: [
        "Autenticación del gateway rechazada",
        "Comprueba las claves de ambos extremos y los relojes. No desactives las firmas.",
    ],
    STORAGE_CHANGED: [
        "Almacenamiento AFT distinto",
        "El almacén ya no coincide con el que obtuvo el permiso. Restaura la ubicación correcta; no uses un journal vacío para liberar fondos.",
    ],
    LOAD_ACCOUNTED: [
        "Carga contabilizada",
        "La carga ya tiene estado completado; esto no es una medida del crédito físico actual.",
    ],
    NO_LOADS: [
        "Sin cargas registradas",
        "No se ha encontrado una carga para esta sesión.",
    ],
    DIAGNOSIS_REQUIRED: [
        "Requiere diagnóstico",
        "Consulta el detalle. No se ha podido determinar el punto de interrupción con la evidencia disponible.",
    ],
};
export function describeDiagnostic(code) {
    const [title, action] =
        diagnosticMessages[code] || diagnosticMessages.DIAGNOSIS_REQUIRED;
    return {
        code,
        title,
        action,
    };
}
export function savedDiagnosis(sessionId) {
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            financial_session_diagnostics
        WHERE
            session_id = ?
        `,
        )
        .get(sessionId);
    if (row) {
        return {
            ...JSON.parse(row.diagnosis_json),
            checkedAt: row.checked_at,
        };
    } else {
        return null;
    }
}
function errorCode(error) {
    const code = String(error.code || error.message || "UNKNOWN_ERROR");
    if (/STORAGE_OR_IDENTITY_CHANGED/.test(code)) {
        return "STORAGE_CHANGED";
    }
    if (/AUTH|SIGNATURE|SECRET/.test(code)) {
        return "AUTHENTICATION_FAILED";
    }
    if (
        /fetch failed|TIMEOUT|ECONN|ENET|EHOST|AbortError|TimeoutError/i.test(
            code,
        )
    ) {
        return "GATEWAY_UNREACHABLE";
    }
    return "DIAGNOSIS_REQUIRED";
}
const inspecting = new Map();
export function diagnoseSession(id) {
    const sessionId = Number(id);
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0) {
        throw new Error("INVALID_SESSION_ID");
    }
    if (inspecting.has(sessionId)) {
        return inspecting.get(sessionId);
    }
    const task = inspectSession(sessionId).finally(() => {
        return inspecting.delete(sessionId);
    });
    inspecting.set(sessionId, task);
    return task;
}
async function inspectSession(sessionId) {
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
    if (!session) {
        throw new Error("SESSION_NOT_FOUND");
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
        ORDER BY
            id
        `,
        )
        .all(sessionId);
    const results = [];
    for (const load of loads) {
        const command = db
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
            .get(load.gateway_command_id);
        const row = {
            loadId: load.id,
            commandId: command?.id ?? null,
            requestedAmount: load.requested_amount,
            loadStatus: load.status,
            commandStatus: command?.status ?? null,
            gateway: null,
        };
        try {
            if (!command) {
                throw new Error("LOAD_COMMAND_NOT_FOUND");
            }
            const payload = JSON.parse(command.payload);
            row.transactionId = payload.sasTransactionId || `GW${command.id}`;
            if (load.status === "completed") {
                row.diagnosis = describeDiagnostic("LOAD_ACCOUNTED");
            } else {
                const identity = dispatchIdentity({
                    ...command,
                    payload: {
                        ...payload,
                        sasTransactionId: row.transactionId,
                        sessionCreatedAt:
                            payload.sessionCreatedAt || session.created_at,
                        backendInstanceId:
                            payload.backendInstanceId ||
                            db
                                .prepare(
                                    `
        SELECT
            value
        FROM
            security_metadata
        WHERE
            key = 'instance_id'
        `,
                                )
                                .get().value,
                    },
                });
                const reply = await callMachineGateway(
                    session.machine_id,
                    "/api/recovery/inspect",
                    {
                        identity,
                    },
                );
                if (reply?.data?.protocolVersion !== 3) {
                    throw new Error("GATEWAY_DIAGNOSTICS_VERSION_REQUIRED");
                }
                row.gateway = reply.data;
                const granted = getDispatchReport(command.id);
                if (
                    granted &&
                    reply.data.storage?.storeId !== granted.storeId
                ) {
                    throw new Error("DISPATCH_STORAGE_OR_IDENTITY_CHANGED");
                }
                const { receipt, intent } = reply.data;
                if (receipt && (receipt.phase === "not_sent" || granted)) {
                    // Un informe firmado no envía SAS. Un recibo negativo válido
                    // cierra exclusivamente trabajo probado como no enviado.
                    acceptDispatchReport(
                        command.id,
                        command.gateway_id,
                        receipt,
                    );
                    row.commandStatus = db
                        .prepare(
                            `
        SELECT
            status
        FROM
            gateway_commands
        WHERE
            id = ?
        `,
                        )
                        .get(command.id).status;
                    row.loadStatus = db
                        .prepare(
                            `
        SELECT
            status
        FROM
            machine_fund_loads
        WHERE
            id = ?
        `,
                        )
                        .get(load.id).status;
                }
                const code =
                    receipt?.phase === "not_sent"
                        ? "NOT_SENT"
                        : intent?.result
                          ? "CONFIRMATION_PENDING"
                          : intent || receipt?.phase === "dispatching"
                            ? "AFT_RESULT_UNKNOWN"
                            : receipt &&
                                ["received", "authorized"].includes(
                                    receipt.phase,
                                )
                              ? "PREFLIGHT_IN_PROGRESS"
                              : command.status === "pending"
                                ? "PENDING_DISPATCH"
                                : "INTENT_MISSING";
                row.diagnosis = describeDiagnostic(code);
            }
        } catch (error) {
            row.error = String(error.code || error.message);
            row.diagnosis = describeDiagnostic(errorCode(error));
        }
        results.push(row);
    }
    let cashout = null;
    if (session.cashout_transaction_id && session.status !== "completed") {
        cashout = {
            transactionId: session.cashout_transaction_id,
            gateway: null,
        };
        try {
            const context = {
                machineId: session.machine_id,
                sessionId: session.id,
                clientId: session.client_id,
                sessionCreatedAt: session.created_at,
                backendInstanceId: db
                    .prepare(
                        `
        SELECT
            value
        FROM
            security_metadata
        WHERE
            key = 'instance_id'
        `,
                    )
                    .get().value,
            };
            const reply = await callMachineGateway(
                session.machine_id,
                "/api/recovery/inspect-cashout",
                {
                    transactionId: session.cashout_transaction_id,
                    context,
                },
            );
            if (reply?.data?.protocolVersion !== 3) {
                throw new Error("GATEWAY_DIAGNOSTICS_VERSION_REQUIRED");
            }
            cashout.gateway = reply.data;
            const intent = reply.data.intent;
            let code = intent
                ? "CASHOUT_RESULT_UNKNOWN"
                : "CASHOUT_INTENT_MISSING";
            if (intent?.result) {
                const before = intent.result.metersBefore,
                    after = intent.result.metersAfter;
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
                const expected = snapshot
                    ? JSON.parse(snapshot.meters_json)
                    : null;
                const keys = ["coinIn", "coinOut", "gamesPlayed"];
                const consistent =
                    before &&
                    after &&
                    expected &&
                    keys.every((key) => {
                        return (
                            Number.isSafeInteger(before[key]) &&
                            before[key] >= 0 &&
                            before[key] === after[key] &&
                            before[key] === expected[key]
                        );
                    });
                code = consistent
                    ? "CASHOUT_ACCOUNTING_PENDING"
                    : "CASHOUT_METERS_REVIEW";
            }
            cashout.diagnosis = describeDiagnostic(code);
        } catch (error) {
            cashout.error = String(error.code || error.message);
            cashout.diagnosis = describeDiagnostic(errorCode(error));
        }
    }
    const priority = [
        "STORAGE_CHANGED",
        "AUTHENTICATION_FAILED",
        "CASHOUT_METERS_REVIEW",
        "CASHOUT_INTENT_MISSING",
        "CASHOUT_RESULT_UNKNOWN",
        "CASHOUT_ACCOUNTING_PENDING",
        "INTENT_MISSING",
        "AFT_RESULT_UNKNOWN",
        "GATEWAY_UNREACHABLE",
        "DIAGNOSIS_REQUIRED",
        "CONFIRMATION_PENDING",
        "PREFLIGHT_IN_PROGRESS",
        "PENDING_DISPATCH",
        "NOT_SENT",
        "LOAD_ACCOUNTED",
    ];
    const first = [...results, ...(cashout ? [cashout] : [])].sort((a, b) => {
        return (
            priority.indexOf(a.diagnosis.code) -
            priority.indexOf(b.diagnosis.code)
        );
    })[0];
    const savedReceipt = session.cashout_transaction_id && db.prepare(`SELECT 1 FROM sas_cashout_dispatch_audit
        WHERE transaction_id=? AND machine_session_id=? AND machine_id=? AND state='sas_response_received'`)
        .get(session.cashout_transaction_id, session.id, session.machine_id);
    if (cashout && savedReceipt) cashout.diagnosis = describeDiagnostic("CASHOUT_ACCOUNTING_PENDING");
    const diagnosis = {
        ...describeDiagnostic(cashout && savedReceipt ? "CASHOUT_ACCOUNTING_PENDING" : first?.diagnosis.code || "NO_LOADS"),
        sessionId,
        loads: results,
        cashout,
        physicalCreditVerified: false,
        physicalCreditAmount: null,
        message:
            "Los medidores acumulados y PAID no son el saldo físico actual.",
    };
    const checkedAt = new Date().toISOString();
    db.prepare(
        `
        INSERT INTO
            financial_session_diagnostics
        VALUES
            (?, ?, ?, ?)
        ON CONFLICT (session_id) DO UPDATE
        SET
            session_created_at = excluded.session_created_at,
            diagnosis_json = excluded.diagnosis_json,
            checked_at = excluded.checked_at
        `,
    ).run(sessionId, session.created_at, JSON.stringify(diagnosis), checkedAt);
    return {
        ...diagnosis,
        checkedAt,
    };
}
let timer = null;
let scanRunning = false;
export async function scanStalledSessions() {
    if (scanRunning) {
        return {
            skipped: true,
        };
    }
    scanRunning = true;
    try {
        const threshold = new Date(Date.now() - 30000).toISOString();
        const sessions = db
            .prepare(
                `
        SELECT DISTINCT
            s.id
        FROM
            machine_sessions s
            LEFT JOIN financial_session_diagnostics d ON d.session_id = s.id
        WHERE
            s.status = 'active'
            AND (
                d.checked_at IS NULL
                OR d.checked_at < ?
            )
            AND (
                EXISTS (
                    SELECT
                        1
                    FROM
                        machine_fund_loads l
                    WHERE
                        l.machine_session_id = s.id
                        AND l.status IN ('pending', 'processing')
                )
                OR EXISTS (
                    SELECT
                        1
                    FROM
                        financial_recoveries r
                    WHERE
                        r.session_id = s.id
                        AND r.status <> 'completed'
                )
                OR s.cashout_transaction_id IS NOT NULL
            )
        ORDER BY
            COALESCE(d.checked_at, '')
        LIMIT
            20
        `,
            )
            .all(threshold);
        // Cuatro consultas simultáneas, no 350 operaciones financieras a la vez.
        for (let offset = 0; offset < sessions.length; offset += 4) {
            await Promise.all(
                sessions.slice(offset, offset + 4).map(async (session) => {
                    try {
                        await diagnoseSession(session.id);
                    } catch (error) {
                        console.error(
                            "[DIAGNOSTICO]",
                            session.id,
                            error.message,
                        );
                    }
                }),
            );
        }
        return {
            inspected: sessions.length,
        };
    } finally {
        scanRunning = false;
    }
}
export function startRecoveryDiagnostics() {
    if (timer) {
        return;
    }
    timer = setInterval(() => {
        void scanStalledSessions();
    }, 15000);
    timer.unref();
    void scanStalledSessions();
}
export function stopRecoveryDiagnostics() {
    if (timer) {
        clearInterval(timer);
    }
    timer = null;
}
