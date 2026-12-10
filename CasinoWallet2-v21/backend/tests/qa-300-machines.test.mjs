import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { insert, accountingFrame, configureSyntheticOperationsFixture } from "./helpers.mjs";
import { sasCrc } from "../src/security/aftEvidence.js";
import { parseAftStatusCredit, parseMachineInformation } from "../src/security/sasTelemetry.js";

// Reproducible isolated workload. No device HTTP destination other than loopback,
// no real credentials or demo databases. Deposits use ordinary test routes
// only in the final combined workload, after proving heartbeat-only isolation.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cw-qa-300-"));
Object.assign(process.env, {
    CASINO_DB_PATH: path.join(temp, "test.sqlite"), CASINO_FINANCIAL_TEST: "1",
    CASINO_ALLOW_CREATE_DB: "1", NODE_ENV: "test", ALLOW_LEGACY_BEARER: "0",
    SALES_REQUIRE_IDEMPOTENCY: "1",
    JWT_SECRET: "qa-300-isolated-fixture-not-a-production-credential",
    GATEWAY_PROVISIONING_KEY: "qa-300-fixture-only-key-".repeat(3),
    GATEWAY_KEYS_JSON: "{}", GATEWAY_URLS_JSON: "{}",
});
delete process.env.CASINO_TEST_NOW;
const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { default: gateways } = await import("../src/gateway/gateway.service.js");
const { createGatewayCredentials, acceptGatewayDiagnostic } = await import("../src/gateway/gatewayProvisioning.service.js");
const { saveGatewayMachineConfiguration } = await import("../src/gateway/gatewayMachineConfiguration.service.js");
const { createClient } = await import("../src/controllers/register.controller.js");
const { requestHeaders, responseSignature } = await import("../src/security/signedTransport.js");
const reports = await import("../src/operations/reports.service.js");
const { scanRoomAlerts, roomAlertsReport } = await import("../src/operations/roomAlerts.service.js");
const { synchronizeAudit, withAuditSnapshot } = await import("../src/audit/auditStore.service.js");
const { withReportDatabase } = await import("../src/audit/auditReportContext.js");
const { installReportViews } = await import("../src/audit/auditReportProjection.js");
const { getCurrentDateTime } = await import("../src/utils/dateTime.js");

const size = 300;
const metrics = { simulator: "loopback HTTP", gateways: size, phases: {}, assertions: {}, limitations: [
    "Synthetic SAS frames, not real hardware or serial transport; 300 distinct signed gateway identities share one test process.",
    "300 logical heartbeat submissions per burst use up to 40 concurrent device connections plus 20 report requests and, for the combined phase, 30 deposit requests; the unconstrained 320-request loopback experiment exhausted the local socket backlog.",
    "Synthetic historical session and recovery read-model fixtures; original three heartbeat-only phases preserve wallets. Combined phase executes ordinary test deposits in the temporary database; no physical AFT, real money or settlement.",
    "Only loopback traffic; neither LAN/Wi-Fi packet loss nor physical peripherals tested.",
    "Latency reflects this host and concurrent test load, not a production SLA.",
] };
const iso = (time = Date.now()) => new Date(time).toISOString();
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString("sv-SE", { timeZone: "America/Mexico_City" });
const businessDate = day();
const stamp = (date) => ({ created_date: date, created_time: "12:00:00", updated_date: date, updated_time: "12:15:00" });
const period = { startDate: day(-7), endDate: businessDate };
const periodParams = new URLSearchParams(period).toString();
const checks = Object.fromEntries(["engine", "ftdi", "sas", "rfid", "display", "touch", "calibration", "history"].map(key => [key, true]));
const zones = [["Norte", 125], ["Centro", 80], ["Sur", 55], ["VIP", 30], ["Anexo", 10]];
const zoneInventory = zones.flatMap(([name,count]) => Array(count).fill(name));
// A deterministic permutation scatters each operational cohort across zones.
const zoneList = zoneInventory.map((_, index) => zoneInventory[(index * 137) % size]);
const devices = [];
const customers = [];
const activeRecoveries = [];
const now = Date.now();
const adminPassword = "qa-300-local-fixture-password";
const admin = insert(db, "users", { username: "qa300", password: bcrypt.hashSync(adminPassword, 4), role: "admin", ...stamp(businessDate) });
configureSyntheticOperationsFixture(db,admin);
const actor = { id: admin, username: "qa300", role: "admin" };
const instance = db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const root = `http://127.0.0.1:${server.address().port}`;
after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    db.close();
    assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith("cw-qa-300-"));
    fs.rmSync(temp, { recursive: true, force: true });
});

const rounded = value => Math.round(value * 100) / 100;
function distribution(values, elapsed) {
    const sorted = values.slice().sort((a,b) => a-b);
    const percentile = p => rounded(sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0);
    return { count: sorted.length, wallMs: rounded(elapsed), p50Ms: percentile(.50), p95Ms: percentile(.95), p99Ms: percentile(.99), maxMs: percentile(1) };
}
function timedSync(name, operation) {
    const started = performance.now();
    const value = operation();
    metrics.phases[name] = { wallMs: rounded(performance.now() - started) };
    return value;
}
async function timedAsync(name, operation) {
    const started = performance.now();
    const value = await operation();
    metrics.phases[name] = { wallMs: rounded(performance.now() - started) };
    return value;
}
function fixtureDay(date, status) {
    return insert(db, "business_days", { business_date: date, opening_time: "12:00:00", status, opened_by_user_id: admin, ...stamp(date), ...(status === "closed" ? { closing_time: "23:00:00", closed_by_user_id: admin } : {}) });
}
function registerCustomer(index) {
    const suffix = String(index + 1).padStart(3, "0");
    let status, body;
    createClient({ body: { nombre: `QA CLIENTE ${suffix}`, celular: `5550000${suffix}`, email: `qa300-${suffix}@example.com`, curp: `QA300-${suffix}`, card_uid: (0xCA000000 + index).toString(16).toUpperCase(), nacimiento: "1990-01-01", genero: index % 2 ? "F" : "M" } }, {
        status(value) { status = value; return this; }, json(value) { body = value; },
    });
    assert.equal(status, 201, body?.message);
    return body.data.client;
}
function provision(index) {
    const suffix = String(index + 1).padStart(3, "0");
    const ip = `10.42.${Math.floor(index / 250)}.${index % 250 + 1}`;
    const serial = `QA300-SERIAL-${suffix}`;
    const maker = ["IGT", "NOVOMATIC", "ARISTOCRAT"][index % 3];
    const created = createGatewayCredentials({ deviceId: `qa300-gw-${suffix}`, ip, apiUrl: "http://10.42.99.1:5000/gateway" }, admin);
    acceptGatewayDiagnostic(created.gatewayId, { deviceId: created.deviceId, ip, identity: { serialNumber: serial, manufacturer: maker, model: "Fixture" }, checks }, instance);
    const saved = saveGatewayMachineConfiguration(created.gatewayId, { serial_number: serial, zone: zoneList[index], manufacturer: maker, name: "" }, admin);
    assert.ok(saved.machine_id > 0);
    assert.equal(saved.provisioning.ready, true);
    gateways.updateGatewayAuthorization(created.gatewayId, { authorizationStatus: "authorized" }, admin);
    gateways.updateGatewayMachineStatus(created.gatewayId, { machineStatus: "connected" }, admin);
    return { index, id: created.gatewayId, deviceId: created.deviceId, ip, machineId: saved.machine_id, secret: created.variables.GATEWAY_SHARED_SECRET, version: created.variables.GATEWAY_VERSION };
}
function historicalSession(device, client, n) {
    const date = day(-1 - n);
    const amount = 40 + 5 * (device.index % 9) + 5 * n;
    const won = amount - 15;
    const createdAt = `${date}T12:00:00.000Z`;
    const id = insert(db, "machine_sessions", {
        machine_id: device.machineId, client_id: client.id, business_date: date,
        status: "completed", denomination: .1, started_date: date, started_time: "12:00:00",
        ended_date: date, ended_time: "12:15:00", created_at: createdAt, updated_at: `${date}T12:15:00.000Z`,
        balance_used: 100, coin_in_amount: amount, coin_out_amount: won, machine_win: 15,
        cashout_amount: 85, balance_coin_in_amount: amount, balance_winnings: won, balance_machine_win: 15,
        games_played_delta: 9 + n, ...stamp(date),
    });
    // Some machines have moved, some older records lack a saved zone.
    if (n !== 0 || device.index % 7) insert(db, "session_operating_context", {
        session_id: id, session_created_at: createdAt, zone: device.index % 11 === 0 ? "Zona historica" : zoneList[device.index], captured_at: createdAt,
    });
    return id;
}
function activeSession(device, client) {
    const createdAt = iso(now - (device.index % 10 + 1) * 60000);
    const id = insert(db, "machine_sessions", { machine_id: device.machineId, client_id: client.id, business_date: businessDate,
        status: "active", denomination: .1, started_date: createdAt.slice(0,10), started_time: createdAt.slice(11,19), created_at: createdAt, ...stamp(businessDate) });
    insert(db, "session_operating_context", { session_id: id, session_created_at: createdAt, zone: zoneList[device.index], captured_at: createdAt });
    if (device.index < 8) {
        const recoveryId = `qa300-review-${device.index}`;
        insert(db, "financial_recoveries", { id: recoveryId, session_id: id, session_created_at: createdAt, machine_id: device.machineId, client_id: client.id,
            status: "needs_review", requested_by: admin, reason: "Synthetic read-model fixture", created_at: createdAt, updated_at: createdAt });
        activeRecoveries.push(recoveryId);
    }
}
const zoneTotals = () => Object.fromEntries(reports.zoneReport({ inventoryOnly: true }).inventoryRows.map(row => [row.zone, row.machines]));
function walletState() {
    return { ledger: db.prepare("SELECT COUNT(*) AS n FROM wallet_transactions").get().n, balance: db.prepare("SELECT SUM(balance) AS balance, SUM(promotion_balance) AS promotion, SUM(courtesy_balance) AS courtesy, SUM(promotion_withdrawable_balance) AS withdrawable FROM clients").get() };
}
const zeroHex = "01742301000000FF1303F6460000000000000000000000000000000010000000000000000000F347";
function creditFrame(value) {
    const frame = Buffer.from(zeroHex, "hex");
    const digits = String(value).padStart(10, "0");
    for (let i = 0; i < 5; i++) frame[12 + i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
    frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), 38);
    return frame.toString("hex").toUpperCase();
}
const range = (i, start, end) => i >= start && i < end;
function heartbeat(device, mode) {
    const i = device.index;
    const at = iso();
    const stale = mode !== "recovered" && range(i, 180, 190);
    const evidenceAt = stale ? iso(Date.now() - 180000) : at;
    const altered = mode === "mixed";
    const doorOpen = altered && range(i, 90, 114);
    const blocked = altered && range(i, 114, 132);
    const offline = altered && range(i, 142, 157);
    const raw = creditFrame(altered && range(i, 132, 142) ? 2500 : 0);
    const credit = parseAftStatusCredit(raw, 1);
    assert.ok(credit);
    return { deviceId: device.deviceId, ip: device.ip, version: device.version, uptime: 3600,
        sas: { online: !offline, sasAddress: 1, doorOpen, gameInProgress: i < 90, lastSeenAt: at,
            accounting: { ...parseMachineInformation(accountingFrame(1), 1), updatedAt: at },
            denomination: { code: 3, value: .1, updatedAt: at },
            meters: { coinIn: 10000 + (i * 100) + (mode === "mixed" ? 50 : mode === "recovered" ? 80 : 0), coinOut: 5000 + i * 50, gamesPlayed: 1000 + i * 10, updatedAt: at },
            aftStatus: { rawResponseHex: raw, updatedAt: evidenceAt, credit: { ...credit, updatedAt: evidenceAt },
                success: true, transferToMachine: !blocked, transferFromMachine: !blocked, inHouseEnabled: !blocked,
                anyAftEnabled: !blocked, availableTransfers: blocked ? 0 : 2 },
        } };
}
async function signedHeartbeat(device, mode) {
    const started = performance.now();
    const route = "/gateway/heartbeat";
    const body = JSON.stringify(heartbeat(device, mode));
    const headers = requestHeaders(device.secret, device.deviceId, "POST", route, body);
    const response = await fetch(root + route, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(90000) });
    const raw = await response.text();
    // Compare booleans so a failed assertion never emits transport credentials.
    assert.ok(response.headers.get("x-gateway-response-signature") === responseSignature(device.secret, headers["X-Gateway-Nonce"], response.status, raw), `signature ${device.index}`);
    const parsed = JSON.parse(raw);
    assert.equal(response.status, 200, `heartbeat ${device.index}: ${parsed.message}`);
    assert.equal(parsed.data.gateway.deviceId, device.deviceId);
    assert.equal(parsed.data.machine.machineId, device.machineId);
    return performance.now() - started;
}
let cookie, csrf;
async function readHttp(route) {
    const started = performance.now();
    const response = await fetch(root + "/api/analytics/" + route, { headers: { cookie }, signal: AbortSignal.timeout(90000) });
    const body = await response.json();
    assert.equal(response.status, 200, body.message);
    assert.equal(body.ok, true);
    return { duration: performance.now() - started, data: body.data };
}
async function burst(name, mode, subset = devices, deposits = []) {
    const routes = ["health", `zones?${periodParams}`, `client-machines?${periodParams}&pageSize=25`, "room-alerts", `registrations?${periodParams}`];
    const started = performance.now();
    // Submit all logical device requests in one burst, limiting simultaneous
    // connections to avoid Windows loopback socket-backlog exhaustion. Record
    // the queue-inclusive latency separately from each actual HTTP exchange.
    const queued = [];
    let next = 0;
    const heartbeats = Array(subset.length);
    const workers = Array.from({ length: Math.min(subset.length, 40) }, async () => {
        while (next < subset.length) {
            const index = next++;
            heartbeats[index] = await signedHeartbeat(subset[index], mode);
            queued.push(performance.now() - started);
        }
    });
    const [, reads, sales] = await Promise.all([
        Promise.all(workers),
        Promise.all(Array.from({length: 20}, (_, index) => readHttp(routes[index % routes.length]))),
        Promise.all(deposits.map(sale=>submitDeposit(sale))),
    ]);
    const elapsed = performance.now() - started;
    assert.equal(heartbeats.length, subset.length);
    metrics.phases[name] = { concurrentHeartbeatLimit: 40, heartbeats: distribution(heartbeats, elapsed), queueInclusiveHeartbeats: distribution(queued, elapsed), reportReads: distribution(reads.map(read => read.duration), elapsed), allRequestsSucceeded: true };
    if (sales.length) metrics.phases[name].deposits = distribution(sales.map(sale => sale.duration), elapsed);
}
async function setupDepositFixtures() {
    const businessDayId = db.prepare("SELECT id FROM business_days WHERE business_date=? AND status='open'").get(businessDate).id;
    const operators = Array.from({ length: 6 }, (_, index) => {
        const username = `qa300-mixed-cashier-${index + 1}`;
        const id = insert(db, "users", { username, password: bcrypt.hashSync(adminPassword, 4), role: "user", cashier_type: "caja", ...stamp(businessDate) });
        const session = insert(db, "cashier_sessions", { business_day_id: businessDayId, user_id: id, opening_time: "00:00:00", status: "open", ...stamp(businessDate) });
        return { username, id, session };
    });
    await Promise.all(operators.map(async operator => {
        const response = await fetch(root+"/api/auth/signin", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({username:operator.username, password:adminPassword}) });
        assert.equal(response.status, 200);
        operator.cookie = response.headers.getSetCookie().find(value=>value.startsWith("cw_session=") && !value.startsWith("cw_session=;")).split(";")[0];
        operator.csrf = (await response.json()).csrfToken;
    }));
    const { date, time } = getCurrentDateTime();
    return customers.slice(200,230).map((client, index) => {
        const operator = operators[index % operators.length];
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM machine_sessions WHERE client_id=? AND status='active'").get(client.id).n, 0);
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM financial_recoveries WHERE client_id=? AND status<>'completed'").get(client.id).n, 0);
        const cents = 1000 + index*25;
        return { operator, cents, key: `qa300-mixed-sale-${String(index+1).padStart(4,"0")}`, body: {
            business_day_id: businessDayId, cashier_session_id: operator.session, user_id: operator.id,
            client_id: client.id, nombre: client.nombre, card_uid: client.card_uid,
            business_date: businessDate, client_register_date: client.registro, client_birth_date: client.nacimiento,
            client_gender: client.genero, usuario: operator.username, fecha_real: date, hora_real: time, efectivo:cents/100,
        } };
    });
}
async function submitDeposit(sale, replay = false) {
    const started = performance.now();
    const response = await fetch(root+"/api/sales", { method:"POST", headers:{cookie:sale.operator.cookie, "x-csrf-token":sale.operator.csrf, "Content-Type":"application/json", "idempotency-key":sale.key}, body:JSON.stringify(sale.body), signal:AbortSignal.timeout(90000) });
    const result = await response.json();
    assert.equal(response.status, replay ? 200 : 201, `deposit ${sale.body.client_id}: ${result.message ?? result.error ?? ""}`);
    assert.equal(Math.round(result.receipt.deposit.gross*100), sale.cents);
    if (replay) assert.equal(result.id, sale.id);
    else {
        sale.id = result.id;
        sale.credited = Math.round(result.receipt.deposit.credited*100);
    }
    return { duration:performance.now()-started };
}
function assertInventory(summary) {
    assert.equal(summary.machines, size);
    assert.equal(summary.occupied, 90);
    assert.equal(summary.occupancyPercent, 30);
    assert.equal(summary.available + summary.operationalOccupied + summary.offline + summary.outOfService + summary.attention, size);
}
const normalize = value => JSON.parse(JSON.stringify(value, (key,val) => ["generatedAt", "ageSeconds", "metersAgeMs", "activeSessionSeconds", "telemetryAgeSeconds", "creditAgeSeconds", "doorAgeSeconds", "durationSeconds"].includes(key) ? undefined : val));
const safeAlerts = rows => rows.map(({ id, machineId, zone, code, severity, status, resolvedAt }) => ({ id, machineId, zone, code, severity, status, resolvedAt }));
function reportSnapshot() {
    const health = reports.roomHealth();
    const alerts = roomAlertsReport();
    return normalize({ health: { summary: health.summary, rows: health.rows.map(({ id, zone, operationalState, connected, occupied, requiresAttention, persistentAlerts, reviews, creditFresh, aftFresh, doorFresh }) => ({ id, zone, operationalState, connected, occupied, requiresAttention, persistentAlerts, reviews, creditFresh, aftFresh, doorFresh })) },
        zones: reports.zoneReport(period), clients: reports.clientMachineReport({ ...period, pageSize: 25 }), registrations: reports.registrationReport(period),
        alerts: safeAlerts(alerts.alerts), history: safeAlerts(alerts.history) });
}
function snapshotB() {
    return withAuditSnapshot(audit => { installReportViews(audit); return withReportDatabase(audit, () => {
        assert.equal(roomAlertsReport().canAttend, false);
        return reportSnapshot();
    }); });
}

test("300 distinct provisioned gateways: signed HTTP load, health, reports, alert lifecycle and explicit B publication", { timeout: 240000 }, async () => {
    timedSync("registerCustomers", () => {
        // Registration dates are historical test fixture clocks, not production changes.
        for (let batch = 0; batch < 3; batch++) {
            const date = day(-2 + batch);
            const dayId = fixtureDay(date, "open");
            for (let i = batch * 100; i < (batch + 1) * 100; i++) customers.push(registerCustomer(i));
            if (batch < 2) db.prepare("UPDATE business_days SET status='closed',closing_time='23:00:00',closed_by_user_id=? WHERE id=?").run(admin, dayId);
        }
    });
    timedSync("provisionAndAuthorize", () => { for (let i = 0; i < size; i++) devices.push(provision(i)); });
    assert.equal(new Set(devices.map(d => d.machineId)).size, size);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM gateway_credentials").get().n, size);
    timedSync("historicalFixtures", () => db.transaction(() => {
        for (const device of devices) {
            for (let n = 0; n < 6; n++) historicalSession(device, customers[(device.index + n * 71) % size], n);
            if (device.index < 90) activeSession(device, customers[device.index]);
        }
    })());
    assert.deepEqual(zoneTotals(), Object.fromEntries(zones));
    const originalWallet = walletState();
    assert.deepEqual(originalWallet, { ledger: 0, balance: { balance: 0, promotion: 0, courtesy: 0, withdrawable: 0 } });
    const login = await fetch(root + "/api/auth/signin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: actor.username, password: adminPassword }) });
    assert.equal(login.status, 200);
    cookie = login.headers.getSetCookie().at(-1).split(";")[0];
    csrf = (await login.json()).csrfToken;

    await burst("healthyBurst", "healthy");
    const initial = reports.roomHealth();
    assertInventory(initial.summary);
    assert.equal(initial.summary.connected, size);
    assert.ok(initial.rows.filter(row => devices.slice(180,190).some(device => device.machineId === row.id)).every(row => !row.creditFresh && !row.aftFresh));

    for (const device of devices.slice(157,169)) gateways.updateGatewayMachineStatus(device.id, { machineStatus: device.index % 2 ? "disabled" : "maintenance" }, admin);
    await burst("mixedBurst", "mixed");
    // Model an elapsed heartbeat timeout without waiting wall-clock minutes or spoofing traffic.
    const aged = devices.slice(169,180);
    for (const device of aged) db.prepare("UPDATE gateways SET last_seen_at=? WHERE id=?").run(iso(Date.now()-600000), device.id);
    const timedOut = timedSync("timeoutMonitor", () => gateways.markTimedOutGatewaysOffline());
    assert.equal(timedOut.length, aged.length);
    const scan = timedSync("firstAlertScan", () => scanRoomAlerts());
    const observed = roomAlertsReport().alerts;
    const counts = Object.fromEntries([...new Set(observed.map(alert => alert.code))].sort().map(code => [code, observed.filter(alert => alert.code === code).length]));
    assert.equal(counts.SAS_DOOR_OPEN, 24);
    assert.equal(counts.AFT_UNAVAILABLE, 18);
    assert.equal(counts.CREDIT_WITHOUT_SESSION, 10);
    assert.equal(counts.MACHINE_DISCONNECTED, 26);
    assert.equal(counts.RECOVERY_REVIEW, activeRecoveries.length);
    assert.equal(scan.detected, observed.length);
    const scans = [];
    for (let n = 0; n < 5; n++) { const start = performance.now(); assert.equal(scanRoomAlerts().detected, 0); scans.push(performance.now() - start); }
    metrics.phases.repeatedAlertScans = distribution(scans, scans.reduce((a,b) => a+b, 0));
    const mixed = reports.roomHealth();
    assertInventory(mixed.summary);
    assert.equal(mixed.summary.offline, 26);
    assert.equal(mixed.summary.outOfService, 12);
    assert.ok(mixed.summary.attention >= 52);
    assert.equal(new Set(mixed.rows.map(row=>row.id)).size, size);
    metrics.assertions.alertCounts = counts;
    metrics.assertions.mixedHealth = mixed.summary;

    const zone = reports.zoneReport(period);
    const client = reports.clientMachineReport({ ...period, pageSize: 25 });
    const lastPage = reports.clientMachineReport({ ...period, pageSize:25, page: Math.ceil(client.total / 25) });
    assert.equal(zone.summary.history.sessions, 1890);
    assert.equal(zone.summary.history.completed, 1800);
    assert.equal(zone.summary.history.clients, size);
    assert.equal(zone.summary.history.net, 27000);
    assert.equal(zone.machineRows.length, size);
    assert.equal(new Set(zone.machineRows.map(row => row.machineId)).size, size);
    assert.equal(zone.machineRows.filter(row => row.activeSession).length, 90);
    assert.equal(new Set(zone.machineRows.filter(row => row.activeSession).map(row => row.activeSession.clientId)).size, 90);
    assert.ok(zone.machineRows.filter(row => row.activeSession).every(row => row.activeSession.wagered === null));
    assert.ok(zone.machineRows.filter(row => !row.connected).every(row => row.creditObservedAmount === null));
    assert.equal(reports.zoneReport({ inventoryOnly: true, zone: zoneList[0] }).machineRows.length, new Map(zones).get(zoneList[0]));
    assert.ok(zone.historyRows.some(row => row.zone === "Zona historica"));
    assert.ok(zone.historyRows.reduce((total,row) => total + row.clients, 0) > size);
    assert.equal(client.summary.sessions, zone.summary.history.sessions);
    assert.equal(client.summary.wagered, zone.summary.history.wagered);
    assert.deepEqual(lastPage.summary, client.summary);
    assert.deepEqual(lastPage.ranking, client.ranking);
    assert.ok(lastPage.rows.length <= 25);
    assert.deepEqual(zoneTotals(), Object.fromEntries(zones));
    assert.equal(reports.registrationReport(period).summary.total, size);
    assert.equal(db.prepare("SELECT COUNT(DISTINCT registro) AS n FROM clients").get().n, 3);
    metrics.assertions.historicalSessions = zone.summary.history.sessions;
    metrics.assertions.clientMachinePairs = client.total;
    metrics.assertions.registrationSummary = reports.registrationReport(period).summary;

    const attended = observed.filter(alert => alert.code === "SAS_DOOR_OPEN").slice(0,5);
    for (const alert of attended) {
        const response = await fetch(root+`/api/analytics/room-alerts/${alert.id}/attend`, { method:"POST", headers:{ cookie, "x-csrf-token": csrf, "Content-Type":"application/json" }, body: JSON.stringify({ note: "QA: revisar condición observada" }) });
        assert.equal(response.status,200);
        assert.equal((await response.json()).data.status, "attended");
    }
    assert.equal(roomAlertsReport().alerts.filter(alert=>alert.status === "attended").length, 5);
    await timedAsync("publishMixedB", () => synchronizeAudit(actor));
    const preRecovery = reportSnapshot();
    assert.deepEqual(snapshotB(), preRecovery);

    for (const device of devices.slice(157,169)) gateways.updateGatewayMachineStatus(device.id, { machineStatus: "connected" }, admin);
    await burst("recoveryBurst", "recovered");
    const recovered = timedSync("recoveryScan", () => scanRoomAlerts());
    assert.equal(recovered.resolved, 78);
    const afterAlerts = roomAlertsReport();
    assert.equal(afterAlerts.alerts.filter(alert=>alert.code === "RECOVERY_REVIEW").length, activeRecoveries.length);
    assert.equal(afterAlerts.alerts.length, activeRecoveries.length);
    assert.ok(attended.every(previous=>afterAlerts.history.some(alert=>alert.id === previous.id && alert.status === "resolved")));
    const final = reports.roomHealth();
    assertInventory(final.summary);
    assert.equal(final.summary.connected, size);
    assert.equal(final.summary.outOfService, 0);
    assert.equal(final.summary.offline, 0);
    assert.equal(final.summary.creditVerified, size);
    assert.equal(final.summary.credit, 0);
    assert.equal(snapshotB().health.summary.offline, preRecovery.health.summary.offline, "B must not mutate before a new publication");
    const finalA = reportSnapshot();
    await timedAsync("publishRecoveredB", () => synchronizeAudit(actor));
    assert.deepEqual(snapshotB(), finalA);
    assert.deepEqual(walletState(), originalWallet);
    metrics.assertions.finalHealth = final.summary;
    metrics.assertions.alertsResolved = recovered.resolved;
    metrics.assertions.financialRecoveriesStillPending = activeRecoveries.length;
    metrics.assertions.walletUnchanged = true;
    metrics.assertions.walletUnchangedBeforeCombinedLoad = true;
    metrics.assertions.auditParity = true;
    // Only now run a separate workload that intentionally writes the wallet,
    // concurrently with the same machine traffic and report reads in one DB.
    const deposits = await setupDepositFixtures();
    await burst("combinedCashAndGatewayBurst", "recovered", devices, deposits);
    const expectedGross = deposits.reduce((sum,sale)=>sum+sale.cents, 0);
    const expectedCredit = deposits.reduce((sum,sale)=>sum+sale.credited, 0);
    const count = (database, query) => database.prepare(query).pluck().get();
    const moneyTotals = (database, prefix = "") => ({
        sales:count(database, `SELECT COUNT(*) FROM ${prefix}sales`),
        gross:count(database, `SELECT SUM(gross_cents) FROM ${prefix}sale_deposit_breakdown`),
        credited:count(database, `SELECT SUM(credited_cents) FROM ${prefix}sale_deposit_breakdown`),
        depositLedger:count(database, `SELECT SUM(CAST(ROUND(amount*100) AS INTEGER)) FROM ${prefix}wallet_transactions WHERE transaction_type='deposit' AND status='completed'`),
    });
    const expected = { sales:30, gross:expectedGross, credited:expectedCredit, depositLedger:expectedCredit };
    assert.deepEqual(moneyTotals(db), expected);
    const repeatsStarted = performance.now();
    const repeats = await Promise.all(deposits.map(sale=>submitDeposit(sale, true)));
    metrics.phases.depositIdempotentReplays = distribution(repeats.map(repeat=>repeat.duration), performance.now()-repeatsStarted);
    assert.deepEqual(moneyTotals(db), expected);
    for (const sale of deposits) {
        const wallet = db.prepare("SELECT balance,promotion_balance,courtesy_balance,promotion_withdrawable_balance FROM clients WHERE id=?").get(sale.body.client_id);
        assert.equal(Math.round(Object.values(wallet).reduce((sum,value)=>sum+value,0)*100), sale.credited);
    }
    assert.equal(reports.registrationReport(period).summary.deposited, 30);
    assertInventory(reports.roomHealth().summary);
    assert.equal(reports.roomHealth().summary.connected, size);
    assert.equal(scanRoomAlerts().detected, 0);
    const combinedA = reportSnapshot();
    await timedAsync("publishCombinedB", () => synchronizeAudit(actor));
    assert.deepEqual(snapshotB(), combinedA);
    withAuditSnapshot(audit => {
        installReportViews(audit);
        // B's explicit report projection contains sale receipts and breakdowns,
        // not the individual client deposit ledger. Reconcile the published
        // sales exactly; verify private operational ledger is not copied.
        assert.deepEqual(moneyTotals(audit, "audit_report_"), { ...expected, depositLedger:null });
        assert.equal(count(audit, "SELECT COUNT(*) FROM audit_report_wallet_transactions WHERE transaction_type='deposit'"), 0);
    });
    assert.equal(db.pragma("integrity_check", {simple:true}), "ok");
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    metrics.assertions.combinedLoad = { deposits:deposits.length, idempotentReplays:repeats.length, cashiers:6, grossCents:expectedGross, creditedCents:expectedCredit, ledgerReconciledInA:true, auditSaleAndBreakdownParity:true, privateDepositLedgerNotProjected:true, integrityCheck:"ok" };
    metrics.assertions.totalSignedHeartbeats = size*4;
    metrics.assertions.totalConcurrentReports = 80;
    if (process.env.QA_300_WRITE_RESULT === "1") {
        const destination = fileURLToPath(new URL("../../qa-results/qa-300-sim-result.json", import.meta.url));
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.writeFileSync(destination, JSON.stringify(metrics, null, 2) + "\n");
    }
    console.log("QA300_RESULT", JSON.stringify(metrics));
});
