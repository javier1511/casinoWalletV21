import { findSasEventsByPeriod } from "./sasEvents.repository.js";
import sasEventsService from "./sasEvents.service.js";

/* Valida filtros de consulta. Sin fechas conserva el contrato de clientes
   existentes; las pantallas del reporte siempre envían ambas fechas. */
const getPeriodFilters = (req, res) => {
    const { startDate, endDate } = req.query;
    if (!startDate && !endDate) {
        return null;
    }
    const validDate = (value) => {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            return false;
        }
        const date = new Date(`${value}T12:00:00Z`);
        return (
            !Number.isNaN(date.getTime()) &&
            date.toISOString().slice(0, 10) === value
        );
    };
    if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
        res.status(400).json({
            ok: false,
            message: "Selecciona un rango válido de fechas operativas.",
        });
        return false;
    }
    if ((Date.parse(endDate) - Date.parse(startDate)) / 86400000 > 31) {
        res.status(400).json({
            ok: false,
            message: "Consulta un rango de hasta 31 días de diferencia.",
        });
        return false;
    }
    const gatewayValue =
        req.params.gatewayId ?? req.params.id ?? req.query.gatewayId;
    const machineValue = req.params.machineId;
    const gatewayId = gatewayValue ? Number(gatewayValue) : null;
    const machineId = machineValue ? Number(machineValue) : null;
    for (const id of [gatewayId, machineId]) {
        if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) {
            res.status(400).json({
                ok: false,
                message: "El ID debe ser un entero positivo.",
            });
            return false;
        }
    }
    return {
        startDate,
        endDate,
        gatewayId,
        machineId,
    };
};

/* =========================================================
   CREATE SAS EVENT
========================================================= */

export const createSasEvent = (req, res) => {
    try {
        const { deviceId, sasAddress, eventCode, eventName } = req.body ?? {};

        /* -----------------------------------------
       DEVICE ID
    ----------------------------------------- */

        if (!deviceId || typeof deviceId !== "string" || !deviceId.trim()) {
            return res.status(400).json({
                ok: false,
                message: "deviceId es obligatorio",
            });
        }

        /* -----------------------------------------
       EVENT CODE
         Importante:
       0 también puede ser un código válido.
    ----------------------------------------- */

        if (eventCode === undefined || eventCode === null || eventCode === "") {
            return res.status(400).json({
                ok: false,
                message: "eventCode es obligatorio",
            });
        }

        /* -----------------------------------------
       EVENT NAME
    ----------------------------------------- */

        if (!eventName || typeof eventName !== "string" || !eventName.trim()) {
            return res.status(400).json({
                ok: false,
                message: "eventName es obligatorio",
            });
        }
        const event = sasEventsService.createSasEvent({
            deviceId: deviceId.trim(),
            sasAddress: sasAddress ?? null,
            eventCode,
            eventName: eventName.trim(),
        });
        if (!event) {
            return res.status(404).json({
                ok: false,
                message: "No se encontró gateway o máquina asociada",
            });
        }
        return res.status(201).json({
            ok: true,
            message: "Evento SAS registrado correctamente",
            data: event,
        });
    } catch (error) {
        console.error("Error creando evento SAS:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudo registrar el evento SAS",
        });
    }
};

/* =========================================================
   GET MACHINE SAS EVENTS
========================================================= */

export const getMachineSasEvents = (req, res) => {
    try {
        const machineId = Number(req.params.machineId);
        if (!Number.isInteger(machineId) || machineId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de máquina inválido",
            });
        }
        const filters = getPeriodFilters(req, res);
        if (filters === false) {
            return;
        }
        const events = filters
            ? findSasEventsByPeriod(filters)
            : sasEventsService.getMachineSasEvents(machineId);
        if (events === null) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }
        return res.status(200).json({
            ok: true,
            message: "Eventos SAS obtenidos correctamente",
            data: {
                total: events.length,
                events,
            },
        });
    } catch (error) {
        console.error("Error obteniendo eventos SAS:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudieron obtener los eventos SAS",
        });
    }
};

/* =========================================================
   GET GATEWAY SAS EVENTS
========================================================= */

export const getGatewaySasEvents = (req, res) => {
    try {
        /*
         * Soportamos ambos nombres por compatibilidad:
         *
         * /:id/sas-events
         * /:gatewayId/sas-events
         */

        const gatewayId = Number(req.params.gatewayId ?? req.params.id);
        if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de gateway inválido",
            });
        }
        const filters = getPeriodFilters(req, res);
        if (filters === false) {
            return;
        }
        const events = filters
            ? findSasEventsByPeriod(filters)
            : sasEventsService.getGatewaySasEvents(gatewayId);
        if (events === null) {
            return res.status(404).json({
                ok: false,
                message: "Gateway no encontrado",
            });
        }
        return res.status(200).json({
            ok: true,
            message: "Eventos SAS obtenidos correctamente",
            data: {
                total: events.length,
                events,
            },
        });
    } catch (error) {
        console.error("Error obteniendo eventos SAS:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudieron obtener los eventos SAS",
        });
    }
};

/* =========================================================
   GET ALL SAS EVENTS
========================================================= */

export const getAllSasEvents = (req, res) => {
    try {
        const filters = getPeriodFilters(req, res);
        if (filters === false) {
            return;
        }
        const events = filters
            ? findSasEventsByPeriod(filters)
            : sasEventsService.getAllSasEvents();
        return res.status(200).json({
            ok: true,
            message: "Eventos SAS obtenidos correctamente",
            data: {
                total: events.length,
                events,
            },
        });
    } catch (error) {
        console.error("Error obteniendo eventos SAS:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudieron obtener los eventos SAS",
        });
    }
};
