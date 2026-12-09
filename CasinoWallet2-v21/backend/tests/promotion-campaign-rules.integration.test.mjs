/* =========================================================
   REGLAS RECURRENTES Y VENCIMIENTO DE CAMPAÑA

   SQLite real, nueva y temporal. No se abre la base del usuario,
   no se llama a red y no se simula una confirmación física SAS.
   Cada caso parte de las mismas carteras y un día operativo abierto.
========================================================= */
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw2-campaign-rules-"));
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_DB_PATH = path.join(directory, "isolated.sqlite");
process.env.NODE_ENV = "test";
process.env.CASINO_TEST_NOW = "2026-10-28T00:50:00.000Z"; // 27/10, 18:50 local.
const { default: db } = await import("../src/database/db.js");
const { default: campaigns } = await import("../src/promotions/promotions.repository.js");
const { default: rules } = await import("../src/repositories/rules.repository.js");
const { default: engine } = await import("../src/services/rules.service.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");
const { assignPromotion, autoAssignPromotions } = await import("../src/promotions/promotionAssignment.service.js");
const { activatePromotion } = await import("../src/promotions/promotionActivation.service.js");
const { sweepPromotionExpirations, refreshClientPromotions } = await import("../src/promotions/promotionExpiration.service.js");
const { getCampaignState, recordCampaignExpiration, campaignAllowsNewFunds } = await import("../src/promotions/promotionCampaign.service.js");
const { initializeDatabase: ensurePromotionRulesSchema } = await import("../src/database/initializeDatabase.js");
const { initializeDatabase: ensureRuleEventsSchema } = await import("../src/database/initializeDatabase.js");
const { closeBusinessDay } = await import("../src/controllers/businessDays.controller.js");
const { runPromotionAutomationBatch } = await import("../src/promotions/promotionAutomation.service.js");
const { upgradeReplayPolicyForClient, setReplayPolicy, getReplayBalance } = await import("../src/promotions/replay/promotionReplay.service.js");
const { validatePromotion } = await import("../src/promotions/promotionInput.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { getCurrentDateTime } = await import("../src/utils/dateTime.js");
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url), "utf8"));

/* Reinicia sólo la conexión temporal de este archivo. Las dos bases del
   archivo entregado no forman parte de estas pruebas ni de su limpieza. */
function reset() {
    process.env.CASINO_TEST_NOW = "2026-10-28T00:50:00.000Z";
    db.transaction(() => {
        db.pragma("defer_foreign_keys = ON");
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
            if (!["security_metadata", "fiscal_profiles", "fiscal_tax_concepts", "commercial_deposit_policies", "balance_wagering_rules"].includes(name)) db.exec(`DELETE FROM "${name}"`);
        }
        for (const table of ["users", "business_days", "clients", "gateways", "machines"]) {
            for (const row of fixture[table]) insert(db, table, row);
        }
        db.prepare(`
            UPDATE business_days
            SET
                business_date = '2026-10-27',
                opening_time = '15:00:00',
                status = 'open',
                created_date = '2026-10-27',
                created_time = '15:00:00'
        `).run();
        db.prepare(`
            UPDATE clients
            SET
                registro = '2026-10-27',
                category = '1',
                balance = 200,
                promotion_balance = 0,
                promotion_withdrawable_balance = 0,
                courtesy_balance = 0
        `).run();
        insert(db, "cashier_sessions", {
            id: 1, business_day_id: 1, user_id: 1, opening_time: "15:00:00", status: "open",
            created_date: "2026-10-27", created_time: "15:00:00", updated_date: "2026-10-27", updated_time: "15:00:00"
        });
        db.prepare("INSERT INTO promotion_automation_state (id, last_client_id) VALUES (1, 0)").run();
    }).immediate();
    if (!db.prepare("SELECT 1 FROM fiscal_profiles WHERE status='active'").get()) configureSyntheticOperationsFixture(db, 3);
}
function campaign(extra = {}) {
    return campaigns.create({
        name: "Campaña de prueba", description: null, amount: 100, status: "active",
        valid_from_date: "2026-10-27", valid_until_date: "2026-10-27",
        valid_from_time: "18:00:00", valid_until_time: "19:43:00",
        valid_weekdays: null, new_clients_only: 0, new_client_days: null,
        allowed_categories: [1], auto_assign: 0, auto_activate: 1,
        forfeit_winnings_on_expiration: 1, ...extra
    });
}
function rule(promotion, { event = "deposit_created", conditions = null, actions = null, priority = 5, analysis_scope = "business_day" } = {}) {
    db.prepare("UPDATE promotions SET delivery_mode = 'rule_automatic' WHERE id = ?").run(promotion.id);
    return rules.create(validateRuleInput({
        name: "Regla de prueba", rule_type: "category", event, priority, analysis_scope,
        conditions: conditions || [{ parameter: "deposit_amount", operator: "=", value: 100 }],
        actions: actions || [{ action_type: "set_category", action_value: 1 }, { action_type: "assign_promotion", action_value: promotion.id }]
    }));
}
function deposit({ cash = 100, card = 0, dollars = 0, businessDate = "2026-10-27" } = {}) {
    const stamp = getCurrentDateTime();
    return insert(db, "sales", {
        business_day_id: 1, cashier_session_id: 1, user_id: 1, client_id: 1,
        nombre: "PRUEBA", card_uid: "AABBCCDD", business_date: businessDate,
        client_register_date: "2026-10-27", client_birth_date: "1990-01-01", client_gender: "M", usuario: "PRUEBA",
        fecha_real: stamp.date, hora_real: stamp.time,
        efectivo: cash, tarjeta: card, dolares: dollars, jackpot: 0, pago: 0, status: "active",
        created_date: stamp.date, created_time: stamp.time, updated_date: stamp.date, updated_time: stamp.time
    });
}
const assignments = () => db.prepare("SELECT * FROM client_promotions ORDER BY id").all();
const wallet = () => db.prepare("SELECT * FROM clients WHERE id = 1").get();
const dispatch = () => dispatchPendingRuleEvents({ clientId: 1, limit: 100 });
const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
function assigned(promotion = campaign()) {
    return assignPromotion({ clientId: 1, promotionId: promotion.id, assignmentType: "manual", assignedByUserId: 3 }).clientPromotion;
}
function setOriginalAmounts(assignment) {
    db.prepare(`
        UPDATE client_promotions
        SET remaining_amount = 16, wagered_amount = 84, locked_winnings_amount = 6,
            gross_winnings_amount = 6, valid_until_date = NULL, valid_until_time = NULL
        WHERE id = ?
    `).run(assignment.id);
    db.prepare("UPDATE clients SET promotion_balance = 16 WHERE id = 1").run();
}
function session(assignment) {
    insert(db, "machine_sessions", {
        ...fixture.machine_sessions[0], id: 99, client_promotion_id: assignment.id,
        business_date: "2026-10-27", status: "active", promotion_used: 0,
        balance_used: 0, courtesy_used: 0, promotion_withdrawable_used: 0
    });
}
function close() {
    db.prepare("UPDATE cashier_sessions SET status = 'closed'").run();
    const response = { statusCode: 200, body: null, status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
    closeBusinessDay({ body: { business_date: "2026-10-27", closing_time: "20:00:00" }, user: { id: 3 } }, response);
    return response;
}

beforeEach(reset);
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

test("dos depósitos reales iguales producen dos asignaciones; sólo una activa y una acreditación", () => {
    const p = campaign(); rule(p);
    db.prepare("UPDATE clients SET category = NULL").run();
    const first = deposit(); dispatch();
    const second = deposit(); dispatch();
    const rows = assignments();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.status), ["active", "available"]);
    assert.deepEqual(rows.map(row => row.grant_event_key), [`rule:deposit_created:${first}:campaign:${p.id}:grant:1`, `rule:deposit_created:${second}:campaign:${p.id}:grant:1`]);
    assert.equal(wallet().category, "1");
    assert.equal(wallet().promotion_balance, 100);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wallet_transactions WHERE transaction_type = 'promotion_grant'").get().n, 1);
});

test("reintentar el mismo evento no duplica asignación ni dinero", () => {
    const p = campaign(); rule(p); deposit(); dispatch();
    db.prepare("UPDATE rule_event_outbox SET status='pending',next_attempt_ms=0 WHERE event_name='deposit_created'").run();
    dispatch(); dispatch();
    assert.equal(count("client_promotions"), 1);
    assert.equal(wallet().promotion_balance, 100);
});

test("mantener categoría no otorga si el nuevo depósito incumple", () => {
    const p = campaign({ auto_assign: 1 }); rule(p);
    deposit(); dispatch(); deposit({ cash: 50 }); dispatch();
    autoAssignPromotions(1);
    assert.equal(count("client_promotions"), 1);
    assert.equal(wallet().category, "1");
});

test("los tres medios de depósito suman en la moneda ya registrada", () => {
    const p = campaign(); rule(p);
    for (const amounts of [{ cash: 100 }, { cash: 0, card: 100 }, { cash: 0, dollars: 100 }, { cash: 20, card: 30, dollars: 50 }]) {
        deposit(amounts); dispatch();
    }
    assert.equal(count("client_promotions"), 4);
    assert.equal(wallet().promotion_balance, 100);
});

test("operador igual no se convierte en mínimo ni en bloques", () => {
    const p = campaign(); rule(p);
    for (const cash of [99, 100, 101, 200]) { deposit({ cash }); dispatch(); }
    assert.equal(count("client_promotions"), 1);
});

test("el límite configurado se revalida al registrar cada entrega", () => {
    const p = campaign();
    rule(p, { conditions: [{ parameter: "deposit_amount", operator: ">=", value: 75 }, { parameter: "promotion_count", operator: "<", value: 2 }] });
    for (let i = 0; i < 4; i++) { deposit({ cash: 80 }); dispatch(); }
    assert.equal(count("client_promotions"), 2);
});

test("dos campañas en una misma regla respetan el límite global y el orden de acciones", () => {
    const first = campaign(), second = campaign({ delivery_mode: "rule_automatic" });
    rule(first, {
        conditions: [{ parameter: "promotion_count", operator: "<", value: 1 }],
        actions: [{ action_type: "assign_promotion", action_value: first.id }, { action_type: "assign_promotion", action_value: second.id }]
    });
    deposit(); dispatch();
    assert.deepEqual(assignments().map(row => row.promotion_id), [first.id]);
});

test("dos reglas coincidentes para un evento y campaña no entregan dos bonos", () => {
    const p = campaign(); rule(p); rule(p, { priority: 3 }); deposit(); dispatch();
    assert.equal(count("client_promotions"), 1);
});

test("evento derivado de categoría comparte origen y no duplica el depósito", () => {
    const p = campaign(); rule(p);
    rule(p, { event: "category_changed", conditions: [{ parameter: "current_category", operator: "=", value: "1" }], actions: [{ action_type: "assign_promotion", action_value: p.id }] });
    db.prepare("UPDATE clients SET category = NULL").run(); dispatch();
    deposit(); dispatch(); dispatch();
    assert.equal(count("client_promotions"), 1);
});

test("una regla nueva no se aplica retroactivamente a un depósito pendiente anterior", () => {
    const p = campaign(); deposit(); rule(p); dispatch();
    assert.equal(count("client_promotions"), 0);
    deposit(); dispatch(); assert.equal(count("client_promotions"), 1);
});

test("el endpoint de prueba sin evento confirmado no puede crear un bono", () => {
    const p = campaign(); rule(p);
    const result = engine.processEvent({ event: "deposit_created", clientId: 1, context: { deposit_amount: 100 } });
    assert.equal(result.results[0].actions.at(-1).reason, "VERIFIED_PROMOTION_EVENT_REQUIRED");
    assert.equal(count("client_promotions"), 0);
});

test("una venta cancelada antes del despacho no respalda una entrega", () => {
    const p = campaign(); rule(p); const id = deposit();
    db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(id);
    dispatch(); assert.equal(count("client_promotions"), 0);
    assert.equal(db.prepare("SELECT status FROM rule_event_outbox WHERE event_key=?").get(`deposit_created:${id}`).status, "processed");
});

test("fallo del otorgamiento revierte categoría y bonus; el evento se recupera una vez", () => {
    const p = campaign(); rule(p); db.prepare("UPDATE clients SET category = NULL").run();
    const id = deposit();
    db.exec("CREATE TRIGGER fail_campaign_grant BEFORE INSERT ON client_promotions BEGIN SELECT RAISE(ABORT,'TEST_GRANT_FAILURE'); END;");
    const failed = dispatch();
    assert.equal(failed.results.at(-1).status, "pending");
    assert.equal(wallet().category, null); assert.equal(count("client_promotions"), 0);
    db.exec("DROP TRIGGER fail_campaign_grant");
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0 WHERE event_key=?").run(`deposit_created:${id}`);
    dispatch(); dispatch();
    assert.equal(wallet().promotion_balance, 100); assert.equal(count("client_promotions"), 1);
});

test("la apertura v17 se puede repetir con varias asignaciones de la misma campaña", () => {
    const p = campaign(); rule(p); deposit(); dispatch(); deposit(); dispatch();
    ensurePromotionRulesSchema(db); ensurePromotionRulesSchema(db); ensureRuleEventsSchema(db);
    assert.equal(count("client_promotions"), 2);
    assert.equal(db.prepare("SELECT delivery_mode FROM promotions WHERE id=?").get(p.id).delivery_mode, "rule_automatic");
    assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("desactivar una regla no reactiva la concesión automática por categoría", () => {
    const p = campaign({ auto_assign: 1 }), r = rule(p);
    rules.updateStatus({ id: r.id, status: "inactive" });
    autoAssignPromotions(1); deposit(); dispatch();
    assert.equal(count("client_promotions"), 0);
});

test("el ciclo promoción asignada A a B a A se detiene sin cadena infinita", () => {
    const a = campaign({ auto_activate: 0 }), b = campaign({ auto_activate: 0 });
    rule(a);
    rule(b, { event: "promotion_assigned", conditions: [{ parameter: "promotion_id", operator: "=", value: a.id }], actions: [{ action_type: "assign_promotion", action_value: b.id }] });
    rule(a, { event: "promotion_assigned", conditions: [{ parameter: "promotion_id", operator: "=", value: b.id }], actions: [{ action_type: "assign_promotion", action_value: a.id }] });
    deposit(); for (let i = 0; i < 5; i++) dispatch();
    assert.equal(count("client_promotions"), 2);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_event_outbox WHERE status='pending'").get().n, 0);
});

test("cerrar el día liquida el caso real 16 de capital y 6 bloqueados aunque no haya fecha individual", () => {
    const a = assigned(); setOriginalAmounts(a);
    const result = close();
    assert.equal(result.statusCode, 200, JSON.stringify(result.body));
    const row = assignments()[0];
    assert.equal(row.status, "expired"); assert.equal(row.wagered_amount, 84);
    assert.equal(row.expired_remaining_amount, 16); assert.equal(row.forfeited_winnings_amount, 6);
    assert.equal(wallet().promotion_balance, 0); assert.equal(row.locked_winnings_amount, 0);
    const before = count("wallet_transactions"); sweepPromotionExpirations();
    assert.equal(count("wallet_transactions"), before);
});

test("reconcilia un cierre anterior sin abrir otro día", async () => {
    const a = assigned(); setOriginalAmounts(a);
    db.prepare("UPDATE business_days SET status='closed'").run();
    const result = await runPromotionAutomationBatch(25);
    assert.equal(result.lastError, null); assert.equal(assignments()[0].status, "expired");
    assert.equal(wallet().promotion_balance, 0);
});

test("hora final inclusiva y siguiente segundo expirado, sin esperar cierre", () => {
    const p = campaign(); const a = assigned(p); setOriginalAmounts(a);
    process.env.CASINO_TEST_NOW = "2026-10-28T01:43:00.000Z";
    assert.equal(getCampaignState(p).expired, false);
    process.env.CASINO_TEST_NOW = "2026-10-28T01:43:01.000Z";
    assert.equal(getCampaignState(p).expired, true);
    sweepPromotionExpirations(); assert.equal(assignments()[0].status, "expired");
});

test("horario nocturno usa la apertura real y no revive la siguiente noche", () => {
    const p = campaign({ valid_from_time: "22:00:00", valid_until_time: "03:00:00" });
    process.env.CASINO_TEST_NOW = "2026-10-28T07:30:00.000Z";
    const a = assigned(p); assert.equal(a.status, "active");
    assert.equal(getCampaignState(p).deadlineDate, "2026-10-28");
    process.env.CASINO_TEST_NOW = "2026-10-28T09:00:01.000Z";
    assert.equal(getCampaignState(p).expired, true);
    process.env.CASINO_TEST_NOW = "2026-10-29T05:00:00.000Z";
    assert.equal(getCampaignState(p).expired, true);
});

test("la apertura de una jornada atrasada se ancla a su fecha real, no a medianoche civil", () => {
    db.prepare("UPDATE business_days SET created_date='2026-10-28',created_time='15:00:00'").run();
    process.env.CASINO_TEST_NOW = "2026-10-29T00:50:00.000Z";
    const p = campaign(); assert.equal(getCampaignState(p).expired, false);
    assert.equal(getCampaignState(p).deadlineDate, "2026-10-28");
});

test("reabrir la jornada no revive campañas cuya expiración quedó auditada", () => {
    const p = campaign(); assigned(p); close();
    db.prepare("UPDATE business_days SET status='open'").run();
    assert.equal(getCampaignState(p).expired, true);
    assert.throws(() => assigned(p), /ALREADY_HAS_THIS_PROMOTION|CAMPAIGN_EXPIRED/);
});

test("la hora final pertenece al último día de campaña, no es una restricción diaria", () => {
    const p = campaign({ valid_until_date: "2026-10-30" }); assigned(p);
    process.env.CASINO_TEST_NOW = "2026-10-28T03:00:00.000Z";
    assert.equal(getCampaignState(p).expired, false); assert.equal(campaignAllowsNewFunds(p), true);
    sweepPromotionExpirations(); assert.equal(assignments()[0].status, "active");
});

test("sin hora final se expira al cierre del último día operativo", () => {
    const p = campaign({ valid_from_time: null, valid_until_time: null }); assigned(p);
    process.env.CASINO_TEST_NOW = "2026-10-29T00:00:00.000Z";
    assert.equal(getCampaignState(p).expired, false);
    close(); assert.equal(assignments()[0].status, "expired");
});

test("expirar una asignación disponible no descuenta capital de otra activa", () => {
    const p = campaign({ valid_until_date: "2026-10-30" }); assigned(p);
    const waiting = campaign({ auto_activate: 0 }); assigned(waiting);
    close();
    const rows = assignments(); assert.equal(rows[0].status, "active"); assert.equal(rows[1].status, "expired");
    assert.equal(wallet().promotion_balance, 100);
});

test("ganancias liberadas se conservan y bloqueadas obedecen el indicador en ambos orígenes", () => {
    for (const automatic of [false, true]) for (const forfeit of [0, 1]) {
        reset();
        const p = campaign({ forfeit_winnings_on_expiration: forfeit });
        const a = assignPromotion({ clientId: 1, promotionId: p.id, assignmentType: automatic ? "automatic" : "manual" }).clientPromotion;
        setOriginalAmounts(a);
        db.prepare("UPDATE client_promotions SET withdrawable_amount=25,released_winnings_amount=25 WHERE id=?").run(a.id);
        db.prepare("UPDATE clients SET promotion_withdrawable_balance=25").run();
        close();
        assert.equal(wallet().promotion_withdrawable_balance, 25);
        assert.equal(assignments()[0].locked_winnings_amount, forfeit ? 0 : 6);
        assert.equal(assignments()[0].forfeited_winnings_amount, forfeit ? 6 : 0);
    }
});

test("con fondos en máquina el cierre difiere la liquidación y prohíbe nuevas cargas", () => {
    const p = campaign(), a = assigned(p); setOriginalAmounts(a); session(a);
    const result = close();
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body.promotion_expirations.deferredClients, [1]);
    assert.equal(assignments()[0].status, "active"); assert.equal(wallet().promotion_balance, 16);
    assert.equal(campaignAllowsNewFunds(a), false); assert.equal(getReplayBalance(a.id).eligible, false);
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=99").run();
    sweepPromotionExpirations(); assert.equal(assignments()[0].status, "expired");
});

test("un fallo de ledger revierte cierre, saldos y sello de expiración juntos", () => {
    const a = assigned(); setOriginalAmounts(a);
    db.exec("CREATE TRIGGER fail_expiration BEFORE INSERT ON wallet_transactions WHEN NEW.transaction_type='promotion_expiration' BEGIN SELECT RAISE(ABORT,'TEST_EXPIRATION_FAILURE'); END;");
    const failed = close();
    assert.equal(failed.statusCode, 500); assert.equal(wallet().promotion_balance, 16);
    assert.equal(assignments()[0].status, "active"); assert.equal(count("promotion_campaign_expirations"), 0);
    db.exec("DROP TRIGGER fail_expiration");
    assert.equal(close().statusCode, 200); assert.equal(wallet().promotion_balance, 0);
});

test("una completada antigua no retira capital de otra asignación activa", () => {
    const old = assigned();
    db.prepare("UPDATE client_promotions SET status='completed',remaining_amount=0,wagered_amount=100,locked_winnings_amount=6 WHERE id=?").run(old.id);
    db.prepare("UPDATE clients SET promotion_balance=0").run();
    const p = campaign({ valid_until_date: "2026-10-30", auto_activate: 0 });
    const next = assigned(p);
    // Se prueba el estado contable sin eludir el guard del servicio de activación.
    assert.throws(() => activatePromotion({ clientId: 1, clientPromotionId: next.id }), /SETTLEMENT_PENDING/);
    close();
    assert.equal(assignments()[0].status, "expired"); assert.equal(assignments()[1].status, "available");
    assert.equal(wallet().promotion_balance, 0);
});

test("todas las asignaciones nuevas usan la política reutilizable y rechazan volver a la anterior", () => {
    const a = assigned(campaign({ reuse_locked_winnings: 0 }));
    assert.equal(a.reuse_locked_winnings, 1); assert.equal(a.replay_policy_version, 1);
    assert.throws(() => setReplayPolicy({ clientId: 1, promotionId: a.id, enabled: 0, actorId: 3 }), /POLICY_INVALID/);
});

test("adoptar política nueva conserva acumulados y no cambia una sesión histórica abierta", () => {
    const a = assigned(); setOriginalAmounts(a);
    db.prepare("UPDATE client_promotions SET reuse_locked_winnings=0,replay_policy_version=0 WHERE id=?").run(a.id);
    session(a); assert.equal(upgradeReplayPolicyForClient(1), 0);
    assert.equal(assignments()[0].replay_policy_version, 0);
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=99").run();
    assert.equal(upgradeReplayPolicyForClient(1), 1);
    assert.equal(assignments()[0].wagered_amount, 84); assert.equal(assignments()[0].locked_winnings_amount, 6);
    assert.equal(wallet().promotion_balance, 16); assert.equal(upgradeReplayPolicyForClient(1), 0);
});

test("nuevo formulario no acepta duración independiente y siempre habilita ganancias jugables", () => {
    const input = { name: "Formulario", amount: 100, status: "active", valid_from_date: "2026-10-27", valid_until_date: "2026-10-30", new_clients_only: 0 };
    const good = validatePromotion(input); assert.equal(good.valid, true, JSON.stringify(good));
    assert.equal(good.value.reuse_locked_winnings, 1); assert.equal(Object.hasOwn(good.value, "duration_hours"), false);
    assert.equal(validatePromotion({ ...input, duration_hours: 2 }).valid, false);
    assert.equal(validatePromotion({ ...input, reuse_locked_winnings: 0 }).valid, false);
});

test("el índice de una sola asignación activa continúa protegiendo la cartera", () => {
    const p = campaign(); rule(p); deposit(); dispatch(); deposit(); dispatch();
    assert.throws(() => db.prepare("UPDATE client_promotions SET status='active' WHERE status='available'").run(), /UNIQUE/);
    assert.equal(wallet().promotion_balance, 100);
});

test("fin de campaña con varias entregas liquida cada asignación sin doble débito", () => {
    const p = campaign(); rule(p); deposit(); dispatch(); deposit(); dispatch(); deposit(); dispatch();
    setOriginalAmounts(assignments()[0]); close();
    assert.deepEqual(assignments().map(row => row.status), ["expired", "expired", "expired"]);
    assert.equal(wallet().promotion_balance, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE transaction_type='promotion_expiration'").get().n, 1);
    assert.equal(assignments().reduce((sum, row) => sum + row.forfeited_winnings_amount, 0), 6);
});

test("integridad referencial y física de SQLite", () => {
    const p = campaign(); rule(p); deposit(); dispatch(); deposit(); dispatch(); close();
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
});

/* Dos procesos Node separados compiten por el mismo archivo SQLite.
   No basta un booleano en memoria para esta protección. */
for (const eventCount of [1, 2]) {
    test(`dos procesos concurrentes, ${eventCount} evento(s), no duplican ni rebasan el límite`, async () => {
        const { execFile } = await import("node:child_process");
        const { promisify } = await import("node:util");
        const run = promisify(execFile);
        const p = campaign();
        rule(p, { conditions: [{ parameter: "deposit_amount", operator: "=", value: 100 }, { parameter: "promotion_count", operator: "<", value: 1 }] });
        for (let i = 0; i < eventCount; i++) deposit();
        const moduleUrl = new URL("../src/rules/ruleEvents.service.js", import.meta.url).href;
        const worker = `const {dispatchPendingRuleEvents}=await import(${JSON.stringify(moduleUrl)}); console.log(JSON.stringify(dispatchPendingRuleEvents({clientId:1,limit:100})));`;
        await Promise.all([1, 2].map(() => run(process.execPath, ["--input-type=module", "-e", worker], { env: process.env, timeout: 15000 })));
        assert.equal(count("client_promotions"), 1); assert.equal(wallet().promotion_balance, 100);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE transaction_type='promotion_grant'").get().n, 1);
        assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_event_outbox WHERE status='pending'").get().n, 0);
    });
}

/* Una devolución de depósito no puede dejar su beneficio jugable.
   Este control sólo afecta las nuevas asignaciones con origen verificable. */
test("cancelar depósito bonificado exige cancelar antes su asignación sin ganancias", async () => {
    const { cancelSaleById } = await import("../src/controllers/sales.controller.js");
    const { cancelPromotionAssignment } = await import("../src/promotions/promotionCancellation.service.js");
    const p = campaign(); rule(p);
    const id = deposit(); dispatch();
    const request = { params: { id }, user: { id: 3 }, body: {
        cancelled_date: "2026-10-27", cancelled_time: "18:55:00", cancellation_reason: "Captura anulada en prueba"
    } };
    const response = () => ({ statusCode: 200, body: null, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; } });
    const before = wallet(); const first = response(); cancelSaleById(request, first);
    assert.equal(first.statusCode, 409, JSON.stringify(first.body));
    assert.equal(db.prepare("SELECT status FROM sales WHERE id=?").get(id).status, "active");
    assert.equal(wallet().balance, before.balance); assert.equal(wallet().promotion_balance, before.promotion_balance);
    cancelPromotionAssignment({ clientId: 1, clientPromotionId: assignments()[0].id, actorId: 3, reason: "Cancelar beneficio antes de devolver depósito" });
    const second = response(); cancelSaleById(request, second);
    assert.equal(second.statusCode, 200, JSON.stringify(second.body));
    assert.equal(wallet().promotion_balance, 0);
    assert.equal(db.prepare("SELECT status FROM sales WHERE id=?").get(id).status, "cancelled");
    dispatch(); assert.equal(count("client_promotions"), 1);
});

/* Las reglas de categoría encadenadas son eventos reales, pero repetir
   la misma acción del mismo origen no puede producir un bucle infinito. */
test("categorías A→B→A no generan eventos infinitos ni bonos repetidos", () => {
    const p = campaign({ allowed_categories: null });
    rule(p, { event: "category_changed", conditions: [{ parameter: "current_category", operator: "=", value: 1 }],
        actions: [{ action_type: "set_category", action_value: 2 }, { action_type: "assign_promotion", action_value: p.id }], priority: 10 });
    rule(p, { event: "category_changed", conditions: [{ parameter: "current_category", operator: "=", value: 2 }],
        actions: [{ action_type: "set_category", action_value: 1 }, { action_type: "assign_promotion", action_value: p.id }], priority: 5 });
    db.prepare("UPDATE clients SET category='2' WHERE id=1").run();
    for (let i = 0; i < 8; i++) dispatch();
    assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_event_outbox WHERE status='pending'").get().n, 0);
    assert.ok(count("rule_event_outbox") <= 5);
    assert.equal(count("client_promotions"), 1);
    assert.equal(count("rule_category_effects"), 2);
    const results = db.prepare("SELECT result_json FROM rule_event_outbox").all().map(row => row.result_json).join(" ");
    assert.match(results, /CATEGORY_RULE_CYCLE_PREVENTED/);
});

// Esta prueba registra un asiento fiscal inmutable: se ejecuta al final,
// antes de cerrar y desechar el archivo de laboratorio ?ntegro.
/* El controlador de ventas conserva su idempotencia de dinero y también
   recupera el bono pendiente por la rama temprana de una solicitud repetida. */
test("reintento HTTP real recupera reglas fallidas sin registrar dos ventas", async () => {
    const { createSale } = await import("../src/controllers/sales.controller.js");
    const p = campaign(); rule(p);
    const request = {
        user: { id: 1, role: "user" },
        get: key => key === "idempotency-key" ? "request-deposit-controller-0001" : undefined,
        body: {
            business_day_id: 1, cashier_session_id: 1, user_id: 1, client_id: 1,
            nombre: "PRUEBA", card_uid: "AABBCCDD", business_date: "2026-10-27",
            client_register_date: "2026-10-27", client_birth_date: "1990-01-01", client_gender: "M", usuario: "PRUEBA",
            fecha_real: "2026-10-27", hora_real: "18:50:00", efectivo: 25, tarjeta: 25, dolares: 50
        }
    };
    const response = () => ({ statusCode: 200, body: null, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; } });
    db.exec("CREATE TRIGGER fail_rule_bonus BEFORE INSERT ON client_promotions BEGIN SELECT RAISE(ABORT,'TEST_BONUS_COMMIT_FAILURE'); END;");
    const first = response(); createSale(request, first);
    assert.equal(first.statusCode, 201, JSON.stringify(first.body));
    assert.equal(count("sales"), 1); assert.equal(wallet().balance, 292.50); assert.equal(count("client_promotions"), 0);
    db.exec("DROP TRIGGER fail_rule_bonus");
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0").run();
    const retry = response(); createSale(request, retry);
    assert.equal(retry.statusCode, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.idempotentReplay, true);
    assert.equal(retry.body.receipt.folio, first.body.receipt.folio);
    assert.equal(count("sales"), 1); assert.equal(wallet().balance, 292.50);
    assert.equal(count("client_promotions"), 1); assert.equal(retry.body.client.promotion_balance, 100);
});
