import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-gross-deposits-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-11-26T18:00:00Z";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";

const { default: db } = await import("../src/database/db.js");
const loyalty = await import("../src/loyalty/loyalty.service.js");
const campaigns = await import("../src/loyalty/campaigns.service.js");
const { createSale, cancelSaleById } = await import("../src/controllers/sales.controller.js");
const { default: rulesRepository } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");
const { initializeDatabase } = await import("../src/database/initializeDatabase.js");

const date = "2026-11-26";
const stamp = { created_date: date, created_time: "12:00:00", updated_date: date, updated_time: "12:00:00" };
const user = insert(db, "users", { username: "admin", password: "fixture", role: "admin", ...stamp });
configureSyntheticOperationsFixture(db,user);
const day = insert(db, "business_days", { business_date: date, opening_time: "10:00:00", status: "open", opened_by_user_id: user, ...stamp });
const cashier = insert(db, "cashier_sessions", { business_day_id: day, user_id: user, opening_time: "10:00:00", status: "open", ...stamp });
const settings = loyalty.getLoyaltySettings();
loyalty.saveLoyaltySettings({ ...settings, rules: settings.rules.map(rule => ({ ...rule, enabled: rule.source === "deposit", amount_cents: 10000, points: 1 })) }, user);
let serial = 0;

function customer() {
    serial++;
    return insert(db, "clients", { nombre: "CLIENTE PRUEBA", celular: `TEST${serial}`, curp: `TEST${serial}`, nacimiento: "1990-01-01", genero: "M", registro: date, hora: "12:00:00", card_uid: serial.toString(16).padStart(8,"0"), ...stamp });
}

function saleData(clientId, amounts) {
    const card_uid = db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(clientId);
    return { business_day_id: day, cashier_session_id: cashier, user_id: user, client_id: clientId, nombre: "CLIENTE PRUEBA", card_uid, business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M", usuario: "admin", fecha_real: date, hora_real: "12:00:00", ...amounts };
}

function response() {
    return { statusCode: null, body: null, status(code){ this.statusCode = code; return this; }, json(body){ this.body = body; return this; } };
}

function deposit(clientId, amounts) {
    const res = response();
    createSale({ user: { id: user, role: "admin" }, body: saleData(clientId, amounts) }, res);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    return res.body.id;
}

function createCampaign(name, condition) {
    const promotion = insert(db, "promotions", { name, amount: 10, status: "active", valid_from_date: date, valid_until_date: date, auto_activate: 0, delivery_mode: "rule_automatic", ...stamp });
    const rule = rulesRepository.create(validateRuleInput({ name, rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", conditions: [condition], actions: [] }, { allowLegacyPromotion: false }));
    const payload = { name, objective: "Prueba de importe bruto", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [], rules: [rule.id], promotions: [promotion] };
    const id = campaigns.saveCampaign(payload, user);
    return { id, promotion, rule, payload };
}

const countPromotions = (clientId, promotion) => db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(clientId, promotion);
const depositPoints = saleId => db.prepare("SELECT points_units,amount_cents FROM loyalty_movements WHERE source_sale_id=? AND source='deposit'").get(saleId);
const ruleProfile = (saleId, ruleId) => {
    const snapshot = JSON.parse(db.prepare("SELECT profile_json FROM rule_evaluation_snapshots WHERE event_key=? AND rule_id=?").pluck().get(`deposit_created:${saleId}`, ruleId));
    return snapshot.campaignEvaluations[0].profile;
};

after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

test("$100 recibidos en efectivo, tarjeta, dólares o combinados califican aun con $92.50 acreditados; reintentos no duplican", () => {
    const campaign = createCampaign("IMPORTE RECIBIDO", { parameter: "deposit_amount", operator: "=", value: 100 });
    for (const amounts of [{ efectivo: 100 }, { tarjeta: 100 }, { dolares: 100 }, { efectivo: 33.33, tarjeta: 33.33, dolares: 33.34 }]) {
        const clientId = customer();
        const saleId = deposit(clientId, amounts);
        const breakdown = db.prepare("SELECT gross_cents,credited_cents FROM sale_deposit_breakdown WHERE sale_id=?").get(saleId);
        assert.deepEqual(breakdown, { gross_cents: 10000, credited_cents: 9250 });
        const profile = ruleProfile(saleId, campaign.rule.id);
        assert.equal(profile.deposit_amount, 100);
        assert.equal(profile.total_deposits, 100);
        assert.equal(profile.cash_deposits, amounts.efectivo || 0);
        assert.equal(profile.card_deposits, amounts.tarjeta || 0);
        assert.equal(profile.dollar_deposits, amounts.dolares || 0);
        assert.equal(countPromotions(clientId, campaign.promotion), 1);
        assert.deepEqual(depositPoints(saleId), { points_units: 10000, amount_cents: 10000 });
        db.prepare("UPDATE rule_event_outbox SET status='pending', next_attempt_ms=0 WHERE event_key=?").run(`deposit_created:${saleId}`);
        db.prepare("UPDATE loyalty_events SET status='pending', next_attempt_ms=0 WHERE event_key=?").run(`deposit:${saleId}`);
        dispatchPendingRuleEvents({ clientId }); loyalty.dispatchLoyaltyEvents();
        assert.equal(countPromotions(clientId, campaign.promotion), 1);
        assert.equal(db.prepare("SELECT COUNT(*) FROM loyalty_movements WHERE source_sale_id=? AND source='deposit'").pluck().get(saleId), 1);
    }
    const belowId = customer();
    const belowSale = deposit(belowId, { efectivo: 99.99 });
    assert.equal(countPromotions(belowId, campaign.promotion), 0);
    assert.deepEqual(depositPoints(belowSale), { points_units: 9999, amount_cents: 9999 });
    campaigns.saveCampaign({ ...campaign.payload, status: "inactive" }, user, campaign.id);
});

test("los acumulados suman centavos exactos, ignoran depósitos anulados y no premian de nuevo su evento", () => {
    const campaign = createCampaign("ACUMULADO DE CENTAVOS", { parameter: "total_deposits", operator: "=", value: 100 });
    const clientId = customer();
    const cancelledSale = deposit(clientId, { efectivo: 40 });
    const cancelled = response();
    cancelSaleById({ params: { id: cancelledSale }, user: { id: user }, body: { cancelled_date: date, cancelled_time: "12:45:00", cancellation_reason: "Captura de prueba anulada" } }, cancelled);
    assert.equal(cancelled.statusCode, 200, JSON.stringify(cancelled.body));
    assert.equal(loyalty.pointSummary(clientId).available, 0);
    db.prepare("UPDATE rule_event_outbox SET status='pending', next_attempt_ms=0 WHERE event_key=?").run(`deposit_created:${cancelledSale}`);
    db.prepare("UPDATE loyalty_events SET status='pending', next_attempt_ms=0 WHERE event_key=?").run(`deposit:${cancelledSale}`);
    dispatchPendingRuleEvents({ clientId }); loyalty.dispatchLoyaltyEvents();
    assert.equal(loyalty.pointSummary(clientId).available, 0);
    assert.equal(countPromotions(clientId, campaign.promotion), 0);
    deposit(clientId, { efectivo: 99.98 });
    deposit(clientId, { tarjeta: 0.01 });
    assert.equal(countPromotions(clientId, campaign.promotion), 0);
    const finalSale = deposit(clientId, { dolares: 0.01 });
    const profile = ruleProfile(finalSale, campaign.rule.id);
    assert.equal(profile.total_deposits, 100);
    assert.equal(profile.deposit_count, 3);
    assert.equal(profile.cash_deposits, 99.98);
    assert.equal(profile.card_deposits, 0.01);
    assert.equal(profile.dollar_deposits, 0.01);
    assert.equal(countPromotions(clientId, campaign.promotion), 1);
    assert.equal(loyalty.pointSummary(clientId).available, 1);
    campaigns.saveCampaign({ ...campaign.payload, status: "inactive" }, user, campaign.id);
});

test("la migración conserva créditos históricos y un evento neto pendiente; sólo nuevos depósitos usan la base bruta", () => {
    const history = db.prepare("SELECT id,points_units,amount_cents FROM loyalty_movements ORDER BY id").all();
    // Simula la versión previa de la tabla y del trigger. La base es temporal.
    db.exec(`DROP TRIGGER loyalty_event_deposit;
        ALTER TABLE loyalty_events DROP COLUMN deposit_gross_cents;
        CREATE TRIGGER loyalty_event_deposit AFTER INSERT ON sales WHEN NEW.status='active' AND NEW.efectivo+NEW.tarjeta+NEW.dolares>0 BEGIN
        INSERT OR IGNORE INTO loyalty_events(event_key,kind,subject_id,client_id,business_date)
        VALUES('deposit:'||NEW.id,'deposit',NEW.id,NEW.client_id,NEW.business_date); END;`);
    const clientId = customer();
    const legacySale = insert(db, "sales", { ...saleData(clientId, { efectivo: 100 }), ...stamp });
    insert(db, "sale_deposit_breakdown", { sale_id: legacySale, gross_cents: 10000, base_cents: 7500, reserve_cents: 750, custody_cents: 6750, credited_cents: 9250 });
    initializeDatabase(db);
    assert.deepEqual(db.prepare("SELECT id,points_units,amount_cents FROM loyalty_movements ORDER BY id").all(), history);
    assert.equal(db.prepare("SELECT deposit_gross_cents FROM loyalty_events WHERE event_key=?").pluck().get(`deposit:${legacySale}`), null);
    loyalty.dispatchLoyaltyEvents();
    assert.deepEqual(depositPoints(legacySale), { points_units: 9250, amount_cents: 9250 });
    const newSale = deposit(clientId, { tarjeta: 100 });
    assert.equal(db.prepare("SELECT deposit_gross_cents FROM loyalty_events WHERE event_key=?").pluck().get(`deposit:${newSale}`), 10000);
    assert.deepEqual(depositPoints(newSale), { points_units: 10000, amount_cents: 10000 });
    assert.equal(loyalty.pointSummary(clientId).available, 1.925);
});
