import { randomBytes } from "node:crypto";
import { sasCrc } from "../src/security/aftEvidence.js";
export function frameFor({
  transactionId,
  direction = "to_machine",
  amountCents = 10000,
  status = 0,
  restricted = 0,
  nonrestricted = 0,
  sasAddress = 1
}) {
  // Estructura de respuesta 72 utilizada por el motor adjunto.
  const id = Buffer.from(transactionId, "ascii");
  const frame = Buffer.alloc(30 + id.length);
  frame[0] = sasAddress;
  frame[1] = 0x72;
  frame[2] = frame.length - 5;
  frame[4] = status;
  frame[6] = direction === "from_machine" ? 0x80 : 0;
  const bcd = (value, offset) => {
    const digits = String(value).padStart(10, "0");
    if (digits.length !== 10) throw Error("fixture amount too large");
    for (let i = 0; i < 5; i++) frame[offset + i] = Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  };
  bcd(amountCents - restricted - nonrestricted, 7);
  bcd(restricted, 12);
  bcd(nonrestricted, 17);
  frame[23] = 1;
  frame[27] = id.length;
  id.copy(frame, 28);
  frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), frame.length - 2);
  return frame.toString("hex");
}
export function insert(db, table, data) {
  const columns = Object.keys(data);
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).run(...Object.values(data)).lastInsertRowid);
}
export const transactionId = (prefix = "L") => prefix + randomBytes(9).toString("hex").toUpperCase();

// Trama LP 1F sintética: contabilidad a $0.05 para los casos históricos de esta suite.
export function accountingFrame(code = 2) {
  const bytes = Buffer.alloc(24);
  bytes[0] = 1;
  bytes[1] = 0x1f;
  bytes[7] = code;
  bytes.writeUInt16LE(sasCrc(bytes.subarray(0, -2)), 22);
  return bytes.toString("hex");
}
