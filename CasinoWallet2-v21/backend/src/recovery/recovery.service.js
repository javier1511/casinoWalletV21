import { incidentLabel } from "./incidents-report.service.js";
import { latestTelemetry } from "../operations/telemetry.service.js";
import { savedDiagnosis, diagnoseSession } from "./diagnostics.service.js";
import {
    cancelledWithoutDispatch,
    closeSessionWithoutDispatch,
} from "./dispatch.service.js";
import { randomUUID, randomBytes } from "node:crypto";
import db from "../database/db.js";
import machineSessionsService from "../gateway/machineSessions.service.js";
import gatewayCommandsService from "../gateway/gatewayCommands.service.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import { moneyToCents, parseAftEvidence } from "../security/aftEvidence.js";
import { withRecovery, assertNoUnsettledMachineHistory } from "./context.js";
const nowIso = () => {
    return new Date().toISOString();
};
const instanceId = () => {
    return db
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
        .get().value;
};
function event(id, type, detail) {
    db.prepare(
        `
        INSERT INTO
            financial_recovery_events (recovery_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
    ).run(id, type, JSON.stringify(detail), nowIso());
}
function requireId(id) {
    const value = Number(id);
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new Error("INVALID_SESSION_ID");
    }
    return value;
}
function inspectSession(session) {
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
        .all(session.id);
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
        .get(session.id);
    const machine = db
        .prepare(
            `
        SELECT
            m.*,
            g.connection_status,
            g.last_seen_at,
            g.device_id
        FROM
            machines m
            LEFT JOIN gateways g ON g.id = m.gateway_id
        WHERE
            m.id = ?
        `,
        )
        .get(session.machine_id);
    const reasons = [];
    const uncertain = loads.filter((load) => {
        return ["pending", "processing"].includes(load.status);
    });
    if (uncertain.length) {
        reasons.push("CARGAS_PENDIENTES_DE_CONFIRMAR");
    }
    if (
        loads.some((load) => {
            return load.status === "failed" && load.gateway_command_id;
        })
    ) {
        reasons.push("CARGA_FALLIDA_REQUIERE_EVIDENCIA");
    }
    const stale =
        !machine?.last_seen_at ||
        Date.now() - Date.parse(machine.last_seen_at) > 90000;
    if (
        machine?.connection_status !== "online" ||
        !machine?.sas_online ||
        stale
    ) {
        reasons.push("GATEWAY_O_SAS_SIN_COMUNICACION_RECIENTE");
    }
    if (session.cashout_transaction_id && session.status !== "completed") {
        reasons.push("RETIRO_RESERVADO_SIN_LIQUIDAR");
    }
    if (
        session.status !== "active" &&
        session.status !== "completed" &&
        loads.some((load) => {
            return load.status === "completed";
        })
    ) {
        reasons.push("SESION_CANCELADA_CON_FONDOS_REGISTRADOS");
    }
    if (
        db
            .prepare(
                `
        SELECT
            1
        FROM
            machine_resolution_holds
        WHERE
            session_id = ?
            AND status = 'held'
        `,
            )
            .get(session.id)
    ) {
        reasons.push("MAQUINA_RETENIDA_POR_RESOLUCION");
    }
    if (job && job.status !== "completed") {
        reasons.push(
            job.status === "needs_review"
                ? "REVISION_NECESARIA"
                : "RECUPERACION_PENDIENTE",
        );
    }
    const loadedCents = loads
        .filter((load) => {
            return load.status === "completed";
        })
        .reduce((total, load) => {
            return total + moneyToCents(load.requested_amount);
        }, 0);
    const pendingCents = uncertain.reduce((total, load) => {
        return total + moneyToCents(load.requested_amount);
    }, 0);
    const credit = latestTelemetry(session.machine_id)?.credit;
    const creditAge = Date.now() - Date.parse(credit?.updatedAt);
    const verifiedCredit =
        !stale &&
        machine?.sas_online &&
        credit?.verified &&
        Number.isFinite(creditAge) &&
        creditAge >= 0 &&
        creditAge < 60000;
    const resolution = db
        .prepare(
            `
        SELECT
            id,
            status,
            mode,
            last_error
        FROM
            session_resolutions
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
        )
        .get(session.id, session.created_at);
    const hold = db
        .prepare(
            `
        SELECT
            status
        FROM
            machine_resolution_holds
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    return {
        session_id: session.id,
        had_incident: session.had_incident,
        reconciliation_status: session.reconciliation_status,
        incident_history: incidentLabel(session),
        resolution,
        operational_hold: hold?.status || null,
        machine_id: session.machine_id,
        machine_code: machine?.machine_code ?? null,
        client_id: session.client_id,
        business_date: session.business_date,
        status: session.status,
        loaded_amount: loadedCents / 100,
        pending_amount: pendingCents / 100,
        physical_amount: verifiedCredit ? credit.totalCents / 100 : null,
        // No se confunde lo solicitado con el crédito físico actual.
        gateway_online: !stale && machine?.connection_status === "online",
        sas_online: !!machine?.sas_online,
        reasons,
        can_request: session.status === "active",
        recovery: job || null,
        credit_review: db.prepare(`SELECT event_type, detail_json FROM machine_session_events
            WHERE session_id = ? AND event_type IN ('session_credit_review', 'previous_credit_held')
            ORDER BY id DESC LIMIT 1`).get(session.id) || null,
        diagnostic: savedDiagnosis(session.id),
        latest_error:
            job?.last_error ||
            loads.find((load) => {
                return load.error_message;
            })?.error_message ||
            null,
    };
}
export function listRecoveries(filters = {}) {
    const conditions = [],
        values = [];
    for (const [key, column] of [
        ["sessionId", "id"],
        ["machineId", "machine_id"],
        ["clientId", "client_id"],
    ]) {
        if (filters[key]) {
            conditions.push(`${column}=?`);
            values.push(requireId(filters[key]));
        }
    }
    if (filters.businessDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.businessDate)) {
            throw new Error("BUSINESS_DATE_INVALID");
        }
        conditions.push("business_date=?");
        values.push(filters.businessDate);
    }
    // Filtrar antes del LIMIT: una sesión antigua atascada no debe desaparecer
    // cuando se crean cientos de sesiones ya completadas después de ella.
    if (filters.all !== "1") {
        conditions.push(`(status='active'
      OR EXISTS (SELECT 1 FROM machine_resolution_holds h WHERE h.session_id=machine_sessions.id AND h.status='held')
      OR last_incident_code='PREVIOUS_MACHINE_CREDIT_HELD'
      OR EXISTS (SELECT 1 FROM financial_recoveries r WHERE r.session_id=machine_sessions.id AND r.status<>'completed')
      OR (status<>'completed' AND cashout_transaction_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM machine_fund_loads l WHERE l.machine_session_id=machine_sessions.id
        AND (l.status IN ('pending','processing') OR (l.status='failed' AND l.gateway_command_id IS NOT NULL)))
      OR (status='cancelled' AND EXISTS (SELECT 1 FROM machine_fund_loads l
        WHERE l.machine_session_id=machine_sessions.id AND l.status='completed')))`);
    }
    const limit = Math.min(500, Math.max(1, Number(filters.limit) || 500));
    const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
    const total = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            machine_sessions ${where}
        `,
        )
        .get(...values).total;
    const sessions = db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_sessions ${where}
        ORDER BY
            id DESC
        LIMIT
            ?
        `,
        )
        .all(...values, limit);
    return {
        total,
        limit,
        truncated: total > sessions.length,
        rows: sessions.map(inspectSession),
        physical_balance_verified: false,
    };
}
export function recoveryDetail(sessionId) {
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
        .get(requireId(sessionId));
    if (!session) {
        throw new Error("SESSION_NOT_FOUND");
    }
    const recovery = db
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
        .get(session.id);
    return {
        ...inspectSession(session),
        session,
        loads: db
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
            .all(session.id),
        ledger: db
            .prepare(
                `
        SELECT
            *
        FROM
            wallet_transactions
        WHERE
            machine_session_id = ?
        ORDER BY
            id
        `,
            )
            .all(session.id),
        activity: db
            .prepare(
                `
        SELECT
            *
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
        ORDER BY
            id
        `,
            )
            .all(session.id),
        events: recovery
            ? db
                  .prepare(
                      `
        SELECT
            *
        FROM
            financial_recovery_events
        WHERE
            recovery_id = ?
        ORDER BY
            id
        `,
                  )
                  .all(recovery.id)
            : [],
    };
}
export function requestRecovery(sessionId, userId, reason) {
    if (
        typeof reason !== "string" ||
        reason.trim().length < 8 ||
        reason.length > 500
    ) {
        throw new Error("RECOVERY_REASON_REQUIRED");
    }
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
                .get(requireId(sessionId));
            if (!session) {
                throw new Error("SESSION_NOT_FOUND");
            }
            const old = db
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
                .get(session.id);
            if (old) {
                return old;
            }
            const id = randomUUID(),
                now = nowIso();
            db.prepare(
                `
        INSERT INTO
            financial_recoveries (
                id,
                session_id,
                session_created_at,
                machine_id,
                client_id,
                business_date,
                status,
                requested_by,
                reason,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
            ).run(
                id,
                session.id,
                session.created_at,
                session.machine_id,
                session.client_id,
                session.business_date,
                session.status === "active" ? "queued" : "needs_review",
                userId,
                reason.trim(),
                now,
                now,
            );
            event(id, "requested", {
                userId,
                sessionId: session.id,
            });
            return db
                .prepare(
                    `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            id = ?
        `,
                )
                .get(id);
        })
        .immediate();
}
async function reconcileLoads(job, session) {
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
        .all(session.id);
    for (const load of loads) {
        if (cancelledWithoutDispatch(load)) {
            continue;
        }
        if (load.status === "cancelled" && !load.gateway_command_id) {
            continue;
        }
        if (!["pending", "processing", "completed"].includes(load.status)) {
            throw new Error("LOAD_STATUS_REQUIRES_MANUAL_REVIEW");
        }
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
        if (
            !command ||
            command.gateway_id !== load.gateway_id ||
            load.client_id !== session.client_id ||
            load.machine_id !== session.machine_id
        ) {
            throw new Error("LOAD_COMMAND_IDENTITY_CONFLICT");
        }
        const payload = JSON.parse(command.payload || "null");
        if (
            payload?.fundLoadId !== load.id ||
            payload?.machineSessionId !== session.id ||
            payload?.clientId !== session.client_id
        ) {
            throw new Error("LOAD_PAYLOAD_IDENTITY_CONFLICT");
        }
        if (load.status === "completed") {
            const rows = db
                .prepare(
                    `
        SELECT
            *
        FROM
            wallet_transactions
        WHERE
            (reference = ? OR reference GLOB ?)
        `,
                )
                .all(`FUND_LOAD:${load.id}`, `FUND_LOAD:${load.id}:*`);
            if (
                command.status !== "completed" ||
                rows.reduce(
                    (total, row) => total + moneyToCents(row.amount),
                    0,
                ) +
                    moneyToCents(load.promotion_locked_amount || 0) !==
                    moneyToCents(load.requested_amount)
            ) {
                throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
            }
            const sources = [
                "balance",
                "promotion",
                "courtesy",
                "promotion_withdrawable",
            ].filter((source) => Number(load[`${source}_amount`]) > 0);
            if (rows.length !== sources.length)
                throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
            for (const source of sources) {
                const matching = rows.filter(
                    (row) => row.wallet_type === source,
                );
                const row = matching[0];
                if (
                    matching.length !== 1 ||
                    row.status !== "completed" ||
                    row.client_id !== session.client_id ||
                    row.machine_id !== session.machine_id ||
                    row.machine_session_id !== session.id ||
                    row.transaction_type !== `load_${source}_to_machine` ||
                    moneyToCents(row.amount) !==
                        moneyToCents(load[`${source}_amount`])
                ) {
                    throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
                }
            }
            if (Number(load.promotion_locked_amount) > 0) {
                const held = db
                    .prepare(
                        `
                    SELECT
                        state,
                        session_id,
                        client_promotion_id,
                        amount_cents
                    FROM
                        promotion_locked_loads
                    WHERE
                        fund_load_id = ?
                `,
                    )
                    .get(load.id);
                if (
                    !held ||
                    held.state !== "loaded" ||
                    held.session_id !== session.id ||
                    held.client_promotion_id !== session.client_promotion_id ||
                    held.amount_cents !==
                        moneyToCents(load.promotion_locked_amount)
                ) {
                    throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
                }
            }
            continue;
        }
        const created = Date.parse(command.created_at);
        if (!Number.isFinite(created)) {
            throw new Error("COMMAND_TIMESTAMP_INVALID");
        }
        const expected = {
            transactionId: payload.sasTransactionId || `GW${command.id}`,
            direction: "to_machine",
            amountCents: moneyToCents(load.requested_amount),
        };
        const result = await callMachineGateway(
            session.machine_id,
            "/api/recovery/confirm",
            {
                allowEvidenceRecovery: Boolean(
                    payload.sasTransactionId &&
                    /^L[0-9A-F]{18}$/.test(payload.sasTransactionId),
                ),
                ...expected,
                notBefore: created - 1000,
                notAfter: created + 119000,
                context: {
                    commandId: command.id,
                    machineId: session.machine_id,
                    sessionId: session.id,
                    clientId: session.client_id,
                    sessionCreatedAt: session.created_at,
                    backendInstanceId:
                        payload.backendInstanceId || instanceId(),
                },
            },
        );
        const proof = parseAftEvidence(result?.data?.rawResponseHex, expected);
        if (job) {
            event(job.id, "load_evidence_received", {
                loadId: load.id,
                commandId: command.id,
                proof,
            });
        }
        // La contabilidad original, con su transacción y carteras, es quien aplica el débito.
        gatewayCommandsService.completeCommand(command.id, command.gateway_id, {
            result: proof,
        });
        if (job) {
            event(job.id, "load_accounted", {
                loadId: load.id,
            });
        }
    }
}
/*
 * Una segunda lectura RFID debe intentar conciliar las cargas originales
 * sin reenviar AFT. Esta ruta solo aplica la contabilidad cuando la Raspberry
 * devuelve un comprobante auténtico de la transferencia exacta.
 * Si no hay prueba, la sesión permanece abierta y sus fondos intactos.
 * La contabilización conserva los eventos auditables de gateway_commands.
 */
const rfidReconciliations = new Map();
export async function reconcilePendingLoadsForRfid(sessionId) {
    const id = requireId(sessionId);
    if (rfidReconciliations.has(id)) {
        return rfidReconciliations.get(id);
    }
    const task = (async () => {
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
            .get(id);
        if (!session || session.status !== "active") {
            throw new Error("ACTIVE_SESSION_REQUIRED");
        }
        const job = db
            .prepare(
                `
        SELECT
            status
        FROM
            financial_recoveries
        WHERE
            session_id = ?
        `,
            )
            .get(id);
        if (job && job.status !== "completed") {
            throw new Error("SESSION_RECOVERY_IN_PROGRESS");
        }
        if (
            !db
                .prepare(
                    `
        SELECT
            1
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status IN ('pending', 'processing')
        `,
                )
                .get(id)
        ) {
            return {
                reconciled: true,
                sessionId: id,
            };
        }
        await reconcileLoads(null, session);
        return {
            reconciled: true,
            sessionId: id,
        };
    })();
    rfidReconciliations.set(id, task);
    try {
        return await task;
    } finally {
        if (rfidReconciliations.get(id) === task) {
            rfidReconciliations.delete(id);
        }
    }
}
export async function executeRecovery(id, { loadsOnly = false } = {}) {
    if (typeof loadsOnly !== "boolean") {
        throw new Error("RECOVERY_MODE_INVALID");
    }
    const token = randomBytes(24).toString("hex");
    let job;
    db.transaction(() => {
        job = db
            .prepare(
                `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (!job) {
            throw new Error("RECOVERY_NOT_FOUND");
        }
        if (job.status === "completed") {
            return;
        }
        if (job.status === "running" && job.lease_until > Date.now()) {
            throw new Error("RECOVERY_ALREADY_RUNNING");
        }
        const now = nowIso();
        db.prepare(
            `
        UPDATE financial_recoveries
        SET
            status = 'running',
            lease_token = ?,
            lease_until = ?,
            attempts = attempts + 1,
            updated_at = ?
        WHERE
            id = ?
        `,
        ).run(token, Date.now() + 90000, now, id);
        event(id, "attempt_started", {
            attempt: job.attempts + 1,
        });
    }).immediate();
    if (job.status === "completed") {
        return job;
    }
    const renew = setInterval(() => {
        return db
            .prepare(
                `
        UPDATE financial_recoveries
        SET
            lease_until = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
            )
            .run(Date.now() + 90000, id, token);
    }, 10000);
    renew.unref();
    try {
        await withRecovery(id, async () => {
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
                .get(job.session_id);
            if (
                !session ||
                session.created_at !== job.session_created_at ||
                session.client_id !== job.client_id ||
                session.machine_id !== job.machine_id
            ) {
                throw new Error("RECOVERY_SESSION_IDENTITY_CONFLICT");
            }
            if (session.status === "completed") {
                // Solo un cierre observado tras iniciar este trabajo es reanudable automáticamente.
                const closed = db
                    .prepare(
                        `
        SELECT
            1
        FROM
            financial_recovery_events
        WHERE
            recovery_id = ?
            AND event_type = 'closing_started'
        `,
                    )
                    .get(id);
                if (!closed) {
                    throw new Error(
                        "SESSION_PREVIOUSLY_COMPLETED_REQUIRES_REVIEW",
                    );
                }
            } else {
                if (session.status !== "active") {
                    throw new Error("SESSION_CANCELLED_REQUIRES_MANUAL_REVIEW");
                }
                assertNoUnsettledMachineHistory(session.machine_id, session.id);
                const protocol3 = db
                    .prepare(
                        `
        SELECT
            1
        FROM
            machine_fund_loads l
            JOIN gateway_commands c ON c.id = l.gateway_command_id
        WHERE
            l.machine_session_id = ?
            AND json_extract(c.payload, '$.dispatchProtocol') = 3
        LIMIT
            1
        `,
                    )
                    .get(session.id);
                if (protocol3) {
                    await diagnoseSession(session.id);
                }
                const refreshed = db
                    .prepare(
                        `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            id = ?
        `,
                    )
                    .get(id);
                if (refreshed.status === "completed") {
                    return;
                }
                await reconcileLoads(job, session);
                if (loadsOnly) {
                    // La conciliación exclusiva termina aquí: nunca llama a closeSession,
                    // cashout_all ni modifica la etapa de cierre de la sesión.
                    db.transaction(() => {
                        const changes = db
                            .prepare(
                                `
        UPDATE financial_recoveries
        SET
            status = 'needs_review',
            last_error = 'AWAITING_EXPLICIT_CLOSE_AUTHORIZATION',
            lease_token = NULL,
            lease_until = NULL,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
                            )
                            .run(nowIso(), id, token).changes;
                        if (changes !== 1) {
                            throw new Error("RECOVERY_LEASE_LOST");
                        }
                        event(id, "loads_reconciled_without_close", {
                            sessionId: session.id,
                        });
                    }).immediate();
                    return;
                }
                if (closeSessionWithoutDispatch(session.id)) {
                    return;
                }
                event(id, "closing_started", {
                    sessionId: session.id,
                });
                const result = await machineSessionsService.closeSession(
                    session.id,
                );
                event(id, "session_settled", {
                    sessionId: session.id,
                });
            }
            const final = recoveryDetail(session.id);
            if (
                final.session.status !== "completed" ||
                final.session.cashout_amount == null
            ) {
                throw new Error("RECOVERY_NOT_SETTLED");
            }
            const result = {
                sessionId: session.id,
                amountRemoved: final.session.cashout_amount,
                businessDate: session.business_date,
                cashoutTransactionId: final.session.cashout_transaction_id,
                wallet: db
                    .prepare(
                        `
        SELECT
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
                    .get(session.client_id),
                message:
                    "Retiro confirmado y sesión liquidada en sus carteras originales",
            };
            db.transaction(() => {
                const changes = db
                    .prepare(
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
            AND lease_token = ?
        `,
                    )
                    .run(JSON.stringify(result), nowIso(), id, token).changes;
                if (changes !== 1) {
                    throw new Error("RECOVERY_LEASE_LOST");
                }
                event(id, "completed", result);
            }).immediate();
        });
    } catch (error) {
        const code = String(error.code || error.message || "RECOVERY_FAILED");
        console.warn("[RECOVERY BLOCKED]", {
            recoveryId: id,
            code,
            detail: error.message,
        });
        const waiting =
            /fetch failed|TIMEOUT|ECONN|ENET|EHOST|OFFLINE|AbortError|TimeoutError/i.test(
                code,
            );
        db.transaction(() => {
            db.prepare(
                `
        UPDATE financial_recoveries
        SET
            status = ?,
            last_error = ?,
            lease_token = NULL,
            lease_until = NULL,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
            ).run(
                waiting ? "waiting_gateway" : "needs_review",
                code,
                nowIso(),
                id,
                token,
            );
            event(id, "attempt_blocked", {
                code,
                detail: error.message,
            });
        }).immediate();
    } finally {
        clearInterval(renew);
    }
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            id = ?
        `,
        )
        .get(id);
}
export function createBatch(sessionIds, userId, reason) {
    if (
        !Array.isArray(sessionIds) ||
        !sessionIds.length ||
        sessionIds.length > 350
    ) {
        throw new Error("RECOVERY_BATCH_LIMIT_350");
    }
    return db
        .transaction(() => {
            const id = randomUUID();
            db.prepare(
                `
        INSERT INTO
            financial_recovery_batches
        VALUES
            (?, ?, ?, ?)
        `,
            ).run(id, userId, reason, nowIso());
            for (const sessionId of new Set(sessionIds.map(requireId))) {
                const job = requestRecovery(sessionId, userId, reason);
                db.prepare(
                    `
        INSERT INTO
            financial_recovery_batch_items
        VALUES
            (?, ?)
        `,
                ).run(id, job.id);
            }
            return batchDetail(id);
        })
        .immediate();
}
export function batchDetail(id) {
    const batch = db
        .prepare(
            `
        SELECT
            *
        FROM
            financial_recovery_batches
        WHERE
            id = ?
        `,
        )
        .get(id);
    if (!batch) {
        throw new Error("BATCH_NOT_FOUND");
    }
    const items = db
        .prepare(
            `
        SELECT
            r.*
        FROM
            financial_recoveries r
            JOIN financial_recovery_batch_items i ON i.recovery_id = r.id
        WHERE
            i.batch_id = ?
        `,
        )
        .all(id);
    return {
        ...batch,
        items,
        completed: items.filter((i) => {
            return i.status === "completed";
        }).length,
        total: items.length,
    };
}
export async function executeBatch(id) {
    // Una sesión por vez: un fallo no interrumpe a las demás; no se mezclan carteras.
    const batch = batchDetail(id);
    for (const job of batch.items) {
        if (job.status !== "completed") {
            try {
                await executeRecovery(job.id);
            } catch (error) {
                if (error.message !== "RECOVERY_ALREADY_RUNNING") {
                    throw error;
                }
            }
        }
    }
    return batchDetail(id);
}
