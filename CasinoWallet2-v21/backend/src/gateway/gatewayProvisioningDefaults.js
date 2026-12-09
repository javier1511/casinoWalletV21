import os from "node:os";
import { isIPv4 } from "node:net";
export const gatewayReleaseVersion = "2.0.0-rc.14";
export const privateIPv4 = ip => typeof ip === "string" && isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
const number = ip => ip.split(".").reduce((total, part) => total * 256 + Number(part), 0) >>> 0;
const invalid = message => Object.assign(new Error(message), {
    status: 400
});
export const validateGatewayApiUrl = value => {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw invalid("Indica una URL válida del backend.");
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || !url.pathname.replace(/\/$/, "").endsWith("/gateway") || url.hostname === "localhost" || url.hostname === "[::1]" || url.hostname.startsWith("127.")) throw invalid("La URL debe ser accesible desde la Raspberry y terminar en /gateway, sin credenciales.");
    return url.href.replace(/\/$/, "");
};

/* No se escanea la red: se selecciona la interfaz local del servidor cuya
   máscara contiene la IP ingresada. Las redes ambiguas requieren URL explícita. */
export const gatewayApiUrlForIp = (ip, {
    interfaces = os.networkInterfaces(),
    port = Number(process.env.PORT) || (process.env.NODE_ENV === "production" ? 4000 : 5000),
    configured = process.env.GATEWAY_API_URL
} = {}) => {
    if (configured) return validateGatewayApiUrl(configured);
    if (!privateIPv4(ip)) throw invalid("Indica una IPv4 privada de la Raspberry.");
    const candidates = [];
    for (const addresses of Object.values(interfaces)) for (const address of addresses ?? []) {
        if (address.internal || address.family !== "IPv4" || !privateIPv4(address.address) || !isIPv4(address.netmask ?? "")) continue;
        const mask = number(address.netmask);
        const target = number(ip),
            network = (number(address.address) & mask) >>> 0,
            broadcast = (network | ~mask) >>> 0;
        if ((target & mask) >>> 0 !== network || address.address === ip || target === network || target === broadcast) continue;
        const prefix = mask.toString(2).replace(/0/g, "").length;
        candidates.push({
            address: address.address,
            prefix
        });
    }
    candidates.sort((a, b) => b.prefix - a.prefix);
    const best = [...new Set(candidates.filter(c => c.prefix === candidates[0]?.prefix).map(c => c.address))];
    if (best.length !== 1) throw invalid("No pude determinar una única IP del servidor para esa red. Indica la URL en Opciones avanzadas.");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid("Puerto del servidor inválido.");
    return `http://${best[0]}:${port}/gateway`;
};
export const nextGatewayDeviceId = ids => {
    let highest = 0;
    for (const id of ids) {
        const match = /^raspberry-casino-(\d+)$/i.exec(id);
        if (match) {
            const value = Number(match[1]);
            if (Number.isSafeInteger(value)) highest = Math.max(highest, value);
        }
    }
    if (highest >= Number.MAX_SAFE_INTEGER) throw invalid("Se agotó la secuencia de identificadores.");
    return `raspberry-casino-${String(highest + 1).padStart(3, "0")}`;
};
export const gatewayNetworkVariables = (ip, payload = {}) => {
    const mode = payload.networkMode ?? "dhcp";
    if (mode === "dhcp") return {
        NETWORK_MODE: "dhcp"
    };
    if (mode !== "static") throw invalid("Modo de red inválido.");
    const prefix = Number(payload.prefix),
        gateway = payload.gateway,
        dns = payload.dns;
    if (!Number.isInteger(prefix) || prefix < 8 || prefix > 30 || !isIPv4(gateway ?? "") || !isIPv4(dns ?? "")) throw invalid("Completa la configuración IPv4 fija.");
    const mask = 0xffffffff << 32 - prefix >>> 0,
        address = number(ip),
        router = number(gateway),
        network = (address & mask) >>> 0,
        broadcast = (network | ~mask) >>> 0;
    if ((router & mask) >>> 0 !== network || address === router || [network, broadcast].includes(address) || [network, broadcast].includes(router)) throw invalid("La IP y la puerta de enlace no corresponden a una subred válida.");
    return {
        NETWORK_MODE: "static",
        NETWORK_PREFIX: String(prefix),
        NETWORK_GATEWAY: gateway,
        NETWORK_DNS: dns
    };
};
