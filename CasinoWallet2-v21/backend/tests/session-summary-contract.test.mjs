import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { machineSessionFields, machineSessionSections, sessionFieldValue } from "../../frontend/SessionSummary.js";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
const db = new Database(":memory:");
initializeDatabase(db);
const names = db.prepare("PRAGMA table_info(machine_sessions)").all().map((column) => column.name);
db.close();
test("el resumen incluye todas las columnas reales de machine_sessions, una sola vez", () => {
  assert.equal(new Set(machineSessionFields).size, machineSessionFields.length);
  // Se conservan las 57 columnas originales más indicadores observados.
  for (const name of names.slice(0, 57)) {
    assert.ok(machineSessionFields.includes(name), `Falta columna original: ${name}`);
  }
  for (const name of ["observed_coin_in_amount", "observed_coin_out_amount",
    "observed_machine_win", "observed_at"]) {
    assert.ok(machineSessionFields.includes(name), `Falta observación: ${name}`);
  }
  assert.ok(machineSessionSections.length >= 12);
});
test("una sesión sin liquidar no convierte ceros y nulos en devolución", () => {
  const session = {status:"active",balance_used:300, balance_coin_in_amount:0, cashout_amount:null, final_balance:null};
  assert.match(sessionFieldValue(session,"balance_used"),/300/);
  assert.match(sessionFieldValue(session,"balance_coin_in_amount"),/No liquidado/);
  assert.match(sessionFieldValue(session,"cashout_amount"),/pendiente/);
  assert.match(sessionFieldValue(session,"final_balance"),/pendiente/);
});
