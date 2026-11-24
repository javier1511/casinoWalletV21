const ALLOWED_COMMANDS = [
    "READ_RFID",
    "REBOOT",
    "UPDATE_CONFIGURATION",
    "SYNC_TIME",
    "READ_SYSTEM_INFO",
    "SHUTDOWN",
    "SAS_CREDIT_TRANSFER",
];

/* =========================================================
   HELPERS
========================================================= */

const isPlainObject = (value) => {
    return typeof value === "object" && value !== null && !Array.isArray(value);
};

/* =========================================================
   VALIDATE GATEWAY ID
========================================================= */

const validateGatewayId = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return {
            valid: false,
            message: "El gatewayId no es válido",
        };
    }
    return {
        valid: true,
        gatewayId: id,
    };
};

/* =========================================================
   VALIDATE COMMAND ID
========================================================= */

const validateCommandId = (commandId) => {
    const id = Number(commandId);
    if (!Number.isInteger(id) || id <= 0) {
        return {
            valid: false,
            message: "El commandId no es válido",
        };
    }
    return {
        valid: true,
        commandId: id,
    };
};

/* =========================================================
   VALIDATE CREATE COMMAND
========================================================= */

const validateCreateCommand = (payload = {}) => {
    const errors = [];
    const command =
        typeof payload.command === "string"
            ? payload.command.trim().toUpperCase()
            : null;
    if (!command) {
        errors.push("El campo command es obligatorio");
    }
    if (command && !ALLOWED_COMMANDS.includes(command)) {
        errors.push(
            `Comando no permitido. Comandos válidos: ${ALLOWED_COMMANDS.join(", ")}`,
        );
    }
    if (
        payload.payload !== undefined &&
        payload.payload !== null &&
        !isPlainObject(payload.payload)
    ) {
        errors.push("El campo payload debe ser un objeto o null");
    }
    return {
        valid: errors.length === 0,
        errors,
        data:
            errors.length === 0
                ? {
                      command,
                      payload: payload.payload ?? null,
                  }
                : null,
    };
};

/* =========================================================
   VALIDATE COMPLETE COMMAND
========================================================= */

const validateCompleteCommand = (payload = {}) => {
    const errors = [];
    if (
        payload.result !== undefined &&
        payload.result !== null &&
        !isPlainObject(payload.result)
    ) {
        errors.push("El campo result debe ser un objeto o null");
    }
    return {
        valid: errors.length === 0,
        errors,
        data:
            errors.length === 0
                ? {
                      result: payload.result ?? null,
                  }
                : null,
    };
};

/* =========================================================
   VALIDATE FAIL COMMAND
========================================================= */

const validateFailCommand = (payload = {}) => {
    const errors = [];
    const errorMessage =
        typeof payload.errorMessage === "string"
            ? payload.errorMessage.trim()
            : "";
    if (!errorMessage) {
        errors.push("El campo errorMessage es obligatorio");
    }
    if (errorMessage.length > 1000) {
        errors.push(
            "El campo errorMessage no puede superar los 1000 caracteres",
        );
    }
    return {
        valid: errors.length === 0,
        errors,
        data:
            errors.length === 0
                ? {
                      errorMessage,
                  }
                : null,
    };
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    validateGatewayId,
    validateCommandId,
    validateCreateCommand,
    validateCompleteCommand,
    validateFailCommand,
    ALLOWED_COMMANDS,
};
