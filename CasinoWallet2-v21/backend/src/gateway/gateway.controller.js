import { saveGatewayMachineConfiguration as saveMachineConfiguration } from "./gatewayMachineConfiguration.service.js";
import gatewayService from "./gateway.service.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import {
    validateGatewayRegistration,
    validateGatewayUpdate,
    validateGatewayHeartbeat,
} from "./gateway.validator.js";
import { successResponse, errorResponse } from "./gateway.response.js";
export const pingGatewayServer = (req, res) => {
    return successResponse({
        res,
        message: "Servidor central disponible",
        data: {
            timestamp: new Date().toISOString(),
        },
    });
};

/* =========================================================
   REGISTER
========================================================= */

export const registerGateway = (req, res) => {
    try {
        const validation = validateGatewayRegistration(req.body);
        if (!validation.valid) {
            return errorResponse({
                res,
                status: 400,
                message: "Datos de registro inválidos",
                errors: validation.errors,
            });
        }
        const gateway = gatewayService.registerGateway(
            validation.data ?? req.body,
        );
        const isAuthorized = gateway.authorization_status === "authorized";
        return successResponse({
            res,
            status: 200,
            message: isAuthorized
                ? "Gateway autorizado"
                : "Gateway registrado y pendiente de autorización",
            data: {
                authorized: isAuthorized,
                gateway: {
                    id: gateway.id,
                    deviceId: gateway.device_id,
                    authorizationStatus: gateway.authorization_status,
                    connectionStatus: gateway.connection_status,
                    heartbeatIntervalSeconds: gateway.heartbeat_interval,
                },
            },
        });
    } catch (error) {
        console.error("Error registrando gateway:", error);
        return errorResponse({
            res,
            status: 500,
            message: "Error interno registrando gateway",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* =========================================================
   GET ALL
========================================================= */

export const getGateways = (req, res) => {
    try {
        const gateways = gatewayService.getAllGateways();
        return successResponse({
            res,
            message: "Gateways obtenidos correctamente",
            data: {
                total: gateways.length,
                gateways,
            },
        });
    } catch (error) {
        console.error("Error obteniendo gateways:", error);
        return errorResponse({
            res,
            status: 500,
            message: "No se pudieron obtener los gateways",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* =========================================================
   GET BY ID
========================================================= */

export const getGatewayById = (req, res) => {
    try {
        const gateway = gatewayService.getGatewayById(req.params.id);
        if (!gateway) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return successResponse({
            res,
            message: "Gateway obtenido correctamente",
            data: {
                gateway,
            },
        });
    } catch (error) {
        console.error("Error obteniendo gateway:", error);
        return errorResponse({
            res,
            status: 500,
            message: "No se pudo obtener el gateway",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* =========================================================
   UPDATE
========================================================= */

export const updateGateway = (req, res) => {
    try {
        const validation = validateGatewayUpdate(req.body);
        if (!validation.valid) {
            return errorResponse({
                res,
                status: 400,
                message: "Datos de actualización inválidos",
                errors: validation.errors,
            });
        }
        const gateway = gatewayService.updateGatewayConfiguration(
            req.params.id,
            validation.data ?? req.body,
        );
        if (!gateway) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return successResponse({
            res,
            message: "Gateway actualizado correctamente",
            data: {
                gateway,
            },
        });
    } catch (error) {
        console.error("Error actualizando gateway:", error);
        return errorResponse({
            res,
            status: 500,
            message: "No se pudo actualizar el gateway",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* =========================================================
   EVENTS
========================================================= */

export const getGatewayEvents = (req, res) => {
    try {
        const events = gatewayEventsService.getGatewayEvents(req.params.id);
        if (events === null) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return successResponse({
            res,
            message: "Historial obtenido correctamente",
            data: {
                total: events.length,
                events,
            },
        });
    } catch (error) {
        console.error("Error obteniendo historial:", error);
        return errorResponse({
            res,
            status: 500,
            message: "No se pudo obtener el historial",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* =========================================================
   HEARTBEAT
========================================================= */

export const heartbeatGateway = (req, res) => {
    try {
        const validation = validateGatewayHeartbeat(req.body);
        if (!validation.valid) {
            return errorResponse({
                res,
                status: 400,
                message: "Heartbeat inválido",
                errors: validation.errors,
            });
        }
        const result = gatewayService.heartbeatGateway(
            validation.data ?? req.body,
        );
        if (!result) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        const { gateway, machine = null, commands = [] } = result;
        const isAuthorized = gateway.authorization_status === "authorized";
        const availableCommands = isAuthorized ? commands : [];
        return successResponse({
            res,
            message: "Heartbeat recibido correctamente",
            data: {
                gateway: {
                    gatewayId: gateway.id,
                    deviceId: gateway.device_id,
                    authorizationStatus: gateway.authorization_status,
                    connectionStatus: gateway.connection_status,
                    canOperate: isAuthorized,
                    heartbeatIntervalSeconds: gateway.heartbeat_interval,
                },
                machine: machine
                    ? {
                          machineId: machine.id,
                          machineCode: machine.machine_code,
                          name: machine.name,
                          status: machine.status,
                          manufacturer: machine.manufacturer,
                          model: machine.model,
                          serialNumber: machine.serial_number,
                          protocol: machine.protocol,
                          connectionType: machine.connection_type,
                          connectionVersion: machine.connection_version,
                          sasOnline: machine.sas_online === 1,
                          sasAddress: machine.sas_address,
                          sasDenominationCode:
                              machine.sas_denomination_code ?? null,
                          denomination: machine.denomination ?? null,
                          doorOpen:
                              machine.door_open === null
                                  ? null
                                  : machine.door_open === 1,
                          lastEvent: machine.sas_last_event_code
                              ? {
                                    code: machine.sas_last_event_code,
                                    name: machine.sas_last_event_name,
                                    timestamp: machine.sas_last_event_at,
                                }
                              : null,
                          sasLastSeenAt: machine.sas_last_seen_at,
                      }
                    : null,
                // Identidad persistente de SQLite, incluida en la respuesta HMAC.
                // Permite separar recibos anteriores sin borrar su evidencia local.
                backendInstanceId: req.gatewayBackendInstanceId,
                commands: availableCommands,
                pendingCommands: availableCommands.length,
                serverTime: new Date().toISOString(),
            },
        });
    } catch (error) {
        console.error("ERROR REAL PROCESANDO HEARTBEAT:");
        console.error(error);
        return errorResponse({
            res,
            status: 500,
            message: "No se pudo procesar el heartbeat",
            errors: [
                {
                    message: error.message ?? "Error desconocido",
                },
            ],
        });
    }
};

/* Captura administrativa: sólo una ruta autenticada de administrador puede
   crear/editar estos datos. El registro técnico no participa en esta operación. */
export const saveGatewayMachineConfiguration = (req, res) => {
    const gatewayId = Number(req.params.id);
    if (!Number.isSafeInteger(gatewayId) || gatewayId <= 0) {
        return errorResponse({res, status:400, message:"ID de gateway inválido"});
    }
    try {
        const gateway = saveMachineConfiguration(gatewayId, req.body, req.user.id);
        if (!gateway) return errorResponse({res, status:404, message:"Gateway no encontrado"});
        return successResponse({res, message:"Datos de la máquina guardados. Ya puedes autorizar el gateway.", data:{gateway}});
    } catch (error) {
        return errorResponse({res, status:error.status ?? 500,
            message:error.status ? error.message : "No se pudieron guardar los datos de la máquina", errors:error.details ?? []});
    }
};

/* =========================================================
   AUTHORIZATION
========================================================= */

export const updateGatewayAuthorization = (req, res) => {
    try {
        const gatewayId = Number(req.params.id);
        if (!Number.isInteger(gatewayId) || gatewayId <= 0) {
            return errorResponse({
                res,
                status: 400,
                message: "ID de gateway inválido",
            });
        }
        const authorizationStatus =
            typeof req.body.authorizationStatus === "string"
                ? req.body.authorizationStatus.trim()
                : "";
        const disabledReason =
            typeof req.body.disabledReason === "string"
                ? req.body.disabledReason.trim()
                : null;
        const allowedStatuses = [
            "pending",
            "authorized",
            "rejected",
            "disabled",
        ];
        if (!allowedStatuses.includes(authorizationStatus)) {
            return errorResponse({
                res,
                status: 400,
                message: "Estado de autorización inválido",
                errors: [
                    {
                        field: "authorizationStatus",
                        message:
                            "Debe ser pending, authorized, rejected o disabled",
                    },
                ],
            });
        }
        if (authorizationStatus === "disabled" && !disabledReason) {
            return errorResponse({
                res,
                status: 400,
                message: "Debes indicar el motivo de desactivación",
                errors: [
                    {
                        field: "disabledReason",
                        message:
                            "El motivo es obligatorio al deshabilitar el gateway",
                    },
                ],
            });
        }
        const userId = req.user?.id ?? null;
        const gateway = gatewayService.updateGatewayAuthorization(
            gatewayId,
            {
                authorizationStatus,
                disabledReason,
            },
            userId,
        );
        if (!gateway) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return successResponse({
            res,
            message: "Autorización del gateway actualizada correctamente",
            data: {
                gateway,
            },
        });
    } catch (error) {
        console.error("Error actualizando autorización:", error);
        return errorResponse({
            res,
            status: error.status ?? 500,
            message: error.status ? error.message : "No se pudo actualizar la autorización",
            errors: error.details ?? [{message:error.message ?? "Error desconocido"}],
        });
    }
};

/* =========================================================
   MACHINE STATUS
========================================================= */

export const updateGatewayMachineStatus = (req, res) => {
    try {
        const machine = gatewayService.updateGatewayMachineStatus(
            req.params.id,
            req.body,
            req.user?.id ?? null,
        );
        if (!machine) {
            return errorResponse({
                res,
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return successResponse({
            res,
            message: "Estado de máquina actualizado correctamente",
            data: {
                machine,
            },
        });
    } catch (error) {
        return errorResponse({
            res,
            status: 400,
            message: error.message,
            errors: [
                {
                    message: error.message,
                },
            ],
        });
    }
};
