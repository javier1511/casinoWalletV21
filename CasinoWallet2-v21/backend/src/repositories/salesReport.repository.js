import db from "../audit/auditReportContext.js";

const cashIn = "COALESCE(s.efectivo, 0) + COALESCE(s.dolares, 0)";
const salesIn = `${cashIn} + COALESCE(s.tarjeta, 0)`;
const replacementIncome = "COALESCE(s.reposicion_tarjeta, 0)";
const payments = "COALESCE(s.pago, 0) + COALESCE(s.jackpot, 0)";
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
    enCaja: `(${cashIn}) + ${replacementIncome} - (${payments})`,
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

const saleColumns = Object.entries(saleAmounts)
    .map(([field, expression]) => `COALESCE(SUM(${expression}), 0) AS ${field}`)
    .join(",\n            ");
const depositColumns = Object.entries(depositAmounts)
    .map(([field, amount]) => `COALESCE(SUM(${amount}), 0) / 100.0 AS ${field}`)
    .join(",\n            ");

const findSales = ({ startDate, endDate }, byMonth) => {
    const period = byMonth ? "substr(s.business_date, 1, 7)" : "s.business_date";
    const label = byMonth ? "month" : "business_date";
    const columns = byMonth ? saleColumns : `${saleColumns}, ${depositColumns}`;
    const depositJoin = byMonth
        ? ""
        : "LEFT JOIN sale_deposit_breakdown b ON b.sale_id = s.id";
    return db
        .prepare(
            `
        SELECT
            ${period} AS ${label},
            ${columns}
        FROM sales s
        ${depositJoin}
        WHERE s.business_date BETWEEN ? AND ?
            AND s.status = 'active'
        GROUP BY ${period}
        ORDER BY ${label}
        `,
        )
        .all(startDate, endDate);
};

export const findDailySales = (range) => findSales(range, false);
export const findMonthlySales = (range) => findSales(range, true);
