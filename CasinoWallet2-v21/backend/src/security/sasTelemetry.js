import { sasCrc } from "./aftEvidence.js";

// Códigos SAS de denominación. Un código fuera del catálogo no hereda otro valor.
// Separar siempre LP B1 (juego), LP 1F (contabilidad) y AFT (centavos).
const denominations = new Map([
    [0x01, 0.01],
    [0x02, 0.05],
    [0x03, 0.1],
    [0x04, 0.25],
    [0x05, 0.5],
    [0x06, 1],
    [0x07, 2],
    [0x08, 5],
    [0x09, 10],
]);
export function denominationValue(code) {
    return denominations.get(Number(code)) ?? null;
}
function frameFromHex(raw, command, length, address) {
    const hex = typeof raw === "string" ? raw.replace(/\s/g, "") : "";
    if (!/^[\da-f]+$/i.test(hex) || hex.length !== length * 2) {
        throw new Error("TELEMETRY_INVALID_LENGTH");
    }
    const frame = Buffer.from(hex, "hex");
    if (frame[1] !== command || frame[0] < 1 || frame[0] > 127) {
        throw new Error("TELEMETRY_INVALID_COMMAND");
    }
    if (address != null && frame[0] !== Number(address)) {
        throw new Error("TELEMETRY_ADDRESS_CONFLICT");
    }
    if (sasCrc(frame.subarray(0, -2)) !== frame.readUInt16LE(length - 2)) {
        throw new Error("TELEMETRY_INVALID_CRC");
    }
    return frame;
}
function bcd(bytes) {
    let value = 0;
    for (const byte of bytes) {
        const high = byte >> 4;
        const low = byte & 15;
        if (high > 9 || low > 9) {
            throw new Error("TELEMETRY_INVALID_BCD");
        }
        value = value * 100 + high * 10 + low;
    }
    return value;
}
export function parseMachineInformation(raw, address) {
    const frame = frameFromHex(raw, 0x1f, 24, address);
    const code = frame[7];
    const value = denominationValue(code);
    return {
        code,
        codeHex: code.toString(16).padStart(2, "0").toUpperCase(),
        value,
        verified: value !== null,
        source: "SAS_1F",
        sasAddress: frame[0],
        gameId: frame.subarray(2, 4).toString("ascii"),
        rawResponseHex: frame.toString("hex").toUpperCase(),
        error: value === null ? "ACCOUNTING_DENOMINATION_UNSUPPORTED" : null,
    };
}
export function parseAftStatusCredit(raw, address) {
    const frame = frameFromHex(raw, 0x74, 40, address);
    if (frame[2] + 5 !== frame.length) {
        throw new Error("TELEMETRY_INVALID_LENGTH");
    }
    const cashableCents = bcd(frame.subarray(12, 17));
    const restrictedCents = bcd(frame.subarray(17, 22));
    const nonrestrictedCents = bcd(frame.subarray(22, 27));
    return {
        verified: true,
        source: "SAS_74",
        sasAddress: frame[0],
        assetNumber: frame.subarray(3, 7).toString("hex").toUpperCase(),
        cashableCents,
        restrictedCents,
        nonrestrictedCents,
        totalCents: cashableCents + restrictedCents + nonrestrictedCents,
        rawResponseHex: frame.toString("hex").toUpperCase(),
    };
}

/* LP19 contiene cinco contadores BCD en una misma respuesta SAS.
 * Verifica tamaño, dirección y CRC antes de aceptar cualquier contador.
 * Devuelve unidades crudas; la conversión monetaria sigue usando LP1F. */
export function parseMeterSnapshot(raw, address) {
    const frame = frameFromHex(raw, 0x19, 24, address);
    const blocks = Array.from(
        {
            length: 5,
        },
        (_, index) => {
            return bcd(frame.subarray(2 + index * 4, 6 + index * 4));
        },
    );
    return {
        coinIn: blocks[0],
        coinOut: blocks[1],
        gamesPlayed: blocks[4],
        extended19: blocks,
        source: "SAS_19",
        rawResponseHex: frame.toString("hex").toUpperCase(),
    };
}
