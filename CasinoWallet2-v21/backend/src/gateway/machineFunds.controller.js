import machineFundsService from "./machineFunds.service.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";

/* =========================================================
   REQUEST LOAD FUNDS
========================================================= */

export const loadMachineFunds = async (req, res) => {
    try {
        const { amount } = req.body ?? {};
        const result = await machineFundsService.requestLoadFunds({
            machineSessionId: req.params.sessionId,
            amount,
        });
        return res.status(202).json({
            ok: true,
            message: "Solicitud de carga creada y fondos reservados",
            data: result,
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        console.warn("Solicitud de carga rechazada:", error.message);
        const errorMap = {
            SESSION_UNVERIFIED_FUND_LOAD: [409, "Hay una carga cuyo despacho necesita conciliación."],
            SESSION_CLOSING_FUNDS_BLOCKED: [409, "La sesión está en cierre o revisión de crédito."],
            INVALID_SESSION_ID: [400, "ID de sesión inválido"],
            INVALID_AMOUNT: [400, "El monto debe ser mayor a 0"],
            SESSION_NOT_FOUND: [404, "Sesión no encontrada"],
            SESSION_NOT_ACTIVE: [409, "La sesión no está activa"],
            MACHINE_NOT_FOUND: [404, "Máquina no encontrada"],
            MACHINE_OFFLINE: [409, "La máquina no está conectada por SAS"],
            MACHINE_NOT_AVAILABLE: [409, "La máquina no está disponible"],
            MACHINE_WITHOUT_GATEWAY: [
                409,
                "La máquina no tiene gateway asignado",
            ],
            GATEWAY_NOT_FOUND: [404, "Gateway no encontrado"],
            GATEWAY_NOT_AUTHORIZED: [409, "El gateway no está autorizado"],
            GATEWAY_OFFLINE: [409, "El gateway está desconectado"],
            CLIENT_NOT_FOUND: [404, "Cliente no encontrado"],
            INSUFFICIENT_FUNDS: [
                409,
                "El cliente no tiene fondos disponibles suficientes",
            ],
            FUND_LOAD_CREATE_FAILED: [
                500,
                "No se pudo crear la solicitud de carga",
            ],
            GATEWAY_COMMAND_CREATE_FAILED: [
                500,
                "No se pudo crear el comando para el gateway",
            ],
            FUND_LOAD_COMMAND_LINK_FAILED: [
                500,
                "No se pudo vincular la carga con el comando del gateway",
            ],
            INVALID_DENOMINATION: [
                409,
                "La denominación configurada para la máquina no es válida",
            ],
        };
        const mapped = errorMap[error.message];
        if (mapped) {
            return res.status(mapped[0]).json({
                ok: false,
                message: mapped[1],
            });
        }
        return res.status(500).json({
            ok: false,
            message: error.message ?? "No se pudo crear la solicitud de carga",
        });
    }
};
