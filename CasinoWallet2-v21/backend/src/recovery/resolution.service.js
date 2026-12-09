import { randomUUID, createHash } from "node:crypto";
import db from "../database/db.js";
import { hasRole, ROLES } from "../config/roles.js";
import walletTransactionsRepository from "../gateway/walletTransactions.repository.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import { withRecovery } from "./context.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const CASE = "LEGACY_UNCERTAIN_ZERO_CREDIT";
const CASE_LABEL = "Cerrar excepción sin mover dinero";
const COMPENSATION_CASE = "ADMINISTRATIVE_COMPENSATION_UNPROVEN_LOAD";
const COMPENSATION_CONCEPT =
    "Compensación extraordinaria por carga AFT no conciliada";
const isCompensation = (resolution) => {
    return resolution.case_code === COMPENSATION_CASE;
};
const toCents = (amount) => {
    const cents = Math.round(Number(amount) * 100);
    if (
        !Number.isSafeInteger(cents) ||
        cents <= 0 ||
        Math.abs(Number(amount) * 100 - cents) > 0.00001
    ) {
        throw new Error("COMPENSATION_AMOUNT_INVALID");
    }
    return cents;
};
function assertCompensationAllowed(t) {
    if (process.env.EXCEPTIONAL_COMPENSATION_ENABLED !== "1") {
        throw new Error("COMPENSATION_POLICY_DISABLED");
    }
    const amountCents = toCents(t.load.requested_amount);
    const max = Number(process.env.EXCEPTIONAL_COMPENSATION_MAX_MXN || "500");
    if (
        !Number.isFinite(max) ||
        max <= 0 ||
        amountCents > Math.round(max * 100)
    ) {
        throw new Error("COMPENSATION_AMOUNT_EXCEEDS_LIMIT");
    }
    // No convertir promociones ni cortesías en saldo retirables.
    if (
        toCents(t.load.balance_amount) !== amountCents ||
        [
            "promotion_amount",
            "promotion_withdrawable_amount",
            "courtesy_amount",
        ].some((k) => {
            return Number(t.load[k] || 0) !== 0;
        })
    ) {
        throw new Error("COMPENSATION_BALANCE_ONLY");
    }
    if (
        db
            .prepare(
                `
        SELECT
            1
        FROM
            exceptional_compensations
        WHERE
            session_id = ?
        `,
            )
            .get(t.session.id)
    ) {
        throw new Error("COMPENSATION_ALREADY_REGISTERED");
    }
    return amountCents;
}
const fingerprint = (value) => {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
};
const now = () => {
    return new Date().toISOString();
};
function checkAdmin(userId) {
    const user = db.prepare(`
        SELECT
            role
        FROM
            users
        WHERE
            id = ?
    `).get(userId);
    if (!hasRole(user?.role, [ROLES.ADMIN])) {
        throw new Error("ADMIN_REQUIRED");
    }
}
function event(id, userId, type, detail) {
    db.prepare(
        `
        INSERT INTO
            exceptional_resolution_events (resolution_id, actor_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?, ?)
        `,
    ).run(id, userId, type, JSON.stringify(detail), now());
}
function attest(input) {
    if (
        input?.creditZeroVerified !== true ||
        input?.noInterveningPlayOrWithdrawal !== true ||
        input?.acceptUncertainOutcome !== true
    ) {
        throw new Error("PHYSICAL_ATTESTATIONS_REQUIRED");
    }
    return {
        creditZeroVerified: true,
        noInterveningPlayOrWithdrawal: true,
        acceptUncertainOutcome: true,
        source: "administrator_observation_not_sas_proof",
        observedAt: now(),
    };
}
function target(sessionId, executing = false) {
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
        .get(Number(sessionId));
    if (
        !session ||
        session.status !== "active" ||
        session.cashout_transaction_id ||
        session.cashout_amount != null
    ) {
        throw new Error("ACTIVE_UNSETTLED_SESSION_REQUIRED");
    }
    if (
        [
            "balance_used",
            "promotion_used",
            "promotion_withdrawable_used",
            "courtesy_used",
            "promotion_locked_used",
        ].some((k) => {
            return Number(session[k]) !== 0;
        })
    ) {
        throw new Error("SESSION_ALREADY_HAS_ACCOUNTED_FUNDS");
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
        `,
            )
            .get(session.id) ||
        db
            .prepare(
                `
        SELECT
            1
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
        `,
            )
            .get(session.id)
    ) {
        throw new Error("SESSION_HAS_LEDGER_ACTIVITY");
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
        .all(session.id);
    if (
        loads.length !== 1 ||
        !["pending", "processing"].includes(loads[0].status)
    ) {
        throw new Error("SINGLE_UNCERTAIN_LOAD_REQUIRED");
    }
    const load = loads[0];
    // La excepción antigua cancela una carga sin movimiento; no está
    // autorizada a descartar una reserva del suborigen bloqueado jugable.
    if (Number(load.promotion_locked_amount || 0) > 0) {
        throw new Error("PROMOTION_LOCKED_DISPATCH_RECONCILIATION_REQUIRED");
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
    const payload = JSON.parse(command?.payload || "null");
    if (
        !command ||
        !["pending", "processing"].includes(command.status) ||
        command.command !== "SAS_CREDIT_TRANSFER" ||
        command.gateway_id !== load.gateway_id ||
        load.machine_id !== session.machine_id ||
        load.client_id !== session.client_id ||
        payload?.fundLoadId !== load.id ||
        payload?.machineSessionId !== session.id ||
        payload?.machineId !== session.machine_id ||
        payload?.clientId !== session.client_id ||
        payload?.sessionCreatedAt !== session.created_at ||
        !/^L[0-9A-F]{18}$/.test(payload?.sasTransactionId || "")
    ) {
        throw new Error("RESOLUTION_IDENTITY_CONFLICT");
    }
    const instance = db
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
        .get()?.value;
    if (payload.backendInstanceId !== instance) {
        throw new Error("RESOLUTION_BACKEND_INSTANCE_CONFLICT");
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
        throw new Error("LOAD_ALREADY_ACCOUNTED");
    }
    const dispatch = db
        .prepare(
            `
        SELECT
            phase
        FROM
            gateway_command_dispatches
        WHERE
            command_id = ?
        `,
        )
        .get(command.id);
    if (dispatch && ["dispatching", "confirmed"].includes(dispatch.phase)) {
        throw new Error("DISPATCH_HAS_EVIDENCE_REQUIRES_RECONCILIATION");
    }
    const other = db
        .prepare(
            `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND id <> ?
            AND (
                status = 'active'
                OR (
                    status <> 'completed'
                    AND (
                        cashout_transaction_id IS NOT NULL
                        OR balance_used > 0
                        OR promotion_used > 0
                        OR courtesy_used > 0
                        OR promotion_withdrawable_used > 0
                        OR promotion_locked_used > 0
                    )
                )
            )
        LIMIT
            1
        `,
        )
        .get(session.machine_id, session.id);
    if (other) {
        throw new Error("OTHER_MACHINE_SESSION_REQUIRES_REVIEW");
    }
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
    if (
        !job ||
        (!executing && job.status !== "needs_review") ||
        (executing && !["needs_review", "running"].includes(job.status))
    ) {
        throw new Error("RECOVERY_NEEDS_REVIEW_REQUIRED");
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
        .get(session.client_id);
    const snapshot = {
        session,
        load,
        command,
        client,
        backendInstanceId: instance,
    };
    return {
        session,
        load,
        command,
        client,
        job,
        payload,
        snapshot,
        hash: fingerprint(snapshot),
    };
}
export function resolutionOptions(sessionId) {
    const existing = db
        .prepare(
            `
        SELECT
            id,
            case_code,
            status,
            created_by,
            approved_by,
            last_error,
            result_json,
            snapshot_hash
        FROM
            exceptional_resolutions
        WHERE
            session_id = ?
        ORDER BY
            created_at DESC
        `,
        )
        .all(Number(sessionId));
    let allowed = false,
        blockedBy = null,
        preview = null;
    try {
        const t = target(sessionId);
        for (const item of existing) {
            item.snapshotChanged =
                item.status !== "resolved" && item.snapshot_hash !== t.hash;
        }
        preview = {
            sessionId: t.session.id,
            machineId: t.session.machine_id,
            clientId: t.session.client_id,
            businessDate: t.session.business_date,
            amount: t.load.requested_amount,
            transactionId: t.payload.sasTransactionId,
            wallet: t.client,
            lastError: t.job.last_error,
        };
        allowed = process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED === "1";
        if (!allowed) {
            blockedBy = "EXCEPTIONAL_POLICY_DISABLED";
        }
    } catch (error) {
        blockedBy = error.message;
    }
    return {
        caseCode: CASE,
        title: CASE_LABEL,
        allowed,
        blockedBy,
        preview,
        existing,
        explanation:
            "No acredita ni descuenta dinero y no solicita SAS. Anula la carga y cierra la sesión por decisión administrativa, sin declarar que se demostró el no envío. Requiere dos administradores, verificación física y bloqueo durable de cualquier envío tardío.",
        compensation: (() => {
            try {
                const t = target(sessionId);
                const cents = assertCompensationAllowed(t);
                return {
                    allowed: true,
                    amount: cents / 100,
                    concept: COMPENSATION_CONCEPT,
                    balanceBefore: t.client.balance,
                    balanceAfter:
                        Math.round(t.client.balance * 100 + cents) / 100,
                    explanation:
                        "Abono extraordinario NUEVO al balance, además de conservar el saldo existente. NO es una devolución SAS ni acredita que la carga nunca se envió. Dos administradores autorizan y la Raspberry bloquea envíos tardíos.",
                };
            } catch (error) {
                return {
                    allowed: false,
                    blockedBy: error.message,
                };
            }
        })(),
    };
}
export function proposeResolution(sessionId, userId, input) {
    checkAdmin(userId);
    const compensation = input?.compensateClient === true;
    if (
        compensation
            ? process.env.EXCEPTIONAL_COMPENSATION_ENABLED !== "1"
            : process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED !== "1"
    ) {
        throw new Error(
            compensation
                ? "COMPENSATION_POLICY_DISABLED"
                : "EXCEPTIONAL_POLICY_DISABLED",
        );
    }
    const evidence = attest(input);
    return db
        .transaction(() => {
            const t = target(sessionId);
            if (compensation) {
                assertCompensationAllowed(t);
            }
            const caseCode = compensation ? COMPENSATION_CASE : CASE;
            const prior = db
                .prepare(
                    `
        SELECT
            *
        FROM
            exceptional_resolutions
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
                )
                .get(t.session.id, t.session.created_at);
            if (prior) {
                if (
                    prior.status === "executing" &&
                    prior.lease_until > Date.now()
                ) {
                    throw new Error("RESOLUTION_ALREADY_RUNNING");
                }
                if (
                    prior.status === "resolved" ||
                    (prior.snapshot_hash === t.hash &&
                        prior.case_code === caseCode)
                ) {
                    return {
                        id: prior.id,
                        status: prior.status,
                        createdBy: prior.created_by,
                    };
                }
                event(prior.id, userId, "proposal_refreshed", {
                    previousSnapshot: JSON.parse(prior.snapshot_json),
                    previousHash: prior.snapshot_hash,
                    previousProposer: prior.created_by,
                    newHash: t.hash,
                    evidence,
                });
                db.prepare(
                    `
        UPDATE exceptional_resolutions
        SET
            case_code = ?,
            snapshot_json = ?,
            snapshot_hash = ?,
            evidence_json = ?,
            created_by = ?,
            created_at = ?,
            approved_by = NULL,
            approved_at = NULL,
            status = 'pending_approval',
            last_error = NULL,
            lease_token = NULL,
            lease_until = NULL
        WHERE
            id = ?
        `,
                ).run(
                    caseCode,
                    JSON.stringify(t.snapshot),
                    t.hash,
                    JSON.stringify(evidence),
                    userId,
                    now(),
                    prior.id,
                );
                return {
                    id: prior.id,
                    status: "pending_approval",
                    createdBy: userId,
                    message:
                        "Expediente actualizado. Requiere una nueva aprobación independiente.",
                };
            }
            const id = randomUUID();
            db.prepare(
                `
        INSERT INTO
            exceptional_resolutions (
                id,
                session_id,
                session_created_at,
                load_id,
                command_id,
                transaction_id,
                case_code,
                status,
                snapshot_json,
                snapshot_hash,
                evidence_json,
                created_by,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?)
        `,
            ).run(
                id,
                t.session.id,
                t.session.created_at,
                t.load.id,
                t.command.id,
                t.payload.sasTransactionId,
                caseCode,
                JSON.stringify(t.snapshot),
                t.hash,
                JSON.stringify(evidence),
                userId,
                now(),
            );
            event(id, userId, "proposed", {
                caseCode,
                evidence,
                financialMutation: false,
            });
            return {
                id,
                status: "pending_approval",
                createdBy: userId,
            };
        })
        .immediate();
}
export async function approveResolution(id, userId, input) {
    checkAdmin(userId);
    const evidence = attest(input),
        token = randomUUID();
    let t, resolution;
    db.transaction(() => {
        resolution = db
            .prepare(
                `
        SELECT
            *
        FROM
            exceptional_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (!resolution) {
            throw new Error("RESOLUTION_NOT_FOUND");
        }
        if (isCompensation(resolution)) {
            if (process.env.EXCEPTIONAL_COMPENSATION_ENABLED !== "1") {
                throw new Error("COMPENSATION_POLICY_DISABLED");
            }
        } else if (process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED !== "1") {
            throw new Error("EXCEPTIONAL_POLICY_DISABLED");
        }
        if (resolution.created_by === userId) {
            throw new Error("INDEPENDENT_ADMIN_REQUIRED");
        }
        if (resolution.status === "resolved") {
            return;
        }
        if (resolution.lease_until > Date.now()) {
            throw new Error("RESOLUTION_ALREADY_RUNNING");
        }
        t = target(resolution.session_id, true);
        if (isCompensation(resolution)) {
            assertCompensationAllowed(t);
        }
        if (t.hash !== resolution.snapshot_hash) {
            throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
        }
        if (t.job.status === "running" && t.job.lease_until > Date.now()) {
            throw new Error("RECOVERY_ALREADY_RUNNING");
        }
        db.prepare(
            `
        UPDATE exceptional_resolutions
        SET
            status = 'executing',
            approved_by = ?,
            approved_at = ?,
            lease_token = ?,
            lease_until = ?,
            last_error = NULL
        WHERE
            id = ?
        `,
        ).run(userId, now(), token, Date.now() + 60000, id);
        db.prepare(
            `
        UPDATE financial_recoveries
        SET
            status = 'running',
            lease_token = ?,
            lease_until = ?
        WHERE
            id = ?
        `,
        ).run(token, Date.now() + 60000, t.job.id);
        event(id, userId, "approval_started", {
            evidence,
        });
    }).immediate();
    if (resolution.status === "resolved") {
        return JSON.parse(resolution.result_json);
    }
    try {
        return await withRecovery(t.job.id, async () => {
            const context = {
                machineId: t.session.machine_id,
                sessionId: t.session.id,
                clientId: t.session.client_id,
                sessionCreatedAt: t.session.created_at,
                backendInstanceId: t.payload.backendInstanceId,
            };
            const response = await callMachineGateway(
                t.session.machine_id,
                "/api/recovery/quarantine",
                {
                    transactionId: resolution.transaction_id,
                    resolutionId: id,
                    context,
                },
            );
            const ack = response?.data;
            if (
                !ack?.quarantined ||
                ack.transactionId !== resolution.transaction_id ||
                ack.resolutionId !== id ||
                typeof ack.storeId !== "string" ||
                Object.keys(context).some((k) => {
                    return ack.context?.[k] !== context[k];
                })
            ) {
                throw new Error("GATEWAY_QUARANTINE_NOT_CONFIRMED");
            }
            return db
                .transaction(() => {
                    const current = target(t.session.id, true);
                    if (current.hash !== resolution.snapshot_hash) {
                        throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
                    }
                    const compensationCents = isCompensation(resolution)
                        ? assertCompensationAllowed(current)
                        : 0;
                    const row = db
                        .prepare(
                            `
        SELECT
            *
        FROM
            exceptional_resolutions
        WHERE
            id = ?
        `,
                        )
                        .get(id);
                    if (
                        row.lease_token !== token ||
                        current.job.lease_token !== token ||
                        current.job.lease_until <= Date.now()
                    ) {
                        throw new Error("RESOLUTION_LEASE_LOST");
                    }
                    const { date, time, timestamp } = getCurrentDateTime();
                    const reason = isCompensation(resolution)
                        ? `ADMIN_COMPENSATION_UNPROVEN:${id}`
                        : `ADMIN_UNCERTAIN_NO_MOVEMENT:${id}`;
                    let compensation = null;
                    if (compensationCents) {
                        const beforeCents = Math.round(
                            Number(current.client.balance) * 100,
                        );
                        if (
                            !Number.isSafeInteger(beforeCents) ||
                            beforeCents < 0
                        ) {
                            throw new Error("INVALID_CLIENT_BALANCE");
                        }
                        const afterCents = beforeCents + compensationCents;
                        const credited = db
                            .prepare(
                                `
        UPDATE clients
        SET
            balance = ?, updated_date = ?, updated_time = ?, updated_at = ?
        WHERE
            id = ?
            AND balance = ?
        `,
                            )
                            .run(
                                afterCents / 100,
                                date, time, timestamp,
                                current.client.id,
                                current.client.balance,
                            );
                        if (credited.changes !== 1) {
                            throw new Error("COMPENSATION_BALANCE_CHANGED");
                        }
                        const reference = `ADMIN_COMPENSATION:${id}`;
                        const ledger = walletTransactionsRepository.create({
                            client_id: current.client.id,
                            machine_id: current.session.machine_id,
                            machine_session_id: current.session.id,
                            client_promotion_id: null,
                            transaction_type: "adjustment_credit",
                            wallet_type: "balance",
                            amount: compensationCents / 100,
                            balance_before: beforeCents / 100,
                            promotion_balance_before:
                                current.client.promotion_balance,
                            promotion_withdrawable_balance_before:
                                current.client.promotion_withdrawable_balance,
                            courtesy_balance_before:
                                current.client.courtesy_balance,
                            balance_after: afterCents / 100,
                            promotion_balance_after:
                                current.client.promotion_balance,
                            promotion_withdrawable_balance_after:
                                current.client.promotion_withdrawable_balance,
                            courtesy_balance_after:
                                current.client.courtesy_balance,
                            status: "completed",
                            reference,
                            description: `${COMPENSATION_CONCEPT}. Transferencia original no demostrada: ${resolution.transaction_id}`,
                        });
                        if (ledger.changes !== 1) {
                            throw new Error("COMPENSATION_LEDGER_FAILED");
                        }
                        db.prepare(
                            `
        INSERT INTO
            exceptional_compensations (
                resolution_id,
                session_id,
                session_created_at,
                business_date,
                machine_id,
                client_id,
                load_id,
                command_id,
                original_transaction_id,
                wallet_transaction_id,
                amount_cents,
                concept,
                outcome,
                balance_before_cents,
                balance_after_cents,
                created_by,
                approved_by,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
                        ).run(
                            id,
                            current.session.id,
                            current.session.created_at,
                            current.session.business_date,
                            current.session.machine_id,
                            current.client.id,
                            current.load.id,
                            current.command.id,
                            resolution.transaction_id,
                            ledger.lastInsertRowid,
                            compensationCents,
                            COMPENSATION_CONCEPT,
                            "original_transfer_unproven",
                            beforeCents,
                            afterCents,
                            resolution.created_by,
                            userId,
                            timestamp,
                        );
                        compensation = {
                            amount: compensationCents / 100,
                            reference,
                            ledgerId: Number(ledger.lastInsertRowid),
                            before: beforeCents / 100,
                            after: afterCents / 100,
                        };
                    }
                    db.prepare(
                        `
        UPDATE gateway_commands
        SET
            status = 'failed',
            error_message = ?,
            updated_date = ?,
            updated_time = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                    ).run(reason, date, time, timestamp, current.command.id);
                    db.prepare(
                        `
        UPDATE machine_fund_loads
        SET
            status = 'cancelled',
            error_message = ?,
            updated_date = ?,
            updated_time = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
                    ).run(reason, date, time, timestamp, current.load.id);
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
        `,
                    ).run(
                        date,
                        time,
                        compensation
                            ? compensation.after
                            : current.client.balance,
                        current.client.promotion_balance,
                        current.client.promotion_withdrawable_balance,
                        current.client.courtesy_balance,
                        date,
                        time,
                        timestamp,
                        current.session.id,
                    );
                    const result = {
                        resolutionId: id,
                        sessionId: current.session.id,
                        caseCode: resolution.case_code,
                        businessDate: current.session.business_date,
                        administrativeResolution: true,
                        transferOutcome: "unproven",
                        financialMutation: !!compensation,
                        compensation,
                        amountCredited: compensation?.amount || 0,
                        amountDebited: 0,
                        message: compensation
                            ? "Compensación extraordinaria abonada una sola vez, documentada por dos administradores. Máquina liberada administrativamente; el resultado SAS original sigue siendo desconocido."
                            : "Excepción cerrada por dos administradores. Se conservó el saldo; no se movieron fondos ni se afirmó una confirmación SAS.",
                    };
                    db.prepare(
                        `
        UPDATE exceptional_resolutions
        SET
            status = 'resolved',
            quarantine_json = ?,
            result_json = ?,
            lease_token = NULL,
            lease_until = NULL
        WHERE
            id = ?
        `,
                    ).run(JSON.stringify(ack), JSON.stringify(result), id);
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
            AND lease_token = ?
        `,
                    ).run(
                        JSON.stringify(result),
                        timestamp,
                        current.job.id,
                        token,
                    );
                    db.prepare(
                        `
        INSERT INTO
            financial_recovery_events (recovery_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
                    ).run(
                        current.job.id,
                        "administratively_resolved_without_transfer_proof",
                        JSON.stringify(result),
                        timestamp,
                    );
                    event(id, userId, "resolved", {
                        ...result,
                        quarantine: ack,
                        firstAdmin: resolution.created_by,
                        secondAdmin: userId,
                    });
                    return result;
                })
                .immediate();
        });
    } catch (error) {
        db.transaction(() => {
            db.prepare(
                `
        UPDATE exceptional_resolutions
        SET
            status = 'pending_approval',
            last_error = ?,
            lease_token = NULL,
            lease_until = NULL
        WHERE
            id = ?
            AND lease_token = ?
        `,
            ).run(error.message, id, token);
            db.prepare(
                `
        UPDATE financial_recoveries
        SET
            status = 'needs_review',
            last_error = ?,
            lease_token = NULL,
            lease_until = NULL
        WHERE
            id = ?
            AND lease_token = ?
        `,
            ).run(error.message, t.job.id, token);
            event(id, userId, "blocked", {
                code: error.message,
                financialMutation: false,
            });
        }).immediate();
        throw error;
    }
}
export function assertNoAdministrativeResolution(commandId) {
    const row = db
        .prepare(
            `
        SELECT
            id
        FROM
            exceptional_resolutions
        WHERE
            command_id = ?
            AND status IN ('executing', 'resolved')
        `,
        )
        .get(commandId);
    if (row) {
        throw new Error("COMMAND_ADMINISTRATIVELY_QUARANTINED");
    }
}
