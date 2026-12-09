import crypto from "node:crypto";

const DEFAULT_SEND_URL = "https://gateway-sms3.contacta.mx/v2/sms/send";
const MIN_SMS_LENGTH = 3;
const MAX_SMS_LENGTH = 160;
const MEXICO_PHONE_REGEX = /^\d{10}$/;

const cleanText = (value) => {
    if (value === undefined || value === null) return "";
    return String(value).replace(/\s+/g, " ").trim();
};

export const getSmsConfig = (env = process.env) => {
    const user = cleanText(env.SMS_CONTACTA_USER);
    const apiKey = cleanText(env.SMS_CONTACTA_API_KEY);
    const sendUrl = cleanText(env.SMS_CONTACTA_URL || DEFAULT_SEND_URL);
    const sender = cleanText(env.SMS_CONTACTA_SENDER);
    const enabledFlag = cleanText(env.SMS_ENABLED || "1") !== "0";
    const timeoutMs = Number(env.SMS_TIMEOUT_MS) > 0 ? Number(env.SMS_TIMEOUT_MS) : 15000;
    const isTestEnv = env.NODE_ENV === "test" || env.CASINO_FINANCIAL_TEST === "1";
    const allowInTest = cleanText(env.SMS_ALLOW_IN_TEST) === "1";

    return {
        provider: "contacta",
        user,
        apiKey,
        sendUrl,
        sender,
        timeoutMs,
        enabled: enabledFlag && Boolean(user && apiKey && sendUrl) && (!isTestEnv || allowInTest),
        credentialsConfigured: enabledFlag && Boolean(user && apiKey && sendUrl),
    };
};

export const isSmsConfigured = (env = process.env) => getSmsConfig(env).enabled;

export const normalizeMexicoPhone = (rawPhone) => {
    const digits = String(rawPhone ?? "").replace(/\D/g, "");
    if (digits.length === 10 && MEXICO_PHONE_REGEX.test(digits)) {
        return digits;
    }
    if (digits.length === 12 && digits.startsWith("52")) {
        return digits.slice(2);
    }
    if (digits.length === 13 && digits.startsWith("521")) {
        return digits.slice(3);
    }
    return "";
};

export const renderSmsMessage = (template, client = null) => {
    let text = String(template ?? "").replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
    if (client && typeof client === "object") {
        const nombre = cleanText(client.nombre);
        const primerApellido = cleanText(client.primer_apellido);
        const segundoApellido = cleanText(client.segundo_apellido);
        const nombreCompleto = [nombre, primerApellido, segundoApellido].filter(Boolean).join(" ");
        text = text
            .replace(/\{nombre_completo\}/gi, nombreCompleto)
            .replace(/\{nombre\}/gi, nombre)
            .replace(/\{primer_apellido\}/gi, primerApellido)
            .replace(/\{segundo_apellido\}/gi, segundoApellido)
            .replace(/\{cliente\}/gi, nombreCompleto || nombre)
            .replace(/\s+/g, " ")
            .trim();
    }
    return text;
};

export const validateSmsMessage = (rawMessage) => {
    const msg = renderSmsMessage(rawMessage);
    if (msg.length < MIN_SMS_LENGTH) {
        return { valid: false, msg, message: `El mensaje SMS debe tener al menos ${MIN_SMS_LENGTH} caracteres.` };
    }
    if (msg.length > MAX_SMS_LENGTH) {
        return { valid: false, msg, message: `El mensaje SMS no puede superar ${MAX_SMS_LENGTH} caracteres (actual: ${msg.length}).` };
    }
    return { valid: true, msg };
};

export const buildBasicAuthHeader = (user, apiKey) =>
    `Basic ${Buffer.from(`${user}:${apiKey}`, "utf8").toString("base64")}`;

const createSmsError = (status, code, message, remote = null) =>
    Object.assign(new Error(message), {
        isSmsError: true,
        status,
        code,
        remote,
    });

const parseJsonSafe = async (response) => {
    const text = await response.text();
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch {
        return { description: text.slice(0, 240) };
    }
};

const decodeHtmlEntities = (value) =>
    cleanText(value)
        .replace(/&aacute;/gi, "á")
        .replace(/&eacute;/gi, "é")
        .replace(/&iacute;/gi, "í")
        .replace(/&oacute;/gi, "ó")
        .replace(/&uacute;/gi, "ú")
        .replace(/&ntilde;/gi, "ñ");

const mapContactaError = (status, body) => {
    const rawDesc = typeof body?.description === "string"
        ? body.description
        : body?.message || body?.error || "";
    const desc = decodeHtmlEntities(rawDesc);

    if (status === 400) {
        return createSmsError(400, "CONTACTA_BAD_REQUEST", desc || "Parámetros inválidos en la solicitud SMS a Contacta.mx.", body);
    }
    if (status === 401) {
        return createSmsError(502, "CONTACTA_UNAUTHORIZED", "Credenciales de Contacta.mx inválidas o revocadas.", body);
    }
    if (status === 402) {
        return createSmsError(402, "CONTACTA_NO_CREDITS", "La cuenta de Contacta.mx no tiene créditos disponibles para enviar SMS.", body);
    }
    if (status === 403) {
        return createSmsError(403, "CONTACTA_IP_NOT_AUTHORIZED", desc || "IP de salida no autorizada en la whitelist de Contacta.mx.", body);
    }
    if (status === 406) {
        return createSmsError(406, "CONTACTA_CARRIER_UNREACHABLE", desc || "Operador o destino no disponible en Contacta.mx.", body);
    }
    if (status === 410) {
        return createSmsError(502, "CONTACTA_QUEUE_REJECTED", desc || "Contacta.mx rechazó el mensaje en cola.", body);
    }
    if (status === 411) {
        return createSmsError(400, "CONTACTA_MULTIPART_DISABLED", "La cuenta de Contacta.mx no permite mensajes multiparte; limita el texto a 160 caracteres GSM.", body);
    }
    if (status >= 500) {
        return createSmsError(503, "CONTACTA_SERVER_ERROR", desc || "Error temporal en el gateway SMS de Contacta.mx.", body);
    }
    return createSmsError(status || 502, "CONTACTA_ERROR", desc || "No se pudo completar el envío SMS con Contacta.mx.", body);
};

export const deriveBalanceUrl = (sendUrl) => {
    const parsed = new URL(sendUrl);
    return `${parsed.origin}/v2/balance?accounts=false`;
};

export const sendSms = async ({
    phone,
    msg,
    id = null,
    sender = null,
    env = process.env,
    fetchImpl = fetch,
}) => {
    const config = getSmsConfig(env);
    if (!config.credentialsConfigured || (!config.enabled && fetchImpl === fetch)) {
        throw createSmsError(
            503,
            "SMS_PROVIDER_NOT_CONNECTED",
            "Proveedor SMS Contacta.mx no configurado (verifica SMS_CONTACTA_USER y SMS_CONTACTA_API_KEY).",
        );
    }

    const normalizedPhone = normalizeMexicoPhone(phone);
    if (!normalizedPhone) {
        throw createSmsError(
            400,
            "SMS_PHONE_INVALID",
            "El número telefónico debe tener 10 dígitos de México (sin código de país).",
        );
    }

    const msgCheck = validateSmsMessage(msg);
    if (!msgCheck.valid) {
        throw createSmsError(400, "SMS_MESSAGE_INVALID", msgCheck.message);
    }

    const externalId = cleanText(id) || `cw-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
    const resolvedSender = cleanText(sender || config.sender);
    const payload = {
        msg: msgCheck.msg,
        phone: normalizedPhone,
        id: externalId,
        ...(resolvedSender ? { sender: resolvedSender } : {}),
    };

    let response;
    try {
        response = await fetchImpl(config.sendUrl, {
            method: "POST",
            headers: {
                Authorization: buildBasicAuthHeader(config.user, config.apiKey),
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(config.timeoutMs),
        });
    } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        throw createSmsError(
            503,
            timedOut ? "CONTACTA_TIMEOUT" : "CONTACTA_UNAVAILABLE",
            timedOut
                ? "Tiempo de espera agotado al conectar con Contacta.mx."
                : "No se pudo conectar con el gateway SMS de Contacta.mx.",
        );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok || data?.status !== true || data?.error === true) {
        throw mapContactaError(response.status, data);
    }

    const info = data.description && typeof data.description === "object" ? data.description : {};
    return {
        ok: true,
        provider: "contacta",
        externalId,
        messageId: info.id ?? null,
        jobId: info.job_id ?? null,
        number: info.number || normalizedPhone,
        segments: info.segments ?? 1,
        charge: info.charge ?? null,
        encoding: info.encoding ?? null,
        sender: info.sender ?? resolvedSender ?? null,
        addedOn: info.added_on ?? null,
    };
};

export const getSmsBalance = async ({
    accounts = false,
    env = process.env,
    fetchImpl = fetch,
} = {}) => {
    const config = getSmsConfig(env);
    if (!config.credentialsConfigured || (!config.enabled && fetchImpl === fetch)) {
        throw createSmsError(
            503,
            "SMS_PROVIDER_NOT_CONNECTED",
            "Proveedor SMS Contacta.mx no configurado.",
        );
    }

    const parsed = new URL(config.sendUrl);
    const balanceUrl = `${parsed.origin}/v2/balance?accounts=${accounts ? "true" : "false"}`;
    let response;
    try {
        response = await fetchImpl(balanceUrl, {
            method: "GET",
            headers: {
                Authorization: buildBasicAuthHeader(config.user, config.apiKey),
                Accept: "application/json",
            },
            signal: AbortSignal.timeout(config.timeoutMs),
        });
    } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        throw createSmsError(
            503,
            timedOut ? "CONTACTA_TIMEOUT" : "CONTACTA_UNAVAILABLE",
            timedOut
                ? "Tiempo de espera agotado al consultar saldo en Contacta.mx."
                : "No se pudo conectar con Contacta.mx para consultar saldo.",
        );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok || data?.status !== true || data?.error === true) {
        throw mapContactaError(response.status, data);
    }
    return {
        ok: true,
        provider: "contacta",
        accounts: Array.isArray(data.description) ? data.description : [],
    };
};

export const sendBulkSms = async ({
    clients = [],
    message,
    referencePrefix = "cw-bulk",
    concurrency = 5,
    env = process.env,
    fetchImpl = fetch,
}) => {
    const config = getSmsConfig(env);
    if (!config.credentialsConfigured || (!config.enabled && fetchImpl === fetch)) {
        throw createSmsError(
            503,
            "SMS_PROVIDER_NOT_CONNECTED",
            "Proveedor SMS Contacta.mx no configurado.",
        );
    }

    const baseCheck = validateSmsMessage(message);
    if (!baseCheck.valid) {
        throw createSmsError(400, "SMS_MESSAGE_INVALID", baseCheck.message);
    }

    const queue = [];
    const results = [];
    const seenPhones = new Set();
    let skipped = 0;

    for (const client of clients) {
        const normalizedPhone = normalizeMexicoPhone(client?.celular ?? client?.phone);
        if (!normalizedPhone) {
            skipped += 1;
            results.push({
                clientId: client?.id ?? null,
                phone: null,
                status: "skipped",
                reason: "Teléfono inválido o ausente",
            });
            continue;
        }
        if (seenPhones.has(normalizedPhone)) {
            skipped += 1;
            results.push({
                clientId: client?.id ?? null,
                phone: normalizedPhone,
                status: "skipped",
                reason: "Teléfono duplicado en el lote",
            });
            continue;
        }
        seenPhones.add(normalizedPhone);
        const rendered = renderSmsMessage(message, client);
        const renderedCheck = validateSmsMessage(rendered);
        if (!renderedCheck.valid) {
            skipped += 1;
            results.push({
                clientId: client?.id ?? null,
                phone: normalizedPhone,
                status: "skipped",
                reason: renderedCheck.message,
            });
            continue;
        }
        queue.push({
            clientId: client?.id ?? null,
            phone: normalizedPhone,
            msg: renderedCheck.msg,
            id: `${referencePrefix}-${client?.id ?? queue.length + 1}-${Date.now()}`,
        });
    }

    let sent = 0;
    let failed = 0;
    const workerCount = Math.max(1, Math.min(concurrency, queue.length || 1));
    let cursor = 0;

    const worker = async () => {
        while (cursor < queue.length) {
            const index = cursor;
            cursor += 1;
            const job = queue[index];
            try {
                const outcome = await sendSms({
                    phone: job.phone,
                    msg: job.msg,
                    id: job.id,
                    env,
                    fetchImpl,
                });
                sent += 1;
                results.push({
                    clientId: job.clientId,
                    phone: job.phone,
                    status: "sent",
                    messageId: outcome.messageId,
                    jobId: outcome.jobId,
                    segments: outcome.segments,
                });
            } catch (error) {
                failed += 1;
                results.push({
                    clientId: job.clientId,
                    phone: job.phone,
                    status: "failed",
                    code: error?.code || "SMS_SEND_FAILED",
                    reason: error?.message || "Error al enviar SMS",
                });
            }
        }
    };

    if (queue.length > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
    }

    return {
        ok: failed === 0 && sent > 0,
        provider: "contacta",
        total: clients.length,
        sent,
        failed,
        skipped,
        results,
    };
};

export default {
    getSmsConfig,
    isSmsConfigured,
    normalizeMexicoPhone,
    renderSmsMessage,
    validateSmsMessage,
    buildBasicAuthHeader,
    deriveBalanceUrl,
    sendSms,
    sendBulkSms,
    getSmsBalance,
};
