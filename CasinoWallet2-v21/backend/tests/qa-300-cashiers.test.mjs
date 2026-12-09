/* Jornada monetaria sintética: usa las rutas normales y una pareja SQLite
   temporal. No usa cuentas, tarjetas, dinero ni equipos de la instalación. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import bcrypt from "bcryptjs";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-qa-cash-300-"));
process.env.CASINO_DB_PATH = path.join(directory, "qa.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = new Date(Date.now() + 60000).toISOString();
process.env.SALES_REQUIRE_IDEMPOTENCY = "1";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.NODE_ENV = "test";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "nonexistent.env");

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { getCurrentDateTime } = await import("../src/utils/dateTime.js");
const { default: ruleRepository } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { saveCampaign } = await import("../src/loyalty/campaigns.service.js");
const loyalty = await import("../src/loyalty/loyalty.service.js");
const { synchronizeAudit, withAuditSnapshot } = await import("../src/audit/auditStore.service.js");
const { installReportViews } = await import("../src/audit/auditReportProjection.js");

const { date, time } = getCurrentDateTime();
const stamp = { created_date: date, created_time: time, updated_date: date, updated_time: time };
const pass = "Fixture-300-cajas-no-real!";
const hash = bcrypt.hashSync(pass, 4);
const admin = insert(db, "users", { username: "qa-300-admin", password: hash, role: "admin", ...stamp });
configureSyntheticOperationsFixture(db,admin);
const day = insert(db, "business_days", { business_date: date, opening_time: "00:00:00", status: "open", opened_by_user_id: admin, ...stamp });
const operators = Array.from({ length: 6 }, (_, index) => {
    const username = `qa-300-caja-${index + 1}`;
    const id = insert(db, "users", { username, password: hash, role: "user", cashier_type: "caja", ...stamp });
    const session = insert(db, "cashier_sessions", { business_day_id: day, user_id: id, opening_time: "00:00:00", status: "open", ...stamp });
    return { username, id, session };
});

const preference = loyalty.getLoyaltySettings();
loyalty.saveLoyaltySettings({ ...preference, rules: preference.rules.map(rule => ({ ...rule, enabled: rule.source === "deposit", amount_cents: 10000, points: 1 })) }, admin);
const campaignBase = { objective: "Carga sintética de 300 clientes", starts_on: date, ends_on: date, starts_time: "00:00:00", ends_time: "23:59:59", budget_cents: null, status: "active", segments: [], promotions: [] };
const promotion = insert(db, "promotions", { name: "QA 300 promoción", amount: 10, status: "draft", valid_from_date: "9999-12-31", valid_until_date: "9999-12-31", auto_activate: 0, ...stamp });
const discountRule = ruleRepository.create(validateRuleInput({ name: "QA promoción 300", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [] }, { allowLegacyPromotion: false }));
const raffleRule = ruleRepository.create(validateRuleInput({ name: "QA folios 300", rule_type: "category", event: "deposit_created", analysis_scope: "campaign", recurrence: "per_threshold", threshold_parameter: "total_deposits", threshold_amount: 100, conditions: [{ parameter: "total_deposits", operator: ">=", value: 100 }], actions: [] }, { allowLegacyPromotion: false }));
saveCampaign({ ...campaignBase, name: "QA 300 promoción", promotions: [promotion], rules: [discountRule.id], promotion_delivery_mode: "rule_automatic", promotion_auto_activate: 0, promotion_forfeit_winnings: 1 }, admin);
function laterDate(offset) {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + offset);
    return value.toISOString().slice(0, 10);
}
const raffle = saveCampaign({ ...campaignBase, name: "QA 300 sorteo", rules: [raffleRule.id], raffle: { rule_id: raffleRule.id, claim_until: `${laterDate(2)}T23:00:00-06:00`, draws: [{ at: `${laterDate(1)}T12:00:00-06:00`, prizeCents: 500000 }], terms: "Prueba, no es un sorteo real", eligibility_text: "Clientes ficticios de laboratorio" } }, admin);

const amountChoices = [9999, 10000, 25000, 50000, 100000];
const clients = db.transaction(() => Array.from({ length: 300 }, (_, i) => {
    const card = (i + 1).toString(16).toUpperCase().padStart(8, "0");
    const clientId = insert(db, "clients", { nombre: "CLIENTE QA", primer_apellido: "PRUEBA", celular: `QA300-${i}`, curp: `QA300-${i}`, nacimiento: "1990-01-01", genero: "M", registro: date, hora: time, card_uid: card, ...stamp });
    const cents = amountChoices[i % amountChoices.length];
    const operator = operators[i % operators.length];
    const amounts = i % 5 === 0 ? { efectivo: cents / 100 } : i % 5 === 1 ? { tarjeta: cents / 100 } : i % 5 === 2 ? { dolares: cents / 100 } : i % 5 === 3 ? { efectivo: 166.67, tarjeta: 166.66, dolares: 166.67 } : { efectivo: cents / 100 };
    const body = { business_day_id: day, cashier_session_id: operator.session, user_id: operator.id, client_id: clientId, nombre: "CLIENTE QA", card_uid: card, business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M", usuario: operator.username, fecha_real: date, hora_real: time, ...amounts };
    return { clientId, cents, operator, body, key: `qa300-deposit-${String(i + 1).padStart(5, "0")}` };
}))();

const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}/api`;
after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
    // directory proviene exclusivamente de mkdtemp y nunca de la demo.
    fs.rmSync(directory, { recursive: true, force: true });
});

async function request(route, { method = "GET", body, operator, key } = {}) {
    const at = performance.now();
    const response = await fetch(origin + route, {
        method,
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(operator?.cookie ? { cookie: operator.cookie, "x-csrf-token": operator.csrf } : {}), ...(key ? { "idempotency-key": key } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json(), headers: response.headers, ms: performance.now() - at };
}
function p95(times) { const sorted = [...times].sort((a, b) => a - b); return Number(sorted[Math.ceil(sorted.length * .95) - 1].toFixed(2)); }
async function login(operator) {
    const result = await request("/auth/signin", { method: "POST", body: { username: operator.username, password: pass } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    operator.cookie = result.headers.getSetCookie().find(cookie => cookie.startsWith("cw_session=") && !cookie.startsWith("cw_session=;")).split(";")[0];
    operator.csrf = result.data.csrfToken;
}
const submit = (client) => request("/sales", { method: "POST", body: client.body, operator: client.operator, key: client.key });
const count = (query, ...args) => db.prepare(query).pluck().get(...args);

test("300 clientes, seis cajas: recargas mixtas, promociones, folios, reintento, anulación, devoluciones y proyección B", async () => {
    await Promise.all(operators.map(login));
    const measurements = [];
    const started = performance.now();
    // Ráfagas de 30 peticiones simultáneas a seis cajas en HTTP real con sesión.
    for (let offset = 0; offset < clients.length; offset += 30) {
        const batch = clients.slice(offset, offset + 30);
        const results = await Promise.all(batch.map(submit));
        results.forEach((result, index) => {
            const client = batch[index];
            assert.equal(result.status, 201, `cliente ${client.clientId}: ${JSON.stringify(result.data)}`);
            client.saleId = result.data.id;
            client.credited = Math.round(result.data.receipt.deposit.credited * 100);
            assert.equal(Math.round(result.data.receipt.deposit.gross * 100), client.cents);
            measurements.push(result.ms);
        });
    }
    const elapsed = performance.now() - started;
    const expectedGross = clients.reduce((sum, client) => sum + client.cents, 0);
    const expectedCredits = clients.reduce((sum, client) => sum + client.credited, 0);
    const expectedFolios = clients.reduce((sum, client) => sum + Math.floor(client.cents / 10000), 0);
    assert.equal(count("SELECT COUNT(*) FROM sales"), 300);
    assert.equal(count("SELECT SUM(gross_cents) FROM sale_deposit_breakdown"), expectedGross);
    assert.equal(count("SELECT SUM(credited_cents) FROM sale_deposit_breakdown"), expectedCredits);
    assert.equal(count("SELECT SUM(CAST(ROUND(balance*100) AS INTEGER)) FROM clients"), expectedCredits);
    assert.equal(count("SELECT COUNT(*) FROM client_promotions WHERE promotion_id=?", promotion), 240);
    assert.equal(count("SELECT COUNT(*) FROM campaign_raffle_folios f JOIN campaign_raffle_tickets t ON t.id=f.ticket_id WHERE t.campaign_id=? AND f.voided_at IS NULL", raffle), expectedFolios);
    assert.equal(count("SELECT SUM(amount_cents) FROM loyalty_movements WHERE source='deposit'"), expectedGross);

    const duplicateResults = await Promise.all(clients.slice(0, 30).map(submit));
    duplicateResults.forEach((result, index) => { assert.equal(result.status, 200, JSON.stringify(result.data)); assert.equal(result.data.id, clients[index].saleId); });
    assert.equal(count("SELECT COUNT(*) FROM sales"), 300);
    assert.equal(count("SELECT COUNT(*) FROM campaign_raffle_folios"), expectedFolios);
    assert.equal(count("SELECT COUNT(*) FROM loyalty_movements WHERE source='deposit'"), 300);
    const below = clients.filter(client => client.cents === 9999);
    // Sin bono ni folio asignado: las anulaciones conservan su venta histórica.
    for (const operator of operators) {
        const result = await request("/auth/reauthenticate", { method: "POST", operator, body: { adminPassword: pass } });
        assert.equal(result.status, 200, JSON.stringify(result.data));
    }
    const cancel = below.slice(0, 12);
    for (const client of cancel) {
        const result = await request(`/sales/${client.saleId}`, { method: "PUT", operator: client.operator, body: { cancelled_date: date, cancelled_time: time, cancellation_reason: "Anulación controlada QA 300" } });
        assert.equal(result.status, 200, JSON.stringify(result.data));
        assert.equal(count("SELECT balance FROM clients WHERE id=?", client.clientId), 0);
    }
    assert.equal(count("SELECT COUNT(*) FROM sales WHERE status='cancelled'"), 12);
    const returned = below.slice(12, 24);
    for (const client of returned) {
        const payout = client.credited / 100;
        const amounts = { pago: payout, pago_balance: payout, pago_promotion_withdrawable: 0, pago_courtesy: 0 };
        const preview = await request(`/sales/withdrawal-preview/${client.clientId}`, { method: "POST", operator: client.operator, body: amounts });
        assert.equal(preview.status, 200, JSON.stringify(preview.data));
        assert.equal(preview.data.eligible, true, JSON.stringify(preview.data));
        const result = await request("/sales", { method: "POST", operator: client.operator, key: `qa300-withdrawal-${String(client.clientId).padStart(5, "0")}`, body: { ...client.body, efectivo: 0, tarjeta: 0, dolares: 0, ...amounts, withdrawal_expected: preview.data.fingerprint } });
        assert.equal(result.status, 201, JSON.stringify(result.data));
        assert.equal(result.data.receipt.withdrawal.gross, payout);
        assert.equal(result.data.receipt.withdrawal.refund, payout);
        assert.equal(count("SELECT balance FROM clients WHERE id=?", client.clientId), 0);
    }
    assert.equal(count("SELECT COUNT(*) FROM sales"), 312);
    const nowA = {
        sales: count("SELECT COUNT(*) FROM sales"), active: count("SELECT COUNT(*) FROM sales WHERE status='active'"), deposits: count("SELECT SUM(gross_cents) FROM sale_deposit_breakdown"),
        credited: count("SELECT SUM(credited_cents) FROM sale_deposit_breakdown"), withdrawals: count("SELECT SUM(gross_cents) FROM sale_withdrawal_breakdown"), folios: count("SELECT COUNT(*) FROM campaign_raffle_folios"), promotion: count("SELECT COUNT(*) FROM client_promotions"),
    };
    const auditStart = performance.now();
    await synchronizeAudit({ id: admin, username: "qa-300-admin" });
    await withAuditSnapshot((audit) => {
        installReportViews(audit);
        const read = sql => audit.prepare(sql).pluck().get();
        const published = { sales: read("SELECT COUNT(*) FROM audit_report_sales"), active: read("SELECT COUNT(*) FROM audit_report_sales WHERE status='active'"), deposits: read("SELECT SUM(gross_cents) FROM audit_report_sale_deposit_breakdown"), credited: read("SELECT SUM(credited_cents) FROM audit_report_sale_deposit_breakdown"), withdrawals: read("SELECT SUM(gross_cents) FROM audit_report_sale_withdrawal_breakdown"), folios: read("SELECT COUNT(*) FROM audit_report_campaign_raffle_folios"), promotion: read("SELECT COUNT(*) FROM audit_report_client_promotions") };
        assert.deepEqual(published, nowA);
        assert.equal(read("SELECT COUNT(*) FROM audit_report_sales WHERE card_uid IS NOT NULL"), 0);
    });
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    console.log("QA300_CASH", JSON.stringify({ clients: clients.length, cashiers: operators.length, concurrentPerBatch: 30, deposits: 300, idempotentReplays: 30, cancelled: cancel.length, returned: returned.length, folios: expectedFolios, promotionGrants: 240, elapsedMs: Number(elapsed.toFixed(2)), p95RequestMs: p95(measurements), auditMs: Number((performance.now() - auditStart).toFixed(2)), reconciliation: nowA }));
});
