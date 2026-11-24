import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-audit-parity-"));
process.env.CASINO_DB_PATH = path.join(directory, "production.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-10-16T01:00:00.000Z";
process.env.JWT_SECRET = "audit-parity-test-secret-not-a-credential";

const { default: production } = await import("../src/database/db.js");
const { synchronizeAudit, withAuditSnapshot } = await import("../src/audit/auditStore.service.js");
const { withReportDatabase } = await import("../src/audit/auditReportContext.js");
const { installReportViews } = await import("../src/audit/auditReportProjection.js");
const { DailyReportByDate } = await import("../src/controllers/dailyReport.controller.js");
const { salesChartByDate } = await import("../src/controllers/reporteMensual.controller.js");
const { cashierDailyReportByDate } = await import("../src/controllers/cashierSessions.controller.js");
const { clientsDailyKpisByDate, clientsKpisByDate } = await import("../src/controllers/clientsKpis.controller.js");
const { machineSessionsReportByDate } = await import("../src/gateway/machine.dailyReportByDate.js");
const { machineSessionsReportByMonth } = await import("../src/gateway/machines.reporteMensual.js");
const { promotionReportByDate } = await import("../src/promotions/clientePromotionReportByDate.controller.js");
const { getAllPromotionByDate } = await import("../src/promotions/promotions.controller.js");
const { getSalesByDate } = await import("../src/controllers/transacciones.controller.js");
const { getSalesAuditByDate } = await import("../src/controllers/sales.controller.js");
const { listReceipts } = await import("../src/services/digitalReceipts.service.js");
const { createdRulesReport, ruleReportDetails, ruleExecutionReport } = await import("../src/controllers/rulesReport.controller.js");
const { getRuleCatalog } = await import("../src/controllers/rules.controller.js");
const { default: rules } = await import("../src/repositories/rules.repository.js");
const { analyticsReportHandlers } = await import("../src/operations/operations.routes.js");

after(() => {
    production.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

const day = "2026-10-15";
const period = { startDate: day, endDate: day };
const stamp = {
    created_date: day, created_time: "18:00:00",
    updated_date: day, updated_time: "18:00:00",
};
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url), "utf8"));

function request(name, controller, filters = {}, params = {}) {
    let status = 200;
    let data;
    controller({ query: { ...period, ...filters }, params }, {
        status(code) {
            status = code;
            return this;
        },
        set() {},
        json(value) { data = value; },
    });
    assert.equal(status, 200, `${name}: ${data?.message ?? ""}`);
    return JSON.parse(JSON.stringify(data, (key, value) => {
        return ["generatedAt", "ageSeconds", "metersAgeMs"].includes(key) ? undefined : value;
    }));
}

function comparePublishedReports(published, original) {
    const omitPrivateFields = (report) => JSON.parse(JSON.stringify(report, (key, value) => {
        const privateFields = ["card_uid", "curp", "nacimiento", "client_birth_date", "rawFrame", "internalTrace"];
        return privateFields.includes(key) ? undefined : value;
    }));
    for (const name of Object.keys(original)) {
        assert.deepEqual(omitPrivateFields(published[name]), omitPrivateFields(original[name]), name);
    }
}

test("B conserva las mismas consultas de A sobre su generación publicada", async () => {
    for (const table of ["users", "business_days", "clients", "promotions", "client_promotions", "gateways", "machines"]) {
        for (const row of fixture[table]) insert(production, table, row);
    }
    const owner = fixture.users[0];
    const client = fixture.clients[0];
    const machine = fixture.machines[0];
    const promotion = fixture.promotions[0];
    const assignment = fixture.client_promotions[0];
    production.prepare("UPDATE promotions SET delivery_mode = 'rule_automatic' WHERE id = ?").run(promotion.id);
    const businessDayId = fixture.business_days[0].id;
    const cashierSessionId = insert(production, "cashier_sessions", {
        business_day_id: businessDayId, user_id: owner.id, opening_time: "18:00:00",
        status: "open", ...stamp,
    });
    const sale = {
        business_day_id: businessDayId, cashier_session_id: cashierSessionId,
        user_id: owner.id, client_id: client.id, nombre: client.nombre,
        card_uid: client.card_uid, business_date: day, client_register_date: client.registro,
        client_birth_date: client.nacimiento, client_gender: client.genero,
        usuario: owner.username, fecha_real: day, hora_real: "18:20:00", efectivo: 5500,
        cortesia: 50, reposicion_tarjeta: 75, ...stamp,
    };
    const saleId = insert(production, "sales", sale);
    insert(production, "sales", {
        ...sale, efectivo: 125, status: "cancelled", cancelled_by_user_id: owner.id,
        cancelled_date: day, cancelled_time: "18:25:00", cancellation_reason: "Prueba de cancelación",
    });
    insert(production, "sale_deposit_breakdown", {
        sale_id: saleId, gross_cents: 550000, base_cents: 412500,
        reserve_cents: 41250, custody_cents: 371250, credited_cents: 508750,
    });
    const machineSessionId = insert(production, "machine_sessions", {
        ...fixture.machine_sessions[0], ...stamp, business_date: day, status: "completed",
        started_date: day, started_time: "18:30:00", ended_date: day, ended_time: "19:00:00",
        coin_in_amount: 125, coin_out_amount: 55, machine_win: 70,
        balance_coin_in_amount: 45, balance_winnings: 11.5, promotion_coin_in_amount: 35,
        courtesy_coin_in_amount: 45, had_incident: 1,
    });
    const sessionCreatedAt = fixture.machine_sessions[0].created_at;
    insert(production, "session_operating_context", {
        session_id: machineSessionId, session_created_at: sessionCreatedAt,
        zone: "Zona a la apertura", captured_at: sessionCreatedAt,
    });
    const causeEventId = insert(production, "machine_session_events", {
        session_id: machineSessionId, event_type: "cashout_confirmed_source_pending",
        detail_json: JSON.stringify({ causeCode: "SOURCE_PRIZE_ORIGIN_AMBIGUOUS" }), created_at: sessionCreatedAt,
    });
    insert(production, "machine_telemetry", {
        machine_id: machine.id, received_at: sessionCreatedAt,
        payload_json: JSON.stringify({ online: true, meterDelivery: { pending: 3 }, rawFrame: "private-telemetry-marker" }),
    });
    production.prepare("UPDATE client_promotions SET wagered_amount = 65.55 WHERE id = ?").run(assignment.id);
    const rule = rules.create({
        name: "Regla de prueba", rule_type: "category", event: "deposit_created",
        analysis_scope: "business_day", recurrence: "once_per_period", created_by: owner.id,
        conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }],
        actions: [{ action_type: "assign_promotion", action_value: String(promotion.id) }],
    });
    insert(production, "rule_evaluation_audit", {
        rule_id: rule.id, client_id: client.id, business_date: day, event_key: "test-event",
        created_at: sessionCreatedAt,
        result_json: JSON.stringify({ rule_id: rule.id, matched: true, internalTrace: "private-rule-marker" }),
    });

    const reports = [
        ["daily", DailyReportByDate],
        ["monthly", salesChartByDate],
        ["cashiers", cashierDailyReportByDate, { userId: owner.id }],
        ["clientKPIs", clientsKpisByDate, { card_uid: client.card_uid }],
        ["clientKPIsDaily", clientsDailyKpisByDate, { card_uid: client.card_uid }],
        ["clientKPIsUnknownCard", clientsKpisByDate, { card_uid: "FA000000" }],
        ["machinesDaily", machineSessionsReportByDate, { machine_id: machine.id, zone: "Zona a la apertura" }],
        ["machinesMonthly", machineSessionsReportByMonth, { machine_id: machine.id }],
        ["promotions", promotionReportByDate],
        ["promotionCatalog", getAllPromotionByDate],
        ["transactions", getSalesByDate, { business_date: day }],
        ["cancelledSales", getSalesAuditByDate, { business_date: day }],
        ["receipts", (req, res) => res.json(listReceipts(owner, req.query, { allUsers: true })), { business_date: day }],
        ["rules", createdRulesReport],
        ["ruleCatalog", getRuleCatalog],
        ["ruleDetails", ruleReportDetails, {}, { ruleId: rule.id }],
        ["ruleExecutions", ruleExecutionReport, {}, { ruleId: rule.id }],
        ...Object.entries(analyticsReportHandlers).map(([name, handler]) => [name, handler]),
    ];
    const readReports = () => Object.fromEntries(reports.map(([name, handler, filters, params]) => [
        name, request(name, handler, filters, params),
    ]));

    await synchronizeAudit(owner);
    const viewsFromA = readReports();
    assert.equal(viewsFromA.daily[0].deposit_credited_amount, 5087.50);
    assert.equal(viewsFromA.daily[0].balance_coin_in_amount, 45);
    assert.equal(viewsFromA.monthly[0].efectivo, 5500);
    assert.equal(viewsFromA.cashiers[0].reposicion_tarjeta, 75);
    assert.equal(viewsFromA.clientKPIs[0].efectivo, 5500);
    assert.equal(viewsFromA.clientKPIsDaily[0].efectivo, 5500);
    assert.equal(viewsFromA.clientKPIsUnknownCard.length, 1);
    assert.equal(viewsFromA.machinesDaily[0].id, machineSessionId);
    assert.ok(Math.abs(viewsFromA.machinesMonthly[0].play_time_seconds - 1800) <= 1);
    assert.equal(viewsFromA.sessions.data.rows[0].zone, "Zona a la apertura");
    assert.equal(viewsFromA.registrations.data.summary.total, 1);
    assert.ok(viewsFromA.zones.data.rows.some((row) => row.zone === "Zona a la apertura"));
    assert.equal(viewsFromA["client-machines"].data.total, 1);
    assert.equal(viewsFromA.health.data.rows[0].id, machine.id);
    assert.equal(viewsFromA.promotions.totals.wagered_cents, 1000);
    assert.equal(viewsFromA.promotionCatalog[0].id, promotion.id);
    assert.equal(viewsFromA.incidents.data.total, 1);
    assert.equal(viewsFromA.cancelledSales.data.total, 1);
    assert.equal(viewsFromA.receipts.length, 2);
    assert.equal(viewsFromA.rules.rows[0].name, "Regla de prueba");
    assert.equal(viewsFromA.ruleDetails.campaigns[0].id, promotion.id);
    assert.equal(viewsFromA.ruleExecutions.rows[0].result.matched, true);
    const readB = () => withAuditSnapshot((db) => {
        installReportViews(db);
        return withReportDatabase(db, readReports);
    });
    const published = readB();
    assert.equal(published.clientKPIs[0].efectivo, 5500);
    assert.equal(published.clientKPIs[0].card_uid, null);
    assert.equal(published.clientKPIs[0].curp, null);
    assert.equal(published.clientKPIs[0].nacimiento, null);
    assert.equal(published.transactions[0].card_uid, null);
    assert.equal(published.sessions.data.rows[0].card_uid, null);
    assert.equal(published.health.data.rows[0].telemetry.rawFrame, undefined);
    assert.equal(published.ruleExecutions.rows[0].result.internalTrace, undefined);
    comparePublishedReports(published, viewsFromA);

    production.prepare("UPDATE sales SET efectivo = 5600 WHERE id = ?").run(saleId);
    production.prepare("UPDATE machine_sessions SET balance_coin_in_amount = 50 WHERE id = ?").run(machineSessionId);
    production.prepare("UPDATE machine_session_events SET detail_json = ? WHERE id = ?")
        .run(JSON.stringify({ causeCode: "SESSION_CREDIT_METERS_CHANGED" }), causeEventId);
    const updatedViewsFromA = readReports();
    assert.equal(updatedViewsFromA.daily[0].balance_coin_in_amount, 50);
    assert.equal(updatedViewsFromA.clientKPIs[0].efectivo, 5600);
    assert.notEqual(updatedViewsFromA.sessions.data.rows[0].source_issue, viewsFromA.sessions.data.rows[0].source_issue);
    comparePublishedReports(readB(), viewsFromA);
    await synchronizeAudit(owner);
    comparePublishedReports(readB(), updatedViewsFromA);
});
