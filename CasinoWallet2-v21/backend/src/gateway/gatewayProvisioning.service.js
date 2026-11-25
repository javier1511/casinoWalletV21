import { randomBytes, createHash, createCipheriv, createDecipheriv } from "node:crypto";
import { isIPv4 } from "node:net";
import db from "../database/db.js";
import gatewayRepository from "./gateway.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import machineRepository from "./machine.repository.js";
import { suggestSasFamily } from "./sasIdentityCatalog.js";

const requiredChecks = ["engine", "ftdi", "sas", "rfid", "display", "touch", "calibration", "history"];
const reportLifetime = 120000;
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const key = () => {
    const value = process.env.GATEWAY_PROVISIONING_KEY || process.env.JWT_SECRET;
    if (typeof value !== "string" || value.length < 32) throw new Error("GATEWAY_PROVISIONING_KEY_REQUIRED");
    return createHash("sha256").update("casino-gateway-provisioning-v1\0" + value).digest();
};
const encrypt = (secret, deviceId) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key(), iv);
    cipher.setAAD(Buffer.from(deviceId));
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("hex")).join(":");
};
const decrypt = (value, deviceId) => {
    const [iv, tag, encrypted] = value.split(":").map(part => Buffer.from(part, "hex"));
    const cipher = createDecipheriv("aes-256-gcm", key(), iv);
    cipher.setAAD(Buffer.from(deviceId));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(encrypted), cipher.final()]).toString("utf8");
};
const findProvisioning = (id) => db.prepare(`
    SELECT *
    FROM gateway_provisioning
    WHERE gateway_id = ?
`).get(id);

export const managedGatewayConfig = (deviceId) => {
    const row = db.prepare(`
        SELECT secret_encrypted, assigned_ip, assigned_port
        FROM gateway_registry.credentials
        WHERE device_id = ?
    `).get(deviceId ?? "");
    if (!row) return null;
    return { secret: decrypt(row.secret_encrypted, deviceId), url: `http://${row.assigned_ip}:${row.assigned_port}` };
};

export const restoreGatewayProvisioning = (gateway) => {
    if (!gateway) return;
    db.prepare(`
        INSERT OR IGNORE INTO gateway_provisioning (gateway_id, secret_encrypted, assigned_ip, assigned_port)
        SELECT ?, secret_encrypted, assigned_ip, assigned_port
        FROM gateway_registry.credentials
        WHERE device_id = ?
    `).run(gateway.id,gateway.device_id);
};

export const createGatewayCredentials = (payload, userId) => {
    const deviceId = payload?.deviceId;
    const ip = payload?.ip;
    const port = payload?.port ?? 3001;
    if (typeof deviceId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(deviceId)) throw failure("Identificador de dispositivo inválido.");
    if (typeof ip !== "string" || !isIPv4(ip) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) throw failure("Indica una IPv4 privada de la red de máquinas.");
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw failure("Puerto inválido.");
    const legacyKeys = JSON.parse(process.env.GATEWAY_KEYS_JSON || "{}");
    const legacyUrls = JSON.parse(process.env.GATEWAY_URLS_JSON || "{}");
    return db.transaction(() => {
        if (Object.hasOwn(legacyKeys, deviceId) || gatewayRepository.findByDeviceId(deviceId) || db.prepare("SELECT 1 FROM gateway_registry.credentials WHERE device_id = ?").get(deviceId)) throw failure("El identificador ya existe.", 409);
        const occupied = db.prepare(`
            SELECT 1 FROM gateway_registry.credentials WHERE assigned_ip = ?
            UNION SELECT 1 FROM gateways WHERE ip = ? OR last_ip = ?
        `).get(ip, ip, ip);
        const reserved = Object.values(legacyUrls).some(value => {
            try { return new URL(value).hostname === ip; } catch { return false; }
        });
        if (occupied || reserved) throw failure("La IP ya está asignada a otro gateway.", 409);
        const secret = randomBytes(32).toString("hex");
        const id = Number(gatewayRepository.createGateway({device_id:deviceId, name:deviceId}).lastInsertRowid);
        db.prepare(`
            INSERT INTO gateway_registry.credentials (device_id, secret_encrypted, assigned_ip, assigned_port)
            VALUES (?, ?, ?, ?)
        `).run(deviceId, encrypt(secret, deviceId), ip, port);
        restoreGatewayProvisioning(gatewayRepository.findById(id));
        gatewayEventsService.createGatewayEvent({gatewayId:id, eventType:"credentials_created", description:`IP reservada: ${ip}:${port}`, userId});
        return { gatewayId:id, deviceId, ip, port, variables:{DEVICE_ID:deviceId, GATEWAY_SHARED_SECRET:secret, GATEWAY_ASSIGNED_IP:ip, PORT:String(port), GATEWAY_PROVISIONING:"true", GATEWAY_VERSION:"2.0.0-rc.3"} };
    }).immediate();
};

const cleanText = (value) => typeof value === "string" && value.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() || null : null;
const readReport = (row) => row?.report_json ? JSON.parse(row.report_json) : null;
const currentTransfer = id => db.prepare(`
    SELECT id, previous_binding_json, target_serial, approved_at, completed_at
    FROM gateway_provisioning_transfers
    WHERE gateway_id = ? AND completed_at IS NULL
    ORDER BY id DESC LIMIT 1
`).get(id);
const validBinding = binding => binding && Number.isSafeInteger(binding.machineId) && binding.machineId > 0 && cleanText(binding.backendInstanceId) && cleanText(binding.serialNumber)
    ? {backendInstanceId:binding.backendInstanceId,machineId:binding.machineId,serialNumber:binding.serialNumber} : null;

export const gatewayProvisioningStatus = (gateway, machine) => {
    const row = findProvisioning(gateway.id);
    if (!row) return null;
    const report = readReport(row);
    const missing = [];
    if (!report || Date.now() - row.reported_at > reportLifetime) missing.push("diagnostic_freshness");
    if (report?.ip !== row.assigned_ip) missing.push("assigned_ip");
    for (const check of requiredChecks) if (report?.checks?.[check] !== true) missing.push(check);
    if (row.recalibration_requested_at && row.recalibration_requested_at !== report?.calibrationRequestId && !missing.includes("calibration")) missing.push("calibration");
    if (!report?.identity?.serialNumber) missing.push("serial_number");
    if (!machine?.serial_number || machine.serial_number.toLowerCase() !== report?.identity?.serialNumber?.toLowerCase()) missing.push("machine_identity");
    const transfer=currentTransfer(gateway.id) ?? null;
    if (transfer) missing.push("transfer_confirmation");
    return { assignedIp:row.assigned_ip, port:row.assigned_port, report, reportedAt:row.reported_at, missing, ready:missing.length === 0, diagnosticRequestedAt:row.diagnostic_requested_at, recalibrationRequestedAt:row.recalibration_requested_at, transfer };
};

export const acceptGatewayDiagnostic = (gatewayId, payload, backendInstanceId) => db.transaction(() => {
    const gateway = gatewayRepository.findById(gatewayId);
    const row = findProvisioning(gatewayId);
    if (!gateway || !row) throw failure("Gateway no aprovisionado.", 404);
    const identity = Object.fromEntries(["serialNumber", "manufacturer", "model", "gameName", "gameId", "additionalGameId", "sasVersion", "assetNumber"].map(field => [field, cleanText(payload?.identity?.[field])]));
    if (!identity.manufacturer && identity.gameId) {
        const matches = db.prepare(`
            SELECT DISTINCT m.manufacturer
            FROM gateway_provisioning p
            JOIN machines m ON m.gateway_id = p.gateway_id
            WHERE json_extract(p.report_json, '$.identity.gameId') = ?
                AND json_extract(p.report_json, '$.identity.serialNumber') = m.serial_number COLLATE NOCASE
                AND m.manufacturer IS NOT NULL
        `).all(identity.gameId);
        if (matches.length === 1) identity.manufacturer = matches[0].manufacturer;
    }
    const family = suggestSasFamily(identity.gameId);
    if (!identity.manufacturer && family) identity.manufacturer = family.manufacturer;
    identity.platform = family?.platform ?? null;
    const checks = Object.fromEntries(requiredChecks.map(field => [field, payload?.checks?.[field] === true]));
    const machine = machineRepository.findByGatewayId(gatewayId);
    const binding = validBinding(payload?.binding);
    const bindingConflict = Boolean(payload?.binding && (!binding || binding.backendInstanceId !== backendInstanceId || (machine && binding.machineId !== machine.id) || (identity.serialNumber && binding.serialNumber.toLowerCase() !== identity.serialNumber.toLowerCase())));
    if (bindingConflict) checks.history = false;
    const ip = isIPv4(payload?.ip ?? "") ? payload.ip : null;
    const hardware = {
        display: Object.fromEntries(["connector","edid","preferredMode","manufacturerCode","monitorModel"].map(field => [field,cleanText(payload?.hardware?.display?.[field])])),
        touch: Object.fromEntries(["name","identifier","vendor","model"].map(field => [field,cleanText(payload?.hardware?.touch?.[field])])),
    };
    const calibrationRequestId=Number.isSafeInteger(payload?.calibrationRequestId) ? payload.calibrationRequestId : null;
    const report = { ip, identity, checks, hardware, binding, calibrationRequestId, transferSafe:payload?.transferSafe === true };
    const now = Date.now();
    db.prepare(`
        UPDATE gateway_provisioning
        SET report_json = ?, reported_at = ?
        WHERE gateway_id = ?
    `).run(JSON.stringify(report), now, gatewayId);
    gatewayRepository.updateHeartbeat({id:gatewayId, last_ip:ip});
    const transfer = currentTransfer(gatewayId);
    if (transfer && binding && identity.serialNumber && binding.backendInstanceId === backendInstanceId && binding.machineId === machine?.id && binding.serialNumber.toLowerCase() === transfer.target_serial.toLowerCase() && machine.serial_number.toLowerCase() === identity.serialNumber.toLowerCase() && !bindingConflict) {
        db.prepare("UPDATE gateway_provisioning_transfers SET completed_at=CURRENT_TIMESTAMP WHERE id=?").run(transfer.id);
        gatewayEventsService.createGatewayEvent({gatewayId,eventType:"machine_transfer_completed",description:`Asignación confirmada: máquina ${machine.id}`,userId:null});
    }
    const status = gatewayProvisioningStatus(gateway, machine);
    const machineChanged = Boolean(machine?.serial_number && identity.serialNumber && machine.serial_number.toLowerCase() !== identity.serialNumber.toLowerCase());
    if (gateway.authorization_status === "authorized" && (machineChanged || bindingConflict)) {
        db.prepare(`UPDATE gateways SET authorization_status = 'pending', authorized_at = NULL, authorized_by = NULL WHERE id = ?`).run(gatewayId);
        gatewayEventsService.createGatewayEvent({gatewayId, eventType:"diagnostic_pending", description:JSON.stringify(status.missing), userId:null});
    }
    const current = gatewayRepository.findById(gatewayId);
    return { gatewayId, machineId:machine?.id ?? null, authorizationStatus:current.authorization_status, canOperate:status.ready && current.authorization_status === "authorized", ...status };
}).immediate();

/* Sólo el administrador puede separar una máquina. No se eliminan filas ni se
   transforman recibos: el diagnóstico certifica que no quedan entregas locales. */
export const prepareGatewayTransfer = (id, reason, userId) => db.transaction(() => {
    const gateway = gatewayRepository.findById(id);
    const row = findProvisioning(id);
    if (!gateway || !row) throw failure("Gateway no aprovisionado.",404);
    const report=readReport(row);
    const machine=machineRepository.findByGatewayId(id);
    const instance=db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
    if (gateway.authorization_status === "authorized" || !report?.transferSafe || !report.binding || !report.identity.serialNumber || Date.now()-row.reported_at>reportLifetime) throw failure("Se necesita un diagnóstico reciente, sin evidencia pendiente y con el gateway pendiente de autorización.",409);
    if (report.binding.backendInstanceId === instance && report.binding.machineId === machine?.id && report.binding.serialNumber.toLowerCase() === report.identity.serialNumber.toLowerCase()) throw failure("No hay cambio de máquina ni de instancia.",409);
    if (currentTransfer(id)) throw failure("Ya existe un traslado en curso.",409);
    if (typeof reason !== "string" || reason.trim().length<10 || reason.length>250) throw failure("Indica cómo se comprobó la conciliación de la máquina o base anterior.");
    if (report.binding.backendInstanceId === instance && machine && report.binding.machineId !== machine.id) throw failure("La asignación anterior no coincide.",409);
    if (machine) {
        const sessions=db.prepare("SELECT 1 FROM machine_sessions WHERE machine_id=? AND (status='active' OR reconciliation_status NOT IN ('none','resolved')) LIMIT 1").get(machine.id);
        const loads=db.prepare("SELECT 1 FROM machine_fund_loads WHERE machine_id=? AND status IN ('pending','processing') LIMIT 1").get(machine.id);
        const commands=db.prepare("SELECT 1 FROM gateway_commands WHERE gateway_id=? AND status IN ('pending','processing') LIMIT 1").get(id);
        if (sessions || loads || commands) throw failure("Hay sesiones, cargas o comandos pendientes; concilia antes del traslado.",409);
        db.prepare("UPDATE machines SET gateway_id=NULL, status='disconnected', sas_online=0 WHERE id=?").run(machine.id);
    }
    db.prepare(`INSERT INTO gateway_provisioning_transfers (gateway_id,previous_binding_json,target_serial,reason,approved_by) VALUES (?,?,?,?,?)`).run(id,JSON.stringify(report.binding),report.identity.serialNumber,reason.trim(),userId);
    gatewayEventsService.createGatewayEvent({gatewayId:id,eventType:"machine_transfer_prepared",description:JSON.stringify({previous:report.binding,targetSerial:report.identity.serialNumber,reason:reason.trim()}),userId});
    return currentTransfer(id);
}).immediate();

export const requestGatewayDiagnostic = (gatewayId, recalibrate = false) => db.transaction(() => {
    if (!findProvisioning(gatewayId)) throw failure("Gateway no aprovisionado.", 404);
    if (recalibrate) {
        const gateway=gatewayRepository.findById(gatewayId);
        const machine=machineRepository.findByGatewayId(gatewayId);
        const active=machine && db.prepare("SELECT 1 FROM machine_sessions WHERE machine_id=? AND status='active' LIMIT 1").get(machine.id);
        const pending=db.prepare("SELECT 1 FROM gateway_commands WHERE gateway_id=? AND status IN ('pending','processing') LIMIT 1").get(gatewayId);
        if (gateway.authorization_status === "authorized" || active || pending) throw failure("Coloca el gateway en pendiente y concilia las operaciones antes de recalibrar.",409);
        db.prepare("UPDATE gateway_provisioning SET recalibration_requested_at=? WHERE gateway_id=?").run(Date.now(),gatewayId);
    }
    db.prepare(`UPDATE gateway_provisioning SET diagnostic_requested_at = ? WHERE gateway_id = ?`).run(Date.now(), gatewayId);
}).immediate();
