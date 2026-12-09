import production from "../database/db.js";
import reportDatabase, { usesAuditDatabase } from "../audit/auditReportContext.js";
import { positiveId } from "./filters.js";
import { roleHasAnyPermission } from "../security/rolePermissions.service.js";
import {
    machineAlertEvidence, recoveryAlertEvidence, cardRegistryEvidence,
    promotionReservationEvidence, raffleConflictEvidence, auditPublicationEvidence,
    currentRoomAlerts, insertRoomAlert, refreshRoomAlert, resolveRoomAlert,
    findRoomAlert, attendRoomAlertRecord, listRoomAlertRecords, recordAlertScan, lastAlertScan, recentSecurityAlertEvidence,
} from "./roomAlerts.repository.js";

const severities = ["critical", "high", "medium", "info"];
const statuses = ["open", "attended", "resolved"];
const recoveryConditions = {
    RECOVERY_REVIEW: { severity: "critical", message: "Recuperación financiera pendiente de revisión" },
    SECOND_REVIEW_REQUIRED: { severity: "high", message: "Transferencia AFT pendiente de segunda revisión" },
    SETTLEMENT_REVIEW_REQUIRED: { severity: "critical", message: "Conciliación de sesión pendiente de revisión" },
    RETAINED_CREDIT_HOLD: { severity: "high", message: "Crédito retenido pendiente de recuperación autorizada" },
};
const securityConditions = {
    rfid_simultaneous_presentation: { severity:"high", message:"Presentación RFID simultánea registrada; revisar el contexto" },
    web_session_conflict: { severity:"medium", message:"Conflicto de sesión web registrado" },
    web_session_transfer_denied: { severity:"medium", message:"Traslado de sesión web rechazado" },
    terminal_access_denied: { severity:"medium", message:"Acceso a terminal rechazado" },
};

const fail = (status, message) => Object.assign(new Error(message), { status });
function readJson(text) {
    try { return JSON.parse(text) ?? {}; } catch { return {}; }
}

// SQLite conserva también fechas UTC con el formato de CURRENT_TIMESTAMP.
function milliseconds(value) {
    if (typeof value === "number") return value;
    if (typeof value !== "string") return NaN;
    return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(" ", "T") + "Z" : value);
}

function fresh(value, now, limit) {
    const age = now - milliseconds(value);
    return Number.isFinite(age) && age >= 0 && age <= limit;
}

function machineCondition(row, code, severity, message, active, details) {
    return { conditionKey: `${code}:${row.machine_id}`, machineId: row.machine_id,
        machineName: row.machine_name, zone: row.zone, code, severity, message, active, details };
}

/* Sin observación concluyente no generamos ni resolvemos una alerta. Una
   lectura almacenada conserva su propia fecha aunque llegue otro heartbeat. */
function observeMachine(row, now) {
    if (row.authorization_status !== "authorized" || !["connected", "disconnected", "error"].includes(row.status)) return [];
    const observations = [];
    const heartbeatLimit = row.heartbeat_interval * 2000;
    const heartbeatKnown = Number.isFinite(milliseconds(row.last_seen_at)) && milliseconds(row.last_seen_at) <= now && heartbeatLimit > 0;
    if (!heartbeatKnown) return observations;
    const gatewayFresh = fresh(row.last_seen_at, now, heartbeatLimit);
    const telemetry = readJson(row.payload_json);
    const telemetryFresh = fresh(row.received_at, now, 60000);
    const offline = row.connection_status === "offline" || !gatewayFresh;
    let reason = offline ? (row.connection_status === "offline" ? "gateway_offline" : "heartbeat_expired") : null;
    if (!reason && telemetryFresh && telemetry.online === false && row.sas_online === 0) reason = "sas_offline";
    const sasFresh = !offline && row.connection_status === "online" && telemetryFresh && telemetry.online === true && row.sas_online === 1;
    if (reason || sasFresh) {
        observations.push(machineCondition(row, "MACHINE_DISCONNECTED", row.active_sessions ? "critical" : "high",
            "Máquina sin comunicación", Boolean(reason), { reason, lastSeenAt: row.last_seen_at, activeSessions: row.active_sessions }));
    }
    if (!sasFresh) return observations;

    if (typeof telemetry.doorOpen === "boolean" && row.door_open === Number(telemetry.doorOpen) && fresh(telemetry.doorObservedAt, now, 60000)) {
        observations.push(machineCondition(row, "SAS_DOOR_OPEN", "high", "Puerta reportada abierta", telemetry.doorOpen,
            { doorOpen: telemetry.doorOpen, observedAt: telemetry.doorObservedAt }));
    }
    if (row.active_sessions || row.pending_load || row.held_resolution) return observations;

    const aft = readJson(row.provisioning_report).aft;
    if (aft?.success === true && fresh(aft.updatedAt, now, 60000) && fresh(row.reported_at, now, 120000)) {
        const flags = [aft.transferToMachine, aft.transferFromMachine, aft.inHouseEnabled, aft.anyAftEnabled];
        const countKnown = Number.isSafeInteger(aft.availableTransfers) && aft.availableTransfers >= 0;
        const unavailable = flags.includes(false) || aft.availableTransfers === 0;
        if (unavailable || (flags.every(flag => flag === true) && countKnown)) {
            observations.push(machineCondition(row, "AFT_UNAVAILABLE", "medium", "Transferencias AFT no disponibles en máquina sin sesión", unavailable,
                { transferToMachine: aft.transferToMachine ?? null, transferFromMachine: aft.transferFromMachine ?? null,
                    inHouseEnabled: aft.inHouseEnabled ?? null, anyAftEnabled: aft.anyAftEnabled ?? null,
                    availableTransfers: countKnown ? aft.availableTransfers : null, observedAt: aft.updatedAt }));
        }
    }

    const credit = telemetry.credit;
    const components = [credit?.cashableCents, credit?.restrictedCents, credit?.nonrestrictedCents];
    const validCredit = credit?.verified === true && credit.source === "SAS_74" && Number.isSafeInteger(row.sas_address) &&
        credit.sasAddress === row.sas_address && Number.isSafeInteger(credit.totalCents) && credit.totalCents >= 0 &&
        components.every(value => Number.isSafeInteger(value) && value >= 0) &&
        components.reduce((total, value) => total + value, 0) === credit.totalCents && fresh(credit.updatedAt, now, 60000);
    const closedAt = milliseconds(row.last_closed_session_at);
    // Una trama tomada antes de cerrar la sesión no representa el crédito
    // después de la liquidación. Dejar transcurrir una observación del monitor.
    const afterClosing = row.last_closed_session_at == null || (Number.isFinite(closedAt) &&
        milliseconds(credit?.updatedAt) > closedAt && now - closedAt >= 15000);
    if (validCredit && afterClosing) {
        observations.push(machineCondition(row, "CREDIT_WITHOUT_SESSION", "critical", "Crédito físico verificado sin sesión activa",
            credit.totalCents > 0, { totalCents: credit.totalCents, observedAt: credit.updatedAt }));
    }
    return observations;
}

function observeRecovery(row) {
    const condition = recoveryConditions[row.code];
    return { conditionKey: row.condition_key, machineId: row.machine_id, machineName: row.machine_name, zone: row.zone,
        code: row.code, ...condition, active: Boolean(row.active), details: { sessionId: row.session_id, recordStatus: row.record_status } };
}

function observeSecurityEvent(row) {
    return { conditionKey:`SECURITY_EVENT:${row.id}`, kind:"event", machineId:row.machine_id,
        machineName:row.machine_name, zone:row.zone, code:row.event_type.toUpperCase(), ...securityConditions[row.event_type],
        details:{ eventType:row.event_type, occurredAt:row.created_at }, active:true };
}

function observeCardRegistry(database) {
    const details = cardRegistryEvidence(database);
    return generalCondition("CARD_REGISTRY_CONFLICT", "high", "Inconsistencias en el registro de tarjetas; requieren revisión",
        details.duplicateGroups > 0 || details.inconsistentCards > 0, details);
}

function generalCondition(code, severity, message, active, details) {
    return { conditionKey: `${code}:global`, machineId: null, machineName: null, zone: null,
        code, severity, message, active, details };
}

function observeGeneral(database, now) {
    const promotion = promotionReservationEvidence(database);
    const raffle = raffleConflictEvidence(database);
    const audit = auditPublicationEvidence(database);
    const results = [
        observeCardRegistry(database),
        generalCondition("EXPIRED_PROMOTION_RESERVATIONS", "info", "Reservas pendientes de revisión en promociones vencidas",
            promotion.pendingClaims > 0, promotion),
        generalCondition("RAFFLE_FOLIOS_CONFLICT", "high", "Folios vigentes exceden la acumulación comprobada del sorteo",
            raffle.excessFolios > 0, raffle),
    ];
    const pendingSince = milliseconds(audit.pendingSince);
    // La cola registra publicaciones confirmadas y pendientes. Dar tiempo a
    // sincronizar una proyección grande; no asumir un error de B sin evidencia.
    const threshold = 5 * 60000;
    const pendingDelayed = Number.isFinite(pendingSince) && now - pendingSince > threshold;
    if (audit.pendingSince == null || (Number.isFinite(pendingSince) && pendingSince <= now)) {
        results.push(generalCondition("AUDIT_PUBLICATION_DELAYED", "high", "La publicación de auditoría requiere revisión",
            pendingDelayed, audit));
    }
    return results;
}

export function scanRoomAlerts({ database = production, now = Date.now(), includeGeneral = true } = {}) {
    const at = new Date(now).toISOString();
    return database.transaction(() => {
        const current = new Map(currentRoomAlerts(database).map(row => [row.condition_key, row]));
        const observations = [
            ...machineAlertEvidence(database).flatMap(row => observeMachine(row, now)),
            ...recoveryAlertEvidence(database).map(observeRecovery),
            ...recentSecurityAlertEvidence(database, new Date(now-24*60*60000).toISOString(), at).map(observeSecurityEvent),
            ...(includeGeneral ? observeGeneral(database, now) : []),
        ];
        const counts = { detected: 0, resolved: 0 };
        for (const alert of observations) {
            const existing = current.get(alert.conditionKey);
            // Ante un ajuste del reloj, no invertir la secuencia de evidencias.
            if (existing && at < existing.last_detected_at) continue;
            const details = JSON.stringify(alert.details);
            if (alert.active && existing) {
                if (existing.details_json !== details || existing.severity !== alert.severity || existing.machine_name !== alert.machineName ||
                    existing.zone !== alert.zone || existing.message !== alert.message) refreshRoomAlert(database, existing.id, alert, at, details);
            } else if (alert.active) {
                insertRoomAlert(database, alert, at, details);
                counts.detected++;
            } else if (existing) {
                resolveRoomAlert(database, existing.id, at, details);
                counts.resolved++;
            }
        }
        if (includeGeneral) recordAlertScan(database, at);
        return counts;
    }).immediate();
}

function serialize(row) {
    return { id: row.id, machineId: row.machine_id, machineName: row.machine_name, zone: row.zone,
        code: row.code, severity: row.severity, message: row.message, status: row.status,
        firstDetectedAt: row.first_detected_at, lastDetectedAt: row.last_detected_at, details: readJson(row.details_json),
        attendedBy: row.attended_by ?? null, attendedAt: row.attended_at ?? null, note: row.note ?? null, resolvedAt: row.resolved_at ?? null };
}

function alertFilters(query) {
    const where = {};
    if (query.machineId != null && query.machineId !== "") where.machine_id = positiveId(query.machineId, "Máquina");
    for (const [key, validValues] of [["severity", severities], ["status", statuses]]) {
        if (query[key] == null || query[key] === "") continue;
        if (!validValues.includes(query[key])) throw fail(400, "Filtro de alertas inválido.");
        where[key] = query[key];
    }
    for (const key of ["zone", "code"]) {
        if (query[key] == null || query[key] === "") continue;
        if (typeof query[key] !== "string" || query[key].length > 100) throw fail(400, "Filtro de alertas inválido.");
        where[key] = query[key];
    }
    const historyLimit = query.historyLimit == null ? 200 : positiveId(query.historyLimit, "Historial");
    if (historyLimit > 1000) throw fail(400, "Límite de historial inválido.");
    return { where, historyLimit };
}

export function roomAlertsReport(query = {}) {
    const audit = usesAuditDatabase();
    const records = listRoomAlertRecords(reportDatabase, alertFilters(query), audit);
    const generatedAt = lastAlertScan(reportDatabase);
    return { generatedAt, alerts: records.alerts.map(serialize), history: records.history.map(serialize), canAttend: !audit };
}

export function attendRoomAlert(id, note, actorId) {
    if (usesAuditDatabase()) throw fail(403, "La copia de auditoría es de solo lectura.");
    const alertId = positiveId(id, "Alerta");
    const userId = positiveId(actorId, "Usuario");
    const explanation = typeof note === "string" ? note.trim() : "";
    if (!explanation || explanation.length > 500) throw fail(400, "Escribe una nota de atención de 1 a 500 caracteres.");
    return production.transaction(() => {
        const actor = production.prepare("SELECT id,username,role FROM users WHERE id=?").get(userId);
        if (!actor || !roleHasAnyPermission(actor.role, ["room_indicators"])) throw fail(403, "No tienes permisos para atender alertas.");
        const alert = findRoomAlert(production, alertId);
        if (!alert) throw fail(404, "Alerta no encontrada.");
        if (alert.status === "attended" && alert.attended_by_user_id === actor.id && alert.note === explanation) return serialize(alert);
        if (alert.status !== "open") throw fail(409, "La alerta ya fue atendida o resuelta.");
        const at = new Date().toISOString();
        return serialize(attendRoomAlertRecord(production, alert, actor, explanation, at));
    }).immediate();
}
