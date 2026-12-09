/* Reglas, campañas y simulación: SQLite temporal, sin dinero ni hardware real. */
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-rules-v15-"));
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
process.env.NODE_ENV = "test";
process.env.CASINO_TEST_NOW = "2026-11-06T02:00:00.000Z";
const { default: db } = await import("../src/database/db.js");
const { default: campaigns } =
    await import("../src/promotions/promotions.repository.js");
const { default: rules } =
    await import("../src/repositories/rules.repository.js");
const { default: engine } = await import("../src/services/rules.service.js");
const { validatePromotion } =
    await import("../src/promotions/promotionInput.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { dispatchPendingRuleEvents } =
    await import("../src/rules/ruleEvents.service.js");
const { approveRuleGrant } = await import("../src/rules/ruleGrant.service.js");
const { assignPromotion, autoAssignPromotions } =
    await import("../src/promotions/promotionAssignment.service.js");
const { getRuleWindow } = await import("../src/rules/ruleWindow.js");
const fixture = JSON.parse(
    fs.readFileSync(
        new URL("./fixtures/session9-sanitized.json", import.meta.url),
    ),
);
const day = "2026-11-05";
beforeEach(() => {
    db.transaction(() => {
        db.pragma("defer_foreign_keys = ON");
        for (const { name } of db
            .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
            )
            .all())
            if (!["security_metadata", "fiscal_profiles", "fiscal_tax_concepts", "commercial_deposit_policies", "balance_wagering_rules"].includes(name)) db.exec(`DELETE FROM "${name}"`);
        for (const table of [
            "users",
            "clients",
            "business_days",
            "gateways",
            "machines",
        ])
            for (const row of fixture[table]) insert(db, table, row);
        db.prepare(
            "UPDATE business_days SET business_date=?, status='open', opening_time='12:00:00', created_date=?, created_time='12:00:00'",
        ).run(day, day);
        db.prepare(
            "UPDATE clients SET category='1', registro=?, balance=200, promotion_balance=0, promotion_withdrawable_balance=0, courtesy_balance=0",
        ).run(day);
        insert(db, "cashier_sessions", {
            id: 1,
            business_day_id: 1,
            user_id: 1,
            opening_time: "12:00:00",
            status: "open",
            created_date: day,
            created_time: "12:00:00",
            updated_date: day,
            updated_time: "12:00:00",
        });
    }).immediate();
    if (!db.prepare("SELECT 1 FROM fiscal_profiles WHERE status='active'").get()) configureSyntheticOperationsFixture(db, 3);
});
after(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});
function createValidatedCampaign(body) {
    const result = validatePromotion(body);
    if (!result.valid) throw new Error(Object.values(result.errors).join(" "));
    return campaigns.create(result.value);
}
const campaign = (extra = {}) =>
    createValidatedCampaign({
        name: "Bono prueba",
        amount: 100,
        status: "active",
        valid_from_date: day,
        valid_until_date: "2026-12-31",
        delivery_mode: "rule_automatic",
        auto_activate: 1,
        forfeit_winnings_on_expiration: 1,
        ...extra,
    });
const input = (p, extra = {}) => ({
    name: "Regla prueba",
    rule_type: "category",
    event: "deposit_created",
    analysis_scope: "business_day",
    recurrence: "per_event",
    max_grants: 5,
    conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }],
    actions: [{ action_type: "assign_promotion", action_value: p.id }],
    ...extra,
});
const rule = (p, extra = {}) =>
    rules.create(validateRuleInput(input(p, extra)));
function deposit(amount = 100) {
    return insert(db, "sales", {
        business_day_id: 1,
        cashier_session_id: 1,
        user_id: 1,
        client_id: 1,
        nombre: "PRUEBA",
        card_uid: "AABBCCDD",
        business_date: day,
        client_register_date: day,
        client_birth_date: "1990-01-01",
        client_gender: "M",
        usuario: "PRUEBA",
        fecha_real: day,
        hora_real: "20:00:00",
        efectivo: amount,
        tarjeta: 0,
        dolares: 0,
        jackpot: 0,
        pago: 0,
        status: "active",
        created_date: day,
        created_time: "20:00:00",
        updated_date: day,
        updated_time: "20:00:00",
    });
}
const dispatch = () => dispatchPendingRuleEvents({ clientId: 1, limit: 100 });
const count = (table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
const wallet = () =>
    db.prepare("SELECT promotion_balance FROM clients WHERE id=1").get()
        .promotion_balance;
const threshold = {
    recurrence: "per_threshold",
    threshold_parameter: "total_deposits",
    threshold_amount: 1000,
    conditions: [{ parameter: "total_deposits", operator: ">=", value: 1000 }],
};
test("tres modos; condiciones comerciales pertenecen sólo a reglas", () => {
    for (const delivery_mode of ["operator", "rule_manual", "rule_automatic"])
        assert.equal(campaign({ delivery_mode }).delivery_mode, delivery_mode);
    assert.throws(() => campaign({ allowed_categories: [1] }), /regla/i);
    assert.throws(
        () => rule(campaign({ delivery_mode: "operator" })),
        /operador/,
    );
});
test("operador: reintento no duplica; otro identificador sí entrega, sólo una activa", () => {
    const p = campaign({ delivery_mode: "operator" });
    const assign = (key) =>
        assignPromotion({
            clientId: 1,
            promotionId: p.id,
            assignmentType: "manual",
            assignedByUserId: 3,
            manualRequestKey: key,
        });
    assign("operator:3:request-A");
    assign("operator:3:request-A");
    assign("operator:3:request-B");
    assert.equal(count("client_promotions"), 2);
    assert.equal(wallet(), 100);
});
test("dos depósitos reales generan dos beneficios; repetir eventos no duplica", () => {
    const p = campaign();
    rule(p);
    rule(p);
    deposit();
    dispatch();
    deposit();
    dispatch();
    db.prepare(
        "UPDATE rule_event_outbox SET status='pending', next_attempt_ms=0",
    ).run();
    dispatch();
    dispatch();
    assert.equal(count("client_promotions"), 2);
    assert.equal(wallet(), 100);
});
test("confirmación reserva sin acreditar; confirmar dos veces acredita una sola vez", () => {
    const p = campaign({ delivery_mode: "rule_manual" });
    rule(p);
    deposit();
    dispatch();
    assert.equal(count("client_promotions"), 0);
    assert.equal(wallet(), 0);
    const claim = db.prepare("SELECT * FROM rule_grant_claims").get();
    assert.equal(claim.status, "pending");
    assert.equal(
        approveRuleGrant({ claimId: claim.id, actorId: 3 }).changed,
        true,
    );
    assert.equal(
        approveRuleGrant({ claimId: claim.id, actorId: 3 }).changed,
        false,
    );
    assert.equal(count("client_promotions"), 1);
    assert.equal(wallet(), 100);
    assert.equal(
        db.prepare("SELECT approved_by FROM rule_grant_claims").get()
            .approved_by,
        3,
    );
});
test("pendientes reservan el límite; once_per_period sólo permite una", () => {
    const p = campaign({ delivery_mode: "rule_manual" });
    rule(p, { max_grants: 2 });
    for (let n = 0; n < 4; n++) {
        deposit();
        dispatch();
    }
    assert.equal(count("rule_grant_claims"), 2);
    const second = campaign();
    rule(second, { recurrence: "once_per_period" });
    deposit();
    dispatch();
    deposit();
    dispatch();
    assert.equal(count("client_promotions"), 1);
});
test("tramos acumulados: 1000, 1500 y 2000 entregan 1, 1 y 2", () => {
    const p = campaign();
    rule(p, threshold);
    deposit(1000);
    dispatch();
    assert.equal(count("client_promotions"), 1);
    deposit(500);
    dispatch();
    assert.equal(count("client_promotions"), 1);
    deposit(500);
    dispatch();
    assert.equal(count("client_promotions"), 2);
});
test("un depósito de 3500 alcanza tres tramos; sólo una acreditación activa", () => {
    rule(campaign(), threshold);
    deposit(3500);
    dispatch();
    assert.equal(count("client_promotions"), 3);
    assert.equal(wallet(), 100);
});
test("día operativo incluye depósitos previos a la regla sin ejecutar eventos históricos", () => {
    const p = campaign();
    deposit(700);
    rule(p, threshold);
    dispatch();
    assert.equal(count("client_promotions"), 0);
    deposit(400);
    dispatch();
    assert.equal(count("client_promotions"), 1);
});
test("desde creación excluye depósitos previos incluso creados en el mismo segundo", () => {
    const p = campaign();
    deposit(700);
    rule(p, { ...threshold, analysis_scope: "since_activation" });
    deposit(400);
    dispatch();
    assert.equal(count("client_promotions"), 0);
    deposit(600);
    dispatch();
    assert.equal(count("client_promotions"), 1);
});
test("eventos acumulados en cola usan el corte de cada depósito", () => {
    const p = campaign();
    const r = rule(p, threshold);
    const first = deposit(600);
    deposit(600);
    dispatch();
    assert.equal(count("client_promotions"), 1);
    const snapshot = db
        .prepare(
            "SELECT profile_json FROM rule_evaluation_snapshots WHERE event_key=? AND rule_id=?",
        )
        .get(`deposit_created:${first}`, r.id);
    assert.equal(JSON.parse(snapshot.profile_json).total_deposits, 600);
});
test("fallo transaccional conserva evaluación y reintento no incluye depósitos posteriores", () => {
    const p = campaign();
    const r = rule(p);
    const first = deposit(100);
    db.exec(
        "CREATE TEMP TRIGGER fail_grant BEFORE INSERT ON rule_grant_claims BEGIN SELECT RAISE(ABORT, 'TEST_FAILURE'); END",
    );
    dispatch();
    assert.equal(count("client_promotions"), 0);
    deposit(900);
    db.exec("DROP TRIGGER fail_grant");
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0").run();
    dispatch();
    const snapshot = db
        .prepare(
            "SELECT profile_json FROM rule_evaluation_snapshots WHERE event_key=? AND rule_id=?",
        )
        .get(`deposit_created:${first}`, r.id);
    assert.equal(JSON.parse(snapshot.profile_json).total_deposits, 100);
    assert.equal(count("client_promotions"), 2);
});
for (let mask = 0; mask < 16; mask++)
    test(`combinación categoría, semana, antigüedad y depósito: ${mask}`, () => {
        const p = campaign();
        rule(p, {
            conditions: [
                {
                    parameter: "current_category",
                    operator: "=",
                    value: mask & 1 ? 2 : 1,
                },
                {
                    parameter: "event_weekday",
                    operator: "=",
                    value: mask & 2 ? 1 : 4,
                },
                {
                    parameter: "registration_days",
                    operator: "<=",
                    value: mask & 4 ? -1 : 1,
                },
                {
                    parameter: "deposit_amount",
                    operator: ">=",
                    value: mask & 8 ? 101 : 100,
                },
            ],
        });
        deposit();
        dispatch();
        assert.equal(count("client_promotions"), mask === 0 ? 1 : 0);
    });
test("N días incluye la jornada del evento", () => {
    const window = (days) =>
        getRuleWindow({
            rule: { analysis_scope: "last_days", analysis_days: days },
            businessDate: day,
        });
    assert.equal(window(30).startDate, "2026-10-07");
    assert.equal(window(1).startDate, day);
});
test("simulador no modifica ninguna tabla, ni categoría ni saldos", () => {
    const p = campaign();
    const proposed = validateRuleInput(
        input(p, {
            actions: [
                { action_type: "set_category", action_value: 2 },
                { action_type: "assign_promotion", action_value: p.id },
            ],
        }),
    );
    const before = db.prepare("SELECT total_changes() n").get().n;
    const result = engine.processEvent({
        event: "deposit_created",
        clientId: 1,
        context: { deposit_amount: 100 },
        simulation: true,
        rulesOverride: [{ ...proposed, id: 0 }],
    });
    assert.equal(result.results[0].matched, true);
    assert.equal(result.results[0].actions[1].quantity, 1);
    assert.equal(db.prepare("SELECT total_changes() n").get().n, before);
    assert.equal(wallet(), 0);
});
test("archivar preserva auditoría y no permite reactivación", () => {
    const r = rule(campaign());
    rules.remove(r.id);
    assert.equal(rules.updateStatus({ id: r.id, status: "active" }).changes, 0);
    assert.ok(rules.findById(r.id).deleted_at);
});
test("no autoasignar por bandera antigua; parámetros del evento y centavos válidos", () => {
    const p = campaign();
    assert.equal(db.prepare("PRAGMA table_info(promotions)").all().some((column) => column.name === "auto_assign"), false);
    autoAssignPromotions(1);
    assert.equal(count("client_promotions"), 0);
    assert.throws(
        () =>
            validateRuleInput(input(p, { event: "machine_session_completed" })),
        /corresponde/,
    );
    assert.throws(
        () =>
            validateRuleInput(
                input(p, { ...threshold, threshold_amount: 0.001 }),
            ),
        /tramos/,
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check")[0].integrity_check, "ok");
});

test("sesión actual y acumulado sólo cuentan sesiones completadas", () => {
    function makeSession(amount, status) {
        const source = {
            ...fixture.machine_sessions[0],
            status,
            client_promotion_id: null,
            business_date: day,
            coin_in_amount: amount,
            coin_out_amount: 0,
            machine_win: amount,
            created_at: new Date(Date.now() - 1000).toISOString(),
            updated_at: new Date(Date.now() - 1000).toISOString(),
        };
        delete source.id;
        delete source.cashout_transaction_id;
        return insert(db, "machine_sessions", source);
    }
    makeSession(700, "completed");
    const p = campaign();
    rule(p, {
        event: "machine_session_completed",
        conditions: [
            { parameter: "session_coin_in", operator: "=", value: 400 },
            { parameter: "coin_in", operator: "=", value: 1100 },
        ],
    });
    const id = makeSession(400, "active");
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=?").run(
        id,
    );
    makeSession(900, "active");
    dispatch();
    assert.equal(count("client_promotions"), 1);
    const snapshot = db
        .prepare(
            "SELECT profile_json FROM rule_evaluation_snapshots ORDER BY rowid DESC LIMIT 1",
        )
        .get();
    assert.equal(JSON.parse(snapshot.profile_json).coin_in, 1100);
});
test("una reserva de depósito cancelado no acredita; reserva vencida tampoco", () => {
    const p = campaign({ delivery_mode: "rule_manual" });
    rule(p);
    const sale = deposit();
    dispatch();
    const claim = db.prepare("SELECT * FROM rule_grant_claims").get();
    db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(sale);
    assert.throws(
        () => approveRuleGrant({ claimId: claim.id, actorId: 3 }),
        /cancelado/,
    );
    assert.equal(wallet(), 0);
    db.prepare("UPDATE sales SET status='active' WHERE id=?").run(sale);
    db.prepare(
        "UPDATE promotions SET valid_until_date='2026-11-04' WHERE id=?",
    ).run(p.id);
    assert.throws(
        () => approveRuleGrant({ claimId: claim.id, actorId: 3 }),
        /terminó/,
    );
    assert.equal(count("client_promotions"), 0);
});
test("no reserva campañas futuras o inactivas", () => {
    const p = campaign();
    rule(p);
    db.prepare(
        "UPDATE promotions SET valid_from_date='2026-11-07' WHERE id=?",
    ).run(p.id);
    deposit();
    dispatch();
    assert.equal(count("rule_grant_claims"), 0);
});

test("simulación respeta prioridad de categorías sin cambiar el cliente", () => {
    const high = { id:100, name:"Alta", event:"deposit_created", analysis_scope:"business_day", conditions:[{parameter:"deposit_amount",operator:">=",value:100}], actions:[{action_type:"set_category",action_value:2}] };
    const low = { ...high, id:101, name:"Baja", actions:[{action_type:"set_category",action_value:3}] };
    const result = engine.processEvent({event:"deposit_created",clientId:1,context:{deposit_amount:100},simulation:true,rulesOverride:[high,low]});
    assert.equal(result.results[0].actions[0].simulated,true);
    assert.equal(result.results[1].actions[0].reason,"HIGHER_PRIORITY_CATEGORY_RULE_MATCHED");
    assert.equal(db.prepare("SELECT category FROM clients WHERE id=1").get().category,"1");
});
