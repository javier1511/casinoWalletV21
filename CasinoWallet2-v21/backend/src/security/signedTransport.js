import {
    createHmac,
    createHash,
    randomBytes,
    timingSafeEqual,
} from "node:crypto";
export function digest(value) {
    return createHash("sha256").update(value).digest("hex");
}
function sign(secret, value) {
    return createHmac("sha256", secret).update(value).digest("hex");
}
function equalHex(a, b) {
    return (
        typeof a === "string" &&
        /^[a-f0-9]{64}$/i.test(a) &&
        timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
    );
}
export function requireSecret(secret) {
    if (typeof secret !== "string" || secret.length < 32) {
        throw new Error("GATEWAY_SECRET_NOT_CONFIGURED");
    }
    return secret;
}
export function requestHeaders(
    secret,
    deviceId,
    method,
    path,
    body = "",
    now = Date.now(),
) {
    requireSecret(secret);
    const timestamp = String(now);
    const nonce = randomBytes(24).toString("hex");
    return {
        "Content-Type": "application/json",
        "X-Gateway-Device": deviceId,
        "X-Gateway-Timestamp": timestamp,
        "X-Gateway-Nonce": nonce,
        "X-Gateway-Signature": sign(
            secret,
            [
                deviceId,
                method.toUpperCase(),
                path,
                timestamp,
                nonce,
                digest(body),
            ].join("\n"),
        ),
    };
}
export function verifyRequest(
    secret,
    headers,
    method,
    path,
    body,
    now = Date.now(),
) {
    requireSecret(secret);
    const deviceId = headers["x-gateway-device"];
    const timestamp = headers["x-gateway-timestamp"];
    const nonce = headers["x-gateway-nonce"];
    if (
        typeof deviceId !== "string" ||
        !/^[\w-]{1,100}$/.test(deviceId) ||
        !/^\d{13}$/.test(String(timestamp)) ||
        Math.abs(now - Number(timestamp)) > 60000 ||
        !/^[a-f0-9]{48}$/.test(String(nonce))
    ) {
        throw new Error("GATEWAY_AUTH_INVALID");
    }
    const expected = sign(
        secret,
        [
            deviceId,
            method.toUpperCase(),
            path,
            timestamp,
            nonce,
            digest(body),
        ].join("\n"),
    );
    if (!equalHex(headers["x-gateway-signature"], expected)) {
        throw new Error("GATEWAY_AUTH_INVALID");
    }
    return {
        deviceId,
        nonce,
        timestamp: Number(timestamp),
    };
}
export function responseSignature(secret, nonce, status, text) {
    return sign(secret, ["response", nonce, status, digest(text)].join("\n"));
}
export async function signedFetch(
    url,
    { secret, deviceId, method = "GET", data, timeout = 20000 },
) {
    const endpoint = new URL(url);
    if (
        !["http:", "https:"].includes(endpoint.protocol) ||
        endpoint.username ||
        endpoint.password
    ) {
        throw new Error("GATEWAY_URL_INVALID");
    }
    const body = data === undefined ? "" : JSON.stringify(data);
    const headers = requestHeaders(
        secret,
        deviceId,
        method,
        endpoint.pathname + endpoint.search,
        body,
    );
    const response = await fetch(endpoint, {
        method,
        headers,
        ...(body
            ? {
                  body,
              }
            : {}),
        redirect: "error",
        signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024) {
        throw new Error("GATEWAY_RESPONSE_TOO_LARGE");
    }
    if (
        !equalHex(
            response.headers.get("x-gateway-response-signature"),
            responseSignature(
                secret,
                headers["X-Gateway-Nonce"],
                response.status,
                text,
            ),
        )
    ) {
        throw new Error("GATEWAY_RESPONSE_SIGNATURE_INVALID");
    }
    let result;
    try {
        result = JSON.parse(text);
    } catch {
        throw new Error("GATEWAY_RESPONSE_INVALID_JSON");
    }
    if (!response.ok || result.ok === false || result.success === false) {
        const error = new Error(
            result.message || result.code || `GATEWAY_HTTP_${response.status}`,
        );
        error.code = result.code || error.message;
        error.status = response.status;
        throw error;
    }
    return result;
}
