import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureSyntheticOperationsFixture, insert } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-readiness-promotions-"));
const date = "2026-11-26";
Object.assign(process.env, {
    CASINO_FINANCIAL_TEST: "1", CASINO_DB_PATH: path.join(dir, "test.sqlite"),
    NODE_ENV: "test", DOTENV_CONFIG_PATH: path.join(dir, "absent.env"),
    CASINO_TEST_NOW: `${date}T16:00:00Z`,
});
const { default: db } = await import("../src/database/db.js");
const { default: campaigns } = await import("../src/promotions/promotions.repository.js");
const { default: assignments } = await import("../src/promotions/clientPromotions.repository.js");
const { assignPromotion, autoAssignPromotions } = await import("../src/promotions/promotionAssignment.service.js");
const { activatePromotion } = await import("../src/promotions/promotionActivation.service.js");
const { refreshClientPromotions } = await import("../src/promotions/promotionExpiration.service.js");
const { cancelPromotionAssignment } = await import("../src/promotions/promotionCancellation.service.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");
const { default: rules } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { getOperationReadiness } = await import("../src/services/operationReadiness.service.js");
after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const stamp = { created_date: date, created_time: "09:00:00", updated_date: date, updated_time: "09:00:00" };
const admin = insert(db, "users", { username: "admin-lab", password: "unused-test-only", role: "admin", ...stamp });
const day = insert(db, "business_days", { business_date: date, opening_time: "09:00:00", status: "open", opened_by_user_id: admin, ...stamp });
const cashier = insert(db, "cashier_sessions", { user_id: admin, business_day_id: day, opening_time: "09:00:00", status: "open", ...stamp });
const customer = n => insert(db, "clients", { nombre: `CLIENTE ${n}`, celular: `000000${n}`, curp: `LAB${n}`, nacimiento: "1990-01-01", genero: "M", registro: date, hora: "09:00:00", card_uid: `0000000${n}`, category: "1", ...stamp });
const first = customer(1), second = customer(2);
const campaign = (name, extra = {}) => campaigns.create({ name, amount: 50, status: "active", valid_from_date: date, valid_until_date: "2026-11-27", auto_activate: 1, delivery_mode: "operator", ...extra });
const old = campaign("Preexistente");
const manual = campaign("Asignación directa");
const auto = campaign("Asignación automática", { delivery_mode: "rule_automatic" });
// El laboratorio representa una asignación pendiente histórica y un evento de
// origen ya registrado antes de exigir ambos requisitos de configuración.
const available = assignments.create({ client_id: first, promotion_id: old.id, granted_amount: 50, valid_from_date: date, valid_from_time: "00:00:00", valid_until_date: "2026-11-27" });
rules.create(validateRuleInput({ name: "Regla de laboratorio", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", max_grants: 2, conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [{ action_type: "assign_promotion", action_value: auto.id }] }));
const sale = insert(db, "sales", { business_day_id: day, cashier_session_id: cashier, user_id: admin, client_id: second, nombre: "CLIENTE 2", card_uid: "00000002", business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M", usuario: "admin-lab", fecha_real: date, hora_real: "10:00:00", efectivo: 100, tarjeta: 0, dolares: 0, jackpot: 0, pago: 0, status: "active", ...stamp });
const balance = client => db.prepare("SELECT promotion_balance FROM clients WHERE id=?").pluck().get(client);
const count = (table, where = "1=1") => db.prepare(`SELECT COUNT(*) FROM ${table} WHERE ${where}`).pluck().get();
const source = () => db.prepare("SELECT status,last_error FROM rule_event_outbox WHERE event_key=?").get(`deposit_created:${sale}`);

test("bloquea asignación y activación monetaria; conserva AVAILABLE y el evento real pendiente", () => {
    assert.equal(getOperationReadiness(date).ready, false);
    assert.throws(() => assignPromotion({ clientId: first, promotionId: manual.id }), { code: "OPERATION_CONFIGURATION_REQUIRED" });
    assert.throws(() => activatePromotion({ clientId: first, clientPromotionId: available.id }), { code: "OPERATION_CONFIGURATION_REQUIRED" });
    assert.equal(autoAssignPromotions(first, { strict: true }).automaticActivationError.code, "OPERATION_CONFIGURATION_REQUIRED");
    assert.equal(refreshClientPromotions(first).activatedNext, false);
    assert.equal(balance(first), 0);
    assert.equal(assignments.findById(available.id).status, "available");
    dispatchPendingRuleEvents({ limit: 100, clientId: second });
    assert.deepEqual(source(), { status: "pending", last_error: "OPERATION_CONFIGURATION_REQUIRED" });
    assert.equal(count("rule_grant_claims"), 0);
    assert.equal(count("wallet_transactions", "transaction_type='promotion_grant'"), 0);
    assert.equal(balance(second), 0);
});

test("al guardar ambas configuraciones reanuda otorgamientos pendientes una sola vez y permite cancelar incluso vencida la configuración", () => {
    configureSyntheticOperationsFixture(db, admin, { validFrom: date, validUntil: date });
    assert.equal(getOperationReadiness(date).ready, true);
    assert.equal(autoAssignPromotions(first, { strict: true }).automaticActivation.changed, true);
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0 WHERE status='pending'").run();
    dispatchPendingRuleEvents({ limit: 100, clientId: second });
    assert.equal(source().status, "processed");
    assert.equal(balance(first), 50);
    assert.equal(balance(second), 50);
    assert.equal(count("rule_grant_claims"), 1);
    assert.equal(count("wallet_transactions", "transaction_type='promotion_grant'"), 2);
    db.prepare("UPDATE rule_event_outbox SET status='pending', next_attempt_ms=0 WHERE event_key=?").run(`deposit_created:${sale}`);
    dispatchPendingRuleEvents({ limit: 100, clientId: second });
    assert.equal(count("rule_grant_claims"), 1);
    assert.equal(count("wallet_transactions", "transaction_type='promotion_grant'"), 2);
    const next = "2026-11-27";
    db.prepare("UPDATE cashier_sessions SET status='closed' WHERE id=?").run(cashier);
    db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(day);
    process.env.CASINO_TEST_NOW = `${next}T16:00:00Z`;
    insert(db, "business_days", { business_date: next, opening_time: "09:00:00", status: "open", opened_by_user_id: admin, ...stamp, created_date: next, updated_date: next });
    db.prepare("DELETE FROM balance_wagering_rules").run();
    assert.equal(getOperationReadiness(next).ready, false);
    assert.equal(cancelPromotionAssignment({ clientId: first, clientPromotionId: available.id, actorId: admin, reason: "Cancelación de prueba" }).status, "cancelled");
    assert.equal(balance(first), 0);
    assert.equal(balance(second), 50);
});
