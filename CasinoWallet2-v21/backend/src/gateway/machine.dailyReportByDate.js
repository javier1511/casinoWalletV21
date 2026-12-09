import { aggregateReportMoney } from "../utils/reportMoney.js";
import db from "../audit/auditReportContext.js";
import { incidentLabel } from "../recovery/incidents-report.service.js";
export const machineSessionsReportByDate = (req, res) => {
    try {
        const {
            startDate,
            endDate,
            client_id,
            promotion_id,
            machine_id,
            zone,
        } = req.query;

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
        const days = (end - start) / (1000 * 60 * 60 * 24);
        if (days > 31) {
            return res.status(400).json({
                message: "El reporte está limitado a un máximo de 31 días",
            });
        }

        /* =========================================================
       FILTERS
    ========================================================= */

        const conditions = ["ms.business_date BETWEEN @startDate AND @endDate"];
        const params = {
            startDate,
            endDate,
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
        if (zone) {
            conditions.push(
                "COALESCE(NULLIF(ctx.zone,''),NULLIF(m.zone,''),'Sin zona')=@zone",
            );
            params.zone = String(zone).trim().slice(0, 100);
        }
        const where = conditions.join(" AND ");

        /* =========================================================
       GET SESSIONS
    ========================================================= */

        const result = db
            .prepare(
                `
        SELECT
            ms.id,
            ms.machine_id,
            ms.client_id,
            ms.client_promotion_id,
            cp.promotion_id,
            p.name AS promotion_name,
            ms.card_uid,
            ms.status,
            ms.had_incident,
            ms.reconciliation_status,
            ms.resolution_kind,
            ms.administrative_return_amount,
            COALESCE(NULLIF(ctx.zone, ''), NULLIF(m.zone, ''), 'Sin zona') AS zone,
            ms.balance_used,
            ms.promotion_used,
            ms.promotion_withdrawable_used,
            ms.courtesy_used,
            /* Suborigen bloqueado: no es promoción retirable. */
            ms.promotion_locked_used,
            ms.promotion_locked_coin_in_amount,
            ms.promotion_locked_machine_win,
            ms.promotion_locked_winnings,
            ms.balance_coin_in_amount,
            ms.balance_machine_win,
            ms.balance_winnings,
            ms.promotion_coin_in_amount,
            ms.promotion_machine_win,
            ms.promotion_winnings,
            ms.promotion_withdrawable_coin_in_amount,
            ms.promotion_withdrawable_machine_win,
            ms.promotion_withdrawable_winnings,
            ms.courtesy_coin_in_amount,
            ms.courtesy_machine_win,
            ms.courtesy_winnings,
            ms.coin_in_amount,
            ms.coin_out_amount,
            ms.machine_win,
            ms.initial_balance,
            ms.initial_promotion_balance,
            ms.initial_promotion_withdrawable_balance,
            ms.initial_courtesy_balance,
            ms.final_balance,
            ms.final_promotion_balance,
            ms.final_promotion_withdrawable_balance,
            ms.final_courtesy_balance,
            ms.cashout_amount,
            ms.games_played_delta,
            ms.business_date,
            ms.started_date,
            ms.started_time,
            ms.ended_date,
            ms.ended_time,
            ms.created_date,
            ms.created_time,
            ms.updated_date,
            ms.updated_time
        FROM
            machine_sessions ms
            LEFT JOIN client_promotions cp ON cp.id = ms.client_promotion_id
            LEFT JOIN promotions p ON p.id = cp.promotion_id
            LEFT JOIN machines m ON m.id = ms.machine_id
            LEFT JOIN session_operating_context ctx ON ctx.session_id = ms.id
            AND ctx.session_created_at = ms.created_at
        WHERE
            ${where}
        ORDER BY
            ms.started_date ASC,
            ms.started_time ASC
        `,
            )
            .all(params);

        /* =========================================================
       PLAY TIME
    ========================================================= */

        result.forEach((item) => {
            item.incident_history = incidentLabel(item);
            if (
                !item.started_date ||
                !item.started_time ||
                !item.ended_date ||
                !item.ended_time
            ) {
                item.play_time_seconds = null;
                item.play_time = "Sesión activa";
                return;
            }
            const startSession = new Date(
                `${item.started_date}T${item.started_time}`,
            );
            const endSession = new Date(
                `${item.ended_date}T${item.ended_time}`,
            );
            const seconds = Math.floor((endSession - startSession) / 1000);
            item.play_time_seconds = seconds;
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
            started_date: "TOTAL",
            business_date: "TOTAL",
            incident_history: `${
                result.filter((item) => {
                    return item.had_incident;
                }).length
            } sesiones con incidencia`,
            administrative_return_amount: 0,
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

        aggregateReportMoney(result, total, ["balance_used","promotion_used","promotion_withdrawable_used","courtesy_used","promotion_locked_used","promotion_locked_coin_in_amount","promotion_locked_machine_win","promotion_locked_winnings","balance_coin_in_amount","balance_machine_win","balance_winnings","promotion_coin_in_amount","promotion_machine_win","promotion_winnings","promotion_withdrawable_coin_in_amount","promotion_withdrawable_machine_win","promotion_withdrawable_winnings","courtesy_coin_in_amount","courtesy_machine_win","courtesy_winnings","coin_in_amount","coin_out_amount","machine_win","cashout_amount","administrative_return_amount"]);
        for (const item of result) {
            total.games_played_delta += item.games_played_delta || 0;
            total.play_time_seconds += item.play_time_seconds || 0;
        }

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
