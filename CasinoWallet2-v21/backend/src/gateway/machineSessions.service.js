import {
    acquireClientOperationLock,
    recordRfidPresentation,
} from "../security/securityCoordination.service.js";
import {
    withSessionClosing,
    assertSessionClosing,
    assertAutomaticClosureAllowed,
} from "../recovery/closureLock.service.js";
import { readSessionCredit, sameMeters, expectedCredit, recordCreditIncident, assertNoUnknownLoads } from "./sessionCredit.service.js";
import { verifiedCreditSplit } from "../recovery/previousMachineCredit.service.js";
import { withPromotionSettlementClock } from "../promotions/promotionValidity.service.js";
import {
    campaignAllowsExistingFunds,
    getCampaignState,
} from "../promotions/promotionCampaign.service.js";
import { dispatchPendingRuleEvents } from "../rules/ruleEvents.service.js";
import {
    getReplayBalance,
    captureReplaySession,
} from "../promotions/replay/promotionReplay.service.js";
import { settleReplaySession } from "../promotions/replay/promotionReplaySettlement.service.js";
import {
    approvedSessionResolution,
    assertMachineNotRetained,
} from "../recovery/sessionResolution.context.js";
import {
    finalizeApprovedResolution,
    assertResolutionSnapshotMatches,
} from "../recovery/sessionResolution.service.js";
import {
    captureSessionContext,
    accountingForSession,
    historicalAccountingForSession,
    latestTelemetry,
    saveMachineTelemetry,
    appendSessionEvent,
} from "../operations/telemetry.service.js";
import { buildMeterSourceAttribution } from "../operations/sourceAttribution.js";
import { requiresSourceSettlementReview } from "../operations/sourceSettlementGate.js";
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { verifiedAccountingRefresh } from "../security/sasFreshness.js";
import { parseAftEvidence, moneyToCents } from "../security/aftEvidence.js";
import {
    callMachineGateway,
    secureGatewayFetch,
} from "../security/gatewayAuth.js";
import {
    assertSessionNotRecovering,
    assertMachineNotRecovering,
    assertNoUnsettledMachineHistory,
} from "../recovery/context.js";
import machineSessionsRepository from "./machineSessions.repository.js";
import { registerPromotionWagerProgress } from "../promotions/promotionWagerProgress.service.js";
import machineRepository from "./machine.repository.js";
import machineMetersRepository from "./machineMeters.repository.js";
import machineFundLoadsRepository from "./machineFundLoads.repository.js";
import gatewayRepository from "./gateway.repository.js";
import gatewayCommandsRepository from "./gatewayCommands.repository.js";
import machineFundsService from "./machineFunds.service.js";
import sessionFundActivityRepository from "./sessionFundActivity.repository.js";
import walletTransactionsRepository from "./walletTransactions.repository.js";
import clientPromotionsRepository from "../promotions/clientPromotions.repository.js";
import { refreshClientPromotions } from "../promotions/promotionExpiration.service.js";
import { autoAssignPromotions } from "../promotions/promotionAssignment.service.js";
import db from "../database/db.js";
import { assertOperationReady } from "../services/operationReadiness.service.js";

/* Registro durable de intentos HTTP de cashout. La reserva sola no
 * demuestra que se haya enviado AFT; dispatch_unknown tampoco prueba envío.
 * Sólo reintenta el preflight con prueba negativa durable y medidores iguales. */
const auditCashout = ({
    transactionId,
    sessionId,
    machineId,
    state,
    response = null,
    error = null,
}) => {
    const now = new Date().toISOString();
    if (state === "dispatch_unknown") {
        const previous = db
            .prepare(
                `
        SELECT
            *
        FROM
            sas_cashout_dispatch_audit
        WHERE
            transaction_id = ?
        `,
            )
            .get(transactionId);
        if (previous) {
            throw new Error("SAS_CASHOUT_ALREADY_DISPATCHED_OR_UNCERTAIN");
        }
        db.prepare(
            `
        INSERT INTO
            sas_cashout_dispatch_audit (
                transaction_id,
                machine_session_id,
                machine_id,
                state,
                created_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
        ).run(transactionId, sessionId, machineId, state, now, now);
        return;
    }
    db.prepare(
        `
        UPDATE sas_cashout_dispatch_audit
        SET
            state = ?,
            response_json = ?,
            error_message = ?,
            updated_at = ?
        WHERE
            transaction_id = ?
        `,
    ).run(
        state,
        response ? JSON.stringify(response) : null,
        error ? String(error.message ?? error).slice(0, 1000) : null,
        now,
        transactionId,
    );
};

// Consultar la evidencia antes de decidir cómo recuperar un retiro reservado.
// Una reserva anterior a esta auditoría no prueba envío ni no-envío SAS.
const getCashoutDispatchAudit = (transactionId) => {
    return (
        db
            .prepare(
                `
        SELECT
            transaction_id,
            machine_session_id,
            machine_id,
            state,
            response_json,
            error_message,
            created_at,
            updated_at
        FROM
            sas_cashout_dispatch_audit
        WHERE
            transaction_id = ?
        `,
            )
            .get(transactionId) ?? null
    );
};

/* =========================================================
   MONEY
========================================================= */

const toMoney = (value) => {
    const amount = Number(value ?? 0);
    if (!Number.isFinite(amount)) {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    return Number(amount.toFixed(2));
};
const quantizeToDenomination = (value, denomination, mode = "round") => {
    const amount = toMoney(value);
    const unit = Number(denomination);
    if (!Number.isFinite(unit) || unit <= 0) {
        return amount;
    }
    const units = amount / unit;
    let quantizedUnits;
    if (mode === "floor") {
        quantizedUnits = Math.floor(units + 1e-9);
    } else if (mode === "ceil") {
        quantizedUnits = Math.ceil(units - 1e-9);
    } else {
        quantizedUnits = Math.round(units);
    }
    return toMoney(quantizedUnits * unit);
};

/* =========================================================
   NULLABLE NUMBER
========================================================= */

const nullableNumber = (value) => {
    if (value === null || value === undefined) {
        return null;
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
        throw new Error("INVALID_METER_VALUE");
    }
    return number;
};

/* =========================================================
   CLIENT HELPERS
========================================================= */

const findClientById = (clientId) => {
    return db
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
        .get(clientId);
};
const findClientByCardUid = (cardUid) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            clients
        WHERE
            UPPER(card_uid) = UPPER(?)
        `,
        )
        .get(cardUid);
};

/* =========================================================
   WALLET SNAPSHOT
========================================================= */

const getWalletSnapshot = (clientId) => {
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
        .get(clientId);
    if (!client) {
        throw new Error("CLIENT_NOT_FOUND");
    }
    return {
        id: client.id,
        balance: toMoney(client.balance),
        promotion: toMoney(client.promotion_balance),
        promotionWithdrawable: toMoney(client.promotion_withdrawable_balance),
        courtesy: toMoney(client.courtesy_balance),
    };
};

/* =========================================================
   VALIDATE ID
========================================================= */

const normalizeId = (value, errorMessage) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error(errorMessage);
    }
    return id;
};

/* =========================================================
   VALIDATE NO PENDING FUND LOADS
========================================================= */

const validateNoPendingFundLoads = (session) => {
    const pendingLoads = machineFundLoadsRepository.findPendingBySessionId(
        session.id,
    );
    if (pendingLoads.length > 0) {
        throw new Error("SESSION_HAS_PENDING_FUND_LOADS");
    }
};

/* =========================================================
   WAIT FOR PENDING FUND LOADS

   Evita una carrera entre el RFID de cierre y la respuesta
   del gateway. No convierte cargas fallidas en completadas:
   solamente espera a que pending/processing se resuelvan.
========================================================= */

// Un "failed" HTTP no demuestra que la máquina no recibió fondos.
// La conciliación usa exclusivamente evidencia AFT de la transacción original.
// No inventa confirmaciones ni vuelve a transferir dinero a la máquina.
const reconcilePendingFundLoads = async (session) => {
    const { reconcilePendingLoadsForRfid } =
        await import("../recovery/recovery.service.js");
    return reconcilePendingLoadsForRfid(session.id);
};
const waitForPendingFundLoads = async (
    session,
    { timeoutMs = 5000, pollIntervalMs = 100 } = {},
) => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        // Dejar que el heartbeat confirme el comando en vuelo.
        if (
            machineFundLoadsRepository.findPendingBySessionId(session.id)
                .length === 0
        ) {
            return;
        }
        await new Promise((resolve) => {
            return setTimeout(resolve, pollIntervalMs);
        });
    }
    if (
        machineFundLoadsRepository.findPendingBySessionId(session.id).length ===
        0
    ) {
        return;
    }
    let reconciliationError = null;
    try {
        await reconcilePendingFundLoads(session);
    } catch (error) {
        reconciliationError = error;
        console.warn("[RFID AFT RECONCILIATION]", {
            sessionId: session.id,
            code: error.code || error.message,
        });
    }
    // Solo seguir al cashout si TODAS las cargas quedaron conciliadas.
    if (
        machineFundLoadsRepository.findPendingBySessionId(session.id).length > 0
    ) {
        const error = new Error("SESSION_HAS_PENDING_FUND_LOADS");
        error.causeCode =
            reconciliationError?.code ||
            reconciliationError?.message ||
            "PENDING_AFT_CONFIRMATION";
        error.sessionId = session.id;
        error.machineId = session.machine_id;
        error.operatorPath = `operacionesSas.html?sessionId=${session.id}`;
        throw error;
    }
};

/* =========================================================
   GET SESSION FUNDING

   Una sesión puede usar varias fuentes reales:

       balance
       promotion
       courtesy
       promotion_withdrawable
========================================================= */

const getSessionFunding = (sessionId) => {
    const loads =
        machineFundLoadsRepository.findCompletedByMachineSessionId(sessionId);
    if (!loads || loads.length === 0) {
        return null;
    }
    const bySource = {
        promotion: 0,
        promotion_locked: 0,
        promotion_withdrawable: 0,
        courtesy: 0,
        balance: 0,
    };
    let totalLoaded = 0;
    for (const load of loads) {
        const candidates = [
            {
                source: "balance",
                amount: toMoney(load.balance_amount),
            },
            {
                source: "promotion_locked",
                amount: toMoney(load.promotion_locked_amount),
            },
            {
                source: "promotion",
                amount: toMoney(load.promotion_amount),
            },
            {
                source: "courtesy",
                amount: toMoney(load.courtesy_amount),
            },
            {
                source: "promotion_withdrawable",
                amount: toMoney(load.promotion_withdrawable_amount),
            },
        ].filter((item) => {
            return item.amount > 0;
        });
        const amountCents = candidates.reduce(
            (sum, item) => sum + moneyToCents(item.amount),
            0,
        );
        if (
            !candidates.length ||
            amountCents !== moneyToCents(load.requested_amount)
        ) {
            throw new Error("INVALID_SESSION_FUND_LOAD");
        }
        for (const current of candidates) {
            bySource[current.source] = toMoney(
                bySource[current.source] + current.amount,
            );
        }
        totalLoaded = toMoney(totalLoaded + amountCents / 100);
    }
    const activeSources = Object.entries(bySource)
        .filter(([, amount]) => {
            return amount > 0;
        })
        .map(([source]) => {
            return source;
        });
    return {
        source: activeSources.length === 1 ? activeSources[0] : "mixed",
        totalLoaded,
        bySource,
        loads,
    };
};

/* =========================================================
   CREDIT WALLET + LEDGER

   Todo crédito hacia una wallet debe generar
   wallet_transactions.
========================================================= */

const creditWallet = ({
    clientId,
    machineId,
    sessionId,
    clientPromotionId = null,
    walletType,
    transactionType,
    amount,
    reference,
    description,
}) => {
    const resolution = approvedSessionResolution(sessionId);
    if (
        resolution?.mode === "administrative_credit" &&
        reference === `SESSION:${sessionId}`
    ) {
        transactionType = "adjustment_credit";
        reference = `ADMIN_RETURN:${resolution.id}`;
        description = `Restitución administrativa a ${walletType}; no es retiro SAS. ${description}`;
    }
    const creditAmount = toMoney(amount);
    if (creditAmount <= 0) {
        return null;
    }
    const before = getWalletSnapshot(clientId);
    const after = {
        ...before,
    };
    let column = null;
    switch (walletType) {
        case "balance":
            column = "balance";
            after.balance = toMoney(before.balance + creditAmount);
            break;
        case "promotion":
            column = "promotion_balance";
            after.promotion = toMoney(before.promotion + creditAmount);
            break;
        case "promotion_withdrawable":
            column = "promotion_withdrawable_balance";
            after.promotionWithdrawable = toMoney(
                before.promotionWithdrawable + creditAmount,
            );
            break;
        case "courtesy":
            column = "courtesy_balance";
            after.courtesy = toMoney(before.courtesy + creditAmount);
            break;
        default:
            throw new Error("INVALID_WALLET_TYPE");
    }
    const walletResult = db
        .prepare(
            `
        UPDATE clients
        SET
            ${column} = ROUND(${column} + @amount, 2)
        WHERE
            id = @client_id
        `,
        )
        .run({
            client_id: clientId,
            amount: creditAmount,
        });
    if (walletResult.changes !== 1) {
        throw new Error("CLIENT_WALLET_CREDIT_FAILED");
    }
    const ledgerResult = walletTransactionsRepository.create({
        client_id: clientId,
        machine_id: machineId,
        machine_session_id: sessionId,
        client_promotion_id: clientPromotionId,
        transaction_type: transactionType,
        wallet_type: walletType,
        amount: creditAmount,
        balance_before: before.balance,
        promotion_balance_before: before.promotion,
        promotion_withdrawable_balance_before: before.promotionWithdrawable,
        courtesy_balance_before: before.courtesy,
        balance_after: after.balance,
        promotion_balance_after: after.promotion,
        promotion_withdrawable_balance_after: after.promotionWithdrawable,
        courtesy_balance_after: after.courtesy,
        status: "completed",
        reference,
        description,
    });
    if (ledgerResult.changes !== 1) {
        throw new Error("WALLET_TRANSACTION_CREATE_FAILED");
    }
    return {
        before,
        after,
    };
};

/* =========================================================
   CASHOUT TRANSACTION ID

   Se genera una sola vez y se persiste en machine_sessions
   antes de enviar el AFT.
========================================================= */

const createCashoutTransactionId = () => {
    return "R" + randomBytes(9).toString("hex").toUpperCase();
};

/* =========================================================
   CASHOUT ALL
   MACHINE -> HOST
========================================================= */

const cashoutMachineAll = async (
    machineId,
    sessionId,
    transactionId,
    retryPreflightOnly = false,
    explicitGuard = null,
) => {
    const machine = machineRepository.findById(machineId);
    if (!machine) {
        throw new Error("Máquina no encontrada");
    }
    if (!machine.gateway_id) {
        throw new Error("MACHINE_GATEWAY_NOT_CONFIGURED");
    }
    const gateway = gatewayRepository.findById(machine.gateway_id);
    if (!gateway) {
        throw new Error("Gateway no encontrado");
    }
    const gatewayIp = gateway.last_ip ?? gateway.ip;
    if (!gatewayIp) {
        throw new Error("GATEWAY_IP_NOT_AVAILABLE");
    }
    console.log("[SESSION CASHOUT]", {
        machineId,
        sessionId,
        gatewayIp,
        transactionId,
    });

    const snapshotRow = db.prepare(
        "SELECT meters_json FROM session_cashout_snapshots WHERE session_id = ?"
    ).get(sessionId);
    const snapshotMeters = JSON.parse(snapshotRow?.meters_json || "null");
    let guard = explicitGuard ?? snapshotMeters?.creditGuard;
    if (!guard && retryPreflightOnly) {
        // Reserva v21 con prueba durable de que no se llegó a transmitir.
        const session = machineSessionsRepository.findById(sessionId);
        const funding = getSessionFunding(sessionId);
        const live = await readSessionCredit(machineId);
        if (!funding || !sameMeters(live.meters, snapshotMeters)) throw new Error("SESSION_CREDIT_METERS_CHANGED");
        const unit = accountingForSession(session).value;
        const expected = expectedCredit(session, funding.totalLoaded, snapshotMeters, unit);
        if (live.unit !== unit || live.credit.totalCents !== expected)
            throw recordCreditIncident(session, "SESSION_PHYSICAL_CREDIT_MISMATCH");
        guard = { expectedCents: expected, assetNumber: live.credit.assetNumber };
    }
    if (!Number.isSafeInteger(guard?.expectedCents) || guard.expectedCents < 0)
        throw new Error("SESSION_CREDIT_READ_REQUIRED");
    // Persistir antes de abrir la conexión: tras una caída el resultado es
    // incierto, incluso si la petición nunca salió del proceso.
    auditCashout({
        transactionId,
        sessionId,
        machineId,
        state: retryPreflightOnly
            ? "preflight_retry_requested"
            : "dispatch_unknown",
    });
    let response;
    try {
        response = await secureGatewayFetch(machineId, "/api/sas/cashout-all", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                transactionId,
                context: cashoutContext(machineId, sessionId),
                retryPreflightOnly,
                expectedMeters: snapshotMeters,
                expectedCreditCents: guard.expectedCents,
                expectedAssetNumber: guard.assetNumber,
            }),
            signal: AbortSignal.timeout(20000),
        });
    } catch (error) {
        auditCashout({
            transactionId,
            sessionId,
            machineId,
            state: "transport_unknown",
            error,
        });
        throw error;
    }
    let result = null;
    try {
        result = await response.json();
    } catch (error) {
        auditCashout({
            transactionId,
            sessionId,
            machineId,
            state: "transport_unknown",
            error: "INVALID_SAS_CASHOUT_RESPONSE",
        });
        throw new Error("INVALID_SAS_CASHOUT_RESPONSE");
    }

    // La respuesta HTTP queda preservada para la auditoría y conciliación.
    auditCashout({
        transactionId,
        sessionId,
        machineId,
        state:
            response.ok && result?.ok === true
                ? "http_ack_received"
                : "http_rejected",
        response: result,
    });
    if (!response.ok || result?.ok !== true) {
        throw new Error(result?.message ?? "SAS_CASHOUT_FAILED");
    }
    if (result?.data?.success !== true) {
        throw new Error("SAS_CASHOUT_FAILED");
    }
    const returnedAmount = Number(result.data.amount ?? 0);
    if (!Number.isFinite(returnedAmount) || returnedAmount < 0) {
        throw new Error("INVALID_SAS_CASHOUT_AMOUNT");
    }

    // Exigir prueba completa antes de convertir un ACK HTTP en resultado SAS.
    // Ante evidencia incompleta, la auditoría conserva el resultado y
    // el cierre permanece pendiente para conciliación; nunca se reenvía.
    const evidence = parseAftEvidence(result.data.rawResponseHex, {
        transactionId,
        direction: "from_machine",
        allowPartialCashout: true,
    });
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
        .get(sessionId);
    const expectedMeters = snapshot ? JSON.parse(snapshot.meters_json) : null;
    if (
        !expectedMeters ||
        !result.data.metersBefore ||
        !result.data.metersAfter ||
        ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
            return (
                expectedMeters[key] !== result.data.metersBefore[key] ||
                expectedMeters[key] !== result.data.metersAfter[key]
            );
        })
    ) {
        throw new Error("CASHOUT_METERS_CHANGED_REQUIRES_REVIEW");
    }
    const validEvidence =
        evidence.statusUnknown === false &&
        evidence.transactionId === transactionId &&
        evidence.machineTransactionId === transactionId &&
        evidence.transactionIdVerified === true &&
        evidence.direction === "from_machine" &&
        Number.isSafeInteger(evidence.amountCents) &&
        evidence.amountCents >= 0 &&
        Math.round(returnedAmount * 100) === evidence.amountCents &&
        Number.isInteger(evidence.transferStatus) &&
        [0, 1].includes(evidence.transferStatus);
    if (!validEvidence) {
        auditCashout({
            transactionId,
            sessionId,
            machineId,
            state: "evidence_unverified",
            response: result,
        });
        throw new Error("SAS_CASHOUT_EVIDENCE_UNVERIFIED");
    }
    auditCashout({
        transactionId,
        sessionId,
        machineId,
        state: "sas_response_received",
        response: result,
    });
    return {
        transactionId,
        assetNumber: evidence.assetNumber,
        amount: toMoney(returnedAmount),
        amountCents: Number(result.data.amountCents ?? 0),
        transferStatus: result.data.transferStatus ?? null,
        transferStatusHex: result.data.transferStatusHex ?? null,
    };
};

/* =========================================================
   RECOVER EXISTING CASHOUT

   Si una sesión activa ya tiene cashout_transaction_id,
   NO enviamos otro cashout. Interrogamos el último AFT
   conocido por la Raspberry y verificamos que corresponda
   al mismo transactionId.
========================================================= */

const cashoutContext = (machineId, sessionId) => {
    const session = machineSessionsRepository.findById(sessionId);
    return {
        machineId: Number(machineId),
        sessionId: Number(sessionId),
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
};
const recoverExistingCashout = async (machineId, sessionId, transactionId) => {
    const audit = getCashoutDispatchAudit(transactionId);
    if (
        !audit ||
        audit.machine_session_id !== Number(sessionId) ||
        audit.machine_id !== Number(machineId)
    ) {
        throw new Error("SESSION_CASHOUT_LEGACY_RECONCILIATION_REQUIRED");
    }
    let result;
    if (audit.state === "sas_response_received") {
        result = JSON.parse(audit.response_json);
    } else {
        try {
            result = await callMachineGateway(
                machineId,
                "/api/recovery/confirm",
                {
                    transactionId,
                    direction: "from_machine",
                    context: cashoutContext(machineId, sessionId),
                },
            );
        } catch (error) {
            // Sólo el registro durable nuevo autoriza reintentar el preflight.
            // La Raspberry vuelve a comprobar identidad, ausencia de intención
            // y medidores idénticos antes de permitir el primer envío físico.
            if ((error.code || error.message) !== "CASHOUT_PROVEN_NOT_SENT")
                throw error;
            appendSessionEvent(sessionId, "cashout_preflight_not_sent", {
                transactionId,
                reason: "CASHOUT_PROVEN_NOT_SENT",
                nextAction: "RETRY_PREFLIGHT_WITH_SAME_METERS",
            });
            return cashoutMachineAll(machineId, sessionId, transactionId, true);
        }
    }
    const proof = parseAftEvidence(result?.data?.rawResponseHex, {
        transactionId,
        direction: "from_machine",
        allowPartialCashout: true,
    });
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
        .get(sessionId);
    const expectedMeters = snapshot ? JSON.parse(snapshot.meters_json) : null;
    const received = result.data;
    if (
        !expectedMeters ||
        !received.metersBefore ||
        !received.metersAfter ||
        ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
            return (
                expectedMeters[key] !== received.metersBefore[key] ||
                expectedMeters[key] !== received.metersAfter[key]
            );
        })
    ) {
        throw new Error("CASHOUT_METERS_CHANGED_REQUIRES_REVIEW");
    }
    auditCashout({
        transactionId,
        sessionId,
        machineId,
        state: "sas_response_received",
        response: result,
    });
    return {
        ...proof,
        recovered: true,
    };
};

/* =========================================================
   REFRESH MACHINE METERS
========================================================= */

const refreshMachineAccounting = async (machineId) => {
    const requestId = randomBytes(12).toString("hex");
    const startedAtMs = performance.now();
    const response = await secureGatewayFetch(
        machineId,
        "/api/sas/accounting/refresh",
        {
            method: "POST",
            body: JSON.stringify({
                requestId,
            }),
        },
    );
    if (!response.ok) {
        throw new Error("SAS_ACCOUNTING_REFRESH_FAILED");
    }
    const result = await response.json();
    const accounting = verifiedAccountingRefresh({
        reply: result,
        requestId,
        elapsedMs: performance.now() - startedAtMs,
    });
    // Sólo se persiste una lectura cuya respuesta nueva esté verificada.
    // updatedAt original sigue disponible para auditoría y correlación SAS.
    saveMachineTelemetry(machineId, result.data.sas);
    return accounting;
};
const refreshMachineMeters = async (machineId) => {
    const machine = machineRepository.findById(machineId);
    if (!machine) {
        throw new Error("Máquina no encontrada");
    }
    if (!machine.gateway_id) {
        throw new Error("MACHINE_GATEWAY_NOT_CONFIGURED");
    }
    const gateway = gatewayRepository.findById(machine.gateway_id);
    if (!gateway) {
        throw new Error("Gateway no encontrado");
    }
    const gatewayIp = gateway.last_ip ?? gateway.ip;
    if (!gatewayIp) {
        throw new Error("GATEWAY_IP_NOT_AVAILABLE");
    }
    console.log(`[SAS] Solicitando meters actuales a ${gatewayIp}`);
    const response = await secureGatewayFetch(
        machineId,
        "/api/sas/meters/refresh",
        {
            method: "POST",
            signal: AbortSignal.timeout(5000),
        },
    );
    if (!response.ok) {
        console.error(`[SAS] Gateway respondió HTTP ${response.status}`);
        throw new Error("SAS_METERS_REFRESH_FAILED");
    }
    const result = await response.json();
    const meters = result?.data?.meters;
    if (result?.data?.sas) {
        saveMachineTelemetry(machineId, result.data.sas);
    }
    if (result?.ok !== true || !meters) {
        throw new Error("INVALID_SAS_METERS_RESPONSE");
    }
    console.log("[SAS] Meters actuales recibidos:", {
        machineId: machine.id,
        coinIn: meters.coinIn,
        coinOut: meters.coinOut,
        gamesPlayed: meters.gamesPlayed,
        meter16: meters.meter16,
        meter17: meters.meter17,
        extended19: meters.extended19,
    });
    machineMetersRepository.createMeterSnapshot({
        machine_id: machine.id,
        coin_in: meters.coinIn ?? null,
        coin_out: meters.coinOut ?? null,
        games_played: meters.gamesPlayed ?? null,
        meter_16: meters.meter16 ?? null,
        meter_17: meters.meter17 ?? null,
        extended_19: meters.extended19 ?? null,
    });
    return meters;
};

/* =========================================================
   OPEN SESSION
========================================================= */

const openSession = async ({ machineId, clientId = null, cardUid = null }) => {
    assertOperationReady();
    assertMachineNotRetained(Number(machineId));
    assertMachineNotRecovering(machineId);
    assertNoUnsettledMachineHistory(machineId);
    const machine_id = normalizeId(machineId, "ID de máquina inválido");

    /* =====================================================
     MACHINE
  ===================================================== */

    const machine = machineRepository.findById(machine_id);
    if (!machine) {
        throw new Error("Máquina no encontrada");
    }
    if (machine.status === "maintenance") {
        throw new Error("La máquina está en mantenimiento");
    }
    if (machine.status === "disabled") {
        throw new Error("La máquina está deshabilitada");
    }
    if (machine.status === "error") {
        throw new Error("La máquina no está disponible");
    }
    if (machine.sas_online !== 1) {
        throw new Error("La máquina no está conectada por SAS");
    }

    /* =====================================================
     DENOMINATION
  ===================================================== */

    const denomination = Number(machine.denomination);
    if (!Number.isFinite(denomination) || denomination <= 0) {
        throw new Error("MACHINE_DENOMINATION_NOT_CONFIGURED");
    }
    const sasDenominationCode =
        machine.sas_denomination_code === null ||
        machine.sas_denomination_code === undefined
            ? null
            : Number(machine.sas_denomination_code);

    /* =====================================================
     CLIENT
  ===================================================== */

    let client = null;
    if (clientId !== null && clientId !== undefined) {
        const id = normalizeId(clientId, "ID de cliente inválido");
        client = findClientById(id);
    } else if (cardUid) {
        const normalizedCardUid = String(cardUid).trim().toUpperCase();
        if (!normalizedCardUid) {
            throw new Error("cardUid es obligatorio");
        }
        client = findClientByCardUid(normalizedCardUid);
    } else {
        throw new Error("Debes enviar clientId o cardUid");
    }
    if (!client) {
        throw new Error("Cliente no encontrado");
    }

    /* =====================================================
     ACTIVE MACHINE SESSION
  ===================================================== */

    const activeMachineSession =
        machineSessionsRepository.findActiveByMachineId(machine.id);
    if (activeMachineSession) {
        throw new Error(
            `La máquina ya está ocupada por la sesión ${activeMachineSession.id}`,
        );
    }

    /* =====================================================
     ACTIVE CLIENT SESSION
  ===================================================== */

    const activeClientSession = machineSessionsRepository.findActiveByClientId(
        client.id,
    );
    if (activeClientSession) {
        throw new Error(
            `El cliente ya tiene una sesión activa en ${activeClientSession.machine_code}`,
        );
    }

    const opening = await readSessionCredit(machine.id);
    if (opening.credit.totalCents !== 0) throw new Error("MACHINE_PREEXISTING_CREDIT");
    // Una configuración pudo perder vigencia durante la lectura del gateway.
    // Las asignaciones/promociones posteriores tampoco deben iniciar crédito nuevo.
    assertOperationReady();

    /* =====================================================
     PROMOTION REFRESH
  ===================================================== */

    const promotionRefresh = refreshClientPromotions(client.id);
    console.log("[PROMOTION REFRESH]", {
        clientId: client.id,
        expiredAvailableCount: promotionRefresh.expiredAvailableCount,
        expiredActive: Boolean(promotionRefresh.expiredActive),
        activatedNext: promotionRefresh.activatedNext,
        activePromotion: promotionRefresh.activePromotion?.id ?? null,
    });

    /* =====================================================
     AUTO ASSIGN
  ===================================================== */

    const promotionAssignment = autoAssignPromotions(client.id);
    console.log("[PROMOTION AUTO ASSIGN]", {
        clientId: client.id,
        assignedCount: promotionAssignment.assignedCount,
        assignedPromotions: promotionAssignment.assignedPromotions,
        activePromotion: promotionAssignment.activePromotion?.id ?? null,
    });

    /* =====================================================
     REFRESH CLIENT
  ===================================================== */

    client = findClientById(client.id);
    if (!client) {
        throw new Error("CLIENT_NOT_FOUND_AFTER_PROMOTIONS");
    }

    /* =====================================================
     ACTIVE PROMOTION
  ===================================================== */

    const activePromotion = clientPromotionsRepository.findActiveByClientId(
        client.id,
    );

    /*
     * COMPLETED significa que el wagering ya se cumplió.
     * Si todavía existe promotion_balance, esa misma
     * promoción sigue respaldando saldo jugable.
     */
    const playablePromotion =
        activePromotion ??
        clientPromotionsRepository.findPlayableByClientId(client.id);

    /* =====================================================
     CLIENT BALANCES
  ===================================================== */

    const balance = toMoney(client.balance);
    const promotionBalance = toMoney(client.promotion_balance);
    const promotionWithdrawableBalance = toMoney(
        client.promotion_withdrawable_balance,
    );
    const courtesyBalance = toMoney(client.courtesy_balance);

    /*
     * AFT solo puede transferir montos compatibles con la
     * denominación de la máquina. Cualquier residuo menor a
     * una denominación permanece en la wallet y NO debe hacer
     * fallar la sesión.
     */
    const transferableBalance = quantizeToDenomination(
        balance,
        denomination,
        "floor",
    );
    // promotion_balance es capital ya acreditado: volver a jugarlo no es otra entrega.
    // Se conserva su vigencia final, aunque haya terminado el horario diario de asignación.
    const transferablePromotionBalance =
        playablePromotion && campaignAllowsExistingFunds(playablePromotion)
            ? quantizeToDenomination(promotionBalance, denomination, "floor")
            : 0;
    const transferableCourtesyBalance = quantizeToDenomination(
        courtesyBalance,
        denomination,
        "floor",
    );
    const transferablePromotionWithdrawableBalance = quantizeToDenomination(
        promotionWithdrawableBalance,
        denomination,
        "floor",
    );
    const locked = getReplayBalance(playablePromotion?.id);
    const transferableLockedBalance = locked.eligible
        ? quantizeToDenomination(
              locked.availableCents / 100,
              denomination,
              "floor",
          )
        : 0;
    const totalAvailable = toMoney(
        transferablePromotionBalance +
            transferableLockedBalance +
            transferableCourtesyBalance +
            transferableBalance +
            transferablePromotionWithdrawableBalance,
    );
    if (totalAvailable <= 0) {
        throw new Error("CLIENT_WITHOUT_AVAILABLE_FUNDS");
    }

    /*
     * promotion_balance puede estar respaldado por una
     * promoción ACTIVE o COMPLETED. COMPLETED solo significa
     * que el requisito de wagering terminó.
     */
    if (promotionBalance > 0 && !playablePromotion) {
        throw new Error("PROMOTION_BALANCE_WITHOUT_PLAYABLE_PROMOTION");
    }

    /* =====================================================
     SELECT INITIAL FUND SOURCE
      Se utiliza solamente para determinar cuánto
     solicitar automáticamente.
      Prioridad:
         balance
         promotion
         courtesy
  ===================================================== */

    let initialFundSource = null;
    let automaticLoadAmount = 0;
    if (transferableBalance > 0) {
        initialFundSource = "balance";
        automaticLoadAmount = transferableBalance;
    } else if (transferablePromotionBalance > 0) {
        initialFundSource = "promotion";
        automaticLoadAmount = transferablePromotionBalance;
    } else if (transferableLockedBalance > 0) {
        initialFundSource = "promotion_locked";
        automaticLoadAmount = transferableLockedBalance;
    } else if (transferableCourtesyBalance > 0) {
        initialFundSource = "courtesy";
        automaticLoadAmount = transferableCourtesyBalance;
    } else {
        initialFundSource = "promotion_withdrawable";
        automaticLoadAmount = transferablePromotionWithdrawableBalance;
    }
    if (automaticLoadAmount <= 0) {
        throw new Error("CLIENT_WITHOUT_AVAILABLE_FUNDS");
    }

    /* =====================================================
     START METERS
  ===================================================== */

    const meters = await refreshMachineMeters(machine.id);
    console.log("[SESSION START METERS]", {
        coinIn: meters.coinIn,
        coinOut: meters.coinOut,
        gamesPlayed: meters.gamesPlayed,
    });

    /* =====================================================
     CREATE SESSION
  ===================================================== */

    // Apertura: no usar el reloj de Windows para juzgar LP1F de Raspberry.
    // Esta llamada exige un resultado fresco del motor y respuesta firmada.
    const accounting = await refreshMachineAccounting(machine.id);
    if (opening.unit !== accounting.value || !sameMeters(meters, opening.meters))
        throw new Error("SESSION_CREDIT_METERS_CHANGED");
    // Revalidar después de consultas async antes del INSERT de una sesión nueva.
    assertOperationReady();
    const result = machineSessionsRepository.createSession({
        machine_id: machine.id,
        client_id: client.id,
        client_promotion_id: playablePromotion?.id ?? null,
        card_uid: client.card_uid ?? cardUid ?? null,
        denomination,
        sas_denomination_code: sasDenominationCode,
        balance_used: 0,
        promotion_used: 0,
        promotion_withdrawable_used: 0,
        courtesy_used: 0,
        initial_balance: balance,
        initial_promotion_balance: promotionBalance,
        initial_promotion_withdrawable_balance: promotionWithdrawableBalance,
        initial_courtesy_balance: courtesyBalance,
        coin_in_start: meters.coinIn ?? null,
        coin_out_start: meters.coinOut ?? null,
        games_played_start: meters.gamesPlayed ?? null,
    });
    if (!result?.lastInsertRowid) {
        throw new Error("No se pudo crear la sesión");
    }
    const session = machineSessionsRepository.findById(
        Number(result.lastInsertRowid),
    );
    if (!session) {
        throw new Error("No se pudo recuperar la sesión");
    }
    captureSessionContext(session, accounting);
    appendSessionEvent(session.id, "opening_credit_verified", {
        accounting: { assetNumber: opening.credit.assetNumber, totalCents: 0, rawResponseHex: opening.credit.rawResponseHex }
    });
    captureReplaySession(session);

    /* Una carga física con desglose por cartera: evita que un fallo entre
       transferencias deje sólo parte del saldo inicial dentro de la máquina. */

    console.log("[RFID AUTO LOAD]", {
        sessionId: session.id,
        clientId: client.id,
        clientPromotionId: playablePromotion?.id ?? null,
        source: "multi-wallet",
        amount: totalAvailable,
        promotionBalance,
        courtesyBalance,
        balance,
        promotionWithdrawableBalance,
    });
    const automaticFundLoads = [];
    try {
        const fundLoad = await machineFundsService.requestLoadFunds({
            machineSessionId: session.id,
            amount: totalAvailable,
            combineWallets: true,
        });
        const confirmedLoad = machineFundLoadsRepository.findById(
            fundLoad.fundLoad.id,
        );
        if (confirmedLoad?.status !== "completed") {
            throw new Error("SESSION_INITIAL_LOAD_NOT_CONFIRMED");
        }
        automaticFundLoads.push({ ...fundLoad, fundLoad: confirmedLoad });
    } catch (error) {
        console.error("[RFID AUTO LOAD ERROR]", {
            sessionId: session.id,
            source: "multi-wallet",
            amount: totalAvailable,
            error: error.message,
        });
        error.sessionId = session.id;
        error.machineId = session.machine_id;
        try {
            if (machineSessionsRepository.findById(session.id)?.status === "active") cancelSession(session.id);
        } catch (cancelError) {
            console.error("[RFID AUTO LOAD ROLLBACK ERROR]", cancelError);
        }
        throw error;
    }
    console.log("[RFID AUTO LOAD CREATED]", {
        sessionId: session.id,
        source: "multi-wallet",
        requestedAmount: totalAvailable,
        queuedLoads: automaticFundLoads.map((item) => {
            return {
                source: item.source,
                fundLoadId: item.fundLoad?.id ?? null,
                commandId: item.command?.id ?? null,
                amount: item.loadedAmount ?? null,
            };
        }),
    });
    return {
        session,
        promotions: {
            refresh: promotionRefresh,
            assignment: promotionAssignment,
            active: activePromotion ?? null,
        },
        client: {
            id: client.id,
            nombre: client.nombre,
            primer_apellido: client.primer_apellido,
            segundo_apellido: client.segundo_apellido,
            card_uid: client.card_uid,
            category: client.category ?? null,
            balance,
            promotion_balance: promotionBalance,
            promotion_withdrawable_balance: promotionWithdrawableBalance,
            courtesy_balance: courtesyBalance,
            total_playable: totalAvailable,
        },
        machine: {
            id: machine.id,
            machine_code: machine.machine_code,
            name: machine.name,
            denomination,
            sas_denomination_code: sasDenominationCode,
            sas_online: machine.sas_online,
            sas_address: machine.sas_address,
        },
        initialFundSource,
        // Abrir una sesión y encolar AFT NO significa que ya existan fondos
        // confirmados: el heartbeat entrega el comando de forma asíncrona.
        fundingStatus: "pending_confirmation",
        automaticFundLoad: automaticFundLoads[0] ?? null,
        automaticFundLoads,
    };
};

/* =========================================================
   SOURCE INDICATORS FROM METER TIMELINE

   En una sesión mixed NO podemos repartir coin-in / coin-out
   usando solamente el total cargado al cierre. Las cargas AFT
   ocurren en momentos distintos y la fuente activa puede cambiar.

   Reconstruimos la línea de tiempo con:
       - machine_fund_loads.completed_date/completed_time
       - machine_meters snapshots
       - meters iniciales/finales de la sesión

   Cada delta de meters se atribuye a la fuente cuya carga AFT más
   reciente ya estaba completada en ese instante.

   Si no hay snapshots suficientes, devolvemos null y el cierre usa
   el cálculo legacy como fallback. Nunca repartimos coin-out de una
   sesión mixed proporcionalmente.
========================================================= */

/* =========================================================
   CLOSE SESSION
========================================================= */

const closeSession = async (sessionId) => {
    const id = normalizeId(sessionId, "ID de sesión inválido");
    return withSessionClosing(id, () => {
        return performSessionClosing(id);
    });
};
const resumeConfirmedSession = async (sessionId) => {
    const id = normalizeId(sessionId, "ID de sesión inválido");
    return withSessionClosing(id, () => {
        return performSessionClosing(id, true);
    });
};
const performSessionClosing = async (sessionId, automatic = false) => {
    const id = normalizeId(sessionId, "ID de sesión inválido");

    /* =====================================================
     SESSION
  ===================================================== */

    const session = machineSessionsRepository.findById(id);
    if (!session) {
        throw new Error("Sesión no encontrada");
    }
    if (session.status !== "active") {
        throw new Error("La sesión ya está cerrada");
    }
    assertSessionNotRecovering(session.id);
    assertSessionClosing(session.id);
    if (automatic) {
        assertAutomaticClosureAllowed(session.id);
    }
    const resolution = approvedSessionResolution(session.id);
    await waitForPendingFundLoads(session);
    assertNoUnknownLoads(session.id);

    /* =====================================================
     FUNDING
  ===================================================== */

    const sessionFunding = getSessionFunding(session.id);
    if (!sessionFunding) {
        throw new Error("SESSION_WITHOUT_COMPLETED_FUND_LOAD");
    }
    const fundSource = sessionFunding.source;
    const loadedBySource = sessionFunding.bySource ?? {
        promotion: 0,
        promotion_locked: 0,
        promotion_withdrawable: 0,
        courtesy: 0,
        balance: 0,
    };
    const totalLoaded = sessionFunding.totalLoaded;
    if (totalLoaded <= 0) {
        throw new Error("SESSION_WITHOUT_LOADED_FUNDS");
    }

    /* =====================================================
     CLIENT
  ===================================================== */

    const client = findClientById(session.client_id);
    if (!client) {
        throw new Error("Cliente no encontrado");
    }
    console.log("[SESSION FUND SOURCE]", {
        sessionId: session.id,
        source: fundSource,
        totalLoaded,
    });

    /* =====================================================
     END METERS
  ===================================================== */

    let savedSnapshot = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_cashout_snapshots
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    if (
        savedSnapshot &&
        savedSnapshot.session_created_at !== session.created_at
    ) {
        throw new Error("SESSION_SNAPSHOT_IDENTITY_CONFLICT");
    }
    // Una fotografía de un intento SIN retiro no congela el juego para siempre.
    // Una vez reservado el AFT se mantiene exactamente su fotografía original.
    const meters =
        session.cashout_transaction_id && savedSnapshot
            ? JSON.parse(savedSnapshot.meters_json)
            : await refreshMachineMeters(session.machine_id);
    if (!session.cashout_transaction_id) {
        db.prepare(
            `
        INSERT INTO
            session_cashout_snapshots
        VALUES
            (?, ?, ?, ?)
        ON CONFLICT (session_id) DO UPDATE
        SET
            meters_json = excluded.meters_json,
            created_at = excluded.created_at
        `,
        ).run(
            session.id,
            session.created_at,
            JSON.stringify(meters),
            new Date().toISOString(),
        );
    }
    if (
        resolution &&
        ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
            return meters[key] !== resolution.plan.meters[key];
        })
    ) {
        throw new Error("RESOLUTION_GAME_CHANGED_REBUILD_PROPOSAL");
    }
    const coinInStart = nullableNumber(session.coin_in_start);
    const coinOutStart = nullableNumber(session.coin_out_start);
    const gamesPlayedStart = nullableNumber(session.games_played_start);
    const coinInEnd = nullableNumber(meters.coinIn);
    const coinOutEnd = nullableNumber(meters.coinOut);
    const gamesPlayedEnd = nullableNumber(meters.gamesPlayed);
    if (coinInStart === null || coinInEnd === null) {
        throw new Error("COIN_IN_NOT_AVAILABLE");
    }
    const coinInDelta = coinInEnd - coinInStart;
    const coinOutDelta =
        coinOutStart !== null && coinOutEnd !== null
            ? coinOutEnd - coinOutStart
            : null;
    const gamesPlayedDelta =
        gamesPlayedStart !== null && gamesPlayedEnd !== null
            ? gamesPlayedEnd - gamesPlayedStart
            : null;
    if (coinInDelta < 0) {
        throw new Error("INVALID_COIN_IN_DELTA");
    }
    if (coinOutDelta !== null && coinOutDelta < 0) {
        throw new Error("INVALID_COIN_OUT_DELTA");
    }
    if (gamesPlayedDelta !== null && gamesPlayedDelta < 0) {
        throw new Error("INVALID_GAMES_PLAYED_DELTA");
    }

    /* =====================================================
     DENOMINATION
  ===================================================== */

    // Reconsultar LP1F antes de liquidar una sesión, incluso si el último
    // heartbeat sólo incluía medidores. No utiliza B1 como unidad contable.
    await refreshMachineAccounting(session.machine_id);
    if (automatic && session.last_incident_code === "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING") {
        const currentMeters = await refreshMachineMeters(session.machine_id);
        for (const key of ["coinIn", "coinOut", "gamesPlayed"]) {
            if (currentMeters[key] !== meters[key]) {
                throw new Error("AUTOMATIC_CLOSURE_METERS_CHANGED");
            }
        }
        const credit = latestTelemetry(session.machine_id)?.credit;
        const age = Date.now() - Date.parse(credit?.updatedAt);
        if (
            !credit?.verified ||
            credit.totalCents !== 0 ||
            !Number.isFinite(age) ||
            age < -5000 ||
            age > 60000
        ) {
            throw new Error("AUTOMATIC_CLOSURE_ZERO_CREDIT_REQUIRED");
        }
    }

    // La unidad de los contadores se obtuvo con LP 1F al abrir la sesión.
    // No utilizar aquí la denominación de juego B1 ni inferir una unidad retroactiva.
    // Recuperar un recibo YA solicitado no crea otro retiro. Incluso una sesión
    // antigua sin unidad contable debe conservar la evidencia física recuperable.
    const existingCashout =
        resolution?.mode !== "administrative_credit" &&
        session.cashout_transaction_id
            ? await recoverExistingCashout(
                  session.machine_id,
                  session.id,
                  session.cashout_transaction_id,
              )
            : null;
    let accounting;
    try {
        accounting = accountingForSession(session);
    } catch (error) {
        if (
            error.message !== "SESSION_ACCOUNTING_BASELINE_REQUIRED" ||
            !existingCashout
        ) {
            throw error;
        }

        // Sólo reconciliar una sesión histórica cuyo AFT original está confirmado.
        // La unidad LP1F se vuelve a consultar, sin realizar otro retiro ni carga.
        // La lectura de apertura faltante NO se inventa ni se reescribe.
        await refreshMachineMeters(session.machine_id);
        accounting = historicalAccountingForSession(
            session,
            existingCashout,
            meters,
        );
    }
    const denomination = accounting.value;
    if (resolution && denomination !== resolution.plan.accounting.value) {
        throw new Error("RESOLUTION_ACCOUNTING_CHANGED");
    }
    const coinInAmount = toMoney(coinInDelta * denomination);
    const coinOutAmount =
        coinOutDelta === null ? null : toMoney(coinOutDelta * denomination);
    const machineWin =
        coinOutAmount === null ? null : toMoney(coinInAmount - coinOutAmount);
    console.log("[SESSION METERS DELTA]", {
        coinInStart,
        coinInEnd,
        coinInDelta,
        coinInAmount,
        coinOutStart,
        coinOutEnd,
        coinOutDelta,
        coinOutAmount,
        gamesPlayedStart,
        gamesPlayedEnd,
        gamesPlayedDelta,
        denomination,
        machineWin,
    });
    if (coinOutDelta === null || gamesPlayedDelta === null) {
        throw new Error("SESSION_METERS_INCOMPLETE");
    }
    /*
     * No decidir la atribución de carteras antes de recuperar el crédito.
     * La máquina sólo transfiere el disponible físico: no conoce nuestras
     * carteras. Los medidores, recibos y cargas siguen siendo evidencia.
     *
     * Si la distribución no es verificable, el retiro SAS se conserva con
     * su ID y recibo; la contabilidad se resuelve después con autorización.
     * No se acreditará ni un centavo a una cartera sin atribución.
     */

    /* =====================================================
     CASHOUT
      Todavía no modificamos contabilidad SQLite.
      Si SAS falla:
         sesión sigue active
         wagering no se registra
         wallets no cambian
  ===================================================== */

    /*
     * IDEMPOTENCIA DEL CASHOUT
     *
     * 1. Si la sesión ya tiene transactionId:
     *      -> conciliamos ese mismo AFT.
     *
     * 2. Si no tiene:
     *      -> generamos uno,
     *      -> lo persistimos ANTES de enviar a SAS,
     *      -> después ejecutamos el cashout.
     *
     * Nunca generamos un segundo cashout para una sesión
     * que ya tiene uno reservado.
     */

    assertSessionClosing(session.id);
    if (automatic) {
        assertAutomaticClosureAllowed(session.id);
    }
    let cashoutTransactionId = String(
        session.cashout_transaction_id ?? "",
    ).trim();
    let cashout;
    if (resolution?.mode === "administrative_credit") {
        // Aprobación explícita: registrar devolución administrativa, nunca prueba SAS ficticia.
        cashout = {
            transactionId: session.cashout_transaction_id || null,
            amount: resolution.plan.money.returned / 100,
            administrative: true,
        };
    } else if (cashoutTransactionId) {
        cashout =
            existingCashout ||
            (await recoverExistingCashout(
                session.machine_id,
                session.id,
                cashoutTransactionId,
            ));
    } else {
        const live = await readSessionCredit(session.machine_id, resolution?.id);
        if (!sameMeters(meters, live.meters) || live.unit !== denomination)
            throw recordCreditIncident(session, "SESSION_CREDIT_METERS_CHANGED");
        const opening = db.prepare("SELECT detail_json FROM machine_session_events WHERE session_id=? AND event_type='opening_credit_verified' ORDER BY id LIMIT 1").get(session.id);
        const expectedAsset = JSON.parse(opening?.detail_json || "null")?.accounting?.assetNumber;
        const expected = expectedCredit(session, totalLoaded, meters, denomination);
        if ((expectedAsset && expectedAsset !== live.credit.assetNumber) || expected !== live.credit.totalCents)
            throw recordCreditIncident(session, "SESSION_PHYSICAL_CREDIT_MISMATCH", {
                expectedCents: expected, physicalCents: live.credit.totalCents
            });
        meters.creditGuard = { expectedCents: expected, assetNumber: live.credit.assetNumber };
        assertSessionClosing(session.id);
        db.prepare("UPDATE session_cashout_snapshots SET meters_json = ? WHERE session_id = ? AND session_created_at = ?")
            .run(JSON.stringify(meters), session.id, session.created_at);
        cashoutTransactionId = createCashoutTransactionId(session.id);
        const reserveResult =
            machineSessionsRepository.reserveCashoutTransactionId({
                id: session.id,
                transaction_id: cashoutTransactionId,
            });
        if (reserveResult.changes !== 1) {
            const reservedSession = machineSessionsRepository.findById(
                session.id,
            );
            const existingTransactionId = String(
                reservedSession?.cashout_transaction_id ?? "",
            ).trim();
            if (!existingTransactionId) {
                throw new Error("SESSION_CASHOUT_RESERVATION_FAILED");
            }
            cashoutTransactionId = existingTransactionId;
            cashout = await recoverExistingCashout(
                session.machine_id,
                session.id,
                cashoutTransactionId,
            );
        } else {
            cashout = await cashoutMachineAll(
                session.machine_id,
                session.id,
                cashoutTransactionId,
            );
        }
    }
    let returnedAmount = toMoney(cashout.amount);
    let creditSplit = null;
    if (!cashout.administrative) {
        const expected = expectedCredit(session, totalLoaded, meters, denomination);
        const receiptCents = moneyToCents(returnedAmount);
        const current = await readSessionCredit(session.machine_id, resolution?.id);
        if (!sameMeters(meters, current.meters) || current.unit !== denomination ||
            current.credit.totalCents !== 0 || (cashout.assetNumber && cashout.assetNumber !== current.credit.assetNumber)) {
            throw recordCreditIncident(session, "SESSION_RECEIPT_AMOUNT_REVIEW", {
                expectedCents: expected, receiptCents, transactionId: cashoutTransactionId
            });
        }
        if (receiptCents !== expected) {
            try {
                if (resolution || !existingCashout) throw new Error("REVIEW_REQUIRED");
                creditSplit = verifiedCreditSplit(session, sessionFunding.loads, current, expected);
            } catch {
                throw recordCreditIncident(session, "SESSION_RECEIPT_AMOUNT_REVIEW", {
                    expectedCents: expected, receiptCents, transactionId: cashoutTransactionId
                });
            }
            returnedAmount = creditSplit.customerCents / 100;
        }
    }
    console.log("[SESSION CASHOUT RESULT]", cashout);

    /* =====================================================
     ATRIBUCIÓN CONTABLE DESPUÉS DEL RETIRO
      El AFT confirmado se encuentra persistido en
     sas_cashout_dispatch_audit. Si falta evidencia para repartir
     fondos mixtos, conservamos la sesión activa y el dinero
     recuperado como pendiente, SIN acreditar wallets ni wagering.
     El administrador puede reanudar usando el mismo ID de retiro.
  ===================================================== */

    /*
     * Conservar la causa precisa de la atribución pendiente. No almacenar
     * credenciales ni objetos HTTP en el expediente, sólo códigos controlados.
     */
    let sourceReason = "SOURCE_HISTORY_INCOMPLETE";
    const sourceAttribution =
        resolution?.plan.allocation.attribution ??
        (fundSource === "mixed" || session.promotion_replay_version === 1
            ? buildMeterSourceAttribution({
                  session,
                  fundLoads: sessionFunding.loads,
                  coinInEnd,
                  coinOutEnd,
                  denomination,
                  onReview: ({ code }) => {
                      if (/^[A-Z0-9_]{1,120}$/.test(code || "")) {
                          sourceReason = code;
                      }
                  },
              })
            : null);
    if (
        !resolution &&
        requiresSourceSettlementReview({
            source:
                session.promotion_replay_version === 1 ? "mixed" : fundSource,
            wageredAmount: coinInAmount,
            attribution: sourceAttribution,
        })
    ) {
        const incidentCode = "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING";
        const recordedAt = new Date().toISOString();
        // Sólo metadata: nunca editar el principal, premios o saldos aquí.
        db.prepare(
            `
        UPDATE machine_sessions
        SET
            had_incident = 1,
            reconciliation_status = 'incident',
            incident_started_at = COALESCE(incident_started_at, ?),
            last_incident_code = ?
        WHERE
            id = ?
            AND status = 'active'
        `,
        ).run(recordedAt, incidentCode, session.id);
        appendSessionEvent(session.id, "cashout_confirmed_source_pending", {
            code: incidentCode,
            causeCode: sourceReason,
            machineId: session.machine_id,
            transactionId: cashoutTransactionId,
            phase: "withdrawn_pending_wallet_attribution",
        });
        console.warn("[SESSION SOURCE REVIEW]", {
            sessionId: session.id,
            reason: sourceReason,
            cashoutTransactionId,
            amount: returnedAmount,
        });
        const error = new Error(incidentCode);
        error.causeCode = sourceReason;
        error.sessionId = session.id;
        error.machineId = session.machine_id;
        error.cashoutTransactionId = cashoutTransactionId;
        error.cashoutAmount = returnedAmount;
        error.operatorPath = `operacionesSas.html?sessionId=${session.id}`;
        throw error;
    }

    /* =====================================================
     SQLITE SETTLEMENT
  ===================================================== */

    const transaction = db.transaction(() => {
        // Se registra dentro del mismo COMMIT de carteras: si la liquidación
        // falla también se revierte la resolución automática de la incidencia.
        if (automatic && session.last_incident_code === "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING") {
            assertAutomaticClosureAllowed(session.id);
            db.prepare(
                `
        UPDATE machine_sessions
        SET
            reconciliation_status = 'resolved',
            resolution_kind = 'evidence_recovery',
            incident_resolved_at = ?
        WHERE
            id = ?
            AND status = 'active'
        `,
            ).run(new Date().toISOString(), session.id);
            appendSessionEvent(session.id, "automatic_source_settlement", {
                transactionId: cashoutTransactionId,
                reason: "VERIFIED_SOURCE_EVIDENCE",
                amount: returnedAmount,
            });
        }
        /* =========================================
       RELOAD SESSION
    ========================================= */

        assertSessionClosing(session.id);
        assertSessionNotRecovering(session.id);
        if (automatic) {
            assertAutomaticClosureAllowed(session.id);
        }
        const currentSession = machineSessionsRepository.findById(session.id);
        if (!currentSession || currentSession.status !== "active") {
            throw new Error("SESSION_NOT_ACTIVE");
        }

        /* =========================================
       SOURCE METER ATTRIBUTION
        Para sesiones mixed intentamos reconstruir
       coin-in / coin-out con la línea de tiempo real
       de cargas AFT + snapshots SAS.
    ========================================= */

        if (resolution) {
            approvedSessionResolution(currentSession.id); // lease vigente dentro del COMMIT
            assertResolutionSnapshotMatches(resolution);
        }
        const meterSourceAttribution = sourceAttribution;
        // Una carga mixta no puede caer en el algoritmo legacy por prioridad
        // cuando faltan pruebas. La recuperación física ya está protegida
        // con su ID; el asiento requiere atribución completa o aprobación.
        if (
            requiresSourceSettlementReview({
                source: fundSource,
                wageredAmount: coinInAmount,
                attribution: meterSourceAttribution,
            })
        ) {
            throw new Error("SESSION_SOURCE_ATTRIBUTION_REQUIRES_REVIEW");
        }
        console.log("[SESSION SOURCE ATTRIBUTION]", meterSourceAttribution);
        // Política versionada: liquida el suborigen sin cambiar sesiones históricas.
        if (creditSplit) {
            // Mismo COMMIT que las carteras. El recibo SAS conserva el importe físico íntegro.
            db.prepare(`INSERT INTO machine_session_events (session_id, event_type, detail_json, created_at)
                VALUES (?, 'previous_credit_held', ?, ?)`).run(session.id, JSON.stringify(creditSplit), new Date().toISOString());
            db.prepare(`UPDATE machine_sessions SET had_incident=1, reconciliation_status='resolved',
                resolution_kind='evidence_recovery', incident_started_at=COALESCE(incident_started_at, ?),
                incident_resolved_at=?, last_incident_code='PREVIOUS_MACHINE_CREDIT_HELD' WHERE id=?`)
                .run(new Date().toISOString(), new Date().toISOString(), session.id);
        }
        if (currentSession.promotion_replay_version === 1) {
            const settlement = settleReplaySession({
                session: currentSession,
                attribution: meterSourceAttribution,
                returnedAmount,
                cashout,
                coinInAmount,
                coinOutAmount,
                coinInEnd,
                coinOutEnd,
                gamesPlayedEnd,
                coinInDelta,
                coinOutDelta,
                gamesPlayedDelta,
                accountingValue: denomination,
                creditWallet,
                resolution,
            });
            if (resolution) {
                finalizeApprovedResolution(resolution, settlement);
            }
            return settlement;
        }

        /* =========================================
       WAGER ACTIVITY
        Preferimos la reconstrucción temporal.
       Si no está disponible, mantenemos el fallback
       legacy por prioridad:
           balance -> promotion -> courtesy
    ========================================= */

        const wagerBySource = {
            promotion: 0,
            promotion_withdrawable: 0,
            courtesy: 0,
            balance: 0,
        };
        const wagerPriority = [
            "balance",
            "promotion",
            "courtesy",
            "promotion_withdrawable",
        ];
        if (meterSourceAttribution?.coinInBySource) {
            for (const source of wagerPriority) {
                wagerBySource[source] = toMoney(
                    meterSourceAttribution.coinInBySource[source],
                );
            }
        } else {
            let wagerRemaining = coinInAmount;
            for (const source of wagerPriority) {
                if (wagerRemaining <= 0 || loadedBySource[source] <= 0) {
                    continue;
                }
                const allocated = toMoney(
                    Math.min(wagerRemaining, loadedBySource[source]),
                );
                wagerBySource[source] = allocated;
                wagerRemaining = toMoney(wagerRemaining - allocated);
            }
            if (wagerRemaining > 0) {
                const lastPlayableSource = [...wagerPriority]
                    .reverse()
                    .find((source) => {
                        return loadedBySource[source] > 0;
                    });
                if (lastPlayableSource) {
                    wagerBySource[lastPlayableSource] = toMoney(
                        wagerBySource[lastPlayableSource] + wagerRemaining,
                    );
                }
            }
        }
        for (const source of wagerPriority) {
            const wagerAmount = wagerBySource[source];
            if (wagerAmount <= 0) {
                continue;
            }
            const wagerActivity = sessionFundActivityRepository.addWagered({
                machine_session_id: currentSession.id,
                fund_type: source,
                amount: wagerAmount,
            });
            if (wagerActivity.changes !== 1) {
                throw new Error("SESSION_WAGER_ACTIVITY_FAILED");
            }
        }

        /* =========================================
       PROMOTION WAGER
    ========================================= */

        let promotion = null;
        let promotionCompleted = false;
        let promotionRemaining = 0;
        if (loadedBySource.promotion > 0) {
            if (!currentSession.client_promotion_id) {
                throw new Error("SESSION_PROMOTION_NOT_LINKED");
            }
            promotion = clientPromotionsRepository.findById(
                currentSession.client_promotion_id,
            );
            if (!promotion) {
                throw new Error("CLIENT_PROMOTION_NOT_FOUND");
            }
            if (
                Number(promotion.client_id) !== Number(currentSession.client_id)
            ) {
                throw new Error("SESSION_PROMOTION_CLIENT_MISMATCH");
            }
            if (!["active", "completed"].includes(promotion.status)) {
                throw new Error("PROMOTION_NOT_SETTLEABLE");
            }

            /*
             * La promoción debería entrar aquí
             * como ACTIVE.
             * COMPLETED solamente se tolera como
             * defensa/idempotencia de estados
             * preexistentes.
             */
            // El avance confirmado durante el juego ya forma parte del acumulado.
            // Aplicar sólo la diferencia hasta el total comprobado al cerrar;
            // repetir esta liquidación no puede sumar wagering otra vez.
            if (wagerBySource.promotion > 0) {
                registerPromotionWagerProgress({
                    sessionId: currentSession.id,
                    promotionId: promotion.id,
                    attributedAmount: wagerBySource.promotion,
                    coinInEnd,
                    accountingValue: denomination,
                    evidenceSource: resolution
                        ? "ADMINISTRATIVE_SESSION_SETTLEMENT"
                        : "SESSION_FINAL_SETTLEMENT",
                });
                promotion = clientPromotionsRepository.findById(promotion.id);
            }
            if (
                !getCampaignState(promotion).expired &&
                promotion.status === "active" &&
                toMoney(promotion.remaining_amount) === 0
            ) {
                const completeResult = clientPromotionsRepository.markCompleted(
                    promotion.id,
                );
                if (completeResult.changes !== 1) {
                    throw new Error("PROMOTION_COMPLETE_FAILED");
                }
                promotion = clientPromotionsRepository.findById(promotion.id);
            }
            promotionCompleted =
                promotion.status === "completed" &&
                !getCampaignState(promotion).expired;
            promotionRemaining = toMoney(promotion.remaining_amount);
        }

        /* =========================================
       SOURCE ACCOUNTING
        - wagerBySource = coin-in por wallet
       - winBySource   = coin-out SAS por wallet
       - machine win por wallet = principal jugado,
         limitado al principal cargado
    ========================================= */

        const winBySource = {
            balance: 0,
            promotion: 0,
            courtesy: 0,
            promotion_withdrawable: 0,
        };
        if (meterSourceAttribution?.coinOutBySource) {
            for (const source of wagerPriority) {
                winBySource[source] = toMoney(
                    meterSourceAttribution.coinOutBySource[source],
                );
            }
        } else if ((coinOutAmount ?? 0) > 0) {
            const fallbackSource =
                fundSource !== "mixed" && wagerPriority.includes(fundSource)
                    ? fundSource
                    : [...wagerPriority].reverse().find((source) => {
                          return wagerBySource[source] > 0;
                      });
            if (fallbackSource) {
                winBySource[fallbackSource] = toMoney(coinOutAmount);
            }
        }
        const consumedBySource = {
            balance: toMoney(
                Math.min(loadedBySource.balance, wagerBySource.balance),
            ),
            promotion: toMoney(
                Math.min(loadedBySource.promotion, wagerBySource.promotion),
            ),
            courtesy: toMoney(
                Math.min(loadedBySource.courtesy, wagerBySource.courtesy),
            ),
            promotion_withdrawable: toMoney(
                Math.min(
                    loadedBySource.promotion_withdrawable,
                    wagerBySource.promotion_withdrawable,
                ),
            ),
        };
        const principalReturnedBySource = {
            balance: toMoney(loadedBySource.balance - consumedBySource.balance),
            promotion: toMoney(
                loadedBySource.promotion - consumedBySource.promotion,
            ),
            courtesy: toMoney(
                loadedBySource.courtesy - consumedBySource.courtesy,
            ),
            promotion_withdrawable: toMoney(
                loadedBySource.promotion_withdrawable -
                    consumedBySource.promotion_withdrawable,
            ),
        };
        const principalReturned = toMoney(
            Object.values(principalReturnedBySource).reduce((sum, value) => {
                return sum + value;
            }, 0),
        );

        /*
         * PREMIOS BRUTOS VS PREMIOS TODAVÍA DISPONIBLES
         *
         * coinOut representa todos los premios pagados durante la sesión.
         * Una parte de esos premios puede haberse vuelto a apostar antes
         * del cierre. Esa parte debe conservarse como estadística de
         * winnings, pero NO debe volver a acreditarse a la wallet.
         *
         * Ejemplo:
         *   loaded = 375
         *   coinIn = 575
         *   coinOut = 200
         *
         * Los 200 de premios fueron completamente reciclados:
         *   crédito final = 375 + 200 - 575 = 0
         */
        const conventionalWinnings = toMoney(
            Object.values(winBySource).reduce((sum, value) => {
                return sum + value;
            }, 0),
        );
        const consumed = toMoney(
            Object.values(consumedBySource).reduce((sum, value) => {
                return sum + value;
            }, 0),
        );

        /*
         * CRÉDITO FINAL REAL DE LA SESIÓN
         *
         * Identidad SAS:
         *   finalCredit = loaded + coinOut - coinIn
         *
         * Ojo: coinOut son premios BRUTOS. Una parte puede haberse
         * vuelto a apostar aun cuando coinIn <= totalLoaded. Por eso
         * NO podemos detectar premios reapostados solamente con
         * (coinIn - totalLoaded).
         */
        const expectedFinalCredit = toMoney(
            Math.max(0, totalLoaded + (coinOutAmount ?? 0) - coinInAmount),
        );
        const theoreticalSettleableWinningsTotal = toMoney(
            Math.max(0, expectedFinalCredit - principalReturned),
        );

        /*
         * PREMIOS DISPONIBLES POR FUENTE
         *
         * Si la reconstrucción temporal fue completa usamos el
         * bankroll final real por fuente.
         *
         * promotion es especial: sus ganancias nunca regresaron
         * al bankroll jugable. Por eso lockedPromotionWinnings
         * representa exactamente la bolsa promocional bloqueada
         * que salió físicamente de la máquina.
         */
        let settleableWinningsBySource;
        if (
            meterSourceAttribution?.endingCreditBySource &&
            meterSourceAttribution?.lockedPromotionWinnings !== null &&
            meterSourceAttribution?.lockedPromotionWinnings !== undefined
        ) {
            const endingCreditBySource =
                meterSourceAttribution.endingCreditBySource;
            settleableWinningsBySource = {
                balance: toMoney(
                    Math.max(
                        0,
                        endingCreditBySource.balance -
                            principalReturnedBySource.balance,
                    ),
                ),
                promotion: toMoney(
                    meterSourceAttribution.lockedPromotionWinnings,
                ),
                courtesy: toMoney(
                    Math.max(
                        0,
                        endingCreditBySource.courtesy -
                            principalReturnedBySource.courtesy,
                    ),
                ),
                promotion_withdrawable: toMoney(
                    Math.max(
                        0,
                        endingCreditBySource.promotion_withdrawable -
                            principalReturnedBySource.promotion_withdrawable,
                    ),
                ),
            };
        } else {
            /*
             * Fallback cuando faltan snapshots.
             *
             * Conservamos el algoritmo anterior, pero nunca
             * descontamos primero las ganancias de promotion:
             * la promoción es la fuente protegida.
             */
            settleableWinningsBySource = {
                balance: toMoney(winBySource.balance),
                promotion: toMoney(winBySource.promotion),
                courtesy: toMoney(winBySource.courtesy),
                promotion_withdrawable: toMoney(
                    winBySource.promotion_withdrawable,
                ),
            };
            let replayedRemaining = toMoney(
                Math.max(
                    0,
                    conventionalWinnings - theoreticalSettleableWinningsTotal,
                ),
            );
            const replayPriority = [
                "promotion_withdrawable",
                "courtesy",
                "balance",
            ];
            for (const source of replayPriority) {
                if (replayedRemaining <= 0) {
                    break;
                }
                const availableWin = settleableWinningsBySource[source];
                if (availableWin <= 0) {
                    continue;
                }
                const replayedFromSource = toMoney(
                    Math.min(availableWin, replayedRemaining),
                );
                settleableWinningsBySource[source] = toMoney(
                    availableWin - replayedFromSource,
                );
                replayedRemaining = toMoney(
                    replayedRemaining - replayedFromSource,
                );
            }

            /*
             * Si aun quedan premios por explicar, solamente entonces
             * tocamos promotion. Esto evita liberar más dinero del que
             * físicamente regresó de la máquina.
             */
            if (replayedRemaining > 0) {
                const replayedFromPromotion = toMoney(
                    Math.min(
                        settleableWinningsBySource.promotion,
                        replayedRemaining,
                    ),
                );
                settleableWinningsBySource.promotion = toMoney(
                    settleableWinningsBySource.promotion -
                        replayedFromPromotion,
                );
                replayedRemaining = toMoney(
                    replayedRemaining - replayedFromPromotion,
                );
            }
        }
        const settleableWinnings = toMoney(
            Object.values(settleableWinningsBySource).reduce((sum, value) => {
                return sum + value;
            }, 0),
        );
        const settleableWinningsTotal = settleableWinnings;
        const replayedWinnings = toMoney(
            Math.max(0, conventionalWinnings - settleableWinningsTotal),
        );
        const expectedReturnedAmount = toMoney(
            principalReturned + settleableWinnings,
        );
        if (
            moneyToCents(expectedReturnedAmount) !==
            moneyToCents(returnedAmount)
        ) {
            throw new Error(
                `SESSION_SOURCE_SETTLEMENT_MISMATCH_EXPECTED_${expectedReturnedAmount}_GOT_${returnedAmount}`,
            );
        }
        let balanceReturned = principalReturnedBySource.balance;
        let promotionReturned = principalReturnedBySource.promotion;
        let courtesyReturned = principalReturnedBySource.courtesy;
        let promotionWithdrawableReturned =
            principalReturnedBySource.promotion_withdrawable;

        /*
         * Winnings brutos se guardan como indicadores.
         * Solo settleableWinningsBySource se acredita físicamente
         * de vuelta a las wallets.
         */
        const balanceWinnings = winBySource.balance;
        const promotionWinnings = winBySource.promotion;
        const courtesyWinnings = winBySource.courtesy;
        const promotionWithdrawableWinnings =
            winBySource.promotion_withdrawable;
        const balanceWinningsToCredit = settleableWinningsBySource.balance;
        const promotionWinningsToCredit = settleableWinningsBySource.promotion;
        const courtesyWinningsToCredit = settleableWinningsBySource.courtesy;
        const promotionWithdrawableWinningsToCredit =
            settleableWinningsBySource.promotion_withdrawable;
        const principalConfig = {
            balance: [
                "balance",
                "return_balance_from_machine",
                "Balance retornado desde máquina",
            ],
            promotion: [
                "promotion",
                "return_promotion_from_machine",
                "Promoción retornada desde máquina",
            ],
            courtesy: [
                "courtesy",
                "return_courtesy_from_machine",
                "Cortesía retornada desde máquina",
            ],
            promotion_withdrawable: [
                "promotion_withdrawable",
                "return_promotion_withdrawable_from_machine",
                "Promotion withdrawable retornado desde máquina",
            ],
        };
        for (const source of wagerPriority) {
            const amount = principalReturnedBySource[source];
            if (amount <= 0) {
                continue;
            }
            const [walletType, transactionType, description] =
                principalConfig[source];
            creditWallet({
                clientId: currentSession.client_id,
                machineId: currentSession.machine_id,
                sessionId: currentSession.id,
                clientPromotionId:
                    source === "promotion" ? (promotion?.id ?? null) : null,
                walletType,
                transactionType,
                amount,
                reference: `SESSION:${currentSession.id}`,
                description,
            });
            sessionFundActivityRepository.addReturned({
                machine_session_id: currentSession.id,
                fund_type: source,
                amount,
            });
        }
        if (balanceWinningsToCredit > 0) {
            creditWallet({
                clientId: currentSession.client_id,
                machineId: currentSession.machine_id,
                sessionId: currentSession.id,
                walletType: "balance",
                transactionType: "balance_winnings",
                amount: balanceWinningsToCredit,
                reference: `SESSION:${currentSession.id}`,
                description: "Ganancia disponible generada por balance",
            });
        }
        if (balanceWinnings > 0) {
            sessionFundActivityRepository.addWon({
                machine_session_id: currentSession.id,
                fund_type: "balance",
                amount: balanceWinnings,
            });
        }

        /*
         * GANANCIAS DE PROMOCIÓN
         *
         * REGLA:
         *   1) Los premios brutos siempre se registran en
         *      client_promotions.gross_winnings_amount.
         *
         *   2) La parte que sobrevivió al juego se guarda en
         *      client_promotions.locked_winnings_amount.
         *
         *   3) NO se acredita todavía a
         *      clients.promotion_withdrawable_balance.
         *
         *   4) Solo se libera cuando:
         *          promotion.status = completed
         *          AND clients.promotion_balance = 0
         */
        if (promotionWinnings > 0 && promotion) {
            const grossResult = clientPromotionsRepository.addGrossWinnings({
                id: promotion.id,
                amount: promotionWinnings,
            });
            if (grossResult.changes !== 1) {
                throw new Error("PROMOTION_GROSS_WINNINGS_UPDATE_FAILED");
            }
        }
        if (promotionWinningsToCredit > 0 && promotion) {
            const lockedResult = clientPromotionsRepository.addLockedWinnings({
                id: promotion.id,
                amount: promotionWinningsToCredit,
            });
            if (lockedResult.changes !== 1) {
                throw new Error("PROMOTION_LOCKED_WINNINGS_UPDATE_FAILED");
            }
        }
        if (promotionWinnings > 0) {
            sessionFundActivityRepository.addWon({
                machine_session_id: currentSession.id,
                fund_type: "promotion",
                amount: promotionWinnings,
            });
        }

        /*
         * LIBERACIÓN DE GANANCIAS PROMOCIONALES
         *
         * Primero se acreditó cualquier principal promocional
         * retornado desde la máquina. Por eso aquí ya podemos
         * consultar el promotion_balance real del cliente.
         *
         * Si todavía queda promotion_balance, las ganancias
         * continúan bloqueadas aunque la promoción ya esté
         * completed.
         */
        let promotionWinningsReleased = 0;
        if (promotion) {
            promotion = clientPromotionsRepository.findById(promotion.id);
            const walletBeforePromotionRelease = getWalletSnapshot(
                currentSession.client_id,
            );
            const lockedPromotionWinnings = toMoney(
                promotion?.locked_winnings_amount,
            );
            if (
                promotion?.status === "completed" &&
                walletBeforePromotionRelease.promotion <= 0.009 &&
                lockedPromotionWinnings > 0
            ) {
                creditWallet({
                    clientId: currentSession.client_id,
                    machineId: currentSession.machine_id,
                    sessionId: currentSession.id,
                    clientPromotionId: promotion.id,
                    walletType: "promotion_withdrawable",
                    transactionType: "promotion_winnings",
                    amount: lockedPromotionWinnings,
                    reference: `PROMOTION-RELEASE:${promotion.id}`,
                    description:
                        "Ganancias promocionales liberadas al agotarse promotion_balance",
                });
                const releaseResult =
                    clientPromotionsRepository.releaseLockedWinnings({
                        id: promotion.id,
                        amount: lockedPromotionWinnings,
                    });
                if (releaseResult.changes !== 1) {
                    throw new Error("PROMOTION_WINNINGS_RELEASE_FAILED");
                }
                promotionWinningsReleased = lockedPromotionWinnings;
                promotion = clientPromotionsRepository.findById(promotion.id);
                console.log("[PROMOTION WINNINGS RELEASED]", {
                    clientPromotionId: promotion.id,
                    amount: promotionWinningsReleased,
                    status: promotion.status,
                    promotionBalance: walletBeforePromotionRelease.promotion,
                    winningsStatus: promotion.winnings_status,
                });
            }
        }
        if (courtesyWinningsToCredit > 0) {
            creditWallet({
                clientId: currentSession.client_id,
                machineId: currentSession.machine_id,
                sessionId: currentSession.id,
                walletType: "courtesy",
                transactionType: "courtesy_winnings",
                amount: courtesyWinningsToCredit,
                reference: `SESSION:${currentSession.id}`,
                description: "Ganancia disponible generada por cortesía",
            });
        }
        if (courtesyWinnings > 0) {
            sessionFundActivityRepository.addWon({
                machine_session_id: currentSession.id,
                fund_type: "courtesy",
                amount: courtesyWinnings,
            });
        }
        if (promotionWithdrawableWinningsToCredit > 0) {
            creditWallet({
                clientId: currentSession.client_id,
                machineId: currentSession.machine_id,
                sessionId: currentSession.id,
                walletType: "promotion_withdrawable",
                transactionType: "promotion_withdrawable_winnings",
                amount: promotionWithdrawableWinningsToCredit,
                reference: `SESSION:${currentSession.id}`,
                description:
                    "Ganancia disponible generada por promotion withdrawable",
            });
        }
        if (promotionWithdrawableWinnings > 0) {
            sessionFundActivityRepository.addWon({
                machine_session_id: currentSession.id,
                fund_type: "promotion_withdrawable",
                amount: promotionWithdrawableWinnings,
            });
        }

        /* =========================================
       UPDATED CLIENT
    ========================================= */

        const updatedClient = getWalletSnapshot(currentSession.client_id);

        /* =========================================
       CLOSE SESSION
    ========================================= */

        /* =========================================
       SESSION INDICATORS
        1) Coin-in por fuente:
          se atribuye por prioridad
          balance -> promotion -> courtesy.
        2) Machine win por fuente:
          representa la pérdida NETA real del
          principal cargado desde esa cartera.
          NO se reparte coin-out proporcionalmente.
        3) Winnings:
          representan premios pagados por SAS.
          Si solo jugó una fuente, todo coin-out
          se atribuye a esa fuente. Si hubo varias,
          no se reparte proporcionalmente.
        4) Totales SAS:
          coin_in_amount / coin_out_amount /
          machine_win vienen de los meters reales.
    ========================================= */

        const coinInBySource = {
            balance: toMoney(wagerBySource.balance),
            promotion: toMoney(wagerBySource.promotion),
            courtesy: toMoney(wagerBySource.courtesy),
            promotion_withdrawable: toMoney(
                wagerBySource.promotion_withdrawable,
            ),
        };

        /*
         * MACHINE WIN POR FUENTE
         *
         * En este modelo machine_win representa el principal de
         * cada wallet que ya fue jugado/consumido, no el neto SAS.
         * Por eso nunca puede exceder lo cargado desde esa wallet.
         *
         * Ejemplo:
         *   balance loaded 100 / wagered >= 100 -> machine_win 100
         *   promotion loaded 100 / wagered >= 100 -> machine_win 100
         *   courtesy loaded 100 / wagered >= 100 -> machine_win 100
         *   machine_win total = 300
         */
        const machineWinBySource = {
            balance: toMoney(
                Math.min(loadedBySource.balance, coinInBySource.balance),
            ),
            promotion: toMoney(
                Math.min(loadedBySource.promotion, coinInBySource.promotion),
            ),
            courtesy: toMoney(
                Math.min(loadedBySource.courtesy, coinInBySource.courtesy),
            ),
            promotion_withdrawable: toMoney(
                Math.min(
                    loadedBySource.promotion_withdrawable,
                    coinInBySource.promotion_withdrawable,
                ),
            ),
        };
        const machineWinTotal = toMoney(
            machineWinBySource.balance +
                machineWinBySource.promotion +
                machineWinBySource.courtesy +
                machineWinBySource.promotion_withdrawable,
        );

        /*
         * GANANCIAS POR FUENTE
         *
         * La métrica *_winnings representa los premios generados
         * mientras se jugaba con esa fuente, no solamente dinero
         * que exceda el principal cargado al terminar la sesión.
         *
         * Identidad contable por fuente:
         *
         *   winnings = coin_in - machine_win
         *
         * Ejemplo:
         *   courtesy_coin_in = 135
         *   courtesy_machine_win = 100
         *   courtesy_winnings = 35
         *
         * coin_out_amount se conserva aparte como el total SAS.
         */
        const winningsBySource = {
            balance: toMoney(balanceWinnings),
            promotion: toMoney(promotionWinnings),
            courtesy: toMoney(courtesyWinnings),
            promotion_withdrawable: toMoney(promotionWithdrawableWinnings),
        };
        console.log("[SESSION INDICATORS]", {
            coinInBySource,
            machineWinBySource,
            winningsBySource,
            settleableWinningsBySource,
            replayedWinnings,
            expectedFinalCredit,
            settleableWinningsTotal,
            expectedReturnedAmount,
            returnedAmount,
            totals: {
                coinInAmount,
                coinOutAmount,
                sasMachineWin: machineWin,
                machineWin: machineWinTotal,
            },
        });
        const closeResult = machineSessionsRepository.closeSession({
            id: currentSession.id,
            final_balance: updatedClient.balance,
            final_promotion_balance: updatedClient.promotion,
            final_promotion_withdrawable_balance:
                updatedClient.promotionWithdrawable,
            final_courtesy_balance: updatedClient.courtesy,
            balance_coin_in_amount: coinInBySource.balance,
            balance_machine_win: machineWinBySource.balance,
            balance_winnings: winningsBySource.balance,
            promotion_coin_in_amount: coinInBySource.promotion,
            promotion_machine_win: machineWinBySource.promotion,
            promotion_winnings: winningsBySource.promotion,
            promotion_withdrawable_coin_in_amount:
                coinInBySource.promotion_withdrawable,
            promotion_withdrawable_machine_win:
                machineWinBySource.promotion_withdrawable,
            promotion_withdrawable_winnings:
                winningsBySource.promotion_withdrawable,
            courtesy_coin_in_amount: coinInBySource.courtesy,
            courtesy_machine_win: machineWinBySource.courtesy,
            courtesy_winnings: winningsBySource.courtesy,
            coin_in_amount: coinInAmount,
            coin_out_amount: coinOutAmount ?? 0,
            // machine_win global = resultado SAS neto; los *_machine_win
            // permanecen como principal consumido por cada cartera.
            machine_win: machineWin,
            cashout_amount: cashout.administrative ? null : returnedAmount,
            cashout_transaction_id: cashout.transactionId,
            coin_in_end: coinInEnd,
            coin_out_end: coinOutEnd,
            games_played_end: gamesPlayedEnd,
            coin_in_delta: coinInDelta,
            coin_out_delta: coinOutDelta,
            games_played_delta: gamesPlayedDelta,
        });
        if (closeResult.changes !== 1) {
            throw new Error("SESSION_CLOSE_FAILED");
        }
        if (accounting.historicalReconstruction) {
            // Mismo COMMIT que el cierre, saldos y movimientos de las carteras.
            // El expediente conserva que la unidad fue reconstruida después.
            appendSessionEvent(
                currentSession.id,
                "historical_accounting_reconstructed",
                {
                    source: accounting.reconstructionSource,
                    transactionId: cashout.transactionId,
                    accounting: {
                        code: accounting.code,
                        value: accounting.value,
                        source: accounting.source,
                        wageredCents: accounting.wageredCents,
                        wonCents: accounting.wonCents,
                        returnedCents: accounting.returnedCents,
                    },
                },
            );
        }

        /* =========================================
       SESSION FUND ACTIVITY FINAL SYNC
        machine_sessions ya contiene los valores
       finales correctos por wallet.
    ========================================= */

        sessionFundActivityRepository.syncFromMachineSession(currentSession.id);

        /* =========================================
       FINAL PROMOTION
    ========================================= */

        const finalPromotion = promotion
            ? clientPromotionsRepository.findById(promotion.id)
            : null;
        if (resolution) {
            finalizeApprovedResolution(resolution, {
                returnedAmount,
                principalReturned,
                wagerBySource,
                winBySource,
                client: updatedClient,
            });
        } else if (currentSession.had_incident) {
            db.prepare(
                `
        UPDATE machine_sessions
        SET
            reconciliation_status = 'resolved',
            resolution_kind = 'sas_recovery',
            incident_resolved_at = ?
        WHERE
            id = ?
        `,
            ).run(new Date().toISOString(), currentSession.id);
        }
        return {
            fundSource,
            totalLoaded,
            wagering: {
                amount: coinInAmount,
                promotionRemaining: finalPromotion
                    ? toMoney(finalPromotion.remaining_amount)
                    : null,
            },
            returnedAmount,
            principalReturned,
            conventionalWinnings,
            replayedWinnings,
            settleableWinnings,
            consumed,
            promotionCompleted: finalPromotion?.status === "completed",
            promotion: finalPromotion,
            returned: {
                balance: balanceReturned,
                promotion: promotionReturned,
                promotionWithdrawable: promotionWithdrawableReturned,
                courtesy: courtesyReturned,
            },
            winnings: {
                balance: balanceWinnings,
                promotion: promotionWinnings,
                promotionWithdrawable: promotionWithdrawableWinnings,
                courtesy: courtesyWinnings,
            },
            promotionWinningsReleased,
            client: updatedClient,
        };
    });
    // Sólo la contabilidad SQLite está dentro de este bloqueo. El AFT
    // ya quedó confirmado antes y no forma parte de un reintento SQL.
    // El día de esta sesión es evidencia persistida, no un dato enviado
    // por el cajero. Sólo este COMMIT puede usarlo si la jornada ya cerró.
    let settlement;
    try {
        settlement = withPromotionSettlementClock(
        session.business_date,
        () => {
            return transaction.immediate();
        },
    );

    } catch (error) {
        if (!cashout.administrative && ["PROMOTION_REPLAY_CONSERVATION_FAILED", "PROMOTION_REPLAY_ENDING_CREDIT_MISMATCH",
            "PROMOTION_REPLAY_METERS_TOTALS_MISMATCH"].includes(error.message)) {
            throw recordCreditIncident(session, "SESSION_RECEIPT_AMOUNT_REVIEW", { transactionId: cashoutTransactionId, cause: error.message });
        }
        throw error;
    }

    // Los disparadores guardaron los hechos en el mismo COMMIT. Esta
    // llamada común cubre cierre manual, RFID y resolución administrativa.
    const ruleEvents = dispatchPendingRuleEvents({
        clientId: session.client_id,
    });
    // Conserva el contrato rules del cierre manual y expone por separado
    // la auditoría del lote (puede incluir promotion_completed).
    const rules =
        ruleEvents.results.find((item) => {
            return (
                item.event === "machine_session_completed" &&
                item.subjectId === session.id
            );
        })?.result ?? null;

    /* =========================================================
     CLOSED SESSION
  ========================================================= */

    const closedSession = machineSessionsRepository.findById(id);
    if (!closedSession) {
        throw new Error("SESSION_NOT_FOUND_AFTER_CLOSE");
    }

    /* =========================================================
     POST SESSION PROMOTION REFRESH
  
     IMPORTANTE:
  
     Durante la sesión una promoción vencida puede quedar
     con expiración DEFERRED porque todavía había dinero
     físicamente dentro de la máquina.
  
     En este punto:
  
         - SAS cashout ya terminó
         - wallets ya fueron conciliadas
         - machine_session ya está cerrada
  
     Ahora sí puede procesarse la expiración de forma segura.
  
     Una campaña vencida no libera nuevas ganancias al liquidar.
     Se conserva el wagering comprobado y se procesan tanto activas
     como completadas con fondos pendientes. Las ganancias previamente
     liberadas NO se confiscan. Sólo después, con un día abierto y sin
     fondos pendientes, puede activarse otra asignación.
  ========================================================= */

    let postSessionPromotionRefresh = null;
    try {
        postSessionPromotionRefresh = refreshClientPromotions(
            closedSession.client_id,
        );
        console.log("[POST SESSION PROMOTION REFRESH]", {
            sessionId: closedSession.id,
            clientId: closedSession.client_id,
            expiredAvailableCount:
                postSessionPromotionRefresh?.expiredAvailableCount ?? 0,
            expiredActive: Boolean(
                postSessionPromotionRefresh?.expiredActive?.expired,
            ),
            expirationDeferred: Boolean(
                postSessionPromotionRefresh?.expirationDeferred,
            ),
            activatedNext: Boolean(postSessionPromotionRefresh?.activatedNext),
            activePromotion:
                postSessionPromotionRefresh?.activePromotion?.id ?? null,
        });
    } catch (error) {
        /*
         * MUY IMPORTANTE:
         *
         * La sesión ya cerró y el cashout ya fue
         * contabilizado correctamente.
         *
         * Un error posterior al procesar promociones NO debe
         * convertir el cierre exitoso en un falso error de
         * cashout.
         *
         * La expiración podrá procesarse nuevamente en el
         * siguiente refresh del cliente.
         */

        console.error("[POST SESSION PROMOTION REFRESH ERROR]", {
            sessionId: closedSession.id,
            clientId: closedSession.client_id,
            error: error.message,
        });
    }

    /* =========================================================
     FINAL CLIENT WALLET
  
     settlement.client:
         estado inmediatamente después del cashout.
  
     finalClient:
         estado definitivo después de procesar posibles
         expiraciones y autoactivaciones.
  
     Debemos responder con finalClient.
  ========================================================= */

    const finalClient = getWalletSnapshot(closedSession.client_id);

    /* =========================================================
     FINAL PROMOTION
  
     Puede ser distinta a la promoción de la sesión porque:
  
         - la anterior pudo completarse
         - pudo expirar
         - pudo autoactivarse otra
  
     Esto es informativo y NO altera el settlement original.
  ========================================================= */

    const finalActivePromotion =
        clientPromotionsRepository.findActiveByClientId(
            closedSession.client_id,
        ) ?? null;

    /* =========================================================
     LOG
  ========================================================= */

    console.log("[SESSION CLOSED]", {
        sessionId: closedSession.id,
        source: settlement.fundSource,
        totalLoaded: settlement.totalLoaded,
        wagered: settlement.wagering.amount,
        promotionRemainingAtSettlement: settlement.wagering.promotionRemaining,
        cashout: settlement.returnedAmount,
        consumed: settlement.consumed,
        promotionCompleted: settlement.promotionCompleted,
        returned: settlement.returned,
        winnings: settlement.winnings,
        walletAfterSettlement: settlement.client,
        walletFinal: finalClient,
        promotionRefresh: {
            expiredActive: Boolean(
                postSessionPromotionRefresh?.expiredActive?.expired,
            ),
            expirationDeferred: Boolean(
                postSessionPromotionRefresh?.expirationDeferred,
            ),
            activatedNext: Boolean(postSessionPromotionRefresh?.activatedNext),
            activePromotionId: finalActivePromotion?.id ?? null,
        },
        machineWin,
    });

    /* =========================================================
     RESPONSE
  ========================================================= */

    return {
        session: closedSession,
        rules,
        ruleEvents,
        cashout,
        settlement,
        promotionRefresh: postSessionPromotionRefresh,
        promotions: {
            sessionPromotion: settlement.promotion ?? null,
            active: finalActivePromotion,
        },
        client: {
            id: finalClient.id,
            balance: finalClient.balance,
            promotion_balance: finalClient.promotion,
            promotion_withdrawable_balance: finalClient.promotionWithdrawable,
            courtesy_balance: finalClient.courtesy,
        },
    };
};

/* =========================================================
   CANCEL SESSION

   Solamente se puede cancelar una sesión que NO haya
   recibido fondos exitosamente.

   Si ya recibió dinero, debe cerrarse mediante cashout.
========================================================= */

const cancelSession = (sessionId) => {
    assertSessionNotRecovering(sessionId);
    const uncertainLoad = db
        .prepare(
            `
        SELECT
            1
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND (
                status IN ('pending', 'processing')
                OR gateway_command_id IS NOT NULL
            )
        LIMIT
            1
        `,
        )
        .get(sessionId);
    const cashout = db
        .prepare(
            `
        SELECT
            cashout_transaction_id
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
        )
        .get(sessionId);
    if (uncertainLoad || cashout?.cashout_transaction_id) {
        throw new Error("SESSION_REQUIRES_RECOVERY_NOT_CANCEL");
    }
    const id = normalizeId(sessionId, "ID de sesión inválido");
    const session = machineSessionsRepository.findById(id);
    if (!session) {
        throw new Error("Sesión no encontrada");
    }
    if (session.status !== "active") {
        throw new Error("La sesión ya está cerrada");
    }
    validateNoPendingFundLoads(session);
    const completedLoads =
        machineFundLoadsRepository.findCompletedByMachineSessionId(session.id);
    if (completedLoads.length > 0) {
        throw new Error("SESSION_HAS_LOADED_FUNDS_USE_CLOSE");
    }
    const result = machineSessionsRepository.cancelSession({
        id,
    });
    if (result.changes !== 1) {
        throw new Error("No se pudo cancelar la sesión");
    }
    return machineSessionsRepository.findById(id);
};

/* =========================================================
   RFID
========================================================= */

const processMachineRfidUnlocked = async ({ machineId, cardUid }) => {
    assertMachineNotRecovering(machineId);
    const machine_id = normalizeId(machineId, "ID de máquina inválido");
    if (!cardUid || typeof cardUid !== "string") {
        throw new Error("cardUid es obligatorio");
    }
    const normalizedCardUid = cardUid.trim().toUpperCase();
    if (!normalizedCardUid) {
        throw new Error("cardUid es obligatorio");
    }
    const client = findClientByCardUid(normalizedCardUid);
    if (!client) {
        throw new Error("Tarjeta RFID no registrada");
    }
    const activeSession =
        machineSessionsRepository.findActiveByMachineId(machine_id);

    /* =====================================================
     FIRST RFID
  ===================================================== */

    if (!activeSession) {
        const result = await openSession({
            machineId: machine_id,
            clientId: client.id,
            cardUid: normalizedCardUid,
        });
        return {
            action: "opened",
            ...result,
        };
    }

    /* =====================================================
     SECOND RFID
     SAME CLIENT
  ===================================================== */

    if (Number(activeSession.client_id) === Number(client.id)) {
        /* =================================================
       RESOLVE FUND LOAD STATE BEFORE DECIDING
        A session can be active even when every attempted
       fund load failed. In that case there is nothing to
       cash out and closeSession() must not be used.
    ================================================= */

        await waitForPendingFundLoads(activeSession);
        const completedLoads =
            machineFundLoadsRepository.findCompletedByMachineSessionId(
                activeSession.id,
            );
        if (completedLoads.length === 0) {
            const cancelledSession = cancelSession(activeSession.id);
            return {
                action: "cancelled",
                reason: "NO_COMPLETED_FUND_LOAD",
                session: cancelledSession,
            };
        }
        const result = await closeSession(activeSession.id);
        return {
            action: "closed",
            ...result,
        };
    }
    throw new Error("La máquina está siendo utilizada por otro cliente");
};

// El segundo toque no puede cerrar mientras el primero está abriendo/cargando.
// Al reiniciar, las reservas persistentes siguen impidiendo otro movimiento.
const rfidOperations = new Set();
const processMachineRfid = async (input) => {
    const machineId = normalizeId(input.machineId, "ID de máquina inválido");
    if (rfidOperations.has(machineId))
        throw new Error("MACHINE_RFID_OPERATION_IN_PROGRESS");
    const cleanUid = String(input.cardUid || "").trim().toUpperCase();
    const matchedClient = cleanUid
        ? db
              .prepare("SELECT id FROM clients WHERE UPPER(TRIM(card_uid)) = ? LIMIT 1")
              .get(cleanUid)
        : null;
    const source = `machine:${machineId}`;
    let releaseClientLock = () => {};
    if (matchedClient?.id) {
        releaseClientLock = acquireClientOperationLock({
            clientId: matchedClient.id,
            cardUid: cleanUid,
            source,
            machineId,
            kind: "machine",
        });
        try {
            recordRfidPresentation({
                clientId: matchedClient.id,
                cardUid: cleanUid,
                source,
                machineId,
                readOnly: false,
            });
        } catch (error) {
            releaseClientLock();
            throw error;
        }
    }
    rfidOperations.add(machineId);
    try {
        return await processMachineRfidUnlocked(input);
    } finally {
        rfidOperations.delete(machineId);
        releaseClientLock();
    }
};

/* =========================================================
   GET SESSION BY ID
========================================================= */

const getSessionById = (sessionId) => {
    const id = normalizeId(sessionId, "ID de sesión inválido");
    return machineSessionsRepository.findById(id);
};

/* =========================================================
   GET MACHINE SESSIONS
========================================================= */

const getMachineSessions = (machineId) => {
    const id = normalizeId(machineId, "ID de máquina inválido");
    const machine = machineRepository.findById(id);
    if (!machine) {
        return null;
    }
    return machineSessionsRepository.findByMachineId(id);
};

/* =========================================================
   GET CLIENT SESSIONS
========================================================= */

const getClientSessions = (clientId) => {
    const id = normalizeId(clientId, "ID de cliente inválido");
    const client = findClientById(id);
    if (!client) {
        return null;
    }
    return machineSessionsRepository.findByClientId(id);
};

/* =========================================================
   GET ALL SESSIONS
========================================================= */

const getAllSessions = () => {
    return machineSessionsRepository.findAll();
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    resumeConfirmedSession,
    openSession,
    closeSession,
    cancelSession,
    processMachineRfid,
    getSessionById,
    getMachineSessions,
    getClientSessions,
    getAllSessions,
};

// Operaciones internas reutilizadas por conciliación y pruebas. No son rutas públicas.
export {
    refreshMachineMeters,
    refreshMachineAccounting,
    cashoutMachineAll,
    recoverExistingCashout,
};
