import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert, frameFor, accountingFrame, configureSyntheticOperationsFixture } from "./helpers.mjs";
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
configureSyntheticOperationsFixture(db, admin);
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
  const live = reports.zoneReport({ inventoryOnly: "1" }).machineRows.find(row => row.machineId === machine);
  assert.equal(live.activeSessions, 1);
  assert.equal(live.activeSession.id, session);
  assert.equal(live.activeSession.clientId, client);
  assert.equal(live.activeSession.clientName, "CLIENTE");
  assert.equal(live.activeSession.loaded, 300);
  assert.equal(live.activeSession.wagered, 1);
  assert.equal(live.activeSession.won, .5);
  assert.equal(live.activeSession.games, 2);
  assert.equal(live.activeSession.metricsStatus, "provisional");
  assert.equal(live.creditObservedAmount, 3.25);
  assert.equal(Object.hasOwn(live.activeSession, "card_uid"), false);
  assert.equal(Object.hasOwn(live, "telemetry"), false);
});
test("el detalle por máquina conserva identidad de la sesión pero no atribuye lecturas antiguas, sin conexión o sin baseline", () => {
  const original = db.prepare("SELECT payload_json FROM machine_telemetry WHERE machine_id=?").get(machine).payload_json;
  const originalUnit = db.prepare("SELECT accounting_json FROM session_operating_context WHERE session_id=?").get(session).accounting_json;
  const originalGateway = db.prepare("SELECT connection_status FROM gateways WHERE id=?").get(gateway).connection_status;
  const select = () => reports.zoneReport({ inventoryOnly: "1" }).machineRows.find(row => row.machineId === machine);
  try {
    const older = JSON.parse(original);
    // Aunque la lectura siga siendo reciente, es anterior a la apertura.
    older.meters.updatedAt = new Date(Date.parse(now) - 1000).toISOString();
    db.prepare("UPDATE machine_telemetry SET payload_json=? WHERE machine_id=?").run(JSON.stringify(older), machine);
    let row = select();
    assert.equal(row.activeSession.metricsStatus, "unverified");
    assert.equal(row.activeSession.wagered, null);
    assert.equal(row.activeSession.games, null);
    assert.equal(row.activeSession.loaded, 300);
    db.prepare("UPDATE machine_telemetry SET payload_json=? WHERE machine_id=?").run(original, machine);
    db.prepare("UPDATE gateways SET connection_status='offline' WHERE id=?").run(gateway);
    row = select();
    assert.equal(row.activeSession.metricsStatus, "offline");
    assert.equal(row.activeSession.clientId, client);
    assert.equal(row.activeSession.wagered, null);
    assert.equal(row.activeSession.games, null);
    assert.equal(row.creditObservedAmount, null);
    db.prepare("UPDATE gateways SET connection_status=? WHERE id=?").run(originalGateway, gateway);
    db.prepare("UPDATE session_operating_context SET accounting_json=NULL WHERE session_id=?").run(session);
    row = select();
    assert.equal(row.activeSession.metricsStatus, "observed_unattributed");
    assert.equal(row.activeSession.wagered, null);
    assert.equal(row.activeSession.won, null);
    assert.equal(row.activeSession.games, 2);
  } finally {
    db.prepare("UPDATE machine_telemetry SET payload_json=? WHERE machine_id=?").run(original, machine);
    db.prepare("UPDATE session_operating_context SET accounting_json=? WHERE session_id=?").run(originalUnit, session);
    db.prepare("UPDATE gateways SET connection_status=? WHERE id=?").run(originalGateway, gateway);
  }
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
test("zonas separa inventario actual y actividad histórica, y los totales por cliente abarcan todo el filtro", () => {
  const fresh = new Date().toISOString();
  db.prepare("UPDATE gateways SET connection_status='online',last_seen_at=? WHERE id=?").run(fresh, gateway);
  db.prepare("UPDATE machines SET zone='Zona actual A',status='connected',sas_online=1,door_open=0 WHERE id=?").run(machine);
  const addMachine = (code, zone, status, online, door = null) => {
    const gatewayId = insert(db, "gateways", {
      device_id: `report-${code}`, name: code, connection_status: online ? "online" : "offline", last_seen_at: fresh, ...stamp,
    });
    const machineId = insert(db, "machines", {
      machine_code: code, name: code, zone, gateway_id: gatewayId, status, sas_online: Number(online), door_open: door, ...stamp,
    });
    return { machineId, gatewayId };
  };
  const available = addMachine("REPORT-B", "Zona actual B", "connected", true);
  const offline = addMachine("REPORT-C", "Zona actual B", "disconnected", false);
  const maintenance = addMachine("REPORT-D", "Zona actual B", "maintenance", false);
  const attention = addMachine("REPORT-E", "Zona actual B", "connected", true, 1);
  const closed = insert(db, "machine_sessions", {
    machine_id: available.machineId, client_id: client, business_date: "2026-10-20", status: "completed",
    denomination: 0.05, balance_used: 100, coin_in_amount: 70, coin_out_amount: 50, machine_win: 20,
    games_played_delta: 9, started_date: "2026-10-20", started_time: "18:00:00", ended_date: "2026-10-20", ended_time: "18:30:00", ...stamp, created_at: fresh,
  });
  insert(db, "session_operating_context", { session_id: closed, session_created_at: fresh, zone: "Zona histórica B", captured_at: fresh });
  insert(db, "machine_telemetry", {
    machine_id: available.machineId, payload_json: JSON.stringify({ credit: { verified: true, totalCents: 1234, updatedAt: fresh } }), received_at: fresh,
  });
  insert(db, "machine_telemetry", {
    machine_id: attention.machineId, payload_json: JSON.stringify({ doorOpen: true, doorObservedAt: fresh }), received_at: fresh,
  });
  const query = { startDate: "2026-10-15", endDate: "2026-10-22" };
  const zones = reports.zoneReport(query);
  assert.equal(zones.summary.history.clients, 1);
  assert.equal(zones.historyRows.reduce((total, row) => total + row.clients, 0), 2);
  assert.equal(zones.summary.history.games, 9);
  assert.equal(zones.summary.history.games_measured_sessions, 1);
  assert.equal(zones.summary.history.play_time_seconds, 1800);
  assert.ok(zones.historyRows.some(row => row.zone === "Zona histórica B"));
  assert.ok(zones.inventoryRows.some(row => row.zone === "Zona actual B"));
  assert.equal(zones.inventoryRows.some(row => row.zone === "Zona histórica B"), false);
  assert.equal(zones.summary.previous.sessions, 0);
  assert.equal(zones.summary.current.machines, 5);
  assert.equal(zones.summary.current.occupancyPercent, 20);
  assert.equal(zones.summary.current.operationalOccupied, 1);
  assert.equal(zones.summary.current.available, 1);
  assert.equal(zones.summary.current.offline, 1);
  assert.equal(zones.summary.current.outOfService, 1);
  assert.equal(zones.summary.current.attention, 1);
  const historicalZone = reports.zoneReport({ ...query, zone: "Zona histórica B" });
  assert.equal(historicalZone.summary.history.sessions, 1);
  assert.equal(historicalZone.summary.current.machines, 0);
  assert.equal(historicalZone.machineRows.length, 0);
  assert.equal(historicalZone.summary.current.occupancyPercent, null);
  const onlyInventory = reports.zoneReport({ inventoryOnly: "1" });
  assert.equal(onlyInventory.summary.history, null);
  assert.equal(onlyInventory.historyRows.length, 0);
  assert.equal(onlyInventory.summary.current.machines, 5);
  assert.equal(onlyInventory.machineRows.length, 5);
  const availableDetail = onlyInventory.machineRows.find(row => row.machineId === available.machineId);
  assert.equal(availableDetail.activeSession, null);
  assert.equal(availableDetail.activeSessions, 0);
  assert.equal(availableDetail.creditObservedAmount, 12.34);
  assert.equal(onlyInventory.machineRows.find(row => row.machineId === offline.machineId).connected, false);
  assert.equal(reports.zoneReport({ inventoryOnly: "1", zone: "Zona actual B" }).machineRows.length, 4);
  const first = reports.clientMachineReport({ ...query, pageSize: 1, sort: "games" });
  const second = reports.clientMachineReport({ ...query, pageSize: 1, page: 2, sort: "games" });
  assert.equal(first.rows.length, 1);
  assert.equal(second.rows.length, 1);
  assert.equal(first.total, 2);
  assert.deepEqual(first.summary, second.summary);
  assert.equal(second.summary.clients, 1);
  assert.equal(second.summary.games, 9);
  assert.deepEqual(first.ranking, second.ranking);
  assert.equal(first.rows[0].games, 9);
  assert.equal(second.rows[0].games, null);
  assert.equal(second.rows[0].play_time_seconds, null);
  assert.deepEqual(first.rows[0].zones, ["Zona histórica B"]);
  assert.equal(reports.clientMachineReport({ ...query, zone: "Zona histórica B", status: "completed" }).total, 1);
  let health = reports.roomHealth();
  const byMachine = id => health.rows.find(row => row.id === id);
  assert.equal(byMachine(available.machineId).operationalState, "available");
  assert.equal(byMachine(available.machineId).creditFresh, true);
  assert.equal(byMachine(offline.machineId).operationalState, "offline");
  assert.equal(byMachine(maintenance.machineId).operationalState, "out_of_service");
  assert.equal(byMachine(attention.machineId).operationalState, "attention");
  assert.ok(byMachine(machine).activeSessionSeconds >= 0);
  insert(db, "machine_fund_loads", {
    machine_session_id: session, machine_id: machine, gateway_id: gateway, client_id: client,
    requested_amount: 25, balance_amount: 25, status: "pending", requested_date: stamp.created_date, requested_time: stamp.created_time, ...stamp,
  });
  health = reports.roomHealth();
  assert.equal(byMachine(machine).pendingLoadAmount, 25);
  assert.equal(byMachine(machine).pendingLoadCount, 1);
  assert.equal(byMachine(machine).occupied, true);
  assert.equal(byMachine(machine).operationalState, "attention");
  assert.equal(health.summary.occupancyPercent, 20);
  assert.equal(health.summary.pendingLoadAmount, 25);
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close();
  fs.rmSync(temp, {
    recursive: true,
    force: true
  });
});
