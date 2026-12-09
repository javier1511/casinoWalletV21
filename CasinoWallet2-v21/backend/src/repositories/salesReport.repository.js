import db from "../audit/auditReportContext.js";

const cashIn = "COALESCE(s.efectivo, 0) + COALESCE(s.dolares, 0)";
const salesIn = `${cashIn} + COALESCE(s.tarjeta, 0)`;
const replacementIncome = "COALESCE(s.reposicion_tarjeta, 0)";
const payments = "COALESCE(s.pago, 0) + COALESCE(s.jackpot, 0)";
const taxWithheld = "COALESCE(w.federal_cents + w.state_cents + COALESCE(w.other_tax_cents, 0), 0) / 100.0";
const saleAmounts = {
    fondo: "s.fondo",
    efectivo: "s.efectivo",
    tarjeta: "s.tarjeta",
    dolares: "s.dolares",
    reposicion_tarjeta: "s.reposicion_tarjeta",
    promocion: "s.promocion",
    cortesia: "s.cortesia",
    pago: "s.pago",
    pago_balance: "s.pago_balance",
    pago_promotion_withdrawable: "s.pago_promotion_withdrawable",
    pago_courtesy: "s.pago_courtesy",
    jackpot: "s.jackpot",
    totalVentas: salesIn,
    // La reposición se cobra en caja y se informa aparte de las ventas de saldo.
    netwin: `(${salesIn}) + ${replacementIncome} - (${payments})`,
    // El fondo es efectivo disponible, no ingreso por ventas ni resultado neto.
    enCaja: `COALESCE(s.fondo, 0) + (${cashIn}) + ${replacementIncome} - (${payments}) + ${taxWithheld}`,
};
const depositAmounts = {
    deposit_gross_amount: "b.gross_cents",
    deposit_base_amount: "b.base_cents",
    deposit_component_amount: "b.gross_cents - b.base_cents",
    deposit_reserve_amount: "b.reserve_cents",
    deposit_custody_amount: "b.custody_cents",
    deposit_withdrawable_amount: "COALESCE(b.credited_cents, b.custody_cents) - COALESCE(b.play_only_cents, 0)",
    deposit_play_only_amount: "b.play_only_cents",
    deposit_credited_amount: "COALESCE(b.credited_cents, b.custody_cents)",
};

export const saleReportFields = Object.keys(saleAmounts);
export const depositReportFields = Object.keys(depositAmounts);
const withdrawalAmounts = {
    withdrawal_refund: "COALESCE(w.refund_cents, 0) / 100.0",
    withdrawal_prize: "COALESCE(w.prize_cents, 0) / 100.0",
    withdrawal_federal: "COALESCE(w.federal_cents, 0) / 100.0",
    withdrawal_state: "COALESCE(w.state_cents, 0) / 100.0",
    withdrawal_tax_total: taxWithheld,
    withdrawal_unclassified: `COALESCE(w.unclassified_cents / 100.0, ${payments})`,
    withdrawal_net: `(${payments}) - ${taxWithheld}`,
    // Son referencias a los abonos previos de cada ciclo liquidado; no son ingresos del día.
    withdrawal_origin_gross: "COALESCE(w.origin_reference_gross_cents, w.origin_gross_cents, 0) / 100.0",
    withdrawal_origin_redeemable: "COALESCE(w.origin_reference_redeemable_cents, w.origin_redeemable_cents, 0) / 100.0",
    withdrawal_origin_unknown_count: `CASE WHEN (${payments}) > 0 AND w.origin_gross_cents IS NULL THEN 1 ELSE 0 END`,
};
export const withdrawalReportFields = Object.keys(withdrawalAmounts);

const saleColumns = Object.entries(saleAmounts)
    .map(([field, expression]) => `COALESCE(SUM(${expression}), 0) AS ${field}`)
    .join(",\n            ");
const depositColumns = Object.entries(depositAmounts)
    .map(([field, amount]) => `COALESCE(SUM(${amount}), 0) / 100.0 AS ${field}`)
    .join(",\n            ");

const findSales = ({ startDate, endDate }, byMonth) => {
    const period = byMonth ? "substr(s.business_date, 1, 7)" : "s.business_date";
    const label = byMonth ? "month" : "business_date";
    const withdrawalColumns = Object.entries(withdrawalAmounts)
        .map(([field, expression]) => `COALESCE(SUM(${expression}), 0) AS ${field}`).join(", ");
    const columns = byMonth ? saleColumns : `${saleColumns}, ${depositColumns}, ${withdrawalColumns}`;
    const depositJoin = byMonth
        ? ""
        : "LEFT JOIN sale_deposit_breakdown b ON b.sale_id = s.id";
    const sales = db
        .prepare(
            `
        SELECT
            ${period} AS ${label},
            ${columns}
        FROM sales s
        LEFT JOIN sale_withdrawal_breakdown w ON w.sale_id = s.id
        ${depositJoin}
        WHERE s.business_date BETWEEN ? AND ?
            AND s.status = 'active'
        GROUP BY ${period}
        ORDER BY ${label}
        `,
        )
        .all(startDate, endDate);
    const fundPeriod = byMonth ? "substr(business_date, 1, 7)" : "business_date";
    const funds = db.prepare(`SELECT ${fundPeriod} AS ${label}, SUM(amount_cents) AS cents
        FROM cashier_fund_movements WHERE business_date BETWEEN ? AND ? GROUP BY ${fundPeriod}`).all(startDate, endDate);
    const byPeriod = new Map(sales.map((row) => [row[label], row]));
    const fields = byMonth ? saleReportFields : [...saleReportFields, ...depositReportFields, ...withdrawalReportFields];
    for (const fund of funds) {
        const row = byPeriod.get(fund[label]) || { [label]: fund[label], ...Object.fromEntries(fields.map((field) => [field, 0])) };
        row.fondo = (Math.round(row.fondo * 100) + fund.cents) / 100;
        row.enCaja = (Math.round(row.enCaja * 100) + fund.cents) / 100;
        byPeriod.set(fund[label], row);
    }
    return [...byPeriod.values()].sort((a, b) => a[label].localeCompare(b[label]));
};

export const findDailySales = (range) => findSales(range, false);
export const findMonthlySales = (range) => findSales(range, true);
