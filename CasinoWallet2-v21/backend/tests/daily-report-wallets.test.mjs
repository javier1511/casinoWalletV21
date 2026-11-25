import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-daily-report-"));
const filename = path.join(directory, "test.sqlite");
process.env.CASINO_DB_PATH = filename;
process.env.CASINO_FINANCIAL_TEST = "1";
const { default: db } = await import("../src/database/db.js");
const { getDailyReport } = await import("../src/services/dailyReport.service.js");
const { DailyReportByDate } = await import("../src/controllers/dailyReport.controller.js");
const { salesChartByDate } = await import("../src/controllers/reporteMensual.controller.js");
const { cashBalanceByDate, cashierDailyReportByDate } = await import("../src/controllers/cashierSessions.controller.js");
const { getSalesByDate } = await import("../src/controllers/transacciones.controller.js");
after(() => {
    db.close();
    fs.unlinkSync(filename);
    fs.unlinkSync(path.join(directory, "gateway-registry.sqlite"));
    fs.rmdirSync(directory);
});

const request = (controller, query) => {
    let status;
    const data = controller({ query }, {
        status(code) {
            status = code;
            return this;
        },
        json(value) {
            return value;
        },
    });
    return { status, data };
};
const requestReport = (controller, startDate, endDate) =>
    request(controller, { startDate, endDate });

test("el reporte cuadra ventas y carteras por día operativo sin duplicar fuentes", () => {
    const fixture = JSON.parse(fs.readFileSync(
        new URL("./fixtures/session9-sanitized.json", import.meta.url),
        "utf8",
    ));
    for (const table of [
        "users", "business_days", "clients", "promotions",
        "client_promotions", "gateways", "machines",
    ]) {
        for (const row of fixture[table]) insert(db, table, row);
    }
    const businessDay = fixture.business_days[0];
    const client = fixture.clients[0];
    const day = businessDay.business_date;
    const nextDay = "2026-10-16";
    const promotionOnlyDay = "2026-10-17";
    const stamp = {
        created_date: day,
        created_time: "18:00:00",
        updated_date: day,
        updated_time: "18:00:00",
    };
    const cashierSession = insert(db, "cashier_sessions", {
        business_day_id: businessDay.id,
        user_id: businessDay.opened_by_user_id,
        opening_time: "18:00:00",
        status: "open",
        ...stamp,
    });
    const sale = {
        business_day_id: businessDay.id,
        cashier_session_id: cashierSession,
        user_id: businessDay.opened_by_user_id,
        client_id: client.id,
        nombre: client.nombre,
        card_uid: client.card_uid,
        business_date: day,
        client_register_date: client.registro,
        client_birth_date: client.nacimiento,
        client_gender: client.genero,
        usuario: "Caja de prueba",
        fecha_real: day,
        hora_real: "18:15:00",
        ...stamp,
    };
    const depositSale = insert(db, "sales", {
        ...sale, efectivo: 5000, tarjeta: 500, cortesia: 30,
        pago: 25, pago_balance: 20, pago_courtesy: 5,
    });
    const breakdown = {
        gross_cents: 550000, base_cents: 412500,
        reserve_cents: 41250, custody_cents: 371250,
    };
    insert(db, "sale_deposit_breakdown", {
        sale_id: depositSale, ...breakdown, credited_cents: 508750, play_only_cents: 137500,
    });
    const cancelledSale = insert(db, "sales", {
        ...sale, efectivo: 5500, cortesia: 500, reposicion_tarjeta: 100, status: "cancelled",
    });
    insert(db, "sale_deposit_breakdown", {
        sale_id: cancelledSale, ...breakdown, credited_cents: 508750, play_only_cents: 137500,
    });
    const replacementSale = insert(db, "sales", { ...sale, reposicion_tarjeta: 75.5 });
    const nextBusinessDay = insert(db, "business_days", {
        business_date: nextDay,
        opening_time: "18:00:00",
        status: "closed",
        opened_by_user_id: sale.user_id,
        ...stamp,
    });
    const nextCashierSession = insert(db, "cashier_sessions", {
        business_day_id: nextBusinessDay,
        user_id: sale.user_id,
        opening_time: "18:00:00",
        status: "closed",
        ...stamp,
    });
    const legacyDepositSale = insert(db, "sales", {
        ...sale, business_day_id: nextBusinessDay,
        cashier_session_id: nextCashierSession, business_date: nextDay,
        efectivo: 200,
    });
    insert(db, "sale_deposit_breakdown", {
        sale_id: legacyDepositSale,
        gross_cents: 20000, base_cents: 15000, reserve_cents: 1500, custody_cents: 13500, credited_cents: 18500,
    });

    const session = {
        machine_id: fixture.machines[0].id,
        client_id: client.id,
        client_promotion_id: fixture.client_promotions[0].id,
        business_date: day,
        started_date: nextDay,
        started_time: "02:00:00",
        status: "completed",
        denomination: 0.05,
        ...stamp,
    };
    const amounts = {
        coin_in_amount: 65, coin_out_amount: 25, machine_win: 40,
        balance_coin_in_amount: 21, balance_machine_win: 11, balance_winnings: 6,
        promotion_coin_in_amount: 25, promotion_machine_win: 12, promotion_winnings: 8,
        promotion_locked_coin_in_amount: 4, promotion_locked_machine_win: 1, promotion_locked_winnings: 2,
        promotion_withdrawable_coin_in_amount: 5, promotion_withdrawable_machine_win: 3, promotion_withdrawable_winnings: 4,
        courtesy_coin_in_amount: 10, courtesy_machine_win: 6, courtesy_winnings: 5,
    };
    insert(db, "machine_sessions", { ...session, ...amounts });
    insert(db, "machine_sessions", { ...session, ...amounts });
    insert(db, "machine_sessions", { ...session, ...amounts, status: "active" });

    for (const [activityType, cents] of [["cancelled", 1051], ["capital_expired", 2015]]) {
        insert(db, "promotion_activity", {
            promotion_id: fixture.promotions[0].id,
            client_id: client.id,
            business_date: promotionOnlyDay,
            activity_type: activityType,
            amount_cents: cents,
        });
    }
    const [daily, historical, promotionOnly, total] = getDailyReport({
        startDate: day, endDate: promotionOnlyDay,
    });
    assert.equal(daily.business_date, day);
    assert.equal(daily.totalVentas, 5500);
    assert.equal(daily.reposicion_tarjeta, 75.5);
    assert.equal(daily.netwin, 5550.5);
    assert.equal(daily.enCaja, 5050.5);
    assert.equal(daily.deposit_gross_amount, 5500);
    assert.equal(daily.deposit_base_amount, 4125);
    assert.equal(daily.deposit_reserve_amount, 412.5);
    assert.equal(daily.deposit_custody_amount, 3712.5);
    assert.equal(daily.deposit_component_amount, 1375);
    assert.equal(daily.deposit_withdrawable_amount, 3712.5);
    assert.equal(daily.deposit_play_only_amount, 1375);
    assert.equal(daily.deposit_credited_amount, 5087.5);
    assert.equal(daily.cortesia, 30);
    assert.equal(daily.pago_courtesy, 5);
    assert.equal(daily.granted_amount, fixture.client_promotions[0].granted_amount);
    for (const [field, amount] of Object.entries(amounts)) {
        assert.equal(daily[field], 2 * amount, field);
        assert.equal(total[field], 2 * amount, field);
    }
    assert.equal(historical.business_date, nextDay);
    assert.equal(historical.totalVentas, 200);
    assert.equal(historical.reposicion_tarjeta, 0);
    assert.equal(historical.deposit_reserve_amount, 15);
    assert.equal(historical.deposit_withdrawable_amount, 185);
    assert.equal(historical.deposit_play_only_amount, 0);
    assert.equal(historical.deposit_credited_amount, 185);
    assert.equal(historical.coin_in_amount, 0);
    assert.equal(promotionOnly.business_date, promotionOnlyDay);
    assert.equal(promotionOnly.promotion_cancelled_amount, 10.51);
    assert.equal(promotionOnly.promotion_expired_amount, 20.15);
    assert.equal(total.business_date, "TOTAL");
    assert.equal(total.totalVentas, 5700);
    assert.equal(total.reposicion_tarjeta, 75.5);
    assert.equal(total.deposit_custody_amount, 3847.5);
    assert.equal(total.deposit_withdrawable_amount, 3897.5);
    assert.equal(total.deposit_play_only_amount, 1375);
    assert.equal(total.deposit_credited_amount, 5272.5);
    assert.equal(total.promotion_cancelled_amount, 10.51);
    assert.equal(total.promotion_expired_amount, 20.15);
    const { status, data: monthly } = requestReport(salesChartByDate, day, promotionOnlyDay);
    assert.equal(status, 200);
    assert.equal(monthly.length, 2);
    const monthlyAmounts = {
        fondo: 0,
        efectivo: 5200,
        tarjeta: 500,
        dolares: 0,
        reposicion_tarjeta: 75.5,
        promocion: 0,
        cortesia: 30,
        pago: 25,
        pago_balance: 20,
        pago_promotion_withdrawable: 0,
        pago_courtesy: 5,
        jackpot: 0,
        totalVentas: 5700,
        netwin: 5750.5,
        enCaja: 5250.5,
    };
    assert.deepEqual(monthly[0], { month: "2026-10", ...monthlyAmounts });
    assert.deepEqual(monthly[1], { month: "TOTAL", ...monthlyAmounts });
    for (const field of Object.keys(monthlyAmounts)) {
        assert.equal(monthly[1][field], total[field], field);
    }
    const cash = request(cashBalanceByDate, { date: day });
    const shifts = requestReport(cashierDailyReportByDate, day, day);
    assert.equal(cash.status, 200);
    assert.equal(shifts.status, 200);
    for (const row of [cash.data, ...shifts.data]) {
        for (const field of ["efectivo", "reposicion_tarjeta", "netwin", "enCaja"]) {
            assert.equal(row[field], daily[field], field);
        }
    }
    const transactions = request(getSalesByDate, { business_date: day });
    assert.equal(transactions.status, 200);
    assert.equal(transactions.data.find((row) => row.id === replacementSale).reposicion_tarjeta, 75.5);
    assert.equal(transactions.data.at(-1).reposicion_tarjeta, 75.5);
});

test("se mantienen los límites de 31 días y 12 meses operativos", () => {
    assert.equal(requestReport(DailyReportByDate, "2026-10-01", "2026-10-31").status, 200);
    assert.equal(requestReport(DailyReportByDate, "2026-10-01", "2026-11-01").status, 400);
    assert.equal(requestReport(salesChartByDate, "2026-01-31", "2026-12-01").status, 200);
    assert.equal(requestReport(salesChartByDate, "2026-01-31", "2027-01-01").status, 400);
});
