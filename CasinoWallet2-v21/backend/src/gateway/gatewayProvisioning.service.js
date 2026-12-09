import { randomBytes, createHash, createCipheriv, createDecipheriv } from "node:crypto";
import { isIPv4 } from "node:net";
import db from "../database/db.js";
import gatewayRepository from "./gateway.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import machineRepository from "./machine.repository.js";
import { suggestSasFamily } from "./sasIdentityCatalog.js";
import { findMachineBySerial, managedMachineName, uniqueManagedMachineName } from "./machineIdentity.js";
import { privateIPv4, gatewayApiUrlForIp, validateGatewayApiUrl, nextGatewayDeviceId, gatewayNetworkVariables, gatewayReleaseVersion } from "./gatewayProvisioningDefaults.js";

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
        FROM gateway_credentials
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
        FROM gateway_credentials
        WHERE device_id = ?
    `).run(gateway.id,gateway.device_id);
};

export const createGatewayCredentials = (payload, userId) => {
    const requestedId = payload?.deviceId;
    const ip = payload?.ip;
    const port = payload?.port ?? 3001;
    if (requestedId != null && requestedId!=="" && (typeof requestedId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(requestedId))) throw failure("Identificador de dispositivo inválido.");
    if (!privateIPv4(ip)) throw failure("Indica una IPv4 privada de la red de máquinas.");
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw failure("Puerto inválido.");
    const legacyKeys = JSON.parse(process.env.GATEWAY_KEYS_JSON || "{}");
    const legacyUrls = JSON.parse(process.env.GATEWAY_URLS_JSON || "{}");
    const apiUrl=payload?.apiUrl ? validateGatewayApiUrl(payload.apiUrl) : (payload?.autoBackend===true || !requestedId) ? gatewayApiUrlForIp(ip) : null;
    const network=gatewayNetworkVariables(ip,payload);
    return db.transaction(() => {
        const deviceId=requestedId || nextGatewayDeviceId([...Object.keys(legacyKeys),...Object.keys(legacyUrls),...db.prepare("SELECT device_id FROM gateway_credentials UNION SELECT device_id FROM gateways").pluck().all()]);
        if ([...Object.keys(legacyKeys),...Object.keys(legacyUrls)].some(value=>value.toLowerCase()===deviceId.toLowerCase()) || db.prepare("SELECT 1 FROM gateway_credentials WHERE device_id = ? COLLATE NOCASE UNION SELECT 1 FROM gateways WHERE device_id = ? COLLATE NOCASE").get(deviceId,deviceId)) throw failure("El identificador ya existe.", 409);
        const occupied = db.prepare(`
            SELECT 1 FROM gateway_credentials WHERE assigned_ip = ?
            UNION SELECT 1 FROM gateways WHERE ip = ? OR last_ip = ?
        `).get(ip, ip, ip);
        const reserved = Object.values(legacyUrls).some(value => {
            try { return new URL(value).hostname === ip; } catch { return false; }
        });
        if (occupied || reserved) throw failure("La IP ya está asignada a otro gateway.", 409);
        const secret = randomBytes(32).toString("hex");
        const id = Number(gatewayRepository.createGateway({device_id:deviceId, name:deviceId}).lastInsertRowid);
        db.prepare(`
            INSERT INTO gateway_credentials (device_id, secret_encrypted, assigned_ip, assigned_port)
            VALUES (?, ?, ?, ?)
        `).run(deviceId, encrypt(secret, deviceId), ip, port);
        restoreGatewayProvisioning(gatewayRepository.findById(id));
        gatewayEventsService.createGatewayEvent({gatewayId:id, eventType:"credentials_created", description:`IP reservada: ${ip}:${port}`, userId});
        return { gatewayId:id, deviceId, ip, port, variables:{DEVICE_ID:deviceId, GATEWAY_SHARED_SECRET:secret, GATEWAY_ASSIGNED_IP:ip, PORT:String(port), GATEWAY_PROVISIONING:"true", GATEWAY_VERSION:gatewayReleaseVersion, ...network, ...(apiUrl?{API_URL:apiUrl}:{})} };
    }).immediate();
};

const cleanText = (value) => typeof value === "string" && value.trim().length <= 100 && !/[\u0000-\u001f\u007f]/.test(value) ? value.trim() || null : null;
const cleanBoolean = value => typeof value === "boolean" ? value : null;
const cleanByte = value => Number.isInteger(value) && value >= 0 && value <= 255 ? value : null;
const cleanAftReport = aft => {
    if (!aft || typeof aft !== "object" || Array.isArray(aft)) return null;
    const timestamp = typeof aft.updatedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(aft.updatedAt)
        ? Date.parse(aft.updatedAt) : NaN;
    return {
        success: cleanBoolean(aft.success),
        availableTransfers: cleanByte(aft.availableTransfers),
        transferToMachine: cleanBoolean(aft.transferToMachine),
        transferFromMachine: cleanBoolean(aft.transferFromMachine),
        inHouseEnabled: cleanBoolean(aft.inHouseEnabled),
        anyAftEnabled: cleanBoolean(aft.anyAftEnabled),
        gameLockStatus: cleanByte(aft.gameLockStatus),
        hostCashoutStatus: cleanByte(aft.hostCashoutStatus),
        aftStatus: cleanByte(aft.aftStatus),
        updatedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
    };
};
const freshAftReport = (aft, now = Date.now()) => {
    const age = now - Date.parse(aft?.updatedAt);
    return Number.isFinite(age) && age >= -5000 && age <= 60000;
};
const readReport = (row) => row?.report_json ? JSON.parse(row.report_json) : null;

// Las versiones anteriores ya transmiten LP74 en el heartbeat firmado.
// Actualizar sólo este diagnóstico sin renovar la fecha del aprovisionamiento.
export const recordGatewayAftDiagnostic = (gatewayId, sas) => db.transaction(() => {
    const report = readReport(findProvisioning(gatewayId));
    if (!report || !sas || !Object.hasOwn(sas, "aftStatus")) return;
    const observed = sas.online === true ? cleanAftReport(sas.aftStatus) : null;
    const previous = report.aft;
    const current = freshAftReport(observed) ? observed : null;
    if (observed && freshAftReport(previous) && (!current || Date.parse(current.updatedAt) < Date.parse(previous.updatedAt))) return;
    if (JSON.stringify(previous ?? null) === JSON.stringify(current)) return;
    db.prepare(`
        UPDATE gateway_provisioning
        SET report_json = json_set(report_json, '$.aft', json(?))
        WHERE gateway_id = ? AND report_json IS NOT NULL
    `).run(JSON.stringify(current), gatewayId);
}).immediate();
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
    if (!machine?.zone?.trim()) missing.push("zone");
    if (!machine?.manufacturer?.trim()) missing.push("manufacturer");
    const transfer=currentTransfer(gateway.id) ?? null;
    if (transfer) missing.push("transfer_confirmation");
    const identity = report?.identity;
    const suggestedMachineName = !machine && identity?.serialNumber
        ? managedMachineName(identity.manufacturer, identity.serialNumber)
        : null;
    const requiresTransfer = !machine && Boolean(report?.binding) && report.checks?.history !== true && !transfer;
    return {
        assignedIp: row.assigned_ip,
        port: row.assigned_port,
        report,
        reportedAt: row.reported_at,
        missing,
        ready: missing.length === 0,
        diagnosticRequestedAt: row.diagnostic_requested_at,
        recalibrationRequestedAt: row.recalibration_requested_at,
        transfer,
        suggestedMachineName,
        requiresTransfer,
    };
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
    let machine = machineRepository.findByGatewayId(gatewayId);
    const binding = validBinding(payload?.binding);
    const bindingConflict = Boolean(payload?.binding && (!binding || binding.backendInstanceId !== backendInstanceId || (machine && binding.machineId !== machine.id) || (identity.serialNumber && binding.serialNumber.toLowerCase() !== identity.serialNumber.toLowerCase())));
    if (bindingConflict) checks.history = false;
    // Primer diagnóstico auténtico: reserva una identidad de máquina y su ID
    // sin esperar que el técnico capture la zona. No reasigna históricos.
    if (!machine && !payload?.binding && !currentTransfer(gatewayId) && gateway.authorization_status === "pending" &&
        identity.serialNumber && payload?.ip === row.assigned_ip && checks.engine && checks.sas && checks.ftdi && checks.history &&
        !findMachineBySerial(db,identity.serialNumber) && !machineRepository.findByMachineCode(`GW-${gatewayId}`)) {
        const name=uniqueManagedMachineName(db,identity.manufacturer,identity.serialNumber);
        const result=machineRepository.createMachine({gateway_id:gatewayId,machine_code:`GW-${gatewayId}`,name,serial_number:identity.serialNumber,manufacturer:identity.manufacturer,model:identity.model,zone:null,status:"not_configured"});
        machine=machineRepository.findById(Number(result.lastInsertRowid));
        db.prepare("UPDATE gateways SET name=?,updated_at=? WHERE id=?").run(name,new Date().toISOString(),gatewayId);
        gatewayEventsService.createGatewayEvent({gatewayId,eventType:"machine_identity_detected",description:JSON.stringify({machineId:machine.id,name,serialNumber:identity.serialNumber}),userId:null});
    }
    const ip = isIPv4(payload?.ip ?? "") ? payload.ip : null;
    const hardware = {
        display: Object.fromEntries(["connector","edid","preferredMode","manufacturerCode","monitorModel"].map(field => [field,cleanText(payload?.hardware?.display?.[field])])),
        touch: Object.fromEntries(["name","identifier","vendor","model"].map(field => [field,cleanText(payload?.hardware?.touch?.[field])])),
    };
    const panel=payload?.hardware?.display?.gpioPanel;
    const touchscreen=payload?.hardware?.touch?.gpioTouch;
    const compatible=value=>Array.isArray(value)?cleanText(value.filter(item=>typeof item==="string").slice(0,4).join(", ")):null;
    hardware.display.gpioDriver=cleanText(panel?.driver);
    hardware.display.gpioCompatible=compatible(panel?.compatible);
    hardware.touch.gpioDriver=cleanText(touchscreen?.driver);
    hardware.touch.gpioCompatible=compatible(touchscreen?.compatible);
    if(payload?.hardware?.rfid) hardware.rfid={reader:cleanText(payload.hardware.rfid.reader),reason:cleanText(payload.hardware.rfid.reason),code:cleanText(payload.hardware.rfid.code)};
    if(typeof payload?.hardware?.calibration?.hardwareIdentified==="boolean") hardware.calibration={hardwareIdentified:payload.hardware.calibration.hardwareIdentified};
    const calibrationRequestId=Number.isSafeInteger(payload?.calibrationRequestId) ? payload.calibrationRequestId : null;
    const previousReport = readReport(row);
    const sameIdentity = identity.serialNumber && previousReport?.identity?.serialNumber?.toLowerCase() === identity.serialNumber.toLowerCase();
    const aft = Object.hasOwn(payload ?? {}, "aft") ? cleanAftReport(payload.aft) :
        sameIdentity && freshAftReport(previousReport.aft) ? previousReport.aft : null;
    const report = { ip, identity, checks, hardware, aft, binding, calibrationRequestId, transferSafe:payload?.transferSafe === true };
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

export const hasActiveGatewayOperations = (gatewayId) => {
    const machine = machineRepository.findByGatewayId(gatewayId);
    const activeSession = machine
        ? db.prepare("SELECT 1 FROM machine_sessions WHERE machine_id=? AND (status='active' OR reconciliation_status NOT IN ('none','resolved')) LIMIT 1").get(machine.id)
        : null;
    const pendingLoad = machine
        ? db.prepare("SELECT 1 FROM machine_fund_loads WHERE machine_id=? AND status IN ('pending','processing') LIMIT 1").get(machine.id)
        : null;
    const pendingCommand = db.prepare("SELECT 1 FROM gateway_commands WHERE gateway_id=? AND status IN ('pending','processing') LIMIT 1").get(gatewayId);
    return Boolean(activeSession || pendingLoad || pendingCommand);
};

export const rotateGatewayCredentials = (gatewayId, payload = {}, userId = null) => {
    const id = Number(gatewayId);
    if (!Number.isSafeInteger(id) || id <= 0) throw failure("ID de gateway inválido.");
    const gateway = gatewayRepository.findById(id);
    const current = findProvisioning(id);
    if (!gateway || !current) throw failure("Gateway no aprovisionado.", 404);
    if (hasActiveGatewayOperations(id)) {
        throw failure("Hay sesiones, cargas o comandos pendientes; concilia antes de rotar la credencial.", 409);
    }
    const ip = payload?.ip ? String(payload.ip).trim() : current.assigned_ip;
    const port = payload?.port !== undefined && payload?.port !== "" ? Number(payload.port) : Number(current.assigned_port || 3001);
    if (!privateIPv4(ip)) throw failure("Indica una IPv4 privada de la red de máquinas.");
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw failure("Puerto inválido.");
    const legacyUrls = JSON.parse(process.env.GATEWAY_URLS_JSON || "{}");
    const apiUrl = payload?.apiUrl ? validateGatewayApiUrl(payload.apiUrl) : gatewayApiUrlForIp(ip);
    const network = gatewayNetworkVariables(ip, payload);
    return db.transaction(() => {
        if (ip !== current.assigned_ip) {
            const occupied = db.prepare(`
                SELECT 1 FROM gateway_credentials WHERE assigned_ip = ? AND device_id != ?
                UNION SELECT 1 FROM gateways WHERE (ip = ? OR last_ip = ?) AND id != ?
            `).get(ip, gateway.device_id, ip, ip, id);
            const reserved = Object.entries(legacyUrls).some(([device, value]) => {
                if (device.toLowerCase() === gateway.device_id.toLowerCase()) return false;
                try { return new URL(value).hostname === ip; } catch { return false; }
            });
            if (occupied || reserved) throw failure("La IP ya está asignada a otro gateway.", 409);
        }
        const secret = randomBytes(32).toString("hex");
        const encrypted = encrypt(secret, gateway.device_id);
        db.prepare(`
            UPDATE gateway_credentials
            SET secret_encrypted = ?, assigned_ip = ?, assigned_port = ?
            WHERE device_id = ?
        `).run(encrypted, ip, port, gateway.device_id);
        db.prepare(`
            UPDATE gateway_provisioning
            SET secret_encrypted = ?, assigned_ip = ?, assigned_port = ?, report_json = NULL, reported_at = NULL
            WHERE gateway_id = ?
        `).run(encrypted, ip, port, id);
        db.prepare(`
            UPDATE gateways
            SET authorization_status = 'pending', authorized_at = NULL, authorized_by = NULL, updated_at = ?
            WHERE id = ?
        `).run(new Date().toISOString(), id);
        gatewayEventsService.createGatewayEvent({
            gatewayId: id,
            eventType: "credentials_rotated",
            description: `Credencial rotada para ${ip}:${port}`,
            userId,
        });
        return {
            gatewayId: id,
            deviceId: gateway.device_id,
            ip,
            port,
            variables: {
                DEVICE_ID: gateway.device_id,
                GATEWAY_SHARED_SECRET: secret,
                GATEWAY_ASSIGNED_IP: ip,
                PORT: String(port),
                GATEWAY_PROVISIONING: "true",
                GATEWAY_VERSION: gatewayReleaseVersion,
                ...network,
                ...(apiUrl ? { API_URL: apiUrl } : {}),
            },
        };
    }).immediate();
};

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
    const requestedAt=Date.now();
    db.prepare(`UPDATE gateway_provisioning SET diagnostic_requested_at = ? WHERE gateway_id = ?`).run(requestedAt, gatewayId);
    return requestedAt;
}).immediate();
