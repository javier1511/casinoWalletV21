import { aggregateReportMoney } from "../utils/reportMoney.js";
import db from "../audit/auditReportContext.js";
export const machineSessionsReportByMonth = (req, res) => {
    try {
        const { startDate, endDate, client_id, promotion_id, machine_id } =
            req.query;

        /* =========================================================
       VALIDATE DATES
    ========================================================= */

        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha inicial y final son requeridas",
            });
        }
        for (const value of [startDate, endDate]) {
            const date = new Date(`${value}T12:00:00Z`);
            if (
                !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
                !Number.isFinite(date.getTime()) ||
                date.toISOString().slice(0, 10) !== value
            ) {
                return res.status(400).json({
                    message:
                        "Selecciona fechas operativas válidas en formato AAAA-MM-DD.",
                });
            }
        }
        const start = new Date(startDate);
        const end = new Date(endDate);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
            return res.status(400).json({
                message: "Las fechas no tienen un formato válido",
            });
        }
        if (start > end) {
            return res.status(400).json({
                message:
                    "La fecha inicial no puede ser mayor que la fecha final",
            });
        }

        /* =========================================================
       MAXIMUM 12 CALENDAR MONTHS
    ========================================================= */

        const months =
            (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            (end.getUTCMonth() - start.getUTCMonth()) +
            1;
        if (months > 12) {
            return res.status(400).json({
                message: "El reporte está limitado a un máximo de 12 meses",
            });
        }

        /* =========================================================
       FILTERS
    ========================================================= */

        const conditions = [
            "ms.business_date BETWEEN @startDate AND @endDate",
            "ms.status = 'completed'",
        ];
        const params = {
            startDate: startDate,
            endDate: endDate,
        };
        if (client_id) {
            conditions.push("ms.client_id = @client_id");
            params.client_id = Number(client_id);
        }
        if (machine_id) {
            conditions.push("ms.machine_id = @machine_id");
            params.machine_id = Number(machine_id);
        }
        if (promotion_id) {
            conditions.push("cp.promotion_id = @promotion_id");
            params.promotion_id = Number(promotion_id);
        }
        const where = conditions.join(" AND ");

        /* =========================================================
       MONTHLY REPORT
    ========================================================= */

        const result = db
            .prepare(
                `
        SELECT
            substr(ms.business_date, 1, 7) AS month,
            COUNT(ms.id) AS sessions,
            COUNT(DISTINCT ms.client_id) AS clients,
            COUNT(DISTINCT ms.machine_id) AS machines,
            COALESCE(SUM(ms.balance_used), 0) AS balance_used,
            COALESCE(SUM(ms.promotion_used), 0) AS promotion_used,
            COALESCE(SUM(ms.promotion_withdrawable_used), 0) AS promotion_withdrawable_used,
            COALESCE(SUM(ms.courtesy_used), 0) AS courtesy_used,
            /* Suborigen bloqueado: no es promoción retirable. */
            COALESCE(SUM(ms.promotion_locked_used), 0) AS promotion_locked_used,
            COALESCE(SUM(ms.promotion_locked_coin_in_amount), 0) AS promotion_locked_coin_in_amount,
            COALESCE(SUM(ms.promotion_locked_machine_win), 0) AS promotion_locked_machine_win,
            COALESCE(SUM(ms.promotion_locked_winnings), 0) AS promotion_locked_winnings,
            COALESCE(SUM(ms.balance_coin_in_amount), 0) AS balance_coin_in_amount,
            COALESCE(SUM(ms.balance_machine_win), 0) AS balance_machine_win,
            COALESCE(SUM(ms.balance_winnings), 0) AS balance_winnings,
            COALESCE(SUM(ms.promotion_coin_in_amount), 0) AS promotion_coin_in_amount,
            COALESCE(SUM(ms.promotion_machine_win), 0) AS promotion_machine_win,
            COALESCE(SUM(ms.promotion_winnings), 0) AS promotion_winnings,
            COALESCE(SUM(ms.promotion_withdrawable_coin_in_amount), 0) AS promotion_withdrawable_coin_in_amount,
            COALESCE(SUM(ms.promotion_withdrawable_machine_win), 0) AS promotion_withdrawable_machine_win,
            COALESCE(SUM(ms.promotion_withdrawable_winnings), 0) AS promotion_withdrawable_winnings,
            COALESCE(SUM(ms.courtesy_coin_in_amount), 0) AS courtesy_coin_in_amount,
            COALESCE(SUM(ms.courtesy_machine_win), 0) AS courtesy_machine_win,
            COALESCE(SUM(ms.courtesy_winnings), 0) AS courtesy_winnings,
            COALESCE(SUM(ms.coin_in_amount), 0) AS coin_in_amount,
            COALESCE(SUM(ms.coin_out_amount), 0) AS coin_out_amount,
            COALESCE(SUM(ms.machine_win), 0) AS machine_win,
            COALESCE(SUM(ms.cashout_amount), 0) AS cashout_amount,
            COALESCE(SUM(ms.games_played_delta), 0) AS games_played_delta,
            COALESCE(
                SUM(
                    CASE
                        WHEN ms.started_date IS NOT NULL
                        AND ms.started_time IS NOT NULL
                        AND ms.ended_date IS NOT NULL
                        AND ms.ended_time IS NOT NULL THEN CAST(
                            (
                                julianday(ms.ended_date || ' ' || ms.ended_time) - julianday(ms.started_date || ' ' || ms.started_time)
                            ) * 86400 AS INTEGER
                        )
                        ELSE 0
                    END
                ),
                0
            ) AS play_time_seconds
        FROM
            machine_sessions ms
            LEFT JOIN client_promotions cp ON cp.id = ms.client_promotion_id
        WHERE
            ${where}
        GROUP BY
            substr(ms.business_date, 1, 7)
        ORDER BY
            month ASC
        `,
            )
            .all(params);

        /* =========================================================
       FORMAT MONTH PLAY TIME
    ========================================================= */

        result.forEach((item) => {
            const seconds = item.play_time_seconds || 0;
            const hours = Math.floor(seconds / 3600);
            const minutes = Math.floor((seconds % 3600) / 60);
            const remainingSeconds = seconds % 60;
            item.play_time =
                `${String(hours).padStart(2, "0")}:` +
                `${String(minutes).padStart(2, "0")}:` +
                `${String(remainingSeconds).padStart(2, "0")}`;
        });

        /* =========================================================
       TOTAL
    ========================================================= */

        const total = {
            month: "TOTAL",
            sessions: 0,
            clients: 0,
            machines: 0,
            balance_used: 0,
            promotion_used: 0,
            promotion_withdrawable_used: 0,
            courtesy_used: 0,
            promotion_locked_used: 0,
            promotion_locked_coin_in_amount: 0,
            promotion_locked_machine_win: 0,
            promotion_locked_winnings: 0,
            balance_coin_in_amount: 0,
            balance_machine_win: 0,
            balance_winnings: 0,
            promotion_coin_in_amount: 0,
            promotion_machine_win: 0,
            promotion_winnings: 0,
            promotion_withdrawable_coin_in_amount: 0,
            promotion_withdrawable_machine_win: 0,
            promotion_withdrawable_winnings: 0,
            courtesy_coin_in_amount: 0,
            courtesy_machine_win: 0,
            courtesy_winnings: 0,
            coin_in_amount: 0,
            coin_out_amount: 0,
            machine_win: 0,
            cashout_amount: 0,
            games_played_delta: 0,
            play_time_seconds: 0,
            play_time: "00:00:00",
        };

        /* =========================================================
       CALCULATE TOTAL
    ========================================================= */

        aggregateReportMoney(result, total, ["balance_used","promotion_used","promotion_withdrawable_used","courtesy_used","promotion_locked_used","promotion_locked_coin_in_amount","promotion_locked_machine_win","promotion_locked_winnings","balance_coin_in_amount","balance_machine_win","balance_winnings","promotion_coin_in_amount","promotion_machine_win","promotion_winnings","promotion_withdrawable_coin_in_amount","promotion_withdrawable_machine_win","promotion_withdrawable_winnings","courtesy_coin_in_amount","courtesy_machine_win","courtesy_winnings","coin_in_amount","coin_out_amount","machine_win","cashout_amount"]);
        for (const item of result) {
            total.sessions += item.sessions || 0;
            total.games_played_delta += item.games_played_delta || 0;
            total.play_time_seconds += item.play_time_seconds || 0;
        }

        /* =========================================================
       TOTAL UNIQUE CLIENTS AND MACHINES
    ========================================================= */

        const uniqueTotals = db
            .prepare(
                `
        SELECT
            COUNT(DISTINCT ms.client_id) AS clients,
            COUNT(DISTINCT ms.machine_id) AS machines
        FROM
            machine_sessions ms
            LEFT JOIN client_promotions cp ON cp.id = ms.client_promotion_id
        WHERE
            ${where}
        `,
            )
            .get(params);
        total.clients = uniqueTotals.clients || 0;
        total.machines = uniqueTotals.machines || 0;

        /* =========================================================
       FORMAT TOTAL PLAY TIME
    ========================================================= */

        const totalHours = Math.floor(total.play_time_seconds / 3600);
        const totalMinutes = Math.floor((total.play_time_seconds % 3600) / 60);
        const totalSeconds = total.play_time_seconds % 60;
        total.play_time =
            `${String(totalHours).padStart(2, "0")}:` +
            `${String(totalMinutes).padStart(2, "0")}:` +
            `${String(totalSeconds).padStart(2, "0")}`;

        /* =========================================================
       ADD TOTAL
    ========================================================= */

        result.push(total);

        /* =========================================================
       RESPONSE
    ========================================================= */

        return res.status(200).json(result);
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
