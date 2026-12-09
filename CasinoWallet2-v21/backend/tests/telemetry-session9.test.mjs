import test from "node:test";
import assert from "node:assert/strict";
import { mergeSasTelemetry, observedMeterMetrics } from "../src/operations/telemetrySnapshot.js";
import { accountingFrame } from "./helpers.mjs";

const now = "2026-10-24T00:34:41.187Z";
const old = "2026-10-24T00:20:49.080Z";
const meters = {
  coinIn: 44206175,
  coinOut: 4737070,
  gamesPlayed: 1167182,
  updatedAt: now
};
const session = {
  coin_in_start: 44204975,
  coin_out_start: 4737070,
  games_played_start: 1167180,
  promotion_used: 44.40,
  courtesy_used: 100
};
const opened = {
  verified: true, source: "SAS_1F", code: 1, value: .01,
  updatedAt: old
};

test("Sesión 9: un refresh sólo de medidores conserva LP1F y AFT anteriores", () => {
  const original = mergeSasTelemetry({}, {
    online: true, sasAddress: 1, meters: { ...meters, updatedAt: old },
    accounting: { rawResponseHex: accountingFrame(1), updatedAt: old }
  }, old);
  const updated = mergeSasTelemetry(original, {
    online: true, sasAddress: 1, meters
  }, now);
  assert.equal(updated.accounting.code, 1);
  assert.equal(updated.accounting.value, .01);
  assert.equal(updated.accounting.updatedAt, old);
  assert.equal(updated.meters.coinIn, 44206175);
  assert.deepEqual(updated.errors, []);
});

test("la evidencia de puerta conserva su fecha y pierde vigencia al reportar estado desconocido", () => {
  const known = mergeSasTelemetry({}, { online:true, sasAddress:1, doorOpen:true }, old);
  assert.equal(known.doorObservedAt,old);
  const partial = mergeSasTelemetry(known,{online:true,sasAddress:1},now);
  assert.equal(partial.doorOpen,true);
  assert.equal(partial.doorObservedAt,old);
  const unknown = mergeSasTelemetry(partial,{online:true,sasAddress:1,doorOpen:null},now);
  assert.equal(unknown.doorOpen,true);
  assert.equal(unknown.doorObservedAt,null);
  const closed = mergeSasTelemetry(unknown,{online:true,sasAddress:1,doorOpen:false},now);
  assert.equal(closed.doorOpen,false);
  assert.equal(closed.doorObservedAt,now);
});

test("Sesión 9: una unidad LP1F de apertura permite ver $12 apostados sin liquidar carteras", () => {
  const result = observedMeterMetrics({
    session, meters, openingAccounting: opened, currentAccounting: opened,
    currentFresh: false
  });
  assert.equal(result.status, "provisional_opening_unit");
  assert.equal(result.amountWagered, 12);
  assert.equal(result.amountWon, 0);
  assert.equal(result.machineWin, 12);
  assert.deepEqual(result.deltas, { coinIn: 1200, coinOut: 0, gamesPlayed: 2 });
});

test("Si LP1F vuelve a verificarse mantiene los valores, pero actualiza el estado", () => {
  const result = observedMeterMetrics({
    session, meters, openingAccounting: opened, currentAccounting: opened,
    currentFresh: true
  });
  assert.equal(result.status, "provisional");
  assert.equal(result.unit, .01);
});

test("Un cambio de unidad impide mostrar resultados convertidos con la unidad equivocada", () => {
  const result = observedMeterMetrics({
    session, meters, openingAccounting: opened,
    currentAccounting: { ...opened, code: 2, value: .05 }, currentFresh: false
  });
  assert.equal(result.status, "unit_changed");
  assert.equal(result.amountWagered, null);
});

test("No adivina la unidad contable desde la denominación de juego de $0.10", () => {
  const result = observedMeterMetrics({
    session, meters, openingAccounting: null, currentAccounting: null
  });
  assert.equal(result.status, "meters_only");
  assert.equal(result.unit, null);
  assert.equal(result.amountWagered, null);
});

test("No atribuye contadores que retrocedieron, aunque exista LP1F", () => {
  const result = observedMeterMetrics({
    session, meters: { ...meters, coinIn: 44200000 },
    openingAccounting: opened, currentAccounting: opened
  });
  assert.equal(result.amountWagered, null);
  assert.equal(result.deltas.coinIn, null);
});

test("Un heartbeat inválido no sustituye LP1F y registra el error de parseo", () => {
  const prior = mergeSasTelemetry({}, {
    sasAddress: 1,
    accounting: { rawResponseHex: accountingFrame(1), updatedAt: old }
  }, old);
  const updated = mergeSasTelemetry(prior, {
    sasAddress: 1,
    accounting: { rawResponseHex: "F00D", updatedAt: now }
  }, now);
  assert.equal(updated.accounting.value, .01);
  assert.ok(updated.errors.length > 0);
});

test("Cambio de dirección SAS no reutiliza pruebas del dispositivo anterior", () => {
  const prior = mergeSasTelemetry({}, {
    sasAddress: 1,
    accounting: { rawResponseHex: accountingFrame(1), updatedAt: old }
  }, old);
  const updated = mergeSasTelemetry(prior, { sasAddress: 2, meters }, now);
  assert.equal(updated.accounting, null);
});

test("Las respuestas antiguas no reemplazan la prueba SAS más reciente", () => {
  const newer = mergeSasTelemetry({}, {
    sasAddress: 1,
    accounting: { rawResponseHex: accountingFrame(1), updatedAt: now }
  }, now);
  const oldReply = mergeSasTelemetry(newer, {
    sasAddress: 1,
    accounting: { rawResponseHex: accountingFrame(1), updatedAt: old }
  }, now);
  assert.equal(oldReply.accounting.updatedAt, now);
});
