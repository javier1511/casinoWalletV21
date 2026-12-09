import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-deposit-wagering-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
const { default: db } = await import("../src/database/db.js");
const { getBalanceWageringProgress, getSaleWageringDeposit, setBalanceWageringRule, saveBalanceWageringDeposit } = await import("../src/services/balanceWagering.service.js");

const date = "2026-11-26";
const stamp = { created_date: date, created_time: "09:00:00", updated_date: date, updated_time: "09:00:00" };
const time = (clock) => `${date}T${clock}:00Z`;
const actor = insert(db, "users", { username: "wager-fixture", password: "fixture", role: "superadmin", ...stamp });
const cashier = insert(db, "users", { username: "cashier-fixture", password: "fixture", role: "user", ...stamp });
const day = insert(db, "business_days", { business_date: date, opening_time: "09:00:00", status: "open", opened_by_user_id: cashier, ...stamp });
const cashierSession = insert(db, "cashier_sessions", { business_day_id: day, user_id: cashier, opening_time: "09:00:00", status: "open", ...stamp });
const gateway = insert(db, "gateways", { device_id: "wager-fixture", name: "Fixture", ...stamp });
const machine = insert(db, "machines", { gateway_id: gateway, machine_code: "wager-fixture", denomination: 0.05, ...stamp });
let nextClient = 1;
function customer() {
    const n = nextClient++;
    const card = n.toString(16).padStart(8, "0");
    return insert(db, "clients", { nombre: `Cliente ${n}`, primer_apellido: "Fixture", celular: `000${n}`,
        curp: `fixture-${n}`, nacimiento: "1990-01-01", genero: "M", registro: date,
        hora: "09:00:00", card_uid: card, balance: 0, ...stamp });
}

function rule(multiplier, enabled = true, clock = "09:00") {
    process.env.CASINO_TEST_NOW = time(clock);
    return setBalanceWageringRule({ enabled, multiplier, userId: actor });
}

function sale(clientId, clock, amounts = {}) {
    const client = db.prepare("SELECT * FROM clients WHERE id=?").get(clientId);
    return insert(db, "sales", { business_day_id: day, cashier_session_id: cashierSession,
        user_id: cashier, client_id: clientId, nombre: client.nombre, card_uid: client.card_uid,
        business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M",
        usuario: "cashier-fixture", fecha_real: date, hora_real: `${clock}:00`, ...stamp,
        created_at: time(clock), updated_at: time(clock), ...amounts });
}

function deposit(clientId, clock, grossCents, { reset = false, legacy = false, assignedRule = null } = {}) {
    const saleId = sale(clientId, clock, { efectivo: grossCents / 100 });
    const base = Math.round(grossCents * 0.75);
    const reserve = Math.round(base * 0.1);
    const credited = grossCents - reserve;
    insert(db, "sale_deposit_breakdown", { sale_id: saleId, gross_cents: grossCents,
        base_cents: base, reserve_cents: reserve, custody_cents: base - reserve, credited_cents: credited });
    if (legacy) {
        insert(db, "sale_balance_wagering", { sale_id: saleId, rule_id: assignedRule, required_cents: credited, reset_cycle: Number(reset) });
    } else {
        saveBalanceWageringDeposit(saleId, grossCents, reset);
    }
    return saleId;
}

function start(clientId, clock) {
    return insert(db, "machine_sessions", { machine_id: machine, client_id: clientId, business_date: date,
        started_date: date, started_time: `${clock}:00`, denomination: 0.05, status: "active",
        ...stamp, created_at: time(clock), updated_at: time(clock) });
}

function complete(sessionId, { wagered, final = 100, used = 100, cashout = 0, transaction = `fixture-${sessionId}`, kind = "normal", reconciliation = "none", closedClock }) {
    db.prepare(`UPDATE machine_sessions SET status='completed', balance_coin_in_amount=?, final_balance=?, balance_used=?,
        cashout_amount=?, cashout_transaction_id=?, resolution_kind=?, reconciliation_status=? WHERE id=?`)
        .run(wagered, final, used, cashout, transaction, kind, reconciliation, sessionId);
    if (closedClock) db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE event_name='machine_session_completed' AND subject_id=?")
        .run(time(closedClock), sessionId);
}

function payout(clientId, clock, full) {
    const saleId = sale(clientId, clock, { pago: 100, pago_balance: 100 });
    insert(db, "sale_withdrawal_breakdown", { sale_id: saleId, full_withdrawal: Number(full), gross_cents: 10000,
        refund_cents: full ? 10000 : 0, prize_cents: full ? 0 : 10000,
        federal_cents: full ? 0 : 100, state_cents: full ? 0 : 600, unclassified_cents: 0 });
    return saleId;
}

const details = (clientId) => getBalanceWageringProgress(clientId).deposits;
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

test("FIFO por depósito, sin jugar antes del abono ni transferir sobrantes a un depósito posterior", () => {
    rule(1);
    const client = customer();
    const first = deposit(client, "10:00", 10000);
    const second = deposit(client, "10:01", 20000);
    const session = start(client, "10:02");
    const during = deposit(client, "10:03", 5000);
    assert.equal(getBalanceWageringProgress(client).pendingCents, 35000);
    complete(session, { wagered: 150, final: 20 });
    const progress = getBalanceWageringProgress(client);
    assert.equal(progress.pendingCents, 20000);
    assert.deepEqual(progress.deposits.map(row => [row.saleId, row.requiredCents, row.wageredCents, row.pendingCents, row.status]), [
        [first, 10000, 10000, 0, "completed"], [second, 20000, 5000, 15000, "pending"], [during, 5000, 0, 5000, "pending"],
    ]);
    assert.equal(progress.deposits[0].originalCents, 10000);
    assert.equal(progress.deposits[0].creditedCents, 9250);
    assert.equal(progress.deposits[0].basis, "gross");
    assert.deepEqual(getBalanceWageringProgress(client), progress);
    complete(start(client, "10:04"), { wagered: 250, final: 60 });
    assert.equal(getBalanceWageringProgress(client).pendingCents, 0);
    const later = deposit(client, "10:05", 10000);
    assert.equal(details(client).find(row => row.saleId === later).pendingCents, 10000);
});

test("pérdida total conciliada termina la obligación de ese depósito y deja intacto el nuevo", () => {
    rule(3);
    const client = customer();
    const lost = deposit(client, "11:00", 10000);
    const session = start(client, "11:01");
    assert.equal(getBalanceWageringProgress(client).pendingCents, 30000);
    complete(session, { wagered: 92.5, used: 92.5, final: 0, cashout: 0 });
    const ended = details(client)[0];
    assert.deepEqual([ended.saleId, ended.wageredCents, ended.pendingCents, ended.status, ended.reason, ended.terminalSessionId],
        [lost, 9250, 0, "expired", "balance_lost", session]);
    const newSale = deposit(client, "11:02", 10000, { reset: true });
    assert.deepEqual(details(client).map(row => [row.saleId, row.reason, row.pendingCents]), [[lost, "balance_lost", 0], [newSale, null, 30000]]);
    assert.equal(getBalanceWageringProgress(client).pendingCents, 30000);
});

test("un retiro parcial de premio no cierra el depósito; el retiro total sí", () => {
    rule(1);
    const client = customer();
    const first = deposit(client, "12:00", 10000);
    complete(start(client, "12:01"), { wagered: 40, final: 160 });
    payout(client, "12:02", false);
    assert.equal(details(client)[0].pendingCents, 6000);
    complete(start(client, "12:03"), { wagered: 60, final: 100 });
    assert.equal(details(client)[0].status, "completed");
    const terminal = payout(client, "12:04", true);
    assert.deepEqual([details(client)[0].saleId, details(client)[0].reason, details(client)[0].terminalSaleId],
        [first, "full_withdrawal", terminal]);
    const next = deposit(client, "12:05", 20000, { reset: true });
    assert.equal(details(client).find(row => row.saleId === next).pendingCents, 20000);
});

test("revisión de regla conserva el multiplicador original, desactivarla archiva su obligación", () => {
    const client = customer();
    rule(1);
    const first = deposit(client, "13:00", 10000);
    complete(start(client, "13:01"), { wagered: 30, final: 70 });
    rule(2, true, "13:02");
    const next = deposit(client, "13:03", 10000);
    assert.deepEqual(details(client).map(row => [row.saleId, row.multiplier, row.requiredCents, row.wageredCents]), [
        [first, 1, 10000, 3000], [next, 2, 20000, 0],
    ]);
    const disabled = rule(2, false, "13:04");
    const inactive = getBalanceWageringProgress(client);
    assert.equal(inactive.enabled, false);
    assert.equal(inactive.pendingCents, 0);
    assert.deepEqual(inactive.deposits.map(row => [row.reason, row.terminalRuleId, row.wageredCents]), [
        ["rule_disabled", disabled.id, 3000], ["rule_disabled", disabled.id, 0],
    ]);
    rule(0.5, true, "13:05");
    const fresh = deposit(client, "13:06", 20000);
    assert.equal(details(client).find(row => row.saleId === fresh).requiredCents, 10000);
    assert.equal(getBalanceWageringProgress(client).pendingCents, 10000);
});

test("sin cierre conciliado no se acredita Coin In ni se presume pérdida; el juego anterior no reduce el depósito", () => {
    rule(1);
    const client = customer();
    complete(start(client, "14:00"), { wagered: 999, final: 100 });
    const first = deposit(client, "14:01", 10000);
    const incident = start(client, "14:02");
    complete(incident, { wagered: 500, final: 0, transaction: null, reconciliation: "incident" });
    complete(start(client, "14:03"), { wagered: 500, final: 0, kind: "administrative_return", reconciliation: "resolved_retained" });
    const unresolved = details(client)[0];
    assert.deepEqual([unresolved.saleId, unresolved.wageredCents, unresolved.pendingCents], [first, 0, 10000]);
    // Históricamente se admite el Coin In de un cierre de SAS, pero sin un
    // importe de cashout conocido no puede cancelar anticipadamente la obligación.
    complete(start(client, "14:04"), { wagered: 10, final: 0, cashout: null });
    assert.equal(details(client)[0].pendingCents, 9000);
    const cancelled = deposit(client, "14:05", 5000);
    db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(cancelled);
    assert.equal(details(client).find(row => row.saleId === cancelled).reason, "deposit_cancelled");
    assert.equal(getBalanceWageringProgress(client).pendingCents, 9000);
});

test("las obligaciones históricas conservan sus centavos y los comprobantes A/B identifican la base", async () => {
    const assigned = rule(1);
    const client = customer();
    const previous = deposit(client, "15:00", 10000, { legacy: true, assignedRule: assigned.id });
    const fresh = deposit(client, "15:01", 10000);
    assert.deepEqual(details(client).map(row => [row.saleId, row.originalCents, row.basis, row.requiredCents]), [
        [previous, 10000, "legacy", 9250], [fresh, 10000, "gross", 10000],
    ]);
    assert.deepEqual(getSaleWageringDeposit(previous), { multiplier: 1, required: 92.5, base: 92.5, baseKind: "credited" });
    assert.deepEqual(getSaleWageringDeposit(fresh), { multiplier: 1, required: 100, base: 100, baseKind: "gross" });
    const snapshot = { saleId: previous, folio: "CW-LEGACY-WAGER", customer: "Prueba", businessDate: date,
        amounts: { efectivo: 100 }, wagering: { multiplier: 1, required: 92.5 } };
    insert(db, "digital_receipts", { sale_id: previous, folio: snapshot.folio, snapshot_json: JSON.stringify(snapshot), created_at: time("15:00") });
    const { visibleReceipt } = await import("../src/services/digitalReceipts.service.js");
    assert.deepEqual(visibleReceipt({ id: cashier, role: "user" }, previous).wagering, getSaleWageringDeposit(previous));
    const { extractAuditProjection } = await import("../src/audit/auditProjection.js");
    const projected = extractAuditProjection(db).records.filter(row => row.record_type === "digital_receipts" &&
        [previous, fresh].includes(Number(row.record_id)));
    assert.equal(projected.length, 2);
    for (const row of projected) assert.deepEqual(JSON.parse(row.payload_json).wagering, getSaleWageringDeposit(Number(row.record_id)));
    assert.equal(db.prepare("SELECT snapshot_json FROM digital_receipts WHERE sale_id=?").pluck().get(previous), JSON.stringify(snapshot));
});

test("cancelar un depósito después de jugar no reasigna su Coin In ya contabilizado", () => {
    rule(1);
    const client = customer();
    const first = deposit(client, "16:00", 10000);
    const second = deposit(client, "16:01", 10000);
    complete(start(client, "16:02"), { wagered: 50, final: 200, closedClock: "16:03" });
    db.prepare("UPDATE sales SET status='cancelled', cancelled_by_user_id=?, cancelled_date=?, cancelled_time=?, updated_at=? WHERE id=?")
        .run(cashier, date, "16:04:00", time("16:04"), first);
    assert.deepEqual(details(client).map(row => [row.saleId, row.reason, row.wageredCents, row.pendingCents]), [
        [first, "deposit_cancelled", 5000, 0], [second, null, 0, 10000],
    ]);
    complete(start(client, "16:05"), { wagered: 100, final: 50, closedClock: "16:06" });
    assert.equal(details(client)[1].status, "completed");
});

test("el folio de cierre por pérdida incluye los depósitos nuevos en sesión pero nunca un abono posterior", () => {
    rule(3);
    const client = customer();
    const first = deposit(client, "17:00", 10000);
    const session = start(client, "17:01");
    const during = deposit(client, "17:02", 10000);
    complete(session, { wagered: 185, final: 0, used: 185, cashout: 0 });
    const afterClose = deposit(client, "17:03", 5000);
    assert.deepEqual(details(client).map(row => [row.saleId, row.reason, row.wageredCents, row.pendingCents]), [
        [first, "balance_lost", 18500, 0], [during, "balance_lost", 0, 0], [afterClose, null, 0, 15000],
    ]);
});

test("desactivar la regla durante una sesión conserva el historial y reactivarla no hereda esa apuesta", () => {
    rule(2);
    const client = customer();
    const first = deposit(client, "18:00", 10000);
    const session = start(client, "18:01");
    rule(2, false, "18:02");
    complete(session, { wagered: 1000, final: 400 });
    assert.deepEqual([details(client)[0].reason, details(client)[0].wageredCents], ["rule_disabled", 0]);
    rule(1, true, "18:03");
    const fresh = deposit(client, "18:04", 10000);
    assert.deepEqual(details(client).map(row => [row.saleId, row.pendingCents]), [[first, 0], [fresh, 10000]]);
});
