import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw17-reports-"));
process.env.CASINO_DB_PATH = path.join(directory, "reports.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-10-30T07:30:00.000Z";
const { default: db } = await import("../src/database/db.js");
const { default: campaigns } = await import("../src/promotions/promotions.repository.js");
const { default: assignments } = await import("../src/promotions/clientPromotions.repository.js");
const { default: rules } = await import("../src/repositories/rules.repository.js");
const { getPromotionActivityReport } = await import("../src/promotions/promotionReport.service.js");
const { getCreatedRulesReport, getRuleReportDetails, getRuleExecutionReport } = await import("../src/services/rulesReport.service.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url)));
for (const table of ["users", "business_days", "clients"]) {
    for (const row of fixture[table]) insert(db, table, row);
}
db.prepare("UPDATE business_days SET business_date='2026-10-29' WHERE status='open'").run();
const creator = fixture.users[0].id;
const client = fixture.clients[0].id;
const date = "2026-10-29";
const period = { startDate: date, endDate: date };
const campaign = (extra = {}) => campaigns.create({
    name: "Mismo nombre", amount: 10.05, status: "active",
    valid_from_date: "2026-10-01", valid_until_date: "2026-12-31",
    created_by: creator, ...extra,
});
const assignment = (promotion, extra = {}) => assignments.create({
    client_id: client, promotion_id: promotion.id, granted_amount: promotion.amount,
    valid_from_date: promotion.valid_from_date, valid_from_time: "00:00:00",
    valid_until_date: promotion.valid_until_date, valid_until_time: null,
    ...extra,
});
const newRule = (extra = {}) => rules.create({
    name: "Regla de prueba", rule_type: "category", event: "deposit_created",
    analysis_scope: "business_day", recurrence: "once_per_period", created_by: creator,
    conditions: [{ parameter: "deposit_amount", operator: ">=", value: 10 }],
    actions: [{ action_type: "set_category", action_value: "2" }], ...extra,
});
const reportRow = (report, campaignId) => report.rows.find((row) => row.promotion_id === campaignId);

test("v20 nace sin columnas comerciales antiguas y sin movimientos importados", () => {
    const empty = new Database(":memory:");
    initializeDatabase(empty);
    assert.equal(empty.pragma("user_version", { simple: true }), 20);
    const columns = empty.prepare("PRAGMA table_info(promotions)").all().map((row) => row.name);
    for (const name of ["valid_weekdays", "new_clients_only", "allowed_categories", "auto_assign", "duration_days", "duration_hours", "rule_managed"]) {
        assert.ok(!columns.includes(name), name);
    }
    for (const table of ["clients", "users", "machine_sessions", "client_promotions", "rules", "promotion_activity"]) {
        assert.equal(empty.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total, 0);
    }
    assert.deepEqual(empty.pragma("foreign_key_check"), []);
    const identity = empty.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
    initializeDatabase(empty);
    assert.equal(empty.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value, identity);
    empty.close();
});

test("una v20 previa incorpora el desglose y la reposición sin cambiar saldos ni identidad", () => {
    const previous = new Database(":memory:");
    try {
        initializeDatabase(previous);
        previous.exec("DROP TABLE sale_deposit_breakdown; ALTER TABLE sales DROP COLUMN reposicion_tarjeta");
        insert(previous, "clients", { ...fixture.clients[0], balance: 548.57 });
        const identity = previous.prepare(
            "SELECT value FROM security_metadata WHERE key = 'instance_id'",
        ).get().value;

        initializeDatabase(previous);

        assert.equal(previous.prepare("SELECT balance FROM clients").get().balance, 548.57);
        assert.equal(previous.prepare("SELECT COUNT(*) AS total FROM sale_deposit_breakdown").get().total, 0);
        const replacementColumn = previous.pragma("table_info(sales)").find(column => column.name === "reposicion_tarjeta");
        assert.equal(replacementColumn.dflt_value, "0");
        assert.equal(previous.prepare(
            "SELECT value FROM security_metadata WHERE key = 'instance_id'",
        ).get().value, identity);
    } finally {
        previous.close();
    }
});

test("una base anterior se rechaza y conserva exactamente sus bytes", () => {
    const filename = path.join(directory, "previous.sqlite");
    const previous = new Database(filename);
    previous.exec("CREATE TABLE example(id INTEGER, amount REAL); INSERT INTO example VALUES(1, 435.75)");
    previous.close();
    const before = fs.readFileSync(filename);
    const opened = new Database(filename);
    assert.throws(() => initializeDatabase(opened), /BASE_ANTERIOR_NO_COMPATIBLE/);
    opened.close();
    assert.deepEqual(fs.readFileSync(filename), before);
});

test("setup selecciona la base nueva, conserva .env y repetirlo no borra datos", () => {
    const backend = path.join(directory, "installation", "backend");
    fs.mkdirSync(path.join(backend, "src/database"), { recursive: true });
    fs.mkdirSync(path.join(backend, "scripts"));
    fs.cpSync(fileURLToPath(new URL("../src/database/", import.meta.url)), path.join(backend, "src/database"), { recursive: true });
    fs.copyFileSync(new URL("../scripts/crear_base_nueva.cjs", import.meta.url), path.join(backend, "scripts/crear_base_nueva.cjs"));
    fs.writeFileSync(path.join(backend, "package.json"), '{"type":"module"}');
    const env = "CASINO_DB_PATH=../data/old.sqlite\nJWT_SECRET=fixture-only\n";
    fs.writeFileSync(path.join(backend, ".env"), env);
    const previousPath = path.join(directory, "previous-selected.sqlite");
    const previousDatabase = new Database(previousPath);
    previousDatabase.exec("CREATE TABLE old_data(value TEXT); INSERT INTO old_data VALUES('conservar')");
    previousDatabase.close();
    const oldBytes = fs.readFileSync(previousPath);
    fs.writeFileSync(path.join(backend, "database.config.json"), JSON.stringify({ schemaVersion: 17, path: previousPath }));
    const script = path.join(backend, "scripts/crear_base_nueva.cjs");
    const options = { env: { ...process.env, NODE_PATH: fileURLToPath(new URL("../node_modules", import.meta.url)) }, encoding: "utf8" };
    const run = spawnSync(process.execPath, [script], options);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(fs.readFileSync(previousPath), oldBytes);
    assert.equal(fs.readdirSync(backend).filter(name => name.startsWith("database.config.json.") && name.endsWith(".bak")).length, 1);
    const selected = JSON.parse(fs.readFileSync(path.join(backend, "database.config.json")));
    assert.equal(selected.path, "../data/casino_v20.sqlite");
    const filename = path.resolve(backend, selected.path);
    const audit = new Database(`${filename}.audit.sqlite`, { readonly: true, fileMustExist: true });
    assert.ok(audit.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_metadata'").get());
    assert.equal(audit.prepare("SELECT COUNT(*) FROM audit_records").pluck().get(), 0);
    audit.close();
    const newDb = new Database(filename);
    newDb.prepare("INSERT INTO security_metadata(key,value) VALUES('test','keep')").run();
    newDb.close();
    fs.mkdirSync(path.join(backend, "src/config"));
    for (const name of ["paths.js", "databasePath.js"]) fs.copyFileSync(new URL(`../src/config/${name}`, import.meta.url), path.join(backend, "src/config", name));
    const dotenvSource = fileURLToPath(new URL("../node_modules/dotenv", import.meta.url));
    fs.cpSync(dotenvSource, path.join(backend, "node_modules/dotenv"), { recursive: true });
    const selectionCheck = spawnSync(process.execPath, ["--input-type=module", "-e", `import { databasePath } from ${JSON.stringify(pathToFileURL(path.join(backend, "src/config/databasePath.js")).href)}; console.log(databasePath);`], {
        ...options,
        env: { ...options.env, CASINO_FINANCIAL_TEST: "0", CASINO_DB_PATH: path.join(directory, "old.sqlite") },
    });
    assert.equal(selectionCheck.status, 0, selectionCheck.stderr);
    assert.equal(selectionCheck.stdout.trim(), filename);
    const before = fs.readFileSync(filename);
    assert.equal(spawnSync(process.execPath, [script], options).status, 0);
    assert.deepEqual(fs.readFileSync(filename), before);
    assert.equal(fs.readFileSync(path.join(backend, ".env"), "utf8"), env);
});

test("setup demo prepara y selecciona pares A/B nuevos explícitamente, sin heredar credenciales ni sobrescribir archivos", () => {
    const backend = path.join(directory, "demo-installation", "backend");
    fs.mkdirSync(path.join(backend, "src/database"), { recursive: true });
    fs.mkdirSync(path.join(backend, "scripts"));
    fs.cpSync(fileURLToPath(new URL("../src/database/", import.meta.url)), path.join(backend, "src/database"), { recursive: true });
    fs.copyFileSync(new URL("../scripts/crear_base_nueva.cjs", import.meta.url), path.join(backend, "scripts/crear_base_nueva.cjs"));
    fs.writeFileSync(path.join(backend, "package.json"), '{"type":"module"}');
    const env = "CASINO_DB_PATH=../data/old.sqlite\nJWT_SECRET=fixture-only\n";
    const envFile = path.join(backend, ".env");
    fs.writeFileSync(envFile, env);
    const priorA = path.join(directory, "demo-prev.sqlite");
    const priorB = `${priorA}.audit.sqlite`;
    const previous = new Database(priorA);
    initializeDatabase(previous);
    previous.prepare("INSERT INTO gateway_credentials(device_id,secret_encrypted,assigned_ip,assigned_port) VALUES(?,?,?,?)").run("fixture-device", "encrypted-fixture-only", "192.0.2.44", 3001);
    previous.prepare("INSERT INTO security_metadata(key,value) VALUES('fixture','keep')").run();
    previous.close();
    const auditSchema = fs.readFileSync(new URL("../src/database/schemaAudit.sql", import.meta.url), "utf8");
    const oldSnapshot = new Database(priorB);
    oldSnapshot.exec(auditSchema);
    oldSnapshot.prepare("INSERT INTO audit_clients(id,name) VALUES(1,'CLIENTE ANTERIOR DE PRUEBA')").run();
    oldSnapshot.close();
    const priorBytes = [fs.readFileSync(priorA), fs.readFileSync(priorB)];
    const configFile = path.join(backend, "database.config.json");
    const originalConfig = JSON.stringify({ schemaVersion: 20, path: priorA });
    fs.writeFileSync(configFile, originalConfig);

    const script = path.join(backend, "scripts/crear_base_nueva.cjs");
    const options = { env: { ...process.env, NODE_PATH: fileURLToPath(new URL("../node_modules", import.meta.url)) }, encoding: "utf8" };
    const run = (...args) => spawnSync(process.execPath, [script, ...args], options);
    const checkCleanPair = target => {
        const a = new Database(target, { readonly: true, fileMustExist: true });
        const b = new Database(`${target}.audit.sqlite`, { readonly: true, fileMustExist: true });
        try {
            assert.equal(a.pragma("integrity_check", { simple: true }), "ok");
            assert.equal(b.pragma("integrity_check", { simple: true }), "ok");
            assert.equal(a.prepare("SELECT COUNT(*) FROM gateway_credentials").pluck().get(), 0);
            assert.equal(a.prepare("SELECT COUNT(*) FROM users").pluck().get(), 0);
            assert.equal(a.prepare("SELECT COUNT(*) FROM sales").pluck().get(), 0);
            assert.ok(a.prepare("SELECT value FROM security_metadata WHERE key='gateway_registry_imported'").get(), "La demo omite importar el registro técnico anterior");
            assert.equal(b.prepare("SELECT COUNT(*) FROM audit_clients").pluck().get(), 0);
            assert.equal(b.prepare("SELECT COUNT(*) FROM audit_records").pluck().get(), 0);
        } finally { a.close(); b.close(); }
    };

    const prepared = path.join(directory, "demo-prepared.sqlite");
    const prepareResult = run("--demo", "--prepare", prepared);
    assert.equal(prepareResult.status, 0, prepareResult.stderr);
    checkCleanPair(prepared);
    assert.equal(fs.readFileSync(configFile, "utf8"), originalConfig, "Preparar no selecciona una base");
    assert.equal(fs.readdirSync(backend).filter(name => name.startsWith("database.config.json.") && name.endsWith(".bak")).length, 0);

    const selected = path.join(directory, "demo-selected.sqlite");
    const selectResult = run("--demo", selected);
    assert.equal(selectResult.status, 0, selectResult.stderr);
    checkCleanPair(selected);
    const selectedConfig = fs.readFileSync(configFile, "utf8");
    assert.equal(path.resolve(backend, JSON.parse(selectedConfig).path), selected);
    const backups = fs.readdirSync(backend).filter(name => name.startsWith("database.config.json.") && name.endsWith(".bak"));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(backend, backups[0]), "utf8"), originalConfig);
    assert.equal(fs.readFileSync(envFile, "utf8"), env);
    assert.deepEqual([fs.readFileSync(priorA), fs.readFileSync(priorB)], priorBytes);

    const existingBytes = [fs.readFileSync(selected), fs.readFileSync(`${selected}.audit.sqlite`)];
    assert.notEqual(run("--demo", selected).status, 0, "La demo exige un destino completamente nuevo");
    assert.equal(fs.readFileSync(configFile, "utf8"), selectedConfig);
    assert.deepEqual([fs.readFileSync(selected), fs.readFileSync(`${selected}.audit.sqlite`)], existingBytes);
    const orphan = path.join(directory, "demo-existing-b.sqlite");
    const onlyB = new Database(`${orphan}.audit.sqlite`);
    onlyB.exec(auditSchema);
    onlyB.close();
    assert.notEqual(run("--demo", orphan).status, 0, "La existencia de B también bloquea el destino");
    assert.equal(fs.existsSync(orphan), false);
    assert.equal(fs.readFileSync(configFile, "utf8"), selectedConfig);
});

test("campañas del mismo nombre se reportan por ID y conservan centavos", () => {
    const first = campaign({ amount: 1.01 });
    const second = campaign({ amount: 2.02 });
    assignment(first); assignment(second);
    const report = getPromotionActivityReport(period);
    assert.equal(reportRow(report, first.id).assigned_cents, 101);
    assert.equal(reportRow(report, second.id).assigned_cents, 202);
    assert.equal(report.totals.assigned_cents, 303);
    assert.equal(report.totals.activated_cents, 0);
});

test("asignación, activación y actividad posterior pertenecen a sus propias jornadas", () => {
    const p = campaign();
    const a = assignment(p);
    db.prepare("UPDATE client_promotions SET status='active',activated_date=?,updated_date=? WHERE id=?").run("2026-10-30", "2026-10-30", a.id);
    db.prepare("UPDATE client_promotions SET wagered_amount=1.15,remaining_amount=8.90,gross_winnings_amount=0.75,updated_date=? WHERE id=?").run("2026-10-31", a.id);
    const firstDay = reportRow(getPromotionActivityReport(period), p.id);
    assert.equal(firstDay.assigned_cents, 1005);
    assert.equal(firstDay.activated_cents, 0);
    assert.equal(firstDay.wagered_cents, 0);
    const activation = reportRow(getPromotionActivityReport({ startDate: "2026-10-30", endDate: "2026-10-30" }), p.id);
    assert.equal(activation.activated_cents, 1005);
    assert.equal(activation.assigned_cents, 0);
    const later = reportRow(getPromotionActivityReport({ startDate: "2026-10-31", endDate: "2026-10-31" }), p.id);
    assert.equal(later.wagered_cents, 115);
    assert.equal(later.won_cents, 75);
    assert.equal(later.activated_cents, 0);
    const balances = getPromotionActivityReport(period).currentBalances.find((row) => row.promotion_id === p.id);
    assert.equal(balances.active_cents, 890);
});

test("reintentar la misma actualización no duplica; rollback revierte también el movimiento", () => {
    const p = campaign(); const a = assignment(p);
    db.prepare("UPDATE client_promotions SET wagered_amount=0.25 WHERE id=?").run(a.id);
    const before = db.prepare("SELECT * FROM promotion_activity WHERE client_promotion_id=?").all(a.id);
    db.prepare("UPDATE client_promotions SET wagered_amount=0.25 WHERE id=?").run(a.id);
    assert.deepEqual(db.prepare("SELECT * FROM promotion_activity WHERE client_promotion_id=?").all(a.id), before);
    assert.throws(() => db.transaction(() => {
        db.prepare("UPDATE client_promotions SET wagered_amount=0.75 WHERE id=?").run(a.id);
        throw new Error("ROLLBACK_TEST");
    })(), /ROLLBACK_TEST/);
    assert.deepEqual(db.prepare("SELECT * FROM promotion_activity WHERE client_promotion_id=?").all(a.id), before);
});

test("una reserva de regla no se informa como capital activado", () => {
    const p = campaign({ delivery_mode: "rule_manual" });
    const rule = newRule({ actions: [{ action_type: "assign_promotion", action_value: p.id }] });
    insert(db, "rule_grant_claims", { client_id: client, promotion_id: p.id, rule_id: rule.id, event_key: "event-test", grant_key: "claim-test", business_date: date, amount: 10.05, status: "pending", evidence_json: "{}", created_at: new Date().toISOString() });
    const report = getPromotionActivityReport(period);
    const row = reportRow(report, p.id);
    assert.equal(row.reserved_cents, 1005);
    assert.equal(row.assigned_cents, 0);
    assert.equal(row.activated_cents, 0);
    assert.equal(report.currentBalances.find((item) => item.promotion_id === p.id).pending_cents, 1005);
});

test("el reporte de creación incluye actor, día operativo y reglas archivadas con detalles", () => {
    const p = campaign({ delivery_mode: "rule_automatic" });
    const rule = newRule({ name: "Detalle archivado", actions: [{ action_type: "assign_promotion", action_value: p.id }] });
    assert.equal(rule.created_business_date, date);
    assert.equal(rule.created_date, "2026-10-30");
    assert.equal(rule.created_by, creator);
    rules.remove(rule.id);
    const report = getCreatedRulesReport({ ...period, search: String(rule.id), status: "archived", campaignId: String(p.id) });
    assert.equal(report.total, 1);
    assert.ok(report.rows[0].creator_name);
    const detail = getRuleReportDetails(String(rule.id));
    assert.equal(detail.conditions.length, 1);
    assert.equal(detail.actions.length, 1);
    assert.equal(detail.campaigns[0].delivery_mode, "rule_automatic");
    assert.equal(getCreatedRulesReport({ startDate: "2026-10-30", endDate: "2026-10-30", search: String(rule.id) }).total, 0);
});

test("las fechas de ejecución no se confunden con las fechas de creación", () => {
    const rule = newRule();
    insert(db, "rule_evaluation_audit", { rule_id: rule.id, event_key: "deposit_created:1000", client_id: client, business_date: "2026-11-01", result_json: JSON.stringify({ matched: true, actions: [{ executed: false, reason: "BENEFIT_ALREADY_GRANTED" }] }), created_at: "2026-11-02T04:00:00Z" });
    assert.equal(getRuleExecutionReport(rule.id, period).total, 0);
    const executions = getRuleExecutionReport(rule.id, { startDate: "2026-11-01", endDate: "2026-11-01" });
    assert.equal(executions.total, 1);
    assert.equal(executions.rows[0].result.actions[0].executed, false);
});

for (const query of [{}, { startDate: "2026-02-30", endDate: "2026-03-01" }, { startDate: date, endDate: "2026-10-28" }]) {
    test(`rechaza rango inválido ${JSON.stringify(query)}`, () => {
        assert.throws(() => getPromotionActivityReport(query), { status: 400 });
        assert.throws(() => getCreatedRulesReport(query), { status: 400 });
    });
}
for (const query of [{ page: "0" }, { page: "1.5" }, { pageSize: "1000" }, { status: "deleted" }, { event: "unknown" }, { campaignId: "1 OR 1=1" }]) {
    test(`rechaza filtro inválido ${JSON.stringify(query)}`, () => {
        assert.throws(() => getCreatedRulesReport({ ...period, ...query }), { status: 400 });
    });
}
test("paginación estable y búsquedas no interpretan SQL", () => {
    const first = getCreatedRulesReport({ ...period, pageSize: "1" });
    const second = getCreatedRulesReport({ ...period, pageSize: "1", page: "2" });
    assert.equal(first.total, second.total);
    assert.notEqual(first.rows[0].id, second.rows[0].id);
    assert.equal(getCreatedRulesReport({ ...period, search: "' OR 1=1 --" }).total, 0);
});
test("period_days antiguo no introduce un alcance implícito en nuevas reglas", () => {
    assert.throws(() => validateRuleInput({ name: "Legacy", rule_type: "category", event: "deposit_created", period_days: 30, conditions: [{ parameter: "deposit_amount", operator: ">=", value: 10 }], actions: [{ action_type: "set_category", action_value: 2 }] }), /period_days/);
});
test("cancelación, vencimiento, premios y liberación registran centavos por separado", () => {
    const p = campaign(); const a = assignment(p);
    db.prepare("UPDATE client_promotions SET gross_winnings_amount=1.55,released_winnings_amount=0.75,expired_remaining_amount=0.05,forfeited_winnings_amount=0.25,replayed_winnings_amount=0.30 WHERE id=?").run(a.id);
    db.prepare("UPDATE client_promotions SET status='cancelled',remaining_amount=0 WHERE id=?").run(a.id);
    const row = reportRow(getPromotionActivityReport(period), p.id);
    assert.equal(row.won_cents, 155);
    assert.equal(row.released_cents, 75);
    assert.equal(row.capital_expired_cents, 5);
    assert.equal(row.winnings_expired_cents, 25);
    assert.equal(row.replayed_cents, 30);
    assert.equal(row.cancelled_cents, 1005);
    for (const amount of Object.values(getPromotionActivityReport(period).totals)) assert.ok(Number.isSafeInteger(amount));
});
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
