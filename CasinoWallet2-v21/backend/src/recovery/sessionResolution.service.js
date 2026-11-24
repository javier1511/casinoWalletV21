import { getCampaignState } from "../promotions/promotionCampaign.service.js";
import { createHash, randomUUID } from "node:crypto";
import db from "../database/db.js";
import { hasRole, ROLES } from "../config/roles.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import { verifiedSettlementReadings } from "../security/sasFreshness.js";
import { loadEvidenceForSession } from "../operations/loadEvidence.js";
import { buildMeterSourceAttribution } from "../operations/sourceAttribution.js";
import {
    latestTelemetry,
    saveMachineTelemetry,
    accountingForSession,
} from "../operations/telemetry.service.js";
import {
    SOURCES,
    cents,
    sessionMoney,
    proposeAllocation,
    walletProposal,
} from "./sessionResolution.logic.js";
import { requestRecovery } from "./recovery.service.js";
import { withRecovery, assertNoUnsettledMachineHistory } from "./context.js";
import { withSessionResolution } from "./sessionResolution.context.js";
const now = () => {
    return new Date().toISOString();
};
const json = (value) => {
    if (value) {
        return JSON.parse(value);
    } else {
        return null;
    }
};
const hash = (value) => {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
};
function requireAdmin(userId) {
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
function requireSession(id) {
    if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
        throw new Error("INVALID_SESSION_ID");
    }
    const row = db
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
        .get(Number(id));
    if (!row) {
        throw new Error("SESSION_NOT_FOUND");
    }
    return row;
}
function event(row, userId, type, detail = {}) {
    db.prepare(
        `
        INSERT INTO
            session_resolution_events (
                resolution_id,
                session_id,
                actor_id,
                event_type,
                detail_json,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
    ).run(row.id, row.session_id, userId, type, JSON.stringify(detail), now());
}
const responseRow = (row) => {
    if (row) {
        return {
            id: row.id,
            sessionId: row.session_id,
            status: row.status,
            mode: row.mode,
            snapshotHash: row.snapshot_hash,
            plan: json(row.plan_json),
            approvedBy: row.approved_by,
            approvedAt: row.approved_at,
            lastError: row.last_error,
            result: json(row.result_json),
        };
    } else {
        return null;
    }
};
function contextFor(session) {
    return {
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
}
async function machineSnapshot(session) {
    const reply = await callMachineGateway(
        session.machine_id,
        "/api/recovery/settlement-status",
        {},
    );
    const snapshot = reply?.data;
    if (
        snapshot?.protocolVersion !== 4 ||
        !snapshot.sas?.online ||
        !snapshot.storage?.storeId ||
        !Array.isArray(snapshot.unresolved) ||
        !Array.isArray(snapshot.pendingDispatches)
    ) {
        throw new Error("UPDATED_GATEWAY_REQUIRED_FOR_SETTLEMENT");
    }
    // La Raspberry responde DESPUÉS de tres lecturas nuevas verificadas.
    // Comparar sus horas con Date.now() en Windows produce falsos bloqueos
    // cuando ambos relojes difieren unos segundos.
    verifiedSettlementReadings(snapshot);
    saveMachineTelemetry(session.machine_id, snapshot.sas, {
        applyWagering: false,
    });
    const telemetry = latestTelemetry(session.machine_id);
    // La fusión de telemetría nunca debe sustituir la lectura recién probada
    // por otra de un heartbeat anterior, aunque los relojes hayan cambiado.
    if (
        !telemetry ||
        telemetry.accounting?.rawResponseHex !==
            snapshot.sas.accounting.rawResponseHex ||
        telemetry.credit?.rawResponseHex !==
            snapshot.sas.aftStatus.credit.rawResponseHex ||
        ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
            return telemetry.meters?.[key] !== snapshot.sas.meters[key];
        })
    ) {
        throw new Error("SESSION_SETTLEMENT_TELEMETRY_MISMATCH");
    }
    if (
        !telemetry.accounting.verified ||
        !telemetry.credit.verified ||
        telemetry.doorOpen === true ||
        snapshot.sas.gameInProgress === true
    ) {
        throw new Error("SESSION_SETTLEMENT_MACHINE_NOT_READY");
    }
    const machine = db
        .prepare(
            `
        SELECT
            sas_address
        FROM
            machines
        WHERE
            id = ?
        `,
        )
        .get(session.machine_id);
    if (Number(machine.sas_address) !== Number(telemetry.credit.sasAddress)) {
        throw new Error("SESSION_MACHINE_ADDRESS_CONFLICT");
    }
    const accounting = accountingForSession(session);
    if (accounting.value !== telemetry.accounting.value) {
        throw new Error("SESSION_ACCOUNTING_UNIT_CHANGED");
    }
    return {
        ...snapshot,
        telemetry,
    };
}
function financialSnapshot(session, meters, unit) {
    const recordedLoads = db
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
    const loads = recordedLoads.filter((load) => {
        if (load.status === "completed") {
            return true;
        }
        // Sólo descartar del importe una reserva jugable cuyo not_sent ya
        // se verificó y auditó. Un envío incierto sigue bloqueando la propuesta.
        const cancelled =
            session.promotion_replay_version === 1 &&
            Number(load.promotion_locked_amount) > 0 &&
            load.status === "failed" &&
            db
                .prepare(
                    `
        SELECT
            r.fund_load_id
        FROM
            promotion_locked_loads r
            INNER JOIN promotion_replay_events e ON e.fund_load_id = r.fund_load_id
        WHERE
            r.fund_load_id = ?
            AND r.session_id = ?
            AND r.client_promotion_id = ?
            AND r.state = 'cancelled'
            AND e.event_type = 'load_not_sent'
            AND e.operation_key = ?
        LIMIT
            1
        `,
                )
                .get(
                    load.id,
                    session.id,
                    session.client_promotion_id,
                    `NOT-SENT:${load.id}`,
                );
        if (cancelled) {
            return false;
        }
        throw new Error("SESSION_HAS_PENDING_FUND_LOADS");
    });
    if (!loads.length) {
        throw new Error("SESSION_HAS_PENDING_FUND_LOADS");
    }
    const evidence = loads.map((load) => {
        return loadEvidenceForSession(session, load);
    });
    const fundingSources =
        Number(session.promotion_replay_version) === 1
            ? [...SOURCES, "promotion_locked"]
            : SOURCES;
    for (const load of loads) {
        if (Number(load.promotion_locked_amount) > 0) {
            const held = db
                .prepare(
                    `
        SELECT
            *
        FROM
            promotion_locked_loads
        WHERE
            fund_load_id = ?
        `,
                )
                .get(load.id);
            const recorded = db
                .prepare(
                    `
        SELECT
            *
        FROM
            promotion_replay_events
        WHERE
            operation_key = ?
        `,
                )
                .get(`LOAD:${load.id}`);
            if (
                !held ||
                !recorded ||
                held.state !== "loaded" ||
                held.session_id !== session.id ||
                held.client_promotion_id !== session.client_promotion_id ||
                recorded.session_id !== session.id ||
                recorded.client_promotion_id !== session.client_promotion_id ||
                held.amount_cents !== cents(load.promotion_locked_amount) ||
                recorded.amount_cents !== held.amount_cents
            ) {
                throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
            }
        }
        const ledger = db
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
        const sources = SOURCES.filter((source) => {
            return cents(load[`${source}_amount`]) > 0;
        });
        const total = fundingSources.reduce(
            (sum, source) => sum + cents(load[`${source}_amount`] || 0),
            0,
        );
        if (
            total !== cents(load.requested_amount) ||
            ledger.length !== sources.length
        ) {
            throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
        }
        for (const source of sources) {
            const rows = ledger.filter((row) => row.wallet_type === source);
            const row = rows[0];
            if (
                rows.length !== 1 ||
                row.status !== "completed" ||
                row.machine_session_id !== session.id ||
                row.machine_id !== session.machine_id ||
                row.client_id !== session.client_id ||
                row.transaction_type !== `load_${source}_to_machine` ||
                cents(row.amount) !== cents(load[`${source}_amount`]) ||
                (source === "promotion" &&
                    row.client_promotion_id !== session.client_promotion_id)
            ) {
                throw new Error("COMPLETED_LOAD_LEDGER_CONFLICT");
            }
        }
    }
    const sums = Object.fromEntries(
        fundingSources.map((source) => {
            return [
                source,
                loads.reduce((sum, load) => {
                    return sum + cents(load[`${source}_amount`] || 0);
                }, 0),
            ];
        }),
    );
    if (
        fundingSources.some((source) => {
            return sums[source] !== cents(session[`${source}_used`] || 0);
        })
    ) {
        throw new Error("SESSION_LOADED_TOTAL_MISMATCH");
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
    const promotion = session.client_promotion_id
        ? db
              .prepare(
                  `
        SELECT
            *
        FROM
            client_promotions
        WHERE
            id = ?
        `,
              )
              .get(session.client_promotion_id)
        : null;
    // Parte de la evidencia aprobada: si vence la campaña antes de ejecutar,
    // cambia el fingerprint y se exige una propuesta actualizada.
    if (promotion) {
        promotion.campaign_expired = getCampaignState(promotion).expired;
    }
    if (
        (sums.promotion || sums.promotion_locked) &&
        (!promotion ||
            promotion.client_id !== session.client_id ||
            !["active", "completed"].includes(promotion.status))
    ) {
        throw new Error("SESSION_PROMOTION_CLIENT_MISMATCH");
    }
    const progress = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotion_wager_session_progress
        WHERE
            session_id = ?
            AND client_promotion_id = ?
        `,
        )
        .get(session.id, session.client_promotion_id);
    const fingerprint = {
        sessionId: session.id,
        createdAt: session.created_at,
        machineId: session.machine_id,
        clientId: session.client_id,
        promotionId: session.client_promotion_id,
        businessDate: session.business_date,
        replayPolicy: session.promotion_replay_version,
        initial: [
            session.coin_in_start,
            session.coin_out_start,
            session.games_played_start,
        ],
        ending: [meters.coinIn, meters.coinOut, meters.gamesPlayed],
        unit,
        loads: evidence.map((row) => {
            return {
                commandId: row.commandId,
                loadId: row.loadId,
                transactionId: row.transactionId,
                raw: row.proof.rawResponseHex,
            };
        }),
        wallets: [
            client.balance,
            client.promotion_balance,
            client.courtesy_balance,
            client.promotion_withdrawable_balance,
        ],
        promotion: promotion
            ? [
                  promotion.id,
                  promotion.status,
                  promotion.wagered_amount,
                  promotion.remaining_amount,
                  promotion.locked_winnings_amount,
                  promotion.released_winnings_amount,
                  promotion.reuse_locked_winnings,
                  promotion.replayed_winnings_amount,
                  promotion.replay_policy_version,
                  promotion.campaign_expired,
              ]
            : null,
        progress: progress
            ? [progress.attributed_cents, progress.applied_cents]
            : null,
    };
    return {
        loads,
        evidence,
        client,
        promotion,
        progress,
        fingerprint,
        snapshotHash: hash(fingerprint),
    };
}
export function getSessionResolution(sessionId) {
    const session = requireSession(sessionId);
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
        )
        .get(session.id, session.created_at);
    return responseRow(row);
}
export async function previewSessionResolution(sessionId, userId, input = {}) {
    requireAdmin(userId);
    const session = requireSession(sessionId);
    const old = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    const rebuilding =
        input.rebuild === true &&
        old?.status === "needs_review" &&
        !(old.lease_until > Date.now());
    if (old && old.status !== "proposed" && !rebuilding) {
        return responseRow(old);
    }
    if (session.status !== "active") {
        throw new Error("ACTIVE_SESSION_REQUIRED");
    }
    assertNoUnsettledMachineHistory(session.machine_id, session.id);
    if (
        db
            .prepare(
                `
        SELECT
            1
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND status = 'active'
            AND id <> ?
        `,
            )
            .get(session.machine_id, session.id)
    ) {
        throw new Error("MACHINE_HAS_ANOTHER_ACTIVE_SESSION");
    }
    const mode = input.mode || "sas";
    if (!["sas", "administrative_credit"].includes(mode)) {
        throw new Error("RESOLUTION_MODE_INVALID");
    }
    const physical = await machineSnapshot(session);
    const state = financialSnapshot(
        requireSession(session.id),
        physical.telemetry.meters,
        physical.telemetry.accounting.value,
    );
    const money = sessionMoney(
        session,
        physical.telemetry.meters,
        physical.telemetry.accounting.value,
    );
    const existingCashout = session.cashout_transaction_id;
    const sameCashoutIntent = physical.unresolved?.every((intent) => {
        return (
            intent.transactionId === existingCashout &&
            intent.direction === "from_machine"
        );
    });
    if (
        mode === "sas" &&
        (!sameCashoutIntent || physical.pendingDispatches?.length)
    ) {
        throw new Error("OTHER_AFT_OPERATION_REQUIRES_REVIEW");
    }
    if (
        !existingCashout &&
        cents(physical.telemetry.credit.totalCents / 100) !== money.returned
    ) {
        throw new Error("SESSION_PHYSICAL_CREDIT_DIFFERS_FROM_METERS");
    }
    const automatic = buildMeterSourceAttribution({
        session,
        fundLoads: state.loads,
        coinInEnd: physical.telemetry.meters.coinIn,
        coinOutEnd: physical.telemetry.meters.coinOut,
        denomination: physical.telemetry.accounting.value,
    });
    const allocation = proposeAllocation({
        session,
        money,
        automatic,
        overrides: input.allocation || null,
    });
    const wallets = walletProposal({
        ...state,
        allocation,
    });
    const reason = String(
        input.reason ||
            session.last_incident_code ||
            "Conciliación de sesión con incidencia de atribución",
    )
        .trim()
        .slice(0, 500);
    if (reason.length < 10) {
        throw new Error("RESOLUTION_REASON_REQUIRED");
    }
    const plan = {
        sessionId: session.id,
        sessionCreatedAt: session.created_at,
        machineId: session.machine_id,
        clientId: session.client_id,
        promotionId: session.client_promotion_id,
        businessDate: session.business_date,
        mode,
        reason,
        money,
        allocation,
        wallets,
        meters: physical.telemetry.meters,
        accounting: physical.telemetry.accounting,
        credit: physical.telemetry.credit,
        gatewayStoreId: physical.storage.storeId,
        existingCashout,
        context: contextFor(session),
        snapshot: state.fingerprint,
        sources: state.evidence.map((row) => {
            return {
                commandId: row.commandId,
                loadId: row.loadId,
                transactionId: row.transactionId,
                confirmedAt: row.confirmedAt,
                source: row.source,
            };
        }),
        evidenceNotice:
            allocation.method === "verified_timeline"
                ? "Atribución calculada con la cronología conservada."
                : "Atribución administrativa propuesta según prioridad de carteras; aprobar no convierte esta decisión en una lectura SAS.",
        releaseNotice:
            mode === "sas"
                ? "Se libera al confirmar retiro, crédito cero y ausencia de órdenes pendientes."
                : "El abono no retira crédito físico. La máquina queda retenida hasta conciliarlo; no se afirma un bloqueo físico.",
        createdAt: now(),
    };
    return db
        .transaction(() => {
            const fresh = financialSnapshot(
                requireSession(session.id),
                plan.meters,
                plan.accounting.value,
            );
            if (fresh.snapshotHash !== state.snapshotHash) {
                throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
            }
            const previous = db
                .prepare(
                    `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            session_id = ?
        `,
                )
                .get(session.id);
            if (
                previous &&
                previous.status !== "proposed" &&
                !(rebuilding && previous.status === "needs_review")
            ) {
                return responseRow(previous);
            }
            const id = previous?.id || randomUUID(),
                stamp = now();
            db.prepare(
                `
        INSERT INTO
            session_resolutions (
                id,
                session_id,
                session_created_at,
                machine_id,
                client_id,
                business_date,
                mode,
                status,
                snapshot_hash,
                plan_json,
                proposed_by,
                reason,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?)
        ON CONFLICT (session_id) DO UPDATE
        SET
            mode = excluded.mode,
            snapshot_hash = excluded.snapshot_hash,
            plan_json = excluded.plan_json,
            proposed_by = excluded.proposed_by,
            reason = excluded.reason,
            updated_at = excluded.updated_at,
            status = 'proposed',
            approved_by = NULL,
            approved_at = NULL,
            last_error = NULL,
            lease_token = NULL,
            lease_until = NULL
        `,
            ).run(
                id,
                session.id,
                session.created_at,
                session.machine_id,
                session.client_id,
                session.business_date,
                mode,
                state.snapshotHash,
                JSON.stringify(plan),
                userId,
                reason,
                stamp,
                stamp,
            );
            const row = db
                .prepare(
                    `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
                )
                .get(id);
            event(row, userId, "proposal_created", {
                snapshotHash: state.snapshotHash,
                plan,
            });
            return responseRow(row);
        })
        .immediate();
}
export async function approveSessionResolution(id, userId, input = {}) {
    requireAdmin(userId);
    db.transaction(() => {
        const row = db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (!row) {
            throw new Error("RESOLUTION_NOT_FOUND");
        }
        if (row.status !== "proposed") {
            return;
        }
        if (input.snapshotHash !== row.snapshot_hash) {
            throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
        }
        if (Date.now() - Date.parse(row.updated_at) > 300000) {
            throw new Error("RESOLUTION_PROPOSAL_EXPIRED");
        }
        if (
            row.mode === "administrative_credit" &&
            input.acceptRetainedMachine !== true
        ) {
            throw new Error(
                "ADMIN_RETURN_RETAINS_MACHINE_CONFIRMATION_REQUIRED",
            );
        }
        const session = requireSession(row.session_id),
            plan = json(row.plan_json);
        if (
            session.status !== "active" ||
            session.created_at !== row.session_created_at
        ) {
            throw new Error("RESOLUTION_SESSION_CHANGED");
        }
        if (
            financialSnapshot(session, plan.meters, plan.accounting.value)
                .snapshotHash !== row.snapshot_hash
        ) {
            throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
        }
        const hold = db
            .prepare(
                `
        SELECT
            *
        FROM
            machine_resolution_holds
        WHERE
            machine_id = ?
            AND status = 'held'
        `,
            )
            .get(row.machine_id);
        if (hold && hold.resolution_id !== id) {
            throw new Error("MACHINE_HELD_BY_ANOTHER_RESOLUTION");
        }
        const job = requestRecovery(row.session_id, userId, row.reason);
        if (job.status === "running" && job.lease_until > Date.now()) {
            throw new Error("RECOVERY_ALREADY_RUNNING");
        }
        const stamp = now();
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            status = 'approved',
            approved_by = ?,
            approved_at = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
        ).run(userId, stamp, stamp, id);
        db.prepare(
            `
        INSERT INTO
            machine_resolution_holds
        VALUES
            (?, ?, ?, 'held', ?, ?, NULL, NULL)
        ON CONFLICT (machine_id) DO UPDATE
        SET
            session_id = excluded.session_id,
            resolution_id = excluded.resolution_id,
            status = 'held',
            reason = excluded.reason,
            created_at = excluded.created_at,
            released_at = NULL,
            release_evidence_json = NULL
        `,
        ).run(row.machine_id, row.session_id, id, row.reason, stamp);
        db.prepare(
            `
        UPDATE machine_sessions
        SET
            had_incident = 1,
            reconciliation_status = 'resolving',
            incident_started_at = COALESCE(incident_started_at, ?),
            administrative_resolution_id = ?
        WHERE
            id = ?
        `,
        ).run(stamp, id, row.session_id);
        event(row, userId, "approved_by_single_administrator", {
            snapshotHash: row.snapshot_hash,
            mode: row.mode,
            reason: row.reason,
        });
    }).immediate();
    return executeSessionResolution(id, userId);
}
export async function executeSessionResolution(id, userId) {
    requireAdmin(userId);
    const token = randomUUID();
    let row, job;
    db.transaction(() => {
        row = db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (!row?.approved_by) {
            throw new Error("RESOLUTION_APPROVAL_REQUIRED");
        }
        if (["settled", "settled_retained"].includes(row.status)) {
            return;
        }
        if (row.lease_until > Date.now()) {
            throw new Error("RESOLUTION_ALREADY_RUNNING");
        }
        job = db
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
            .get(row.session_id);
        if (
            !job ||
            (job.status === "running" && job.lease_until > Date.now())
        ) {
            throw new Error("RECOVERY_ALREADY_RUNNING");
        }
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            status = 'running',
            lease_token = ?,
            lease_until = ?,
            last_error = NULL,
            updated_at = ?
        WHERE
            id = ?
        `,
        ).run(token, Date.now() + 180000, now(), id);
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
        ).run(token, Date.now() + 180000, now(), job.id);
        event(row, userId, "execution_started", {
            mode: row.mode,
        });
    }).immediate();
    if (["settled", "settled_retained"].includes(row.status)) {
        if (row.mode === "sas" && row.status === "settled_retained") {
            await tryRelease(row, userId);
        }
        return responseRow(
            db
                .prepare(
                    `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
                )
                .get(id),
        );
    }
    const renew = setInterval(() => {
        const until = Date.now() + 180000;
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            lease_until = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
        ).run(until, id, token);
        db.prepare(
            `
        UPDATE financial_recoveries
        SET
            lease_until = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
        ).run(until, job.id, token);
    }, 10000);
    renew.unref();
    try {
        await withRecovery(job.id, () => {
            return withSessionResolution(id, token, async () => {
                const plan = json(row.plan_json),
                    session = requireSession(row.session_id);
                if (
                    session.created_at !== row.session_created_at ||
                    session.machine_id !== row.machine_id ||
                    session.client_id !== row.client_id
                ) {
                    throw new Error("RESOLUTION_SESSION_CHANGED");
                }
                const retained = await callMachineGateway(
                    row.machine_id,
                    "/api/recovery/retain",
                    {
                        resolutionId: id,
                        context: plan.context,
                        reason: row.reason,
                    },
                );
                if (
                    !retained?.data?.retained ||
                    retained.data.resolutionId !== id ||
                    retained.data.storeId !== plan.gatewayStoreId ||
                    Object.keys(plan.context).some((key) => {
                        return (
                            retained.data.context?.[key] !== plan.context[key]
                        );
                    })
                ) {
                    throw new Error("GATEWAY_RETENTION_NOT_CONFIRMED");
                }
                event(
                    row,
                    userId,
                    "gateway_operational_hold_confirmed",
                    retained.data,
                );
                const physical = await machineSnapshot(session);
                if (
                    ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
                        return (
                            physical.telemetry.meters[key] !== plan.meters[key]
                        );
                    })
                ) {
                    throw new Error("RESOLUTION_GAME_CHANGED_REBUILD_PROPOSAL");
                }
                if (
                    financialSnapshot(
                        requireSession(session.id),
                        plan.meters,
                        plan.accounting.value,
                    ).snapshotHash !== row.snapshot_hash
                ) {
                    throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
                }
                if (
                    row.mode === "sas" &&
                    (physical.pendingDispatches.length ||
                        physical.unresolved.some((item) => {
                            return (
                                item.transactionId !==
                                session.cashout_transaction_id
                            );
                        }))
                ) {
                    throw new Error("OTHER_AFT_OPERATION_REQUIRES_REVIEW");
                }
                if (
                    !session.cashout_transaction_id &&
                    physical.telemetry.credit.totalCents !== plan.money.returned
                ) {
                    throw new Error("RESOLUTION_CREDIT_CHANGED");
                }
                // Sólo el servidor puede activar este contexto aprobado. Ningún body de RFID lo controla.
                const service = (
                    await import("../gateway/machineSessions.service.js")
                ).default;
                await service.closeSession(session.id);
            });
        });
        row = db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (row.status !== "settled_retained") {
            throw new Error("RESOLUTION_NOT_SETTLED");
        }
        if (row.mode === "sas") {
            await tryRelease(row, userId);
        }
    } catch (error) {
        db.transaction(() => {
            const current = db
                .prepare(
                    `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
                )
                .get(id);
            if (!["settled", "settled_retained"].includes(current.status)) {
                db.prepare(
                    `
        UPDATE session_resolutions
        SET
            status = 'needs_review',
            last_error = ?,
            lease_token = NULL,
            lease_until = NULL,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
                ).run(error.message, now(), id, token);
                db.prepare(
                    `
        UPDATE financial_recoveries
        SET
            status = 'needs_review',
            last_error = ?,
            lease_token = NULL,
            lease_until = NULL,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
                ).run(error.message, now(), job.id, token);
                db.prepare(
                    `
        UPDATE machine_sessions
        SET
            reconciliation_status = 'incident',
            last_incident_code = ?
        WHERE
            id = ?
            AND status = 'active'
        `,
                ).run(error.message, row.session_id);
            }
            event(row, userId, "execution_blocked", {
                code: error.message,
            });
        }).immediate();
    } finally {
        clearInterval(renew);
    }
    return responseRow(
        db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id),
    );
}

/* Se llama DENTRO de la misma transacción que carteras, wagering y cierre. */
export function finalizeApprovedResolution(resolution, settlement) {
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
        )
        .get(resolution.id);
    if (
        row?.status !== "running" ||
        row.lease_token !== resolution.lease_token ||
        row.lease_until <= Date.now()
    ) {
        throw new Error("RESOLUTION_LEASE_LOST");
    }
    const session = requireSession(row.session_id);
    if (session.status !== "completed") {
        throw new Error("RESOLUTION_NOT_SETTLED");
    }
    const plan = json(row.plan_json),
        stamp = now();
    const result = {
        sessionId: session.id,
        resolutionId: row.id,
        mode: row.mode,
        sessionClosed: true,
        machineReleased: false,
        physicalLockConfirmed: false,
        returnedAmount: settlement.returnedAmount,
        cashoutTransactionId: session.cashout_transaction_id,
        cashoutConfirmed: row.mode === "sas",
        administrativeReturn:
            row.mode === "administrative_credit"
                ? settlement.returnedAmount
                : 0,
        before: plan.wallets.before,
        after: db
            .prepare(
                `
        SELECT
            balance,
            promotion_balance,
            courtesy_balance,
            promotion_withdrawable_balance
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(session.client_id),
        promotionReplay:
            session.promotion_replay_version === 1
                ? {
                      clientPromotionId: session.client_promotion_id,
                      lockedAfter: session.final_promotion_locked_balance,
                      policyVersion: session.promotion_replay_version,
                  }
                : null,
        money: plan.money,
        attribution: plan.allocation.method,
        reason: row.reason,
        approvedBy: row.approved_by,
    };
    db.prepare(
        `
        UPDATE machine_sessions
        SET
            had_incident = 1,
            reconciliation_status = 'resolved_retained',
            resolution_kind = ?,
            incident_resolved_at = ?,
            administrative_resolution_id = ?,
            administrative_return_amount = ?
        WHERE
            id = ?
        `,
    ).run(
        row.mode === "administrative_credit"
            ? "administrative_return"
            : "administrative_attribution",
        stamp,
        row.id,
        row.mode === "administrative_credit" ? settlement.returnedAmount : 0,
        session.id,
    );
    db.prepare(
        `
        UPDATE session_resolutions
        SET
            status = 'settled_retained',
            result_json = ?,
            lease_token = NULL,
            lease_until = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE
            id = ?
        `,
    ).run(JSON.stringify(result), stamp, row.id);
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
            session_id = ?
        `,
    ).run(JSON.stringify(result), stamp, session.id);
    event(row, row.approved_by, "financial_settlement_committed", result);
}
async function tryRelease(row, userId) {
    const plan = json(row.plan_json);
    try {
        const reply = await callMachineGateway(
            row.machine_id,
            "/api/recovery/release",
            {
                resolutionId: row.id,
                context: plan.context,
            },
        );
        const ack = reply?.data;
        if (
            !ack?.released ||
            ack.resolutionId !== row.id ||
            ack.storeId !== plan.gatewayStoreId ||
            Object.keys(plan.context).some((key) => {
                return ack.context?.[key] !== plan.context[key];
            }) ||
            !ack.snapshot?.sas?.aftStatus?.credit?.verified ||
            ack.snapshot.sas.aftStatus.credit.totalCents !== 0 ||
            !Array.isArray(ack.snapshot.unresolved) ||
            !Array.isArray(ack.snapshot.pendingDispatches) ||
            ack.snapshot.unresolved.length ||
            ack.snapshot.pendingDispatches.length
        ) {
            throw new Error("MACHINE_RELEASE_NOT_CONFIRMED");
        }
        db.transaction(() => {
            const current = db
                .prepare(
                    `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
                )
                .get(row.id);
            if (!["settled", "settled_retained"].includes(current.status)) {
                throw new Error("RESOLUTION_NOT_SETTLED");
            }
            const result = {
                ...json(current.result_json),
                machineReleased: true,
                releaseEvidence: ack,
            };
            db.prepare(
                `
        UPDATE machine_resolution_holds
        SET
            status = 'released',
            released_at = ?,
            release_evidence_json = ?
        WHERE
            resolution_id = ?
        `,
            ).run(now(), JSON.stringify(ack), row.id);
            db.prepare(
                `
        UPDATE session_resolutions
        SET
            status = 'settled',
            last_error = NULL,
            result_json = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
            ).run(JSON.stringify(result), now(), row.id);
            db.prepare(
                `
        UPDATE machine_sessions
        SET
            reconciliation_status = 'resolved'
        WHERE
            id = ?
        `,
            ).run(row.session_id);
            event(row, userId, "machine_released", ack);
        }).immediate();
    } catch (error) {
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            last_error = ?,
            updated_at = ?
        WHERE
            id = ?
        `,
        ).run(error.message, now(), row.id);
        event(row, userId, "machine_remains_retained", {
            code: error.message,
            financialMutation: false,
        });
    }
}
export async function releaseResolvedMachine(id, userId) {
    requireAdmin(userId);
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
        )
        .get(id);
    if (!row || !["settled", "settled_retained"].includes(row.status)) {
        throw new Error("RESOLUTION_NOT_SETTLED");
    }
    if (row.status !== "settled") {
        await tryRelease(row, userId);
    }
    return responseRow(
        db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id),
    );
}
export function assertResolutionSnapshotMatches(resolution) {
    const session = requireSession(resolution.session_id);
    const plan = resolution.plan || json(resolution.plan_json);
    const current = financialSnapshot(
        session,
        plan.meters,
        plan.accounting.value,
    );
    if (current.snapshotHash !== resolution.snapshot_hash) {
        throw new Error("RESOLUTION_SNAPSHOT_CHANGED");
    }
}

/* Tras un abono administrativo: recupera el residual sin volver a pagar al cliente. */
export async function recoverRetainedCredit(id, userId) {
    requireAdmin(userId);
    const token = randomUUID();
    let row;
    db.transaction(() => {
        row = db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id);
        if (
            !row ||
            !["settled", "settled_retained"].includes(row.status) ||
            row.mode !== "administrative_credit"
        ) {
            throw new Error("ADMINISTRATIVE_RETURN_REQUIRED");
        }
        if (row.status === "settled") {
            return;
        }
        if (row.lease_until > Date.now()) {
            throw new Error("RESOLUTION_ALREADY_RUNNING");
        }
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            lease_token = ?,
            lease_until = ?
        WHERE
            id = ?
        `,
        ).run(token, Date.now() + 180000, id);
        event(row, userId, "residual_recovery_started", {
            financialCreditToClient: false,
        });
    }).immediate();
    if (row.status === "settled") {
        return responseRow(row);
    }
    try {
        const session = requireSession(row.session_id),
            plan = json(row.plan_json);
        const physical = await machineSnapshot(session);
        if (
            ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
                return physical.telemetry.meters[key] !== plan.meters[key];
            })
        ) {
            throw new Error("MACHINE_ACTIVITY_AFTER_ADMINISTRATIVE_CLOSE");
        }
        if (physical.pendingDispatches.length) {
            throw new Error("OTHER_AFT_OPERATION_REQUIRES_REVIEW");
        }
        let transactionId =
            row.residual_transaction_id || session.cashout_transaction_id;
        if (
            physical.unresolved.some((item) => {
                return item.transactionId !== transactionId;
            })
        ) {
            throw new Error("OTHER_AFT_OPERATION_REQUIRES_REVIEW");
        }
        if (!transactionId && physical.telemetry.credit.totalCents === 0) {
            await tryRelease(row, userId);
        } else {
            const helpers =
                await import("../gateway/machineSessions.service.js");
            const existing = Boolean(transactionId);
            if (!transactionId) {
                transactionId =
                    "R" +
                    randomUUID().replaceAll("-", "").slice(0, 18).toUpperCase();
                // Reserva durable ANTES de SAS; un reintento nunca genera otro ID.
                db.prepare(
                    `
        UPDATE session_resolutions
        SET
            residual_transaction_id = ?
        WHERE
            id = ?
            AND residual_transaction_id IS NULL
            AND lease_token = ?
        `,
                ).run(transactionId, id, token);
            }
            db.prepare(
                `
        UPDATE session_resolutions
        SET
            residual_transaction_id = COALESCE(residual_transaction_id, ?)
        WHERE
            id = ?
            AND lease_token = ?
        `,
            ).run(transactionId, id, token);
            const proof = existing
                ? await helpers.recoverExistingCashout(
                      session.machine_id,
                      session.id,
                      transactionId,
                  )
                : await helpers.cashoutMachineAll(
                      session.machine_id, session.id, transactionId, false,
                      { expectedCents: plan.money.returned, assetNumber: physical.telemetry.credit.assetNumber },
                  );
            db.transaction(() => {
                const changes = db
                    .prepare(
                        `
        UPDATE session_resolutions
        SET
            residual_recovered_amount = ?,
            last_error = NULL,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
                    )
                    .run(proof.amount, now(), id, token).changes;
                if (changes !== 1) {
                    throw new Error("RESOLUTION_LEASE_LOST");
                }
                event(
                    row,
                    userId,
                    "residual_recovered_without_customer_credit",
                    {
                        transactionId,
                        amount: proof.amount,
                        financialCreditToClient: false,
                    },
                );
            }).immediate();
            await tryRelease(row, userId);
        }
    } catch (error) {
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            last_error = ?,
            updated_at = ?
        WHERE
            id = ?
            AND lease_token = ?
        `,
        ).run(error.message, now(), id, token);
        event(row, userId, "residual_recovery_blocked", {
            code: error.message,
            financialCreditToClient: false,
        });
    } finally {
        db.prepare(
            `
        UPDATE session_resolutions
        SET
            lease_token = NULL,
            lease_until = NULL
        WHERE
            id = ?
            AND lease_token = ?
        `,
        ).run(id, token);
    }
    return responseRow(
        db
            .prepare(
                `
        SELECT
            *
        FROM
            session_resolutions
        WHERE
            id = ?
        `,
            )
            .get(id),
    );
}
