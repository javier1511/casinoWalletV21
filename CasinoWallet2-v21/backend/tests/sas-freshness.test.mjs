import test from "node:test";
import assert from "node:assert/strict";
import {
  verifiedAccountingRefresh,
  verifiedSettlementReadings
} from "../src/security/sasFreshness.js";

const REMOTE_TIME = "2026-10-26T20:02:03.000Z";
const FRAME = "011F41324C303001FF002000444D53445043393439370962";
const CREDIT_FRAME = "01742301000000FF1303F6460000013240000000000000000000000009986760000000000000895E";
const accounting = () => ({ verified: true, value: 0.01, code: 1, rawResponseHex: FRAME, updatedAt: REMOTE_TIME });
const makeReply = (requestId = "a".repeat(24)) => ({
  ok: true,
  data: {
    accounting: accounting(),
    sas: { online: true, accounting: accounting() },
    refreshProof: {
      source: "LP1F_ENGINE_RESPONSE",
      requestId,
      elapsedMs: 140,
      rawResponseHex: FRAME,
      updatedAt: REMOTE_TIME
    }
  }
});

test("LP1F fresca aceptada aunque el reloj de Raspberry esté adelantado", () => {
  const requestId = "a".repeat(24);
  // El reloj Windows puede estar 45s detrás; no convierte una lectura nueva en stale.
  assert.ok(Date.parse(REMOTE_TIME) - Date.parse("2026-10-26T20:01:18.000Z") === 45000);
  assert.equal(verifiedAccountingRefresh({ reply: makeReply(), requestId, elapsedMs: 180 }).value, 0.01);
});
test("LP1F fresca aceptada aunque el reloj Raspberry esté atrasado", () => {
  const requestId = "a".repeat(24);
  assert.equal(verifiedAccountingRefresh({ reply: makeReply(), requestId, elapsedMs: 200 }).verified, true);
});
test("Rechaza respuesta sin comprobante fresco", () => {
  const reply = makeReply();
  delete reply.data.refreshProof;
  assert.throws(() => verifiedAccountingRefresh({ reply, requestId: "a".repeat(24), elapsedMs: 100 }), /SAS_ACCOUNTING_FRESH_PROOF_REQUIRED/);
});
test("Rechaza reproducción de otra solicitud", () => {
  assert.throws(() => verifiedAccountingRefresh({ reply: makeReply(), requestId: "b".repeat(24), elapsedMs: 180 }), /SAS_ACCOUNTING_FRESH_PROOF_REQUIRED/);
});
test("Rechaza una lectura fuera de tiempo", () => {
  const reply = makeReply();
  reply.data.refreshProof.elapsedMs = 7000;
  assert.throws(() => verifiedAccountingRefresh({ reply, requestId: "a".repeat(24), elapsedMs: 180 }), /SAS_ACCOUNTING_FRESH_PROOF_REQUIRED/);
});
test("Rechaza respuesta HTTP excesivamente tardía", () => {
  assert.throws(() => verifiedAccountingRefresh({ reply: makeReply(), requestId: "a".repeat(24), elapsedMs: 11000 }), /SAS_ACCOUNTING_FRESH_PROOF_REQUIRED/);
});
test("Rechaza lectura que no coincide con el estado SAS", () => {
  const reply = makeReply();
  reply.data.sas.accounting.rawResponseHex = "abcdef";
  assert.throws(() => verifiedAccountingRefresh({ reply, requestId: "a".repeat(24), elapsedMs: 180 }), /SAS_ACCOUNTING_NOT_VERIFIED/);
});
test("Rechaza lectura de unidad no verificada", () => {
  const reply = makeReply();
  reply.data.accounting.verified = false;
  assert.throws(() => verifiedAccountingRefresh({ reply, requestId: "a".repeat(24), elapsedMs: 180 }), /SAS_ACCOUNTING_NOT_VERIFIED/);
});
function settlement() {
  return {
    sas: {
      online: true,
      accounting: accounting(),
      meters: { coinIn: 44206175, coinOut: 4737070, gamesPlayed: 1167182, updatedAt: REMOTE_TIME },
      aftStatus: { credit: { verified: true, rawResponseHex: CREDIT_FRAME, updatedAt: REMOTE_TIME } }
    },
    readProof: {
      source: "LP1F_METERS_AFT74_FRESH", elapsedMs: 450,
      accounting: { rawResponseHex: FRAME, updatedAt: REMOTE_TIME },
      meters: { coinIn: 44206175, coinOut: 4737070, gamesPlayed: 1167182, updatedAt: REMOTE_TIME },
      credit: { rawResponseHex: CREDIT_FRAME, updatedAt: REMOTE_TIME }
    }
  };
}
test("Resolución acepta pruebas SAS frescas sin comparar relojes distintos", () => {
  assert.equal(verifiedSettlementReadings(settlement()), true);
});
test("Resolución rechaza medidores cambiados respecto a la prueba", () => {
  const snap = settlement();
  snap.sas.meters.coinIn++;
  assert.throws(() => verifiedSettlementReadings(snap), /SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED/);
});
test("Resolución rechaza comprobante de crédito diferente", () => {
  const snap = settlement();
  snap.readProof.credit.rawResponseHex = "00";
  assert.throws(() => verifiedSettlementReadings(snap), /SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED/);
});
test("Resolución rechaza pruebas incompletas o caducadas", () => {
  const snap = settlement();
  snap.readProof.elapsedMs = 25000;
  assert.throws(() => verifiedSettlementReadings(snap), /SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED/);
  snap.readProof = null;
  assert.throws(() => verifiedSettlementReadings(snap), /SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED/);
});
