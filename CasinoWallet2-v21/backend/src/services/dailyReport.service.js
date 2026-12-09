import db from "../audit/auditReportContext.js";
import {
    depositReportFields,
    findDailySales,
    saleReportFields,
    withdrawalReportFields,
} from "../repositories/salesReport.repository.js";

const sessionAmounts = [
    "coin_in_amount",
    "coin_out_amount",
    "machine_win",
    "balance_coin_in_amount",
    "balance_machine_win",
    "balance_winnings",
    "promotion_coin_in_amount",
    "promotion_machine_win",
    "promotion_winnings",
    "promotion_locked_coin_in_amount",
    "promotion_locked_machine_win",
    "promotion_locked_winnings",
    "promotion_withdrawable_coin_in_amount",
    "promotion_withdrawable_machine_win",
    "promotion_withdrawable_winnings",
    "courtesy_coin_in_amount",
    "courtesy_machine_win",
    "courtesy_winnings",
];

const promotionEndingAmounts = {
    promotion_cancelled_amount: "cancelled",
    promotion_expired_amount: "capital_expired",
};

const reportAmounts = [
    ...saleReportFields,
    ...depositReportFields,
    ...withdrawalReportFields,
    ...sessionAmounts,
    "granted_amount",
    ...Object.keys(promotionEndingAmounts),
];

const buildDailyReport = ({ startDate, endDate }) => {
    // Cada consulta agrega su propia fuente antes de combinar los días.
    const sales = findDailySales({ startDate, endDate });

    // Los importes por origen pertenecen a la liquidación de la sesión.
    // El capital consumido y las apuestas son indicadores distintos.
    const sessions = db
        .prepare(
            `
        SELECT
            business_date,
            ${sessionAmounts
                .map((field) => `COALESCE(SUM(${field}), 0) AS ${field}`)
                .join(",\n            ")}
        FROM machine_sessions
        WHERE business_date BETWEEN ? AND ?
            AND status = 'completed'
        GROUP BY business_date
        `,
        )
        .all(startDate, endDate);

    const activations = db
        .prepare(
            `
        SELECT
            activated_date AS business_date,
            COALESCE(SUM(granted_amount), 0) AS granted_amount
        FROM client_promotions
        WHERE activated_date BETWEEN ? AND ?
        GROUP BY activated_date
        `,
        )
        .all(startDate, endDate);

    const endedPromotions = db
        .prepare(
            `
        SELECT
            business_date,
            ${Object.entries(promotionEndingAmounts)
                .map(([field, type]) => {
                    return `SUM(CASE WHEN activity_type = '${type}' THEN amount_cents ELSE 0 END) / 100.0 AS ${field}`;
                })
                .join(",\n            ")}
        FROM promotion_activity
        WHERE business_date BETWEEN ? AND ?
            AND activity_type IN ('cancelled', 'capital_expired')
        GROUP BY business_date
        `,
        )
        .all(startDate, endDate);

    const byDate = new Map();
    for (const rows of [sales, sessions, activations, endedPromotions]) {
        for (const row of rows) {
            byDate.set(row.business_date, {
                ...byDate.get(row.business_date),
                ...row,
            });
        }
    }

    const totalsInCents = {};
    const total = { business_date: "TOTAL" };
    for (const field of reportAmounts) {
        totalsInCents[field] = 0;
    }
    const report = [...byDate.keys()].sort().map((date) => {
        const row = byDate.get(date);
        const result = { business_date: date };
        for (const field of reportAmounts) {
            const cents = Math.round((row[field] ?? 0) * 100);
            result[field] = cents / 100;
            totalsInCents[field] += cents;
        }
        return result;
    });
    for (const field of reportAmounts) {
        total[field] = totalsInCents[field] / 100;
    }
    report.push(total);
    return report;
};

export const getDailyReport = (range) => db.transaction(buildDailyReport)(range);
