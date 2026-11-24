import gatewayRepository from "./gateway.repository.js";
import machineRepository from "./machine.repository.js";
import sasEventsRepository from "./sasEvents.repository.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   CREATE SAS EVENT
========================================================= */

const createSasEvent = ({
    deviceId,
    sasAddress = null,
    eventCode,
    eventName,
}) => {
    const normalizedDeviceId =
        typeof deviceId === "string" ? deviceId.trim() : deviceId;
    const normalizedEventName =
        typeof eventName === "string" ? eventName.trim() : eventName;
    if (!normalizedDeviceId) {
        return null;
    }
    const gateway = gatewayRepository.findByDeviceId(normalizedDeviceId);
    if (!gateway) {
        return null;
    }
    const machine = machineRepository.findByGatewayId(gateway.id);
    if (!machine) {
        return null;
    }
    const { date, time } = getCurrentDateTime();
    const result = sasEventsRepository.createEvent({
        machine_id: machine.id,
        gateway_id: gateway.id,
        device_id: gateway.device_id,
        sas_address: sasAddress ?? machine.sas_address ?? null,
        event_code: eventCode,
        event_name: normalizedEventName,
        event_date: date,
        event_time: time,
    });
    const insertedId = Number(result.lastInsertRowid);
    return {
        id: insertedId,
        machine_id: machine.id,
        gateway_id: gateway.id,
        device_id: gateway.device_id,
        sas_address: sasAddress ?? machine.sas_address ?? null,
        event_code: eventCode,
        event_name: normalizedEventName,
        event_date: date,
        event_time: time,
    };
};

/* =========================================================
   GET MACHINE SAS EVENTS
========================================================= */

const getMachineSasEvents = (machineId) => {
    const id = Number(machineId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const machine = machineRepository.findById(id);
    if (!machine) {
        return null;
    }
    return sasEventsRepository.findByMachineId(id);
};

/* =========================================================
   GET GATEWAY SAS EVENTS
========================================================= */

const getGatewaySasEvents = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(id);
    if (!gateway) {
        return null;
    }
    return sasEventsRepository.findByGatewayId(id);
};

/* =========================================================
   GET ALL SAS EVENTS
========================================================= */

const getAllSasEvents = () => {
    return sasEventsRepository.findAll();
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createSasEvent,
    getMachineSasEvents,
    getGatewaySasEvents,
    getAllSasEvents,
};
