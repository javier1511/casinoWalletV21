import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-campaign-matrix-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-11-26T07:00:00Z";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";
const { default: db } = await import("../src/database/db.js");
const { createSale } = await import("../src/controllers/sales.controller.js");
const { saveCampaign, saveSegment } = await import("../src/loyalty/campaigns.service.js");
const { default: rules } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");

// Es madrugada del día natural 26, pero la jornada abierta sigue siendo el 25.
const date = "2026-11-25";
const stamp = { created_date: date, created_time: "20:00:00", updated_date: date, updated_time: "20:00:00" };
const admin = insert(db, "users", { username: "ADMIN MATRIZ", password: "fixture", role: "admin", ...stamp });
configureSyntheticOperationsFixture(db,admin);
const day = insert(db, "business_days", { business_date: date, opening_time: "20:00:00", status: "open", opened_by_user_id: admin, ...stamp });
const cashier = insert(db, "cashier_sessions", { business_day_id: day, user_id: admin, opening_time: "20:00:00", status: "open", ...stamp });
let serial = 0;
function customer() {
    serial++;
    return insert(db, "clients", { nombre: "CLIENTE", primer_apellido: "MATRIZ", celular: `T${serial}`, curp: `MATRIZ${serial}`, nacimiento: "1990-01-01", genero: "M", registro: date, hora: "20:00:00", card_uid: serial.toString(16).padStart(8, "0"), ...stamp });
}
const control = customer();
const segment = saveSegment({ name: "MATRIZ CRM", clientIds: [control] }, admin);
const promotion = insert(db, "promotions", { name: "BENEFICIO DE PRUEBA", amount: 25, status: "active", valid_from_date: date, valid_until_date: date, auto_activate: 0, delivery_mode: "rule_automatic", ...stamp });
const rule = rules.create(validateRuleInput({ name: "REGLA DE MATRIZ", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [] }));
const base = { name: "CAMPAÑA MATRIZ", objective: "Prueba de condiciones y vigencia", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [], rules: [rule.id], promotions: [promotion] };
const campaign = saveCampaign(base, admin);
const periods = { past: ["2026-11-23", "2026-11-24"], current: [date, date], future: ["2026-11-26", "2026-11-27"] };
const modes = ["rule_automatic", "rule_manual", "operator"];
const claims = db.prepare("SELECT status, business_date, amount FROM rule_grant_claims WHERE client_id=? AND promotion_id=? ORDER BY id");
const assignments = db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck();
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

function deposit(clientId, amount) {
    const card_uid = db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(clientId);
    const body = { business_day_id: day, cashier_session_id: cashier, user_id: admin, client_id: clientId, nombre: "CLIENTE", card_uid, business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M", usuario: "ADMIN MATRIZ", fecha_real: "2026-11-26", hora_real: "01:00:00", efectivo: amount };
    let status;
    const response = createSale({ user: { id: admin, role: "admin" }, body }, { status(code) { status = code; return this; }, json(data) { return data; } });
    assert.equal(status, 201, JSON.stringify(response));
    dispatchPendingRuleEvents();
    dispatchPendingRuleEvents();
}

function verify(client, eligible, mode, description) {
    const expectedStatus = mode === "rule_automatic" ? "assigned" : mode === "rule_manual" ? "pending" : null;
    const expected = eligible && expectedStatus ? [{ status: expectedStatus, business_date: date, amount: 25 }] : [];
    assert.deepEqual(claims.all(client, promotion), expected, description);
    assert.equal(assignments.get(client, promotion), eligible && mode === "rule_automatic" ? 1 : 0, description);
}

test("243 combinaciones de estado, vigencia, público CRM, umbral y modalidad de entrega", () => {
    let checked = 0;
    for (const status of ["draft", "active", "inactive"]) {
        for (const [period, [starts_on, ends_on]] of Object.entries(periods)) {
            for (const audience of ["all", "member", "outsider"]) {
                for (const amount of [99.99, 100, 100.01]) {
                    for (const mode of modes) {
                        const client = customer();
                        saveSegment({ name: "MATRIZ CRM", clientIds: audience === "member" ? [control, client] : [control] }, admin, segment);
                        db.prepare("UPDATE promotions SET delivery_mode=? WHERE id=?").run(mode, promotion);
                        saveCampaign({ ...base, status, starts_on, ends_on, segments: audience === "all" ? [] : [segment] }, admin, campaign);
                        deposit(client, amount);
                        const eligible = status === "active" && period === "current" && audience !== "outsider" && amount >= 100;
                        verify(client, eligible, mode, JSON.stringify({ status, period, audience, amount, mode }));
                        checked++;
                    }
                }
            }
        }
    }
    assert.equal(checked, 243);
});

test("72 combinaciones de estado y vigencia de la promoción, modalidad y estado de la regla", () => {
    saveCampaign(base, admin, campaign);
    let checked = 0;
    for (const status of ["draft", "active", "inactive", "cancelled"]) {
        for (const [period, [from, until]] of Object.entries(periods)) {
            for (const mode of modes) {
                for (const ruleStatus of ["active", "inactive"]) {
                    db.prepare("UPDATE rules SET status=? WHERE id=?").run(ruleStatus, rule.id);
                    db.prepare("UPDATE promotions SET status=?,valid_from_date=?,valid_until_date=?,delivery_mode=? WHERE id=?").run(status, from, until, mode, promotion);
                    const client = customer();
                    deposit(client, 100);
                    verify(client, status === "active" && period === "current" && ruleStatus === "active", mode, JSON.stringify({ status, period, mode, ruleStatus }));
                    checked++;
                }
            }
        }
    }
    assert.equal(checked, 72);
});
