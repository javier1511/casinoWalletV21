import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-cashier-fund-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
const { default: db } = await import("../src/database/db.js");
const { registerCashierFund, listCashierFunds } = await import("../src/services/cashierFunds.service.js");
const { findDailySales, findMonthlySales } = await import("../src/repositories/salesReport.repository.js");
const { cashierDailyReportByDate, cashBalanceByDate } = await import("../src/controllers/cashierSessions.controller.js");
const { extractReportProjection } = await import("../src/audit/auditReportProjection.js");
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

const date = "2026-11-26";
const stamp = { created_date: date, created_time: "10:00:00", updated_date: date, updated_time: "10:00:00" };
const admin = insert(db, "users", { username: "CAJERO PRUEBA", password: "fixture", role: "admin", ...stamp });
configureSyntheticOperationsFixture(db,admin);
const other = insert(db, "users", { username: "OTRA CAJA", password: "fixture", role: "user", ...stamp });
const day = insert(db, "business_days", { business_date: date, status: "open", opening_time: "09:00:00", opened_by_user_id: admin, ...stamp });
const session = insert(db, "cashier_sessions", { business_day_id: day, user_id: admin, opening_time: "10:00:00", status: "open", ...stamp });
const request = (controller, query) => {
    let status, result;
    controller({ query }, { status(code) { status = code; return this; }, json(data) { result = data; } });
    assert.equal(status, 200);
    return result;
};

test("el fondo se registra sin cliente, no duplica y aparece en reportes aunque no existan ventas", () => {
    const payload = { cashierSessionId: session, amountCents: 100000, requestKey: "fondo-de-prueba-001" };
    assert.throws(() => registerCashierFund(other, payload), /sesión propia/);
    const first = registerCashierFund(admin, payload);
    assert.equal(registerCashierFund(admin, payload).id, first.id);
    assert.throws(() => registerCashierFund(admin, { ...payload, amountCents: 200000 }), /otros datos/);
    assert.equal(db.prepare("SELECT COUNT(*) FROM clients").pluck().get(), 0);
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(), 0);
    assert.equal(listCashierFunds(admin, session).length, 1);
    const range = { startDate: date, endDate: date };
    for (const result of [findDailySales(range)[0], findMonthlySales(range)[0], request(cashierDailyReportByDate, range)[0], request(cashBalanceByDate, { date })]) {
        assert.equal(result.fondo, 1000);
        assert.equal(result.enCaja, 1000);
        assert.equal(result.netwin, 0);
        assert.equal(result.efectivo, 0);
    }
    const projection = extractReportProjection(db).tables.find((table) => table.table === "cashier_fund_movements");
    assert.equal(projection.rows.length, 1);
    assert.equal(JSON.parse(projection.rows[0]).amount_cents, 100000);
    assert.equal(JSON.parse(projection.rows[0]).request_key, undefined);
    db.prepare("UPDATE cashier_sessions SET status='closed' WHERE id=?").run(session);
    assert.equal(registerCashierFund(admin, payload).id, first.id);
    assert.throws(() => registerCashierFund(admin, { ...payload, requestKey: "fondo-de-prueba-002" }), /sesión propia/);
});
