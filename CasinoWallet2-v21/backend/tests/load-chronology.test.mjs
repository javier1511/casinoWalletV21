import test from "node:test";
import assert from "node:assert/strict";
import { localMomentFromIso, effectiveLoadKey } from "../src/operations/loadChronology.js";

const load = {
  completed_date: "2026-10-23",
  completed_time: "18:34:35",
};
const sessionCreatedAt = "2026-10-24T00:20:04.420Z";

test("El primer recibo SAS conserva la secuencia anterior al asiento tardío", () => {
  const receipt = {state: "accounted", first_seen_at: "2026-10-24T00:20:42.000Z"};
  assert.equal(effectiveLoadKey(load, receipt, sessionCreatedAt), "2026-10-23 18:20:42");
});

test("Si no hay recibo contabilizado usa la fecha contable sin inventar hora física", () => {
  assert.equal(effectiveLoadKey(load, null, sessionCreatedAt), "2026-10-23 18:34:35");
  assert.equal(effectiveLoadKey(load, {state:"accounting_failed",first_seen_at:"2026-10-24T00:20:42Z"}, sessionCreatedAt), "2026-10-23 18:34:35");
});

test("Un recibo anterior a la sesión no se adjudica a ella", () => {
  assert.equal(effectiveLoadKey(load, {state:"accounted",first_seen_at:"2026-10-23T20:00:00Z"}, sessionCreatedAt), "2026-10-23 18:34:35");
});

test("Rechaza fechas inválidas sin inferir una hora", () => {
  assert.equal(localMomentFromIso("not-a-date"), null);
});
