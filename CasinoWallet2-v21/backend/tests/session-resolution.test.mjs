// SQLite y servicios reales. Sólo la respuesta física del gateway es simulada.
// La fixture reproduce los importes de la sesión 9, sin datos personales ni credenciales.
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { responseSignature } from "../src/security/signedTransport.js";
import { parseAftEvidence } from "../src/security/aftEvidence.js";
import { parseMachineInformation, parseAftStatusCredit } from "../src/security/sasTelemetry.js";
import { frameFor } from "./helpers.mjs";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-session-resolution-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
const secret = "TEST-ONLY-" + "s".repeat(56);
process.env.GATEWAY_KEYS_JSON = JSON.stringify({
  "test-resolution-device": secret
});
process.env.GATEWAY_URLS_JSON = JSON.stringify({
  "test-resolution-device": "http://simulated-gateway:3001"
});
const {
  default: db
} = await import("../src/database/db.js");
const service = await import("../src/recovery/sessionResolution.service.js");
const {
  assertMachineNotRetained
} = await import("../src/recovery/sessionResolution.context.js");
const {
  incidentsReport
} = await import("../src/recovery/incidents-report.service.js");
const {
  sessionDossier
} = await import("../src/operations/sessions.service.js");
const {
  registerPromotionWagerProgress
} = await import("../src/promotions/promotionWagerProgress.service.js");
const {
  loadEvidenceForSession
} = await import("../src/operations/loadEvidence.js");
const fixture = JSON.parse(fs.readFileSync(fileURLToPath(new URL("./fixtures/session9-sanitized.json", import.meta.url)), "utf8"));
const accountingHex = "011F41324C303001FF002000444D53445043393439370962";
const creditHex = "01742301000000FF1303F6460000013240000000000000000000000009986760000000000000895E";
const zeroHex = "01742301000000FF1303F6460000000000000000000000000000000010000000000000000000F347";
let machine;
const wallet = () => db.prepare("SELECT balance,promotion_balance,courtesy_balance,promotion_withdrawable_balance FROM clients WHERE id=1").get();
const session = () => db.prepare("SELECT * FROM machine_sessions WHERE id=9").get();
const promo = () => db.prepare("SELECT * FROM client_promotions WHERE id=1").get();
const events = () => db.prepare("SELECT * FROM session_resolution_events WHERE session_id=9 ORDER BY id").all();
function sas() {
  const stamp = new Date(Date.now() - (machine.stale ? 180000 : 0)).toISOString();
  const raw = machine.credit ? creditHex : zeroHex;
  return {
    online: !machine.offline,
    sasAddress: 1,
    doorOpen: false,
    lastSeenAt: stamp,
    accounting: {
      ...parseMachineInformation(accountingHex, 1),
      rawResponseHex: accountingHex,
      updatedAt: stamp
    },
    meters: {
      coinIn: 44206175 + (machine.extraWager || 0),
      coinOut: 4737070,
      gamesPlayed: 1167182,
      meter16: 304679,
      meter17: 862503,
      updatedAt: stamp
    },
    aftStatus: {
      credit: {
        ...parseAftStatusCredit(raw, 1),
        updatedAt: stamp
      },
      rawResponseHex: raw,
      updatedAt: stamp
    },
    denomination: {
      code: 3,
      value: 0.1,
      updatedAt: stamp
    }
  };
}
const snapshot = () => {
  const current = sas();
  return {
    protocolVersion: 4, creditGuardVersion: 1,
    storage: { storeId: "test-store" },
    sas: current,
    readProof: {
      source: "LP1F_METERS_AFT74_FRESH", elapsedMs: machine.stale ? 20000 : 12,
      accounting: current.accounting, credit: current.aftStatus.credit, meters: current.meters
    },
    unresolved: machine.unresolved, pendingDispatches: machine.pending, operationalHold: machine.hold
  };
};
const realFetch = global.fetch;
global.fetch = async (url, options) => {
  if (new URL(url).hostname !== "simulated-gateway") throw Error("UNEXPECTED_NETWORK_REQUEST");
  const route = new URL(url).pathname,
    input = options.body ? JSON.parse(options.body) : {};
  let data;
  if (route === "/api/recovery/settlement-status") data = snapshot();else if (route === "/api/recovery/retain") {
    machine.hold = input;
    data = {
      retained: true,
      ...input,
      storeId: "test-store"
    };
  } else if (route === "/api/recovery/release") {
    if (machine.releaseFails || machine.credit || machine.unresolved.length || machine.pending.length) throw Error("MACHINE_RELEASE_REQUIRES_ZERO_CREDIT_AND_NO_PENDING_TRANSFERS");
    data = {
      released: true,
      ...input,
      storeId: "test-store",
      snapshot: snapshot()
    };
    machine.hold = null;
  } else if (route === "/api/sas/meters/refresh") {
    const current = sas();
    data = {
      sas: current,
      meters: current.meters
    };
  } else if (route === "/api/sas/accounting/refresh") {
    const current = sas();
    data = {
      sas: current,
      accounting: current.accounting,
      refreshProof: { ...current.accounting, source: "LP1F_ENGINE_RESPONSE", requestId: input.requestId, elapsedMs: 12 }
    };
  } else if (route === "/api/sas/cashout-all") {
    machine.cashouts++;
    const amount = machine.credit;
    data = {
      ...parseAftEvidence(frameFor({
        transactionId: input.transactionId,
        direction: "from_machine",
        amountCents: amount,
        status: 1
      }), {
        transactionId: input.transactionId,
        direction: "from_machine",
        allowPartialCashout: true
      }),
      metersBefore: sas().meters,
      metersAfter: sas().meters
    };
    machine.receipts.set(input.transactionId, data);
    machine.credit = 0;
    if (machine.mutateWallet) {
      db.prepare("UPDATE clients SET promotion_balance=promotion_balance+1 WHERE id=1").run();
      machine.mutateWallet = false;
    }
    if (machine.dropAfterCashout) {
      machine.dropAfterCashout = false;
      throw Error("fetch failed");
    }
  } else if (route === "/api/recovery/confirm") {
    data = machine.receipts.get(input.transactionId);
    if (!data) throw Error("AFT_EVIDENCE_UNAVAILABLE");
  } else throw Error("MOCK_ROUTE_NOT_FOUND " + route);
  const text = JSON.stringify({
    ok: true,
    data
  });
  return new Response(text, {
    status: 200,
    headers: {
      "x-gateway-response-signature": responseSignature(secret, options.headers["X-Gateway-Nonce"], 200, text)
    }
  });
};
beforeEach(() => {
  // Borrado sólo de fixtures en el directorio temporal. Las FK se validan al COMMIT.
  db.transaction(() => {
    db.pragma("defer_foreign_keys = ON");
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    for (const {
      name
    } of tables) if (name !== "security_metadata") db.exec(`DELETE FROM "${name}"`);
    for (const [table, rows] of Object.entries(fixture)) for (const row of rows) {
      const fields = Object.keys(row);
      db.prepare(`INSERT INTO "${table}" (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`).run(...fields.map(key => row[key]));
    }
    db.prepare("UPDATE security_metadata SET value=? WHERE key='instance_id'").run("test-backend-instance");
  }).immediate();
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  machine = {
    credit: 13240,
    cashouts: 0,
    hold: null,
    receipts: new Map(),
    unresolved: [],
    pending: []
  };
});
const preview = options => service.previewSessionResolution(9, 3, options || {});
const approve = plan => service.approveSessionResolution(plan.id, 3, {
  snapshotHash: plan.snapshotHash,
  acceptRetainedMachine: true
});
function settledAssertions(result) {
  assert.equal(result.status, "settled", result.lastError);
  assert.equal(session().status, "completed");
  assert.equal(session().had_incident, 1);
  assert.equal(session().coin_in_amount, 12);
  assert.equal(session().coin_out_amount, 0);
  assert.equal(session().machine_win, 12);
  assert.equal(session().promotion_coin_in_amount, 12);
  assert.equal(session().courtesy_coin_in_amount, 0);
  assert.deepEqual(wallet(), {
    balance: 0,
    promotion_balance: 32.45,
    courtesy_balance: 100,
    promotion_withdrawable_balance: 0
  });
  assert.equal(promo().wagered_amount, 67.55);
  assert.equal(promo().remaining_amount, 32.45);
  assert.equal(promo().locked_winnings_amount, 554.5);
  assert.equal(db.prepare("SELECT applied_cents FROM promotion_wager_session_progress WHERE session_id=9").get().applied_cents, 1200);
  assert.doesNotThrow(() => assertMachineNotRetained(1));
  assert.deepEqual(db.pragma("foreign_key_check"), []);
}
test("Una propuesta no retira dinero ni actualiza carteras o wagering", async () => {
  const plan = await preview();
  assert.equal(plan.plan.money.returned, 13240);
  assert.equal(plan.plan.wallets.after.promotion, 3245);
  assert.equal(plan.plan.wallets.wagering.after, 6755);
  assert.equal(machine.cashouts, 0);
  assert.equal(promo().wagered_amount, 55.55);
  assert.equal(wallet().promotion_balance, 0.05);
  assert.equal(events().length, 1);
});
test("Un administrador resuelve Promoción y Cortesía, cierra y libera", async () => {
  const result = await approve(await preview());
  settledAssertions(result);
  assert.equal(machine.cashouts, 1);
  assert.equal(session().cashout_amount, 132.4);
  assert.equal(session().administrative_return_amount, 0);
  assert.ok(events().some(row => row.event_type === "approved_by_single_administrator"));
});
test("Aprobar de nuevo no repite retiro, abono ni wagering", async () => {
  const plan = await preview();
  await approve(plan);
  await approve(plan);
  await service.executeSessionResolution(plan.id, 3);
  settledAssertions(service.getSessionResolution(9));
  assert.equal(machine.cashouts, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference='SESSION:9'").get().n, 2);
});
test("Dos aprobaciones simultáneas conservan una sola operación física", async () => {
  const plan = await preview();
  const results = await Promise.allSettled([approve(plan), approve(plan)]);
  assert.ok(results.some(row => row.status === "fulfilled"));
  settledAssertions(service.getSessionResolution(9));
  assert.equal(machine.cashouts, 1);
});
test("Perder la respuesta después del retiro retoma el mismo AFT", async () => {
  const plan = await preview();
  machine.dropAfterCashout = true;
  const first = await approve(plan);
  assert.equal(first.status, "needs_review");
  assert.equal(machine.cashouts, 1);
  assert.equal(wallet().promotion_balance, 0.05);
  assert.equal(session().status, "active");
  const id = session().cashout_transaction_id;
  assert.ok(id);
  const second = await service.executeSessionResolution(plan.id, 3);
  settledAssertions(second);
  assert.equal(session().cashout_transaction_id, id);
  assert.equal(machine.cashouts, 1);
});
test("Fallo de ledger revierte carteras y wagering pero conserva el recibo AFT", async () => {
  const plan = await preview();
  db.exec("CREATE TRIGGER test_resolution_ledger BEFORE INSERT ON wallet_transactions WHEN NEW.transaction_type='return_courtesy_from_machine' BEGIN SELECT RAISE(ABORT,'TEST_LEDGER_FAILURE'); END;");
  try {
    const first = await approve(plan);
    assert.equal(first.status, "needs_review");
    assert.equal(machine.cashouts, 1);
    assert.equal(promo().wagered_amount, 55.55);
    assert.equal(wallet().promotion_balance, 0.05);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM promotion_wager_session_progress").get().n, 0);
    assert.equal(db.prepare("SELECT state FROM sas_cashout_dispatch_audit WHERE machine_session_id=9").get().state, "sas_response_received");
  } finally {
    db.exec("DROP TRIGGER test_resolution_ledger");
  }
  settledAssertions(await service.executeSessionResolution(plan.id, 3));
  assert.equal(machine.cashouts, 1);
});
test("Un cambio de cartera durante SAS impide una liquidación con datos anteriores", async () => {
  const plan = await preview();
  machine.mutateWallet = true;
  const first = await approve(plan);
  assert.equal(first.lastError, "RESOLUTION_SNAPSHOT_CHANGED");
  assert.equal(session().status, "active");
  assert.equal(machine.cashouts, 1);
  const rebuilt = await preview({
    rebuild: true
  });
  assert.equal(rebuilt.plan.existingCashout, session().cashout_transaction_id);
  const result = await approve(rebuilt);
  assert.equal(result.status, "settled", result.lastError);
  assert.equal(wallet().promotion_balance, 33.45);
  assert.equal(machine.cashouts, 1);
  assert.equal(promo().wagered_amount, 67.55);
});
test("El wagering aplicado antes de cerrar no se vuelve a sumar", async () => {
  registerPromotionWagerProgress({
    sessionId: 9,
    promotionId: 1,
    attributedAmount: 12,
    coinInEnd: 44206175,
    accountingValue: 0.01,
    evidenceSource: "ADMINISTRATIVE_SESSION_SETTLEMENT"
  });
  const plan = await preview();
  assert.equal(plan.plan.wallets.wagering.increase, 0);
  settledAssertions(await approve(plan));
});
test("Un cajero no puede proponer ni aprobar ajustes", async () => {
  db.prepare("UPDATE users SET role='user' WHERE id=1").run();
  await assert.rejects(() => service.previewSessionResolution(9, 1, {}), /ADMIN_REQUIRED/);
  const plan = await preview();
  await assert.rejects(() => service.approveSessionResolution(plan.id, 1, {
    snapshotHash: plan.snapshotHash
  }), /ADMIN_REQUIRED/);
  assert.equal(machine.cashouts, 0);
});
test("Otra sesión en el payload o recibo invalida la propuesta", async () => {
  const row = db.prepare("SELECT payload FROM gateway_commands WHERE id=21").get();
  const payload = JSON.parse(row.payload);
  payload.machineSessionId = 8;
  db.prepare("UPDATE gateway_commands SET payload=? WHERE id=21").run(JSON.stringify(payload));
  await assert.rejects(preview, /LOAD_COMMAND_IDENTITY_CONFLICT/);
  assert.equal(machine.cashouts, 0);
});
test("Recibos de despacho verificados conservan su hora física, no la contabilización tardía", () => {
  const load = db.prepare("SELECT * FROM machine_fund_loads WHERE id=21").get();
  const evidence = loadEvidenceForSession(session(), load);
  assert.equal(evidence.source, "gateway_dispatch_receipt");
  assert.equal(evidence.confirmedAt, "2026-10-24T00:20:08.276Z");
  assert.ok(evidence.confirmedAt < load.updated_at);
});
test("No aprueba una propuesta vencida ni con hash alterado", async () => {
  const plan = await preview();
  await assert.rejects(() => service.approveSessionResolution(plan.id, 3, {
    snapshotHash: "wrong"
  }), /RESOLUTION_SNAPSHOT_CHANGED/);
  db.prepare("UPDATE session_resolutions SET updated_at=? WHERE id=?").run(new Date(Date.now() - 600000).toISOString(), plan.id);
  await assert.rejects(() => approve(plan), /RESOLUTION_PROPOSAL_EXPIRED/);
  assert.equal(machine.cashouts, 0);
});
test("Cambiar la cartera antes de aprobar obliga a recalcular", async () => {
  const plan = await preview();
  db.prepare("UPDATE clients SET courtesy_balance=1 WHERE id=1").run();
  await assert.rejects(() => approve(plan), /RESOLUTION_SNAPSHOT_CHANGED/);
  assert.equal(machine.cashouts, 0);
});
test("Lectura antigua, desconexión y otros despachos no producen retiro", async () => {
  machine.stale = true;
  await assert.rejects(preview, /STALE|FRESH_PROOF/);
  machine.stale = false;
  machine.offline = true;
  await assert.rejects(preview, /GATEWAY_REQUIRED|FRESH_PROOF/);
  machine.offline = false;
  machine.pending = [{
    transaction_id: "LOTHER",
    phase: "authorized"
  }];
  await assert.rejects(preview, /OTHER_AFT/);
  assert.equal(machine.cashouts, 0);
});
test("Un abono administrativo exige aceptar retención y no inventa un cashout", async () => {
  const plan = await preview({
    mode: "administrative_credit"
  });
  await assert.rejects(() => service.approveSessionResolution(plan.id, 3, {
    snapshotHash: plan.snapshotHash
  }), /CONFIRMATION_REQUIRED/);
  const result = await approve(plan);
  assert.equal(result.status, "settled_retained", result.lastError);
  assert.equal(machine.cashouts, 0);
  assert.equal(machine.credit, 13240);
  assert.equal(session().cashout_amount, null);
  assert.equal(session().administrative_return_amount, 132.4);
  assert.equal(session().coin_in_amount, 12);
  assert.equal(session().coin_out_amount, 0);
  assert.equal(session().machine_win, 12);
  assert.equal(wallet().promotion_balance, 32.45);
  assert.equal(wallet().courtesy_balance, 100);
  assert.equal(promo().wagered_amount, 67.55);
  assert.throws(() => assertMachineNotRetained(1), /RETAINED/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference=? AND transaction_type='adjustment_credit'").get(`ADMIN_RETURN:${result.id}`).n, 2);
});
test("Recuperar residual después del abono libera sin pagar ni sumar wagering otra vez", async () => {
  const result = await approve(await preview({
    mode: "administrative_credit"
  }));
  const released = await service.recoverRetainedCredit(result.id, 3);
  assert.equal(released.status, "settled", released.lastError);
  assert.equal(machine.cashouts, 1);
  assert.equal(wallet().promotion_balance, 32.45);
  assert.equal(wallet().courtesy_balance, 100);
  assert.equal(promo().wagered_amount, 67.55);
  assert.equal(session().cashout_amount, null);
  assert.equal(session().administrative_return_amount, 132.4);
  assert.equal(db.prepare("SELECT residual_recovered_amount FROM session_resolutions WHERE id=?").get(result.id).residual_recovered_amount, 132.4);
});
test("Fallo de liberación no revierte dinero; reintentar sólo verifica la máquina", async () => {
  const plan = await preview();
  machine.releaseFails = true;
  let result = await approve(plan);
  assert.equal(result.status, "settled_retained");
  assert.equal(wallet().promotion_balance, 32.45);
  assert.equal(machine.cashouts, 1);
  machine.releaseFails = false;
  result = await service.releaseResolvedMachine(plan.id, 3);
  settledAssertions(result);
  assert.equal(machine.cashouts, 1);
});
test("Nueva actividad antes del retiro conserva el historial y no devuelve el saldo antiguo", async () => {
  const plan = await preview();
  machine.extraWager = 600;
  const result = await approve(plan);
  assert.equal(result.status, "needs_review");
  assert.match(result.lastError, /GAME_CHANGED/);
  assert.equal(machine.cashouts, 0);
  assert.equal(session().status, "active");
  assert.equal(session().had_incident, 1);
});
test("Reportes diarios separan devolución administrativa de coin-out y efectivo", async () => {
  await approve(await preview({
    mode: "administrative_credit"
  }));
  const report = incidentsReport({
    startDate: "2026-10-15",
    endDate: "2026-10-15"
  });
  assert.equal(report.total, 1);
  assert.equal(report.summary.administrativeReturn, 132.4);
  assert.equal(report.summary.sasCashout, 0);
  assert.equal(report.summary.settledWagered, 12);
  assert.equal(report.summary.settledWon, 0);
  assert.equal(report.summary.settledWin, 12);
  assert.equal(report.summary.returns.promotion, 32.4);
  assert.equal(report.summary.returns.courtesy, 100);
  assert.equal(report.summary.retained, 1);
  const dossier = sessionDossier(9);
  assert.ok(dossier.resolutionEvents.length);
  assert.equal(dossier.session.had_incident, 1);
  assert.equal(dossier.session.administrative_return_amount, 132.4);
});
test("Reportes mantienen una fila por sesión pese a múltiples eventos y reintentos", async () => {
  const plan = await preview();
  await approve(plan);
  await approve(plan);
  await service.executeSessionResolution(plan.id, 3);
  const report = incidentsReport({
    sessionId: 9
  });
  assert.equal(report.total, 1);
  assert.equal(report.summary.sasCashout, 132.4);
  assert.equal(report.summary.administrativeReturn, 0);
  assert.equal(report.summary.settledWin, 12);
  assert.equal(report.rows[0].businessDate, "2026-10-15");
  assert.match(report.rows[0].incidentHistory, /administrativa/);
});
test("Reporte diario conserva día operativo e historial sin sumar abonos a premios", async () => {
  await approve(await preview({
    mode: "administrative_credit"
  }));
  const {
    machineSessionsReportByDate
  } = await import("../src/gateway/machine.dailyReportByDate.js");
  let status, payload;
  const response = {
    status(value) {
      status = value;
      return this;
    },
    json(value) {
      payload = value;
      return this;
    }
  };
  machineSessionsReportByDate({
    query: {
      startDate: "2026-10-15",
      endDate: "2026-10-15",
      machine_id: "1"
    }
  }, response);
  assert.equal(status, 200);
  const row = payload.find(item => item.id === 9),
    total = payload.find(item => item.started_date === "TOTAL");
  assert.equal(row.business_date, "2026-10-15");
  assert.equal(row.had_incident, 1);
  assert.equal(row.administrative_return_amount, 132.4);
  assert.equal(row.coin_out_amount, 0);
  assert.equal(total.coin_in_amount, 12);
  assert.equal(total.machine_win, 12);
  assert.equal(total.administrative_return_amount, 132.4);
  assert.match(row.incident_history, /retenida/);
});
test("Un movimiento de otra cartera no puede respaldar la carga promocional", async () => {
  db.prepare("UPDATE wallet_transactions SET wallet_type='courtesy' WHERE reference='FUND_LOAD:21'").run();
  await assert.rejects(preview, /COMPLETED_LOAD_LEDGER_CONFLICT/);
  assert.equal(machine.cashouts, 0);
});
after(() => {
  global.fetch = realFetch;
  db.close();
  fs.rmSync(directory, {
    recursive: true,
    force: true
  });
});
