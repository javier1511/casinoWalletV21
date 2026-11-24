import gatewayRepository from "./gateway.repository.js";
import gatewayEventsRepository from "./gatewayEvents.repository.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   CREATE GATEWAY EVENT
========================================================= */

const createGatewayEvent = ({
    gatewayId,
    eventType,
    description = null,
    userId = null,
}) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error("Gateway ID inválido");
    }
    if (typeof eventType !== "string" || eventType.trim().length === 0) {
        throw new Error("eventType es obligatorio");
    }
    const { date, time } = getCurrentDateTime();
    return gatewayEventsRepository.createEvent({
        gateway_id: id,
        event_type: eventType.trim(),
        description: description ?? null,
        user_id: userId ?? null,
        event_date: date,
        event_time: time,
    });
};

/* =========================================================
   GET GATEWAY EVENTS
========================================================= */

const getGatewayEvents = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(id);
    if (!gateway) {
        return null;
    }
    return gatewayEventsRepository.findByGatewayId(id);
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createGatewayEvent,
    getGatewayEvents,
};
