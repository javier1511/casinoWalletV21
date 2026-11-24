import gatewayCommandsService from "./gatewayCommands.service.js";
import gatewayCommandsValidator from "./gatewayCommands.validator.js";
import gatewayCommandsResponse from "./gatewayCommands.response.js";

/* =========================================================
   CREATE COMMAND
========================================================= */

const createGatewayCommand = (req, res) => {
    try {
        if (req.body?.command === "SAS_CREDIT_TRANSFER") {
            return res.status(409).json({
                ok: false,
                message:
                    "Las cargas se crean desde una sesión, no como comando libre",
            });
        }
        const gatewayValidation = gatewayCommandsValidator.validateGatewayId(
            req.params.gatewayId,
        );
        if (!gatewayValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: gatewayValidation.message,
            });
        }
        const payloadValidation =
            gatewayCommandsValidator.validateCreateCommand(req.body);
        if (!payloadValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: "Datos del comando inválidos",
                errors: payloadValidation.errors,
            });
        }
        const userId = req.user?.id ?? null;
        const command = gatewayCommandsService.createGatewayCommand(
            gatewayValidation.gatewayId,
            payloadValidation.data,
            userId,
        );
        if (command === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        if (command === false) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message: "El gateway no está autorizado para recibir comandos",
            });
        }
        return gatewayCommandsResponse.success(res, {
            status: 201,
            message: "Comando creado correctamente",
            data: command,
        });
    } catch (error) {
        console.error("Error al crear comando:", error);
        if (error.message === "COMMAND_REQUIRED") {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: "El comando es obligatorio",
            });
        }
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: "Error interno al crear el comando",
        });
    }
};

/* =========================================================
   GET PENDING COMMANDS
========================================================= */

const getPendingCommands = (req, res) => {
    try {
        const validation = gatewayCommandsValidator.validateGatewayId(
            req.params.gatewayId,
        );
        if (!validation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: validation.message,
            });
        }
        const commands = gatewayCommandsService.getPendingCommands(
            validation.gatewayId,
        );
        if (commands === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return gatewayCommandsResponse.success(res, {
            message: "Comandos pendientes obtenidos",
            data: {
                total: commands.length,
                commands,
            },
        });
    } catch (error) {
        console.error("Error al consultar comandos pendientes:", error);
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: "Error interno al consultar comandos pendientes",
        });
    }
};

/* =========================================================
   GET COMMAND HISTORY
========================================================= */

const getCommandHistory = (req, res) => {
    try {
        const validation = gatewayCommandsValidator.validateGatewayId(
            req.params.gatewayId,
        );
        if (!validation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: validation.message,
            });
        }
        const commands = gatewayCommandsService.getCommandHistory(
            validation.gatewayId,
        );
        if (commands === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Gateway no encontrado",
            });
        }
        return gatewayCommandsResponse.success(res, {
            message: "Historial de comandos obtenido",
            data: {
                total: commands.length,
                commands,
            },
        });
    } catch (error) {
        console.error("Error al consultar historial:", error);
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: "Error interno al consultar el historial",
        });
    }
};

/* =========================================================
   MARK COMMAND AS PROCESSING
========================================================= */

const markCommandAsProcessing = (req, res) => {
    try {
        const gatewayValidation = gatewayCommandsValidator.validateGatewayId(
            req.body.gatewayId,
        );
        if (!gatewayValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: gatewayValidation.message,
            });
        }
        const commandValidation = gatewayCommandsValidator.validateCommandId(
            req.params.commandId,
        );
        if (!commandValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: commandValidation.message,
            });
        }
        const command = gatewayCommandsService.markCommandAsProcessing(
            commandValidation.commandId,
            gatewayValidation.gatewayId,
            req.body.receipt ?? null,
        );
        if (command === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Comando no encontrado",
            });
        }
        if (command === false) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message: "El comando ya no está pendiente",
            });
        }
        return gatewayCommandsResponse.success(res, {
            message: "Comando marcado como processing",
            data: command,
        });
    } catch (error) {
        console.error("Error al iniciar comando:", error);
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: error.message,
            errors: [
                {
                    code: error.message,
                },
            ],
        });
    }
};

/* =========================================================
   COMPLETE COMMAND
========================================================= */

const completeCommand = (req, res) => {
    try {
        const gatewayValidation = gatewayCommandsValidator.validateGatewayId(
            req.body.gatewayId,
        );
        if (!gatewayValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: gatewayValidation.message,
            });
        }
        const commandValidation = gatewayCommandsValidator.validateCommandId(
            req.params.commandId,
        );
        if (!commandValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: commandValidation.message,
            });
        }
        const payloadValidation =
            gatewayCommandsValidator.validateCompleteCommand(req.body);
        if (!payloadValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: "Datos para completar el comando inválidos",
                errors: payloadValidation.errors,
            });
        }
        const command = gatewayCommandsService.completeCommand(
            commandValidation.commandId,
            gatewayValidation.gatewayId,
            payloadValidation.data,
        );
        if (command === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Comando no encontrado",
            });
        }
        if (command === false) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message: "El comando ya fue finalizado o no puede completarse",
            });
        }
        return gatewayCommandsResponse.success(res, {
            message: "Comando completado correctamente",
            data: command,
        });
    } catch (error) {
        console.error("Error al completar comando:", error);

        /*
         * Temporal.
         *
         * sas_credit_transfer todavía necesita
         * completeFundLoad().
         */

        if (error.message === "FUND_LOAD_COMPLETION_NOT_IMPLEMENTED") {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message:
                    "La confirmación contable de la carga de fondos todavía no está implementada",
            });
        }
        // El recibo AFT puede ser válido aunque falte completar la cartera.
        // Es un conflicto contable revisable, no un error genérico 500.
        if (
            [
                "CLIENT_WALLET_UPDATE_FAILED",
                "CLIENT_WALLET_INVALID_STORED_AMOUNT",
                "CLIENT_WALLET_INVALID_NEW_AMOUNT",
                "INSUFFICIENT_BALANCE",
                "INSUFFICIENT_PROMOTION",
                "INSUFFICIENT_PROMOTION_WITHDRAWABLE",
                "INSUFFICIENT_COURTESY",
            ].includes(error.message)
        ) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message: error.message,
                errors: [{ code: error.message }],
            });
        }
        if (
            [
                "SAS_COMPLETION_RESULT_CONFLICT",
                "SAS_TRANSACTION_ID_CONFLICT",
                "SAS_COMPLETION_AMOUNT_CONFLICT",
                "SAS_COMPLETION_REFERENCE_REQUIRED",
                "SAS_TRANSFER_RECONCILIATION_REQUIRED",
                "SAS_TRANSFER_SUCCESS_CONFIRMATION_REQUIRED",
                "COMMAND_NOT_PROCESSABLE",
            ].includes(error.message)
        ) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message: error.message,
            });
        }
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: "Error interno al completar el comando",
        });
    }
};

/* =========================================================
   FAIL COMMAND
========================================================= */

const failCommand = (req, res) => {
    try {
        const gatewayValidation = gatewayCommandsValidator.validateGatewayId(
            req.body.gatewayId,
        );
        if (!gatewayValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: gatewayValidation.message,
            });
        }
        const commandValidation = gatewayCommandsValidator.validateCommandId(
            req.params.commandId,
        );
        if (!commandValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: commandValidation.message,
            });
        }
        const payloadValidation = gatewayCommandsValidator.validateFailCommand(
            req.body,
        );
        if (!payloadValidation.valid) {
            return gatewayCommandsResponse.error(res, {
                status: 400,
                message: "Datos para marcar el comando como fallido inválidos",
                errors: payloadValidation.errors,
            });
        }
        const command = gatewayCommandsService.failCommand(
            commandValidation.commandId,
            gatewayValidation.gatewayId,
            payloadValidation.data,
        );
        if (command === null) {
            return gatewayCommandsResponse.error(res, {
                status: 404,
                message: "Comando no encontrado",
            });
        }
        if (command === false) {
            return gatewayCommandsResponse.error(res, {
                status: 409,
                message:
                    "El comando ya fue finalizado o no puede marcarse como fallido",
            });
        }
        return gatewayCommandsResponse.success(res, {
            message: "Comando marcado como failed",
            data: command,
        });
    } catch (error) {
        console.error("Error al marcar comando como fallido:", error);
        return gatewayCommandsResponse.error(res, {
            status: 500,
            message: "Error interno al marcar el comando como fallido",
        });
    }
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createGatewayCommand,
    getPendingCommands,
    getCommandHistory,
    markCommandAsProcessing,
    completeCommand,
    failCommand,
};
