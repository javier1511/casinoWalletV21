const MAC_REGEX = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
const IPV4_REGEX =
    /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const ALLOWED_ROLES = ["slot-gateway", "gateway"];
const ALLOWED_AUTHORIZATION_STATUSES = [
    "pending",
    "authorized",
    "rejected",
    "disabled",
];
const ALLOWED_MACHINE_STATUSES = [
    "not_configured",
    "connected",
    "disconnected",
    "maintenance",
    "error",
    "disabled",
];

/* =========================================================
   HELPERS
========================================================= */

const isNonEmptyString = (value) => {
    return typeof value === "string" && value.trim().length > 0;
};
const hasOwnProperty = (object, property) => {
    return Object.prototype.hasOwnProperty.call(object, property);
};
const isPlainObject = (value) => {
    return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    );
};

/* =========================================================
   GATEWAY REGISTRATION
========================================================= */

export const validateGatewayRegistration = (payload = {}) => {
    const errors = [];
    if (!isNonEmptyString(payload.deviceId)) {
        errors.push({
            field: "deviceId",
            message: "deviceId es obligatorio y debe ser texto",
        });
    }
    if (!isNonEmptyString(payload.role)) {
        errors.push({
            field: "role",
            message: "role es obligatorio y debe ser texto",
        });
    } else if (!ALLOWED_ROLES.includes(payload.role.trim())) {
        errors.push({
            field: "role",
            message: "role no es válido",
        });
    }
    if (!isNonEmptyString(payload.hostname)) {
        errors.push({
            field: "hostname",
            message: "hostname es obligatorio y debe ser texto",
        });
    }
    if (!isNonEmptyString(payload.mac)) {
        errors.push({
            field: "mac",
            message: "mac es obligatoria y debe ser texto",
        });
    } else if (!MAC_REGEX.test(payload.mac.trim())) {
        errors.push({
            field: "mac",
            message: "El formato de la MAC no es válido",
        });
    }
    if (payload.ip !== undefined && payload.ip !== null) {
        if (!isNonEmptyString(payload.ip)) {
            errors.push({
                field: "ip",
                message: "ip debe ser texto",
            });
        } else if (!IPV4_REGEX.test(payload.ip.trim())) {
            errors.push({
                field: "ip",
                message: "El formato de la IP no es válido",
            });
        }
    }
    if (!isNonEmptyString(payload.architecture)) {
        errors.push({
            field: "architecture",
            message: "architecture es obligatoria y debe ser texto",
        });
    }
    if (!isNonEmptyString(payload.operatingSystem)) {
        errors.push({
            field: "operatingSystem",
            message: "operatingSystem es obligatorio y debe ser texto",
        });
    }
    if (!isNonEmptyString(payload.version)) {
        errors.push({
            field: "version",
            message: "version es obligatoria y debe ser texto",
        });
    } else if (payload.version.trim().length > 30) {
        errors.push({
            field: "version",
            message: "version no puede superar 30 caracteres",
        });
    }
    if (!isNonEmptyString(payload.firmwareVersion)) {
        errors.push({
            field: "firmwareVersion",
            message: "firmwareVersion es obligatoria y debe ser texto",
        });
    } else if (payload.firmwareVersion.trim().length > 30) {
        errors.push({
            field: "firmwareVersion",
            message: "firmwareVersion no puede superar 30 caracteres",
        });
    }
    const valid = errors.length === 0;
    return {
        valid,
        errors,
        data: valid
            ? {
                  deviceId: payload.deviceId.trim(),
                  role: payload.role.trim(),
                  hostname: payload.hostname.trim(),
                  ip:
                      payload.ip === undefined || payload.ip === null
                          ? null
                          : payload.ip.trim(),
                  mac: payload.mac.trim().toUpperCase(),
                  architecture: payload.architecture.trim(),
                  operatingSystem: payload.operatingSystem.trim(),
                  version: payload.version.trim(),
                  firmwareVersion: payload.firmwareVersion.trim(),
              }
            : null,
    };
};

/* =========================================================
   GATEWAY UPDATE
========================================================= */

export const validateGatewayUpdate = (payload = {}) => {
    const errors = [];
    const allowedFields = [
        "heartbeatInterval",
        "machineProtocol",
        "machineConnectionType",
        "machineConnectionVersion",
        "machineConnectionConfig",
    ];
    const receivedFields = Object.keys(payload);
    const hasConfigurationField = receivedFields.some((field) => {
        return allowedFields.includes(field);
    });
    if (!hasConfigurationField) {
        errors.push({
            field: "payload",
            message: "No se recibió ningún campo de configuración válido",
        });
    }
    const unknownFields = receivedFields.filter((field) => {
        return !allowedFields.includes(field);
    });
    for (const field of unknownFields) {
        errors.push({
            field,
            message: `${field} no es un campo de configuración válido`,
        });
    }
    let heartbeatInterval;
    if (hasOwnProperty(payload, "heartbeatInterval")) {
        heartbeatInterval = Number(payload.heartbeatInterval);
        if (
            !Number.isInteger(heartbeatInterval) ||
            heartbeatInterval < 10 ||
            heartbeatInterval > 300
        ) {
            errors.push({
                field: "heartbeatInterval",
                message:
                    "heartbeatInterval debe ser un entero entre 10 y 300 segundos",
            });
        }
    }
    if (
        payload.machineProtocol !== undefined &&
        payload.machineProtocol !== null &&
        !isNonEmptyString(payload.machineProtocol)
    ) {
        errors.push({
            field: "machineProtocol",
            message: "machineProtocol debe ser texto o null",
        });
    }
    if (
        payload.machineConnectionType !== undefined &&
        payload.machineConnectionType !== null &&
        !isNonEmptyString(payload.machineConnectionType)
    ) {
        errors.push({
            field: "machineConnectionType",
            message: "machineConnectionType debe ser texto o null",
        });
    }
    if (
        payload.machineConnectionVersion !== undefined &&
        payload.machineConnectionVersion !== null &&
        !isNonEmptyString(payload.machineConnectionVersion)
    ) {
        errors.push({
            field: "machineConnectionVersion",
            message: "machineConnectionVersion debe ser texto o null",
        });
    }
    if (hasOwnProperty(payload, "machineConnectionConfig")) {
        const { machineConnectionConfig } = payload;
        const isValidConfig =
            machineConnectionConfig === null ||
            isPlainObject(machineConnectionConfig) ||
            (typeof machineConnectionConfig === "string" &&
                machineConnectionConfig.trim().length > 0);
        if (!isValidConfig) {
            errors.push({
                field: "machineConnectionConfig",
                message:
                    "machineConnectionConfig debe ser un objeto, texto JSON o null",
            });
        }
    }
    const valid = errors.length === 0;
    const data = {};
    if (valid) {
        if (hasOwnProperty(payload, "heartbeatInterval")) {
            data.heartbeatInterval = heartbeatInterval;
        }
        if (hasOwnProperty(payload, "machineProtocol")) {
            data.machineProtocol =
                payload.machineProtocol === null
                    ? null
                    : payload.machineProtocol.trim();
        }
        if (hasOwnProperty(payload, "machineConnectionType")) {
            data.machineConnectionType =
                payload.machineConnectionType === null
                    ? null
                    : payload.machineConnectionType.trim();
        }
        if (hasOwnProperty(payload, "machineConnectionVersion")) {
            data.machineConnectionVersion =
                payload.machineConnectionVersion === null
                    ? null
                    : payload.machineConnectionVersion.trim();
        }
        if (hasOwnProperty(payload, "machineConnectionConfig")) {
            data.machineConnectionConfig =
                typeof payload.machineConnectionConfig === "string"
                    ? payload.machineConnectionConfig.trim()
                    : payload.machineConnectionConfig;
        }
    }
    return {
        valid,
        errors,
        data: valid ? data : null,
    };
};

/* =========================================================
   GATEWAY AUTHORIZATION
========================================================= */

export const validateGatewayAuthorization = (payload = {}) => {
    const errors = [];
    const authorizationStatus = isNonEmptyString(payload.authorizationStatus)
        ? payload.authorizationStatus.trim()
        : payload.authorizationStatus;
    if (!isNonEmptyString(authorizationStatus)) {
        errors.push({
            field: "authorizationStatus",
            message: "authorizationStatus es obligatorio",
        });
    } else if (!ALLOWED_AUTHORIZATION_STATUSES.includes(authorizationStatus)) {
        errors.push({
            field: "authorizationStatus",
            message: "El estado de autorización no es válido",
        });
    }
    if (
        authorizationStatus === "disabled" &&
        payload.reason !== undefined &&
        payload.reason !== null &&
        !isNonEmptyString(payload.reason)
    ) {
        errors.push({
            field: "reason",
            message: "reason debe ser texto",
        });
    }
    const valid = errors.length === 0;
    return {
        valid,
        errors,
        data: valid
            ? {
                  authorizationStatus,
                  reason:
                      payload.reason === undefined || payload.reason === null
                          ? null
                          : payload.reason.trim(),
              }
            : null,
    };
};

/* =========================================================
   MACHINE STATUS
========================================================= */

export const validateGatewayMachineStatus = (payload = {}) => {
    const errors = [];
    const machineStatus = isNonEmptyString(payload.machineStatus)
        ? payload.machineStatus.trim()
        : payload.machineStatus;
    if (!isNonEmptyString(machineStatus)) {
        errors.push({
            field: "machineStatus",
            message: "machineStatus es obligatorio",
        });
    } else if (!ALLOWED_MACHINE_STATUSES.includes(machineStatus)) {
        errors.push({
            field: "machineStatus",
            message: "El estado de máquina no es válido",
        });
    }
    const valid = errors.length === 0;
    return {
        valid,
        errors,
        data: valid
            ? {
                  machineStatus,
              }
            : null,
    };
};

/* =========================================================
   GATEWAY HEARTBEAT
========================================================= */

export const validateGatewayHeartbeat = (payload = {}) => {
    const errors = [];

    /* =====================================================
     DEVICE ID
  ===================================================== */

    if (!isNonEmptyString(payload.deviceId)) {
        errors.push({
            field: "deviceId",
            message: "deviceId es obligatorio y debe ser texto",
        });
    }

    /* =====================================================
     MACHINE NAME
  ===================================================== */

    if (payload.machineName !== undefined && payload.machineName !== null) {
        if (!isNonEmptyString(payload.machineName)) {
            errors.push({
                field: "machineName",
                message: "machineName debe ser texto",
            });
        } else if (payload.machineName.trim().length > 100) {
            errors.push({
                field: "machineName",
                message: "machineName no puede superar 100 caracteres",
            });
        }
    }

    /* =====================================================
     IP
  ===================================================== */

    if (payload.ip !== undefined && payload.ip !== null) {
        if (!isNonEmptyString(payload.ip)) {
            errors.push({
                field: "ip",
                message: "ip debe ser texto",
            });
        } else if (!IPV4_REGEX.test(payload.ip.trim())) {
            errors.push({
                field: "ip",
                message: "El formato de la IP no es válido",
            });
        }
    }

    /* =====================================================
     VERSION
  ===================================================== */

    if (payload.version !== undefined && payload.version !== null) {
        if (!isNonEmptyString(payload.version)) {
            errors.push({
                field: "version",
                message: "version debe ser texto",
            });
        } else if (payload.version.trim().length > 30) {
            errors.push({
                field: "version",
                message: "version no puede superar 30 caracteres",
            });
        }
    }

    /* =====================================================
     UPTIME
  ===================================================== */

    if (payload.uptime !== undefined) {
        if (
            typeof payload.uptime !== "number" ||
            !Number.isFinite(payload.uptime) ||
            payload.uptime < 0
        ) {
            errors.push({
                field: "uptime",
                message: "uptime debe ser un número mayor o igual a 0",
            });
        }
    }

    /* =====================================================
     TEMPERATURE
  ===================================================== */

    if (payload.temperature !== undefined && payload.temperature !== null) {
        if (
            typeof payload.temperature !== "number" ||
            !Number.isFinite(payload.temperature)
        ) {
            errors.push({
                field: "temperature",
                message: "temperature debe ser numérica",
            });
        }
    }

    /* =====================================================
     SAS
  ===================================================== */

    if (payload.sas !== undefined && payload.sas !== null) {
        if (!isPlainObject(payload.sas)) {
            errors.push({
                field: "sas",
                message: "sas debe ser un objeto",
            });
        } else {
            /* =============================================
         SAS ONLINE
      ============================================= */

            if (
                payload.sas.online !== undefined &&
                typeof payload.sas.online !== "boolean"
            ) {
                errors.push({
                    field: "sas.online",
                    message: "sas.online debe ser booleano",
                });
            }

            /* =============================================
         SAS ADDRESS
      ============================================= */

            if (
                payload.sas.sasAddress !== undefined &&
                payload.sas.sasAddress !== null
            ) {
                if (
                    !Number.isInteger(payload.sas.sasAddress) ||
                    payload.sas.sasAddress < 0 ||
                    payload.sas.sasAddress > 127
                ) {
                    errors.push({
                        field: "sas.sasAddress",
                        message:
                            "sas.sasAddress debe ser un entero entre 0 y 127",
                    });
                }
            }

            /* =============================================
         DOOR OPEN
      ============================================= */

            if (
                payload.sas.doorOpen !== undefined &&
                payload.sas.doorOpen !== null &&
                typeof payload.sas.doorOpen !== "boolean"
            ) {
                errors.push({
                    field: "sas.doorOpen",
                    message: "sas.doorOpen debe ser booleano o null",
                });
            }

            /* =============================================
         LAST SEEN AT
      ============================================= */

            if (
                payload.sas.lastSeenAt !== undefined &&
                payload.sas.lastSeenAt !== null &&
                !isNonEmptyString(payload.sas.lastSeenAt)
            ) {
                errors.push({
                    field: "sas.lastSeenAt",
                    message: "sas.lastSeenAt debe ser texto o null",
                });
            }

            /* =============================================
         LAST EVENT
      ============================================= */

            if (
                payload.sas.lastEvent !== undefined &&
                payload.sas.lastEvent !== null
            ) {
                if (!isPlainObject(payload.sas.lastEvent)) {
                    errors.push({
                        field: "sas.lastEvent",
                        message: "sas.lastEvent debe ser un objeto o null",
                    });
                } else {
                    /* -------------------------------------
             EVENT CODE
              SAS puede enviarlo como:
             17
             "17"
             "0x11"
          ------------------------------------- */

                    if (
                        payload.sas.lastEvent.code !== undefined &&
                        payload.sas.lastEvent.code !== null
                    ) {
                        const eventCode = payload.sas.lastEvent.code;
                        const validCode =
                            (typeof eventCode === "number" &&
                                Number.isInteger(eventCode) &&
                                eventCode >= 0 &&
                                eventCode <= 255) ||
                            (typeof eventCode === "string" &&
                                eventCode.trim().length > 0);
                        if (!validCode) {
                            errors.push({
                                field: "sas.lastEvent.code",
                                message:
                                    "sas.lastEvent.code debe ser un número entre 0 y 255 o texto",
                            });
                        }
                    }

                    /* -------------------------------------
             EVENT NAME
          ------------------------------------- */

                    if (
                        payload.sas.lastEvent.name !== undefined &&
                        payload.sas.lastEvent.name !== null &&
                        !isNonEmptyString(payload.sas.lastEvent.name)
                    ) {
                        errors.push({
                            field: "sas.lastEvent.name",
                            message: "sas.lastEvent.name debe ser texto",
                        });
                    }

                    /* -------------------------------------
             EVENT TIMESTAMP
          ------------------------------------- */

                    if (
                        payload.sas.lastEvent.timestamp !== undefined &&
                        payload.sas.lastEvent.timestamp !== null &&
                        !isNonEmptyString(payload.sas.lastEvent.timestamp)
                    ) {
                        errors.push({
                            field: "sas.lastEvent.timestamp",
                            message: "sas.lastEvent.timestamp debe ser texto",
                        });
                    }
                }
            }

            /* =============================================
         SAS METERS
      ============================================= */

            if (
                payload.sas.meters !== undefined &&
                payload.sas.meters !== null
            ) {
                if (!isPlainObject(payload.sas.meters)) {
                    errors.push({
                        field: "sas.meters",
                        message: "sas.meters debe ser un objeto",
                    });
                } else {
                    const numericMeters = [
                        "coinIn",
                        "coinOut",
                        "gamesPlayed",
                        "meter16",
                        "meter17",
                    ];
                    for (const meterName of numericMeters) {
                        const meterValue = payload.sas.meters[meterName];
                        if (meterValue !== undefined && meterValue !== null) {
                            if (
                                typeof meterValue !== "number" ||
                                !Number.isFinite(meterValue) ||
                                meterValue < 0
                            ) {
                                errors.push({
                                    field: `sas.meters.${meterName}`,
                                    message: `sas.meters.${meterName} debe ser un número mayor o igual a 0`,
                                });
                            }
                        }
                    }

                    /* -------------------------------------
             EXTENDED 19
          ------------------------------------- */

                    if (
                        payload.sas.meters.extended19 !== undefined &&
                        payload.sas.meters.extended19 !== null
                    ) {
                        if (!Array.isArray(payload.sas.meters.extended19)) {
                            errors.push({
                                field: "sas.meters.extended19",
                                message:
                                    "sas.meters.extended19 debe ser un arreglo o null",
                            });
                        } else {
                            const invalidValue =
                                payload.sas.meters.extended19.some((value) => {
                                    return (
                                        typeof value !== "number" ||
                                        !Number.isFinite(value) ||
                                        value < 0
                                    );
                                });
                            if (invalidValue) {
                                errors.push({
                                    field: "sas.meters.extended19",
                                    message:
                                        "Todos los valores de sas.meters.extended19 deben ser números mayores o iguales a 0",
                                });
                            }
                        }
                    }

                    /* -------------------------------------
             METERS UPDATED AT
          ------------------------------------- */

                    if (
                        payload.sas.meters.updatedAt !== undefined &&
                        payload.sas.meters.updatedAt !== null &&
                        !isNonEmptyString(payload.sas.meters.updatedAt)
                    ) {
                        errors.push({
                            field: "sas.meters.updatedAt",
                            message:
                                "sas.meters.updatedAt debe ser texto o null",
                        });
                    }
                }
            }
        }
    }

    /* =====================================================
     RESULT
  ===================================================== */

    const valid = errors.length === 0;
    return {
        valid,
        errors,
        data: valid
            ? {
                  deviceId: payload.deviceId.trim(),
                  machineName:
                      payload.machineName === undefined ||
                      payload.machineName === null
                          ? null
                          : payload.machineName.trim(),
                  ip:
                      payload.ip === undefined || payload.ip === null
                          ? null
                          : payload.ip.trim(),
                  version:
                      payload.version === undefined || payload.version === null
                          ? null
                          : payload.version.trim(),
                  uptime: payload.uptime ?? null,
                  temperature: payload.temperature ?? null,
                  sas:
                      payload.sas === undefined || payload.sas === null
                          ? null
                          : {
                                online: payload.sas.online ?? false,
                                sasAddress: payload.sas.sasAddress ?? null,
                                doorOpen: payload.sas.doorOpen ?? null,
                                lastEvent: payload.sas.lastEvent
                                    ? {
                                          code:
                                              payload.sas.lastEvent.code ??
                                              null,
                                          name:
                                              payload.sas.lastEvent.name ??
                                              null,
                                          timestamp:
                                              payload.sas.lastEvent.timestamp ??
                                              null,
                                      }
                                    : null,
                                lastSeenAt: payload.sas.lastSeenAt ?? null,
                                /* =============================================
           ENABLED FEATURES
        ============================================= */

                                enabledFeatures:
                                    payload.sas.enabledFeatures ?? null,
                                /* =============================================
           AFT STATUS
        ============================================= */

                                aftStatus: payload.sas.aftStatus ?? null,
                                /* =============================================
           DENOMINATION
        ============================================= */

                                denomination:
                                    payload.sas.denomination === undefined ||
                                    payload.sas.denomination === null
                                        ? null
                                        : {
                                              code:
                                                  payload.sas.denomination
                                                      .code ?? null,
                                              codeHex:
                                                  payload.sas.denomination
                                                      .codeHex ?? null,
                                              value:
                                                  payload.sas.denomination
                                                      .value ?? null,
                                              updatedAt:
                                                  payload.sas.denomination
                                                      .updatedAt ?? null,
                                          },
                                /* =============================================
           METERS
        ============================================= */

                                meters:
                                    payload.sas.meters === undefined ||
                                    payload.sas.meters === null
                                        ? null
                                        : {
                                              coinIn:
                                                  payload.sas.meters.coinIn ??
                                                  null,
                                              coinOut:
                                                  payload.sas.meters.coinOut ??
                                                  null,
                                              gamesPlayed:
                                                  payload.sas.meters
                                                      .gamesPlayed ?? null,
                                              meter16:
                                                  payload.sas.meters.meter16 ??
                                                  null,
                                              meter17:
                                                  payload.sas.meters.meter17 ??
                                                  null,
                                              extended19:
                                                  payload.sas.meters
                                                      .extended19 ?? null,
                                              updatedAt:
                                                  payload.sas.meters
                                                      .updatedAt ?? null,
                                          },
                            },
              }
            : null,
    };
};
