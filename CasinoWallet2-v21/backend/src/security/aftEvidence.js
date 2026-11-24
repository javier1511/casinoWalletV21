// Evidencia AFT: se valida la trama recibida, nunca se inventa el ID.
export function moneyToCents(value) {
    if (typeof value !== "number" && typeof value !== "string") {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    const text = String(value);
    if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(text)) {
        throw new Error("INVALID_MONEY_PRECISION");
    }
    const [whole, fraction = ""] = text.split(".");
    const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("MONEY_OUT_OF_RANGE");
    }
    return Number(cents);
}
export function sasCrc(bytes) {
    let crc = 0;
    for (const byte of bytes) {
        let q = (crc ^ byte) & 15;
        crc = (crc >>> 4) ^ (q * 0x1081);
        q = (crc ^ (byte >>> 4)) & 15;
        crc = (crc >>> 4) ^ (q * 0x1081);
    }
    return crc & 0xffff;
}
function readBcd(bytes) {
    let value = 0;
    for (const byte of bytes) {
        const high = byte >>> 4;
        const low = byte & 15;
        if (high > 9 || low > 9) {
            throw new Error("AFT_INVALID_BCD");
        }
        value = value * 100 + high * 10 + low;
    }
    return value;
}
export function parseAftEvidence(rawResponseHex, expected = {}) {
    if (typeof rawResponseHex !== "string") {
        throw new Error("AFT_RAW_EVIDENCE_REQUIRED");
    }
    const compact = rawResponseHex.replace(/\s/g, "");
    if (
        !/^[a-f\d]+$/i.test(compact) ||
        compact.length % 2 ||
        compact.length > 520
    ) {
        throw new Error("AFT_INVALID_HEX");
    }
    const frame = Buffer.from(compact, "hex");
    if (
        frame.length < 31 ||
        frame[1] !== 0x72 ||
        frame[2] + 5 !== frame.length
    ) {
        throw new Error("AFT_INVALID_FRAME_LENGTH");
    }
    if (expected.sasAddress != null && frame[0] !== expected.sasAddress) {
        throw new Error("AFT_ADDRESS_CONFLICT");
    }
    if (frame[0] < 1 || frame[0] > 127) {
        throw new Error("AFT_INVALID_ADDRESS");
    }
    const crc = sasCrc(frame.subarray(0, -2));
    if (crc !== frame.readUInt16LE(frame.length - 2)) {
        throw new Error("AFT_INVALID_CRC");
    }
    const length = frame[27];
    if (length < 1 || length > 20 || 28 + length > frame.length - 2) {
        throw new Error("AFT_ID_ABSENT");
    }
    const idBytes = frame.subarray(28, 28 + length);
    if (
        ![...idBytes].every((byte) => {
            return (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90);
        })
    ) {
        throw new Error("AFT_INVALID_TRANSACTION_ID");
    }
    const transactionId = idBytes.toString("ascii");
    const direction =
        frame[6] === 0x00
            ? "to_machine"
            : frame[6] === 0x80
              ? "from_machine"
              : null;
    if (!direction) {
        throw new Error("AFT_UNSUPPORTED_TRANSFER_TYPE");
    }
    if (
        expected.transactionId != null &&
        transactionId !== expected.transactionId
    ) {
        throw new Error("SAS_TRANSACTION_ID_CONFLICT");
    }
    if (expected.direction != null && direction !== expected.direction) {
        throw new Error("AFT_DIRECTION_CONFLICT");
    }
    const cashableCents = readBcd(frame.subarray(7, 12));
    const restrictedCents = readBcd(frame.subarray(12, 17));
    const nonrestrictedCents = readBcd(frame.subarray(17, 22));
    const amountCents = cashableCents + restrictedCents + nonrestrictedCents;
    if (expected.amountCents != null && expected.amountCents !== amountCents) {
        throw new Error("FUND_LOAD_AMOUNT_MISMATCH");
    }
    const partialCashout =
        frame[4] === 1 &&
        direction === "from_machine" &&
        expected.allowPartialCashout === true;
    if (frame[4] !== 0 && !partialCashout) {
        throw new Error(
            frame[4] === 1
                ? "AFT_PARTIAL_REQUIRES_REVIEW"
                : "AFT_NOT_CONFIRMED",
        );
    }
    const assetNumber = frame.subarray(23, 27).toString("hex").toUpperCase();
    if (expected.assetNumber && assetNumber !== expected.assetNumber) {
        throw new Error("AFT_ASSET_CONFLICT");
    }
    return {
        success: true,
        statusUnknown: false,
        transferStatus: frame[4],
        transferStatusHex: frame[4].toString(16).padStart(2, "0").toUpperCase(),
        partial: frame[4] === 1,
        transactionId,
        machineTransactionId: transactionId,
        transactionIdVerified: true,
        direction,
        amountCents,
        amount: amountCents / 100,
        cashableCents,
        restrictedCents,
        nonrestrictedCents,
        sasAddress: frame[0],
        assetNumber,
        evidenceVersion: 2,
        rawResponseHex: frame.toString("hex").toUpperCase(),
        machineReference: transactionId,
    };
}
