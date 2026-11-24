import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import Database from "better-sqlite3";
import ExcelJS from "exceljs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-audit-reports-"));
const filename = path.join(directory, "production.sqlite");
process.env.CASINO_DB_PATH = filename;
process.env.CASINO_FINANCIAL_TEST = "1";
const { default: production } = await import("../src/database/db.js");
const { createReceipt } = await import("../src/services/digitalReceipts.service.js");
const { synchronizeAudit } = await import("../src/audit/auditStore.service.js");
const {
    exportAuditArchive, exportAuditReport, exportAuditTickets, getAuditReport,
    getAuditTicket, listAuditFacts, listAuditTickets,
} = await import("../src/audit/auditReports.service.js");

after(() => {
    production.close();
    for (const name of fs.readdirSync(directory)) {
        fs.unlinkSync(path.join(directory, name));
    }
    fs.rmdirSync(directory);
});

function capture() {
    const chunks = [];
    return {
        stream: new Writable({
            write(chunk, _, done) {
                chunks.push(chunk);
                done();
            },
        }),
        bytes: () => Buffer.concat(chunks),
    };
}

const operatingDate = "2026-10-15";
const range = { startDate: operatingDate, endDate: operatingDate };
const stamp = {
    created_date: operatingDate, created_time: "18:00:00",
    updated_date: operatingDate, updated_time: "18:00:00",
};
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url), "utf8"));

test("B conserva originales y concilia los ajustes en reportes, detalle y exportaciones", async () => {
    for (const table of ["users", "business_days", "clients", "gateways", "machines"]) {
        for (const row of fixture[table]) insert(production, table, row);
    }
    const owner = fixture.users[0];
    const client = fixture.clients[0];
    const businessDayId = fixture.business_days[0].id;
    const hiddenClientId = insert(production, "clients", {
        ...client, id: 2, nombre: "Cliente excluido de prueba", celular: "TEST-2",
        curp: "TEST-2", card_uid: "1234ABCD",
    });
    const cashierSessionId = insert(production, "cashier_sessions", {
        business_day_id: businessDayId, user_id: owner.id, opening_time: "18:00:00",
        status: "open", ...stamp,
    });
    const sale = {
        business_day_id: businessDayId, cashier_session_id: cashierSessionId,
        user_id: owner.id, client_id: client.id, nombre: client.nombre,
        card_uid: client.card_uid, business_date: operatingDate,
        client_register_date: client.registro, client_birth_date: client.nacimiento,
        client_gender: client.genero, usuario: owner.username, fecha_real: operatingDate,
        hora_real: "18:20:00", ...stamp,
    };
    const saleId = insert(production, "sales", { ...sale, efectivo: 5500, cortesia: 100 });
    insert(production, "sale_deposit_breakdown", {
        sale_id: saleId, gross_cents: 550000, base_cents: 412500,
        reserve_cents: 41250, custody_cents: 371250, credited_cents: 508750, play_only_cents: 137500,
    });
    const receipt = createReceipt(saleId);
    const payoutId = insert(production, "sales", { ...sale, pago: 300, pago_balance: 300 });
    const replacementId = insert(production, "sales", { ...sale, reposicion_tarjeta: 75.5 });
    const hiddenId = insert(production, "sales", {
        ...sale, client_id: hiddenClientId, efectivo: 4500, reposicion_tarjeta: 40,
    });
    insert(production, "sale_deposit_breakdown", {
        sale_id: hiddenId, gross_cents: 450000, base_cents: 337500,
        reserve_cents: 33750, custody_cents: 303750, credited_cents: 416250,
    });
    const sessionId = insert(production, "machine_sessions", {
        machine_id: fixture.machines[0].id, client_id: client.id, business_date: operatingDate,
        started_date: "2026-10-16", started_time: "02:00:00", status: "completed",
        denomination: 0.05, coin_in_amount: 125, coin_out_amount: 55, machine_win: 70,
        balance_coin_in_amount: 45, balance_winnings: 11.5,
        promotion_machine_win: 60, courtesy_machine_win: 10, cashout_amount: 55, ...stamp,
    });
    insert(production, "machine_fund_loads", {
        machine_session_id: sessionId, machine_id: fixture.machines[0].id,
        gateway_id: fixture.gateways[0].id, client_id: client.id, requested_amount: 125,
        balance_amount: 125, requested_date: "2026-10-16", requested_time: "02:00:00",
        status: "completed", ...stamp,
    });
    insert(production, "wallet_transactions", {
        client_id: client.id, transaction_type: "deposit", wallet_type: "balance",
        amount: 3712.50, reference: `SALE:${saleId}`, balance_before: 0,
        balance_after: 3712.50, promotion_balance_before: 0, promotion_balance_after: 0,
        promotion_withdrawable_balance_before: 0, promotion_withdrawable_balance_after: 0,
        courtesy_balance_before: 0, courtesy_balance_after: 0, ...stamp,
    });
    const status = await synchronizeAudit({ id: owner.id, username: owner.username });
    assert.equal(getAuditReport({ ...range, clientSort: "totalIncome", clientDirection: "desc",
        pageSize: 1, clientPage: 2 }).byClient.rows[0].clientId, hiddenClientId);
    const historical = getAuditReport({ ...range, clientIds: [hiddenClientId] }).totals;
    assert.equal(historical.depositBalance, 4162.50);
    assert.equal(historical.depositPlayOnly, 0);
    assert.equal(getAuditTicket(hiddenId).receipt.deposit.playOnly, undefined);

    // Una generación antigua pudo registrar el ajuste sin datos del lote en B.
    const snapshot = new Database(`${filename}.audit.sqlite`, { fileMustExist: true });
    snapshot.prepare("UPDATE audit_records SET visible = 0 WHERE client_id = ?").run(hiddenClientId);
    snapshot.close();
    const docs = listAuditTickets({ ...range, pageSize: 1, page: 4 });
    assert.equal(docs.scope, "filtered");
    assert.equal(docs.generation, status.generation);
    assert.equal(docs.total, 4);
    assert.equal(docs.rows[0].ticketId, saleId);
    assert.equal(docs.rows[0].amount, 5087.50);
    assert.equal(docs.rows[0].playOnly, 1375);
    assert.equal(listAuditTickets({ ...range, sort: "amount", direction: "asc", pageSize: 1, page: 2 }).rows[0].ticketId, payoutId);
    assert.throws(() => listAuditTickets({ ...range, sort: "unknown" }), { status: 400 });
    assert.equal(getAuditTicket(receipt.folio).receipt.deposit.reserve, 412.50);
    assert.equal(getAuditTicket(receipt.folio).receipt.deposit.custody, 3712.50);
    assert.equal(getAuditTicket(receipt.folio).receipt.deposit.credited, 5087.50);
    assert.equal(getAuditTicket(receipt.folio).receipt.deposit.playOnly, 1375);
    assert.deepEqual(listAuditTickets({ ...range, folio: String(saleId) }).rows.map((row) => row.ticketId), [saleId]);
    assert.deepEqual(listAuditTickets({ ...range, folio: receipt.folio }).rows.map((row) => row.ticketId), [saleId]);
    assert.equal(getAuditTicket(receipt.folio).receipt.amounts.efectivo, receipt.amounts.efectivo);
    assert.equal(getAuditTicket(payoutId).reconstructed, true);
    assert.equal(getAuditTicket(hiddenId).receipt.deposit.credited, 4162.50);
    assert.equal(getAuditTicket(hiddenId).adjusted, true);
    assert.equal(listAuditTickets({ ...range, operation: "withdrawal" }).rows[0].ticketId, payoutId);
    const replacements = listAuditTickets({ ...range, operation: "replacement" });
    assert.equal(replacements.total, 1);
    assert.equal(replacements.rows[0].ticketId, replacementId);
    assert.equal(replacements.rows[0].replacementFee, 75.5);
    assert.equal(getAuditTicket(replacementId).receipt.cashierOpeningTime, "18:00:00");
    const report = getAuditReport(range);
    assert.equal(report.totals.clients, 1);
    assert.equal(report.totals.tickets, 3);
    assert.equal(report.totals.operations, 4);
    assert.equal(report.totals.totalSales, 5500);
    assert.equal(report.originalTotals.totalSales, 10000);
    assert.equal(report.adjustmentTotals.totalSales, -4500);
    assert.equal(report.adjustedRecordCount, 2);
    assert.equal(report.byClient.total, 2);
    assert.equal(report.byClient.rows.find((row) => row.clientId === hiddenClientId).originalTotals.totalSales, 4500);
    assert.equal(report.totals.deposits, 5087.50);
    assert.equal(report.totals.depositBalance, 3712.50);
    assert.equal(report.totals.depositPlayOnly, 1375);
    assert.equal(report.totals.depositReserves, 412.50);
    assert.equal(report.totals.replacementFees, 75.5);
    assert.equal(report.totals.totalIncome, 5575.5);
    assert.equal(report.totals.withdrawals, 300);
    assert.equal(report.totals.loaded, 125);
    assert.equal(report.totals.returned, 55);
    assert.equal(report.totals.promotionConsumed, 60);
    assert.equal(report.totals.courtesyConsumed, 10);
    assert.equal(report.totals.balance_coin_in_amount, 45);
    assert.equal(report.totals.balance_winnings, 11.5);
    assert.equal(report.totals.walletMovements, 1);
    for (const row of [report.byClient.rows.find((item) => item.clientId === client.id), report.byDate.rows[0]]) {
        for (const key of Object.keys(report.totals)) {
            assert.equal(row[key], report.totals[key], key);
        }
    }
    assert.equal(listAuditFacts({ ...range, type: "machine_sessions" }).rows[0].id, String(sessionId));
    const details = listAuditFacts({ ...range, clientIds: [hiddenClientId], indicator: "totalSales" });
    assert.equal(details.total, 1);
    assert.equal(details.rows[0].adjusted, true);
    assert.equal(details.rows[0].contribution, 4500);
    assert.deepEqual(details.indicator, { key: "totalSales", original: 4500, adjustment: -4500, net: 0 });
    assert.throws(() => listAuditFacts({ ...range, indicator: "totalSales", generation: "corte-anterior" }), { status: 409 });
    const walletDetails = listAuditFacts({ ...range, indicator: "balance_winnings" });
    assert.equal(walletDetails.rows[0].id, String(sessionId));
    assert.equal(walletDetails.rows[0].contribution, 11.5);
    const average = listAuditFacts({ ...range, indicator: "saleAverage" }).indicator;
    assert.deepEqual(average.average, { originalNumerator: 10000, originalDenominator: 4, netNumerator: 5500, netDenominator: 3 });
    assert.throws(() => listAuditFacts({ ...range, indicator: "invalid" }), { status: 400 });
    assert.equal(getAuditReport({ ...range, clientIds: [hiddenClientId] }).totals.tickets, 0);

    const pdf = capture();
    await exportAuditTickets({ ...range, page: 2, pageSize: 1 }, pdf.stream);
    assert.equal(pdf.bytes().subarray(0, 5).toString(), "%PDF-");
    assert.equal((pdf.bytes().toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 4);
    const singlePdf = capture();
    await exportAuditTickets({ ...range, ticketIds: [saleId] }, singlePdf.stream);
    assert.equal((singlePdf.bytes().toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1);
    const adjustedTicket = capture();
    await exportAuditTickets({ ...range, ticketIds: [hiddenId] }, adjustedTicket.stream);
    assert.equal((adjustedTicket.bytes().toString("latin1").match(/\/Type \/Page\b/g) ?? []).length, 1);

    const xlsx = capture();
    await exportAuditReport(range, "xlsx", xlsx.stream);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.bytes());
    assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ["Fuente", "Totales", "Por cliente", "Por fecha"]);
    assert.match(workbook.getWorksheet("Fuente").getCell("B2").value, /Auditoría B/);
    assert.equal(workbook.getWorksheet("Fuente").getCell("B3").value, status.generation);
    const summary = workbook.getWorksheet("Totales");
    const depositColumn = summary.getRow(1).values.indexOf("Abonos totales por depósitos");
    assert.equal(summary.getCell(2, depositColumn).value, 5087.50);
    const balanceColumn = summary.getRow(1).values.indexOf("Abonos a Balance retirable");
    assert.equal(summary.getCell(2, balanceColumn).value, 3712.50);
    const playOnlyColumn = summary.getRow(1).values.indexOf("Crédito solo para juego");
    assert.equal(summary.getCell(2, playOnlyColumn).value, 1375);
    const replacementColumn = summary.getRow(1).values.indexOf("Reposición de tarjeta");
    assert.equal(summary.getCell(2, replacementColumn).value, 75.5);
    const originalSalesColumn = summary.getRow(1).values.indexOf("Original · Importe bruto de ventas");
    const adjustmentSalesColumn = summary.getRow(1).values.indexOf("Ajuste · Importe bruto de ventas");
    assert.equal(summary.getCell(2, originalSalesColumn).value, 10000);
    assert.equal(summary.getCell(2, adjustmentSalesColumn).value, -4500);
    const dateOutput = capture();
    await exportAuditReport({ ...range, reportView: "date" }, "xlsx", dateOutput.stream);
    const dateWorkbook = new ExcelJS.Workbook();
    await dateWorkbook.xlsx.load(dateOutput.bytes());
    assert.deepEqual(dateWorkbook.worksheets.map((sheet) => sheet.name), ["Fuente", "Totales", "Por fecha"]);
    const periodPdf = capture();
    await exportAuditReport({ ...range, reportView: "consolidated" }, "pdf", periodPdf.stream);
    assert.equal(periodPdf.bytes().subarray(0, 5).toString(), "%PDF-");
    assert.equal(production.prepare("SELECT COUNT(*) FROM digital_receipts").pluck().get(), 1);
    assert.equal(production.prepare("SELECT COUNT(*) FROM sales").pluck().get(), 4);
});

test("un cambio de revisión interrumpe la exportación del archivo antes de descargar", async () => {
    const output = capture();
    const row = { lotId: "test", recordType: "sales", recordId: "1", clientId: 1, payload: { efectivo: 200 } };
    const paginated = ({ offset }) => ({
        revision: offset ? 2 : 1,
        total: 2,
        rows: [row],
        summary: { records: 2 },
    });
    await assert.rejects(exportAuditArchive({}, "xlsx", output.stream, paginated), { status: 409 });
    assert.equal(output.bytes().length, 0);
});
