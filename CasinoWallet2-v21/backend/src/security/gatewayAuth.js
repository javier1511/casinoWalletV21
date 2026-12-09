import db from "../database/db.js";
import { managedGatewayConfig, gatewayProvisioningStatus } from "../gateway/gatewayProvisioning.service.js";
import {
    dispatchIdentity,
    sameDispatchIdentity,
    validateDispatchIdentity,
} from "./dispatchIdentity.js";
import {
    verifyRequest,
    responseSignature,
    signedFetch,
    requestHeaders,
} from "./signedTransport.js";
export function gatewayConfig(deviceId) {
    const managed = managedGatewayConfig(deviceId);
    if (managed) return managed;
    let keys, urls;
    try {
        keys = JSON.parse(process.env.GATEWAY_KEYS_JSON || "{}");
        urls = JSON.parse(process.env.GATEWAY_URLS_JSON || "{}");
    } catch {
        throw new Error("GATEWAY_CONFIGURATION_INVALID_JSON");
    }
    const secret = keys[deviceId];
    if (typeof secret !== "string" || secret.length < 32) {
        throw new Error("GATEWAY_SECRET_NOT_CONFIGURED");
    }
    return {
        secret,
        url: urls[deviceId],
    };
}
/* =========================================================
   AUTENTICACIÓN Y ALCANCE DE SOLICITUDES DEL GATEWAY

   La firma identifica la solicitud; no demuestra que un
   comando histórico exista en la SQLite actualmente abierta.

   Se conserva HMAC, ventana de tiempo, nonce de un solo uso,
   autorización y pertenencia. Un recibo de otra instancia
   nunca llega a un controlador que pueda mover fondos.
========================================================= */

const gatewayRejection = (code, status, message) => {
    const error = new Error(message);
    error.gatewayCode = code;
    error.gatewayStatus = status;
    return error;
};

/**
 * Autentica la petición y comprueba el recurso solicitado.
 *
 * Parámetros: req/res de Express y continuación next.
 * Resultado: req.gateway y req.gatewayBackendInstanceId.
 *
 * Las respuestas posteriores a una firma válida se firman,
 * incluidos los rechazos. Una excepción del controlador no
 * se transforma en un falso error de autenticación.
 */
export function verifyGateway(req, res, next) {
    let authenticated = false;
    let backendInstanceId = null;
    try {
        const deviceId = req.get("x-gateway-device");
        const { secret } = gatewayConfig(deviceId);
        const proof = verifyRequest(
            secret,
            req.headers,
            req.method,
            req.originalUrl,
            req.rawBody || "",
        );
        authenticated = true;
        const originalJson = res.json.bind(res);
        res.json = (body) => {
            res.set(
                "X-Gateway-Response-Signature",
                responseSignature(
                    secret,
                    proof.nonce,
                    res.statusCode,
                    JSON.stringify(body),
                ),
            );
            return originalJson(body);
        };

        /*
         * Consumir el nonce antes de acceder a comandos.
         * Sólo la colisión de la clave del nonce es un replay.
         * Un fallo de SQLite no debe disfrazarse como contraseña
         * incorrecta ni permitir que la petición continúe.
         */
        const now = Date.now();
        try {
            db.transaction(() => {
                db.prepare(
                    `
        DELETE FROM gateway_request_nonces
        WHERE
            expires_at < ?
        `,
                ).run(now);
                db.prepare(
                    `
        INSERT INTO
            gateway_request_nonces (device_id, nonce, expires_at)
        VALUES
            (?, ?, ?)
        `,
                ).run(deviceId, proof.nonce, now + 120000);
            }).immediate();
        } catch (error) {
            if (
                [
                    "SQLITE_CONSTRAINT_PRIMARYKEY",
                    "SQLITE_CONSTRAINT_UNIQUE",
                ].includes(error.code)
            ) {
                throw gatewayRejection(
                    "GATEWAY_REQUEST_REPLAYED",
                    401,
                    "La solicitud firmada ya fue utilizada. Reintenta con una firma y nonce nuevos.",
                );
            }
            throw error;
        }
        const instance = db
            .prepare(
                `
        SELECT
            value
        FROM
            security_metadata
        WHERE
            key = 'instance_id'
        `,
            )
            .get();
        if (typeof instance?.value !== "string" || !instance.value) {
            throw new Error("BACKEND_INSTANCE_NOT_INITIALIZED");
        }
        backendInstanceId = instance.value;
        const gateway = db
            .prepare(
                `
        SELECT
            *
        FROM
            gateways
        WHERE
            device_id = ?
        `,
            )
            .get(deviceId);
        if (req.body?.deviceId != null && req.body.deviceId !== deviceId) {
            throw gatewayRejection(
                "GATEWAY_IDENTITY_CONFLICT",
                403,
                "La identidad del gateway no coincide.",
            );
        }
        const suppliedId = req.params.gatewayId ?? req.body?.gatewayId;
        if (suppliedId != null && Number(suppliedId) !== gateway?.id) {
            throw gatewayRejection(
                "GATEWAY_IDENTITY_CONFLICT",
                403,
                "El identificador no pertenece al gateway autenticado.",
            );
        }
        const provisioningRoute = req.method === "POST" && req.path === "/provisioning/status";
        const registrationRoute = req.method === "POST" && req.path === "/register";
        if (
            gateway &&
            gateway.authorization_status !== "authorized" &&
            !registrationRoute && !provisioningRoute
        ) {
            throw gatewayRejection(
                "GATEWAY_NOT_AUTHORIZED",
                403,
                "El gateway no está autorizado para operar.",
            );
        }
        if (gateway && !registrationRoute && !provisioningRoute) {
            const machine = db.prepare("SELECT * FROM machines WHERE gateway_id = ?").get(gateway.id);
            const status = gatewayProvisioningStatus(gateway, machine);
            if (status && !status.ready) throw gatewayRejection("GATEWAY_DIAGNOSTIC_REQUIRED", 403, "Diagnóstico o identidad de máquina pendiente.");
        }
        const targetMachineId =
            req.params.machineId ??
            (req.baseUrl === "/machines" ? req.params.id : null);
        if (targetMachineId != null) {
            const machine = db
                .prepare(
                    `
        SELECT
            gateway_id
        FROM
            machines
        WHERE
            id = ?
        `,
                )
                .get(targetMachineId);
            if (!machine || machine.gateway_id !== gateway?.id) {
                throw gatewayRejection(
                    "GATEWAY_MACHINE_CONFLICT",
                    403,
                    "La máquina no pertenece al gateway autenticado.",
                );
            }
        }
        if (req.params.commandId != null) {
            /*
             * Los IDs numéricos se reutilizan al crear otra base.
             * La instancia, transacción, sesión e importe forman
             * parte de la identidad del recibo, no sólo commandId.
             * reportIdentity amplía el contrato sin invalidar un
             * gateway anterior que aún no envíe ese campo.
             */
            const reportIdentity =
                req.body?.reportIdentity ?? req.body?.receipt?.identity;
            if (reportIdentity != null) {
                try {
                    validateDispatchIdentity(reportIdentity);
                    if (
                        req.body?.reportIdentity &&
                        req.body?.receipt?.identity &&
                        !sameDispatchIdentity(
                            req.body.reportIdentity,
                            req.body.receipt.identity,
                        )
                    ) {
                        throw new Error("CONFLICTING_IDENTITIES");
                    }
                } catch {
                    throw gatewayRejection(
                        "GATEWAY_REPORT_IDENTITY_INVALID",
                        400,
                        "El recibo no contiene una identidad coherente.",
                    );
                }
                if (reportIdentity.backendInstanceId !== backendInstanceId) {
                    throw gatewayRejection(
                        "GATEWAY_REPORT_BACKEND_MISMATCH",
                        409,
                        "El recibo pertenece a otra base de datos. Se debe conservar para conciliación; no se contabilizó.",
                    );
                }
            }
            const command = db
                .prepare(
                    `
        SELECT
            *
        FROM
            gateway_commands
        WHERE
            id = ?
        `,
                )
                .get(req.params.commandId);
            if (!command) {
                throw gatewayRejection(
                    "GATEWAY_COMMAND_NOT_FOUND",
                    404,
                    "El comando no existe en esta base de datos. El recibo sigue pendiente de conciliación.",
                );
            }
            if (command.gateway_id !== gateway?.id) {
                throw gatewayRejection(
                    "GATEWAY_COMMAND_CONFLICT",
                    403,
                    "El comando no pertenece al gateway autenticado.",
                );
            }
            if (reportIdentity != null) {
                let sameIdentity = false;
                try {
                    sameIdentity =
                        command.command === "SAS_CREDIT_TRANSFER" &&
                        sameDispatchIdentity(
                            dispatchIdentity(command),
                            reportIdentity,
                        );
                } catch {
                    sameIdentity = false;
                }
                if (!sameIdentity) {
                    throw gatewayRejection(
                        "GATEWAY_REPORT_IDENTITY_CONFLICT",
                        409,
                        "El recibo no corresponde a la identidad original del comando; no se contabilizó.",
                    );
                }
            }
        }
        req.gateway = gateway || {
            device_id: deviceId,
        };
        req.gatewayBackendInstanceId = backendInstanceId;
    } catch (error) {
        const invalidProof =
            !authenticated &&
            ["GATEWAY_AUTH_INVALID", "GATEWAY_SECRET_NOT_CONFIGURED"].includes(
                error.message,
            );
        const status = error.gatewayStatus ?? (invalidProof ? 401 : 500);
        const code =
            error.gatewayCode ??
            (invalidProof
                ? "GATEWAY_AUTH_REJECTED"
                : "GATEWAY_VALIDATION_UNAVAILABLE");
        const message = error.gatewayStatus
            ? error.message
            : invalidProof
              ? "La firma o la fecha de la solicitud no son válidas."
              : "No se pudo verificar la solicitud del gateway. No se ejecutó el comando.";

        // Diagnóstico seguro: nunca escribir claves, firmas ni cuerpos financieros.
        if (status === 500) {
            console.error("[GATEWAY VALIDATION]", error.code || error.message);
        }
        return res.status(status).json({
            ok: false,
            code,
            message,
            ...(authenticated && backendInstanceId
                ? {
                      backendInstanceId,
                  }
                : {}),
        });
    }
    return next();
}
export function machineGateway(machineId) {
    const row = db
        .prepare(
            `
        SELECT
            g.*
        FROM
            machines m
            JOIN gateways g ON g.id = m.gateway_id
        WHERE
            m.id = ?
        `,
        )
        .get(machineId);
    if (!row || row.authorization_status !== "authorized") {
        throw new Error("GATEWAY_NOT_AUTHORIZED");
    }
    const machine = db.prepare("SELECT * FROM machines WHERE id = ?").get(machineId);
    const provisioning = gatewayProvisioningStatus(row, machine);
    if (provisioning && !provisioning.ready) throw new Error("GATEWAY_NOT_AUTHORIZED");
    const config = gatewayConfig(row.device_id);
    if (!config.url) {
        throw new Error("GATEWAY_URL_NOT_CONFIGURED");
    }
    const url = new URL(config.url);
    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new Error("GATEWAY_URL_INVALID");
    }
    return {
        ...config,
        deviceId: row.device_id,
        gatewayId: row.id,
        url: url.origin,
    };
}
export async function callMachineGateway(
    machineId,
    path,
    data,
    method = "POST",
) {
    const config = machineGateway(machineId);
    return signedFetch(config.url + path, {
        ...config,
        method,
        data,
    });
}

// Adaptador para los tres fetch históricos, con el contrato Response intacto.
export async function secureGatewayFetch(machineId, path, options = {}) {
    const result = await callMachineGateway(
        machineId,
        path,
        options.body ? JSON.parse(options.body) : undefined,
        options.method || "GET",
    );
    return new Response(JSON.stringify(result), {
        status: 200,
        headers: {
            "Content-Type": "application/json",
        },
    });
}
