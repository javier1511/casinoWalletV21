import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert, frameFor, accountingFrame } from "./helpers.mjs";
import { parseAftEvidence, sasCrc } from "../src/security/aftEvidence.js";
import { parseMachineInformation, parseAftStatusCredit } from "../src/security/sasTelemetry.js";
import { validatePromotion } from "../src/promotions/promotionInput.js";
import { dateRange } from "../src/operations/filters.js";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cw-operations-"));
process.env.CASINO_DB_PATH = path.join(temp, "test.sqlite");
process.env.CASINO_ALLOW_CREATE_DB = "1";
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.NODE_ENV = "test";
const {
  default: db
} = await import("../src/database/db.js");
const {
  default: app
} = await import("../src/app.js");
const sessions = await import("../src/operations/sessions.service.js");
const reports = await import("../src/operations/reports.service.js");
const telemetry = await import("../src/operations/telemetry.service.js");
const automation = await import("../src/promotions/promotionAutomation.service.js");
const stamp = {
  created_date: "2026-10-22",
  created_time: "18:00:00",
  updated_date: "2026-10-22",
  updated_time: "18:00:00"
};
const now = new Date().toISOString();
const password = "fixture-password-not-used-in-production";
const admin = insert(db, "users", {
  username: "operations-test",
  password: bcrypt.hashSync(password, 4),
  role: "admin",
  ...stamp
});
insert(db, "business_days", {
  business_date: "2026-10-22",
  opening_time: "18:00:00",
  status: "open",
  opened_by_user_id: admin,
  ...stamp
});
const client = insert(db, "clients", {
  nombre: "CLIENTE",
  celular: "TEST1",
  curp: "TEST1",
  nacimiento: "1990-01-01",
  genero: "M",
  registro: "2026-10-15",
  hora: "18:00:00",
  card_uid: "1234ABCD",
  balance: 10,
  promotion_balance: 20,
  courtesy_balance: 30,
  promotion_withdrawable_balance: 40,
  ...stamp
});
const gateway = insert(db, "gateways", {
  device_id: "test-operation",
  name: "TEST",
  connection_status: "online",
  authorization_status: "authorized",
  last_seen_at: now,
  ...stamp
});
const machine = insert(db, "machines", {
  machine_code: "TEST1",
  name: "IGT test",
  zone: "",
  gateway_id: gateway,
  sas_address: 1,
  sas_online: 1,
  status: "connected",
  ...stamp
});
const session = insert(db, "machine_sessions", {
  machine_id: machine,
  client_id: client,
  card_uid: "1234ABCD",
  business_date: "2026-10-15",
  status: "active",
  denomination: 0.05,
  coin_in_start: 100,
  coin_out_start: 10,
  games_played_start: 2,
  balance_used: 300,
  ...stamp,
  started_date: "2026-10-22",
  started_time: "18:00:00",
  created_at: now
});
const credit = "01742301000000FF1303F6460000000325000000000000000000000009999675000000000000BBB9";
let parsedCredit;
const base = {
  name: "Turno nocturno",
  amount: 100,
  status: "active",
  valid_from_date: "2026-10-15",
  valid_until_date: "2026-10-22",
  valid_from_time: "22:00",
  valid_until_time: "03:00",
  auto_assign: 1,
  auto_activate: 1,
  allowed_categories: [1, 20],
  valid_weekdays: [1, 7]
};
test("LP74 real conserva $3.25 y CRC de la IGT", () => {
  parsedCredit = parseAftStatusCredit(credit, 1);
  assert.equal(parsedCredit.cashableCents, 325);
  assert.equal(parsedCredit.totalCents, 325);
});
test("LP74 no acepta CRC alterado, otro equipo ni BCD inválido", () => {
  assert.throws(() => parseAftStatusCredit(credit.slice(0, -2) + "00", 1), /CRC/);
  assert.throws(() => parseAftStatusCredit(credit, 2), /ADDRESS/);
  const bytes = Buffer.from(credit, "hex");
  bytes[16] = 0xfa;
  bytes.writeUInt16LE(sasCrc(bytes.subarray(0, -2)), 38);
  assert.throws(() => parseAftStatusCredit(bytes.toString("hex"), 1), /BCD/);
});
test("LP1F obtiene unidad contable distinta de B1", () => {
  assert.equal(parseMachineInformation(accountingFrame(1), 1).value, .01);
  assert.equal(parseMachineInformation(accountingFrame(99), 1).verified, false);
});
for (const status of [0, 1]) test(`cashout-all admite evidencia ${status} exacta sin cambiar importe`, () => {
  const raw = frameFor({
    transactionId: "RTEST325",
    direction: "from_machine",
    amountCents: 325,
    status
  });
  const proof = parseAftEvidence(raw, {
    transactionId: "RTEST325",
    direction: "from_machine",
    allowPartialCashout: true
  });
  assert.equal(proof.amountCents, 325);
  assert.equal(proof.transferStatus, status);
});
test("estado parcial no se acepta por defecto ni para cargas", () => {
  const raw = frameFor({
    transactionId: "LTEST325",
    amountCents: 325,
    status: 1
  });
  assert.throws(() => parseAftEvidence(raw), /PARTIAL/);
  assert.throws(() => parseAftEvidence(raw, {
    direction: "to_machine",
    allowPartialCashout: true
  }), /PARTIAL/);
});
test("permiso de parcial no omite ID ni CRC", () => {
  const raw = frameFor({
    transactionId: "RTEST325",
    direction: "from_machine",
    amountCents: 325,
    status: 1
  });
  assert.throws(() => parseAftEvidence(raw, {
    transactionId: "OTHER",
    direction: "from_machine",
    allowPartialCashout: true
  }), /ID/);
  assert.throws(() => parseAftEvidence(raw.slice(0, -2) + "00", {
    direction: "from_machine",
    allowPartialCashout: true
  }), /CRC/);
});
test("formulario permite madrugada y categoría20; normaliza horas", () => {
  const r = validatePromotion({...base, allowed_categories:null, valid_weekdays:null, auto_assign:0, new_clients_only:0});
  assert.equal(r.valid, true, JSON.stringify(r.errors));
  assert.equal(r.crossesMidnight, true);
  assert.equal(r.value.valid_until_time, "03:00:00");
});
for (const [field, value] of [["amount", -1], ["amount", 1.001], ["amount", "Infinity"], ["name", " "], ["valid_until_date", "2026-02-30"], ["valid_from_time", "25:00"], ["allowed_categories", [21]], ["valid_weekdays", [8]], ["auto_activate", "false"], ["duration_days", -1]]) test(`promociones rechazan ${field}=${JSON.stringify(value)}`, () => assert.equal(validatePromotion({
  ...base,
  [field]: value
}).valid, false));
test("validación de fechas rechaza calendario falso y periodos excesivos", () => {
  assert.throws(() => dateRange({
    startDate: "2026-02-30",
    endDate: "2026-03-01"
  }));
  assert.throws(() => dateRange({
    startDate: "2020-01-01",
    endDate: "2026-01-01"
  }));
});
test("una sesión antigua exige baseline, no adivina desde B1", () => assert.throws(() => telemetry.accountingForSession(db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(session)), /BASELINE/));
test("consulta fallida permanece disponible y no cambia las cuatro carteras", () => {
  telemetry.appendSessionEvent(session, "close_failed", {
    code: "SAS_TEST_ERROR",
    adminPassword: "NEVER_STORE"
  });
  const before = db.prepare("SELECT * FROM clients WHERE id=?").get(client);
  const dossier = sessions.sessionDossier(session);
  assert.equal(dossier.wallets.length, 4);
  assert.equal(dossier.session.wagered, null);
  assert.equal(dossier.wallets[0].wagered, null);
  assert.equal(dossier.cashoutAudit.length, 0);
  assert.equal(dossier.exceptionalReviews.length, 0);
  const events = sessions.sessionTimeline(session, {
    source: "session"
  });
  assert.equal(events.total, 1);
  assert.equal(events.rows[0].detail.code, "SAS_TEST_ERROR");
  assert.equal(events.rows[0].detail.adminPassword, undefined);
  assert.deepEqual(db.prepare("SELECT * FROM clients WHERE id=?").get(client), before);
});
test("snapshots verificables permiten métricas provisionales sin contabilizarlas", () => {
  telemetry.saveMachineTelemetry(machine, {
    online: true,
    sasAddress: 1,
    meters: {
      coinIn: 200,
      coinOut: 60,
      gamesPlayed: 4,
      updatedAt: now
    },
    accounting: {
      rawResponseHex: accountingFrame(1),
      updatedAt: now
    },
    aftStatus: {
      rawResponseHex: credit,
      updatedAt: now
    }
  });
  telemetry.captureSessionContext(db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(session));
  const result = sessions.sessionDossier(session);
  assert.equal(result.session.wagered, 1);
  assert.equal(result.session.won, .5);
  assert.equal(result.session.metricsStatus, "provisional");
  assert.equal(result.session.physicalCredit.amount, 3.25);
  assert.equal(result.wallets[0].wagered, null);
});
test("zona vacía capturada no cambia retroactivamente al mover la máquina", () => {
  db.prepare("UPDATE machines SET zone='VIP' WHERE id=?").run(machine);
  const rows = sessions.sessionList({
    zone: "Sin zona"
  }).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].zone, "Sin zona");
});
test("cronología se pagina sin truncar y admite corte de exportación", () => {
  for (let i = 0; i < 65; i++) telemetry.appendSessionEvent(session, "test", {
    code: String(i)
  });
  const first = sessions.sessionTimeline(session, {
    source: "session",
    pageSize: 25
  });
  const second = sessions.sessionTimeline(session, {
    source: "session",
    pageSize: 25,
    page: 2,
    asOf: first.asOf
  });
  assert.equal(first.total, 66);
  assert.equal(second.rows.length, 25);
  assert.equal(first.rows.some(a => second.rows.some(b => a.id === b.id)), false);
  assert.throws(() => sessions.sessionTimeline(session, {
    source: "DROP TABLE"
  }));
});
test("registros usan fecha operativa e incluyen días sin altas", () => {
  const query = { startDate: "2026-10-19", endDate: "2026-10-25" };
  const report = reports.registrationReport(query);
  const explicit = reports.registrationReport({ ...query, basis: "operating" });
  assert.equal(report.summary.total, 0);
  assert.equal(explicit.summary.total, 0);
  assert.equal(report.daily.length, 7);
  assert.equal(report.weekdays.every(day => day.occurrences === 1), true);
  assert.equal(report.summary.played, 0);
});
test("reportes por zona y cliente no duplican cargas por múltiples eventos", () => {
  const q = {
    startDate: "2026-10-15",
    endDate: "2026-10-22"
  };
  const zone = reports.zoneReport(q),
    clientReport = reports.clientMachineReport(q);
  assert.equal(zone.rows.find(r => r.zone === "Sin zona").loaded, 300);
  assert.equal(clientReport.rows[0].loaded, 300);
  assert.equal(clientReport.rows[0].balance_returned, 0);
  assert.equal(clientReport.rows[0].unsettled, 1);
  assert.equal(clientReport.rows[0].wagered, 0);
  assert.equal(reports.roomHealth().rows[0].name, "IGT test");
});
test("lectura de reportes no crea movimientos financieros", () => {
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions").get().n, 0);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(client).balance, 10);
});
test("cambio real de unidad impide liquidar con otra denominación", () => {
  telemetry.saveMachineTelemetry(machine, {
    online: true,
    sasAddress: 1,
    accounting: {
      rawResponseHex: accountingFrame(2),
      updatedAt: new Date().toISOString()
    }
  });
  assert.throws(() => telemetry.accountingForSession(db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(session)), /UNIT_CHANGED/);
});
test("automatización no duplica nada sin campañas y mantiene cursor", async () => {
  const result = await automation.runPromotionAutomationBatch(25);
  assert.equal(result.checked, 1);
  assert.equal(result.changed, 0);
  assert.equal(automation.promotionActivationReport().rows.length, 0);
});
test("planificador activa beneficios ya asignados y espera sesiones en máquina", async () => {
  const {
    default: campaigns
  } = await import("../src/promotions/promotions.repository.js");
  const freeClient = insert(db, "clients", {
    nombre: "LIBRE",
    celular: "TEST2",
    curp: "TEST2",
    nacimiento: "1990-01-01",
    genero: "M",
    registro: "2026-10-22",
    hora: "18:00:00",
    card_uid: "5678ABCD",
    ...stamp
  });
  const campaign = campaigns.create({
    name: "AUTO LAB",
    amount: 25,
    status: "active",
    valid_from_date: "2026-10-22",
    valid_until_date: "2026-10-22",
    valid_from_time: null,
    valid_until_time: null,
    valid_weekdays: null,
    allowed_categories: null,
    new_clients_only: 0,
    auto_assign: 1,
    auto_activate: 1,
    forfeit_winnings_on_expiration: 1,
    duration_days: 1
  });
  const { assignPromotion } = await import("../src/promotions/promotionAssignment.service.js");
  assignPromotion({clientId:client,promotionId:campaign.id,activateIfNone:false});
  assignPromotion({clientId:freeClient,promotionId:campaign.id,activateIfNone:false});
  await automation.runPromotionAutomationBatch(25);
  await automation.runPromotionAutomationBatch(25);
  await automation.runPromotionAutomationBatch(25);
  const waiting = db.prepare("SELECT * FROM client_promotions WHERE promotion_id=? AND client_id=?").get(campaign.id, client);
  const active = db.prepare("SELECT * FROM client_promotions WHERE promotion_id=? AND client_id=?").get(campaign.id, freeClient);
  assert.equal(waiting.status, "available");
  assert.equal(active.status, "active");
  assert.equal(db.prepare("SELECT promotion_balance FROM clients WHERE id=?").get(freeClient).promotion_balance, 25);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?").get(`PROMOTION-GRANT:${active.id}`).n, 1);
  assert.equal(automation.promotionActivationReport(client).rows[0].activation_code, "ACTIVE_MACHINE_SESSION");
});
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const root = `http://127.0.0.1:${server.address().port}`;
let cookie;
test("API requiere sesión para el expediente", async () => {
  assert.equal((await fetch(root + `/api/analytics/sessions/${session}`)).status, 401);
});
test("API funciona con cookie y rechaza paginación inválida sin SQL", async () => {
  const login = await fetch(root + "/api/auth/signin", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      username: "operations-test",
      password
    })
  });
  assert.equal(login.status, 200);
  cookie = login.headers.getSetCookie().at(-1).split(";")[0];
  const read = await fetch(root + `/api/analytics/sessions/${session}`, {
    headers: {
      cookie
    }
  });
  assert.equal(read.status, 200);
  assert.equal((await read.json()).data.session.id, session);
  assert.equal((await fetch(root + "/api/analytics/sessions?pageSize=999", {
    headers: {
      cookie
    }
  })).status, 400);
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close();
  fs.rmSync(temp, {
    recursive: true,
    force: true
  });
});
