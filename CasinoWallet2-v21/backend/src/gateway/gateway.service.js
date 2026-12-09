import db from "../database/db.js";
import { gatewayProvisioningStatus, restoreGatewayProvisioning, recordGatewayAftDiagnostic } from "./gatewayProvisioning.service.js";
import { machineConfigurationStatus, gatewayWithMachineConfiguration } from "./gatewayMachineConfiguration.service.js";
import { saveMachineTelemetry } from "../operations/telemetry.service.js";
import gatewayRepository from "./gateway.repository.js";
import machineRepository from "./machine.repository.js";
import machineMetersRepository from "./machineMeters.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import gatewayCommandsRepository from "./gatewayCommands.repository.js";
const getCurrentTimestamp = () => {
    return new Date().toISOString();
};
const parseJsonSafely = (value) => {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    if (typeof value !== "string") {
        return value;
    }
    try {
        return JSON.parse(value);
    } catch (error) {
        console.error("No se pudo convertir el payload JSON:", error);
        return null;
    }
};
const normalizeExtended19 = (value) => {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === "string") {
        return value;
    }
    return JSON.stringify(value);
};
const haveMetersChanged = (latestSnapshot, incomingMeters) => {
    if (!latestSnapshot) {
        return true;
    }
    const latestExtended19 = normalizeExtended19(latestSnapshot.extended_19);
    const incomingExtended19 = normalizeExtended19(incomingMeters.extended_19);
    return (
        latestSnapshot.coin_in !== incomingMeters.coin_in ||
        latestSnapshot.coin_out !== incomingMeters.coin_out ||
        latestSnapshot.games_played !== incomingMeters.games_played ||
        latestSnapshot.meter_16 !== incomingMeters.meter_16 ||
        latestSnapshot.meter_17 !== incomingMeters.meter_17 ||
        latestExtended19 !== incomingExtended19
    );
};

/* =========================================================
   NORMALIZAR DENOMINACIÓN SAS
========================================================= */

const normalizeSasDenomination = (sas) => {
    const rawCode = sas?.denomination?.code;
    const rawValue = sas?.denomination?.value;
    let sasDenominationCode = null;
    let denomination = null;
    if (rawCode !== undefined && rawCode !== null) {
        const code = Number(rawCode);
        if (Number.isInteger(code) && code >= 0) {
            sasDenominationCode = code;
        }
    }
    if (rawValue !== undefined && rawValue !== null) {
        const value = Number(rawValue);
        if (Number.isFinite(value) && value > 0) {
            denomination = value;
        }
    }
    return {
        sasDenominationCode,
        denomination,
    };
};

/* =========================================================
   REGISTRAR GATEWAY
========================================================= */

const registerGateway = (payload) => {
    const existingGateway = gatewayRepository.findByDeviceId(payload.deviceId);
    const technicalData = {
        device_id: payload.deviceId,
        name: existingGateway?.name ?? payload.deviceId,
        role: payload.role ?? "gateway",
        hostname: payload.hostname ?? null,
        ip: payload.ip ?? null,
        mac: payload.mac ?? null,
        architecture: payload.architecture ?? null,
        operating_system: payload.operatingSystem ?? null,
        version: payload.version ?? null,
        firmware_version: payload.firmwareVersion ?? null,
        serial_number: null,
        last_ip: payload.ip ?? null,
        last_version: payload.version ?? null,
    };
    if (existingGateway) {
        gatewayRepository.updateTechnicalData(technicalData);
        const updatedGateway = gatewayRepository.findByDeviceId(
            payload.deviceId,
        );
        if (!updatedGateway) {
            throw new Error(
                "El gateway fue actualizado, pero no pudo recuperarse",
            );
        }
        restoreGatewayProvisioning(updatedGateway);
        return updatedGateway;
    }
    const result = gatewayRepository.createGateway(technicalData);
    const createdGateway = gatewayRepository.findById(
        Number(result.lastInsertRowid),
    );
    if (!createdGateway) {
        throw new Error("El gateway fue creado, pero no pudo recuperarse");
    }
    restoreGatewayProvisioning(createdGateway);
    gatewayEventsService.createGatewayEvent({
        gatewayId: createdGateway.id,
        eventType: "registered",
        description: "Gateway registrado y pendiente de autorización",
        userId: null,
    });
    return createdGateway;
};

/* =========================================================
   OBTENER GATEWAYS
========================================================= */

const getAllGateways = () => {
    return gatewayRepository.findAll().map((gateway) => gatewayWithMachineConfiguration(gateway,
        gateway.machine_id ? {id: gateway.machine_id, name:gateway.machine_name,
            serial_number:gateway.machine_serial_number, zone:gateway.zone,
            manufacturer:gateway.manufacturer, model:gateway.model} : null));
};
const getGatewayById = (id) => {
    const gatewayId = Number(id);
    if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
        return null;
    }
    return gatewayWithMachineConfiguration(gatewayRepository.findById(gatewayId), machineRepository.findByGatewayId(gatewayId));
};

/* =========================================================
   CONFIGURACIÓN DEL GATEWAY
========================================================= */

const updateGatewayConfiguration = (id, payload, userId = null) => {
    const gatewayId = Number(id);
    if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(gatewayId);
    if (!gateway) {
        return null;
    }
    const heartbeatInterval =
        payload.heartbeatInterval ?? payload.heartbeat_interval;
    if (heartbeatInterval !== undefined) {
        gatewayRepository.updateHeartbeatInterval({
            id: gatewayId,
            heartbeat_interval: heartbeatInterval,
        });
    }
    gatewayEventsService.createGatewayEvent({
        gatewayId,
        eventType: "configuration_updated",
        description: "Configuración del gateway actualizada",
        userId,
    });
    return getGatewayById(gatewayId);
};

/* =========================================================
   AUTORIZACIÓN
========================================================= */

const updateGatewayAuthorizationInternal = (id, payload, userId = null) => {
    const gatewayId = Number(id);
    if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(gatewayId);
    if (!gateway) {
        return null;
    }
    const authorizationStatus =
        payload.authorizationStatus ?? payload.authorization_status;
    const allowedStatuses = ["pending", "authorized", "rejected", "disabled"];
    if (!allowedStatuses.includes(authorizationStatus)) {
        throw new Error("Estado de autorización inválido");
    }
    const now = getCurrentTimestamp();
    const authorizationData = {
        id: gatewayId,
        authorization_status: authorizationStatus,
        authorized_at: null,
        authorized_by: null,
        rejected_at: null,
        disabled_at: null,
        disabled_reason: null,
    };
    if (authorizationStatus === "authorized") {
        const machine = machineRepository.findByGatewayId(gatewayId);
        const status = machineConfigurationStatus(machine);
        if (!status.complete) {
            const error = new Error("Completa y guarda los datos de la máquina antes de autorizar el gateway.");
            error.status = 409;
            error.details = status.missingFields.map((field) => ({field, message:"Campo obligatorio pendiente"}));
            throw error;
        }
        const provisioning = gatewayProvisioningStatus(gateway, machine);
        if (provisioning && !provisioning.ready) {
            throw Object.assign(new Error("Completa el diagnóstico antes de autorizar el gateway."), {status:409, details:provisioning.missing.map(field => ({field, message:"Comprobación pendiente"}))});
        }
        authorizationData.authorized_at = now;
        authorizationData.authorized_by = userId ?? null;
    }
    if (authorizationStatus === "rejected") {
        authorizationData.rejected_at = now;
    }
    if (authorizationStatus === "disabled") {
        authorizationData.disabled_at = now;
        authorizationData.disabled_reason =
            payload.reason ??
            payload.disabledReason ??
            payload.disabled_reason ??
            null;
    }
    gatewayRepository.updateAuthorizationStatus(authorizationData);
    if (gateway.authorization_status !== authorizationStatus) {
        const descriptions = {
            pending: "Gateway colocado en espera de autorización",
            authorized: "Gateway autorizado",
            rejected: "Gateway rechazado",
            disabled: "Gateway deshabilitado",
        };
        gatewayEventsService.createGatewayEvent({
            gatewayId,
            eventType: `authorization_${authorizationStatus}`,
            description: descriptions[authorizationStatus],
            userId,
        });
    }
    return getGatewayById(gatewayId);
};

// Leer requisitos y cambiar autorización dentro de la misma transacción.
const updateGatewayAuthorization = (id, payload, userId = null) => {
    return db.transaction(() => updateGatewayAuthorizationInternal(id, payload, userId)).immediate();
};

/* =========================================================
   CAMBIAR ESTADO DE MÁQUINA
========================================================= */

const updateGatewayMachineStatus = (id, payload, userId = null) => {
    const gatewayId = Number(id);
    if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(gatewayId);
    if (!gateway) {
        return null;
    }
    const machine = machineRepository.findByGatewayId(gatewayId);
    if (!machine) {
        return null;
    }
    const machineStatus =
        payload.machineStatus ?? payload.machine_status ?? payload.status;
    const allowedStatuses = [
        "not_configured",
        "connected",
        "disconnected",
        "maintenance",
        "error",
        "disabled",
    ];
    if (!allowedStatuses.includes(machineStatus)) {
        throw new Error("Estado de máquina inválido");
    }
    machineRepository.updateAdministrativeStatus({
        id: machine.id,
        status: machineStatus,
    });
    if (machine.status !== machineStatus) {
        gatewayEventsService.createGatewayEvent({
            gatewayId,
            eventType: "machine_status_changed",
            description: `Estado de máquina ${machine.machine_code} actualizado a ${machineStatus}`,
            userId,
        });
    }
    return machineRepository.findById(machine.id);
};

/* =========================================================
   GATEWAYS SIN HEARTBEAT
========================================================= */

const markTimedOutGatewaysOffline = () => {
    const timedOutGateways = gatewayRepository.findTimedOutGateways();
    if (!timedOutGateways || timedOutGateways.length === 0) {
        return [];
    }
    const offlineGateways = [];
    for (const gateway of timedOutGateways) {
        const result = gatewayRepository.markGatewayOffline({
            id: gateway.id,
        });
        if (result.changes === 0) {
            continue;
        }
        gatewayEventsService.createGatewayEvent({
            gatewayId: gateway.id,
            eventType: "offline",
            description: "Gateway marcado como offline por falta de heartbeat",
            userId: null,
        });
        const machine = machineRepository.findByGatewayId(gateway.id);
        if (machine) {
            machineRepository.updateSasStatus({
                id: machine.id,
                sas_online: false,
                sas_address: machine.sas_address,
                door_open: machine.door_open,
                sas_last_event_code: machine.sas_last_event_code,
                sas_last_event_name: machine.sas_last_event_name,
                sas_last_event_at: machine.sas_last_event_at,
                sas_last_seen_at: machine.sas_last_seen_at,
                sas_denomination_code: machine.sas_denomination_code,
                denomination: machine.denomination,
            });
        }
        const updatedGateway = gatewayRepository.findById(gateway.id);
        if (updatedGateway) {
            offlineGateways.push(updatedGateway);
        }
    }
    return offlineGateways;
};

/* =========================================================
   HEARTBEAT
========================================================= */

const heartbeatGateway = ({
    deviceId,
    ip,
    version,
    uptime,
    temperature,
    sas,
}) => {
    const gateway = gatewayRepository.findByDeviceId(deviceId);
    if (!gateway) {
        return null;
    }
    const wasOffline = gateway.connection_status !== "online";
    const now = getCurrentTimestamp();
    const { sasDenominationCode, denomination } = normalizeSasDenomination(sas);

    /* =====================================================
     1. ACTUALIZAR GATEWAY
  ===================================================== */

    gatewayRepository.updateHeartbeat({
        id: gateway.id,
        last_seen_at: now,
        last_ip: ip ?? gateway.last_ip ?? null,
        last_version: version ?? gateway.last_version ?? null,
        uptime: uptime ?? null,
        temperature: temperature ?? null,
    });
    if (wasOffline) {
        gatewayEventsService.createGatewayEvent({
            gatewayId: gateway.id,
            eventType: "online",
            description: "Gateway conectado nuevamente",
            userId: null,
        });
    }

    /* =====================================================
     2. BUSCAR / CREAR MÁQUINA
  ===================================================== */

    let machine = machineRepository.findByGatewayId(gateway.id);
    // El heartbeat sólo actualiza telemetría. Nunca crea una máquina ni
    // sustituye los datos capturados manualmente desde el frontend.

    /* =====================================================
     3. ACTUALIZAR SAS
  ===================================================== */

    if (machine && sas) {
        saveMachineTelemetry(machine.id, sas);
        recordGatewayAftDiagnostic(gateway.id, sas);
        machineRepository.updateSasStatus({
            id: machine.id,
            sas_online: sas.online === true,
            sas_address: sas.sasAddress ?? null,
            door_open: sas.doorOpen,
            sas_last_event_code: sas.lastEvent?.code ?? null,
            sas_last_event_name: sas.lastEvent?.name ?? null,
            sas_last_event_at: sas.lastEvent?.timestamp ?? null,
            sas_last_seen_at: sas.lastSeenAt ?? null,
            sas_denomination_code: sasDenominationCode,
            denomination: denomination,
        });
        machine = machineRepository.findById(machine.id);
        console.log("[SAS DENOMINATION DB]", {
            machine: machine.machine_code,
            sasCode: machine.sas_denomination_code,
            denomination: machine.denomination,
        });
    }

    /* =====================================================
     4. GUARDAR METERS
  ===================================================== */

    if (machine && sas?.meters) {
        console.log("[SAS METERS RAW]", {
            coinIn: sas.meters.coinIn,
            coinOut: sas.meters.coinOut,
            gamesPlayed: sas.meters.gamesPlayed,
            meter16: sas.meters.meter16,
            meter17: sas.meters.meter17,
            extended19: sas.meters.extended19,
        });
        const incomingMeters = {
            coin_in: sas.meters.coinIn ?? null,
            coin_out: sas.meters.coinOut ?? null,
            games_played: sas.meters.gamesPlayed ?? null,
            meter_16: sas.meters.meter16 ?? null,
            meter_17: sas.meters.meter17 ?? null,
            extended_19: sas.meters.extended19 ?? null,
        };
        const hasAnyMeterValue =
            incomingMeters.coin_in !== null ||
            incomingMeters.coin_out !== null ||
            incomingMeters.games_played !== null ||
            incomingMeters.meter_16 !== null ||
            incomingMeters.meter_17 !== null ||
            incomingMeters.extended_19 !== null;
        if (hasAnyMeterValue) {
            const latestSnapshot =
                machineMetersRepository.findLatestByMachineId(machine.id);
            const metersChanged = haveMetersChanged(
                latestSnapshot,
                incomingMeters,
            );
            if (metersChanged) {
                machineMetersRepository.createMeterSnapshot({
                    machine_id: machine.id,
                    ...incomingMeters,
                });
                console.log(
                    `[METER] Snapshot guardado para ${machine.machine_code}`,
                );
            }
        }
    }

    /* =====================================================
     5. COMANDOS PENDIENTES
  ===================================================== */

    let commandRows = [];
    if (gateway.authorization_status === "authorized") {
        commandRows = gatewayCommandsRepository.findPendingByGatewayId(
            gateway.id,
        );
    }
    const pendingCommands = commandRows.map((command) => {
        return {
            id: command.id,
            command: command.command,
            payload: parseJsonSafely(command.payload),
            createdDate: command.created_date ?? null,
            createdTime: command.created_time ?? null,
            createdAt: command.created_at ?? null,
        };
    });

    /* =====================================================
     6. RECUPERAR GATEWAY ACTUALIZADO
  ===================================================== */

    const updatedGateway = gatewayRepository.findById(gateway.id);
    if (!updatedGateway) {
        throw new Error("El gateway fue actualizado, pero no pudo recuperarse");
    }

    /* =====================================================
     7. RESPUESTA
  ===================================================== */

    return {
        gateway: updatedGateway,
        machine: machine ?? null,
        commands: pendingCommands,
    };
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    registerGateway,
    getAllGateways,
    getGatewayById,
    updateGatewayConfiguration,
    updateGatewayAuthorization,
    updateGatewayMachineStatus,
    heartbeatGateway,
    markTimedOutGatewaysOffline,
};
