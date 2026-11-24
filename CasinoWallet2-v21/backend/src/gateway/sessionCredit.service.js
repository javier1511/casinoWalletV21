import db from "../database/db.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import {
    parseAftStatusCredit,
    parseMachineInformation,
} from "../security/sasTelemetry.js";
import { verifiedSettlementReadings } from "../security/sasFreshness.js";
import { moneyToCents } from "../security/aftEvidence.js";

const meterKeys = ["coinIn", "coinOut", "gamesPlayed"];
function validMeters(meters) {
    return meterKeys.every(
        (key) => Number.isSafeInteger(meters?.[key]) && meters[key] >= 0,
    );
}
export function sameMeters(left, right) {
    return (
        validMeters(left) &&
        meterKeys.every((key) => left[key] === right?.[key])
    );
}
export function openingMeters(session) {
    return {
        coinIn: session.coin_in_start,
        coinOut: session.coin_out_start,
        gamesPlayed: session.games_played_start,
    };
}
export function expectedCredit(session, loaded, meters, unit) {
    const start = openingMeters(session);
    if (
        !validMeters(start) ||
        !validMeters(meters) ||
        meterKeys.some((key) => meters[key] < start[key])
    ) {
        throw new Error("SESSION_CREDIT_METERS_CHANGED");
    }
    const unitCents = moneyToCents(unit);
    const amount =
        moneyToCents(loaded) +
        (meters.coinOut - start.coinOut - (meters.coinIn - start.coinIn)) *
            unitCents;
    if (!unitCents || !Number.isSafeInteger(amount) || amount < 0) {
        throw new Error("SESSION_CREDIT_NOT_RECONCILED");
    }
    return amount;
}
export function assertNoUnknownLoads(sessionId) {
    const row = db
        .prepare(
            `SELECT f.id FROM machine_fund_loads f
        LEFT JOIN gateway_command_dispatches d ON d.command_id = f.gateway_command_id
        WHERE f.machine_session_id = ? AND f.status IN ('failed', 'cancelled')
          AND f.gateway_command_id IS NOT NULL AND COALESCE(d.phase, '') <> 'not_sent'
        LIMIT 1`,
        )
        .get(sessionId);
    if (row) throw new Error("SESSION_UNVERIFIED_FUND_LOAD");
}
const gatewayReadFailures = new Set([
    "SAS_ACCOUNTING_MACHINE_OFFLINE",
    "SAS_ACCOUNTING_NOT_VERIFIED",
    "SAS_ACCOUNTING_TIMEOUT",
    "SAS_METERS_TIMEOUT",
    "SAS_AFT_NOT_SUPPORTED",
    "SAS_AFT_STATUS_TIMEOUT",
    "SAS_FINANCIAL_OPERATION_IN_PROGRESS",
    "SAS_SETTLEMENT_FRESH_READ_PROOF_INVALID",
]);

function gatewayFailureCode(error) {
    // signedFetch sólo asigna status y code a una respuesta con firma verificada.
    if (Number.isInteger(error.status)) {
        if (error.status === 404) return "SESSION_GATEWAY_CREDIT_ROUTE_MISSING";
        if (gatewayReadFailures.has(error.code)) return error.code;
        return "SESSION_GATEWAY_READ_REJECTED";
    }
    if (error.message === "GATEWAY_RESPONSE_SIGNATURE_INVALID")
        return "GATEWAY_RESPONSE_SIGNATURE_INVALID";
    if (error.name === "TimeoutError" || error.name === "AbortError" ||
        ["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT"].includes(error.cause?.code))
        return "SESSION_GATEWAY_READ_TIMEOUT";
    if (error.message?.startsWith("GATEWAY_URL_") ||
        ["GATEWAY_CONFIGURATION_INVALID_JSON", "GATEWAY_SECRET_NOT_CONFIGURED"].includes(error.message))
        return "SESSION_GATEWAY_CONFIGURATION_REQUIRED";
    if (["GATEWAY_RESPONSE_INVALID_JSON", "GATEWAY_RESPONSE_TOO_LARGE"].includes(error.message))
        return "SESSION_GATEWAY_RESPONSE_INVALID";
    return "SESSION_GATEWAY_UNAVAILABLE";
}

function readFailure(causeCode, machineId) {
    return Object.assign(new Error("SESSION_CREDIT_READ_REQUIRED"), { causeCode, machineId });
}

export async function readSessionCredit(machineId, allowedResolutionId = null) {
    let data;
    try {
        const reply = await callMachineGateway(
            machineId,
            "/api/recovery/settlement-status",
            {},
        );
        data = reply.data;
    } catch (error) {
        throw readFailure(gatewayFailureCode(error), machineId);
    }
    if (Number.isSafeInteger(data?.protocolVersion) && data.sas &&
        typeof data.sas === "object" && data.creditGuardVersion == null)
        throw new Error("SESSION_GATEWAY_UPDATE_REQUIRED");
    try {
        verifiedSettlementReadings(data);
    } catch {
        throw readFailure("SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED", machineId);
    }
    if (data.creditGuardVersion !== 1)
        throw new Error("SESSION_GATEWAY_UPDATE_REQUIRED");
    if (
        !Array.isArray(data.pendingDispatches) ||
        data.pendingDispatches.length ||
        !Array.isArray(data.unresolved) ||
        data.unresolved.length ||
        (data.operationalHold &&
            (!allowedResolutionId ||
                data.operationalHold.resolutionId !== allowedResolutionId)) ||
        data.sas.doorOpen === true ||
        data.sas.gameInProgress === true
    ) {
        throw new Error("SESSION_CREDIT_MACHINE_BUSY");
    }
    const machine = db
        .prepare("SELECT sas_address FROM machines WHERE id = ?")
        .get(machineId);
    if (!machine?.sas_address)
        throw readFailure("SESSION_SAS_ADDRESS_REQUIRED", machineId);
    const sas = data.sas;
    let credit;
    let accounting;
    try {
        credit = parseAftStatusCredit(
            sas.aftStatus.rawResponseHex,
            machine.sas_address,
        );
        accounting = parseMachineInformation(
            sas.accounting.rawResponseHex,
            machine.sas_address,
        );
    } catch {
        throw readFailure("SESSION_SAS_FRAME_INVALID", machineId);
    }
    if (
        credit.rawResponseHex !== data.readProof.credit.rawResponseHex ||
        !accounting.verified ||
        !sameMeters(sas.meters, data.readProof.meters)
    ) {
        throw readFailure("SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED", machineId);
    }
    return { credit, meters: sas.meters, unit: accounting.value };
}
export function recordCreditIncident(session, code, detail = {}) {
    const time = new Date().toISOString();
    db.transaction(() => {
        const changed = db
            .prepare(
                `
            UPDATE machine_sessions
            SET had_incident = 1, reconciliation_status = 'incident',
                incident_started_at = COALESCE(incident_started_at, ?), last_incident_code = ?
            WHERE id = ? AND created_at = ? AND status = 'active'
              AND COALESCE(last_incident_code, '') <> ?
        `,
            )
            .run(time, code, session.id, session.created_at, code);
        if (changed.changes) {
            db.prepare(
                `INSERT INTO machine_session_events
                (session_id, event_type, detail_json, created_at) VALUES (?, ?, ?, ?)`,
            ).run(
                session.id,
                "session_credit_review",
                JSON.stringify({ code, ...detail }),
                time,
            );
        }
    }).immediate();
    return Object.assign(new Error(code), {
        sessionId: session.id,
        machineId: session.machine_id,
    });
}
