import db from "../database/db.js";
import reportDb from "../audit/auditReportContext.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { assertOperationReady, sendOperationConfigurationError } from "../services/operationReadiness.service.js";

/* ============================================================
   CREATE CASHIER SESSION
============================================================ */

export const createCashierSession = (req, res) => {
    try {
        const { business_day_id, opening_time } = req.body;
        const user_id = req.user.id;
        if (!business_day_id || !opening_time) {
            return res.status(400).json({
                message:
                    "El día operativo y la hora de apertura son requeridos",
            });
        }
        const businessDay = db
            .prepare(
                `
        SELECT
            id,
            business_date,
            status
        FROM
            business_days
        WHERE
            id = ?
        `,
            )
            .get(business_day_id);
        if (!businessDay) {
            return res.status(404).json({
                message: "El día operativo no existe",
            });
        }
        if (businessDay.status !== "open") {
            return res.status(409).json({
                message: "El día operativo no está abierto",
            });
        }
        const { date, time } = getCurrentDateTime();
        const creation = db.transaction(() => {
            const alreadyOpen = db
                .prepare(
                    `
            SELECT
                id,
                business_day_id,
                user_id,
                opening_time,
                status
            FROM
                cashier_sessions
            WHERE
                user_id = ?
                AND status = ?
            `,
                )
                .get(user_id, "open");
            if (alreadyOpen) {
                return { conflict: alreadyOpen };
            }
            assertOperationReady(businessDay.business_date);
            const result = db
                .prepare(
                    `
            INSERT INTO
                cashier_sessions (
                    business_day_id,
                    user_id,
                    opening_time,
                    closing_time,
                    status,
                    created_date,
                    created_time,
                    updated_date,
                    updated_time
                )
            VALUES
                (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `,
                )
                .run(
                    business_day_id,
                    user_id,
                    opening_time,
                    null,
                    "open",
                    date,
                    time,
                    date,
                    time,
                );
            return { id: result.lastInsertRowid };
        }).immediate();
        if (creation.conflict) {
            return res.status(409).json({
                message: "Ya tienes una sesión de caja abierta",
                session: creation.conflict,
            });
        }
        return res.status(201).json({
            message: "Sesión creada correctamente",
            session: {
                id: creation.id,
                business_day_id,
                user_id,
                opening_time,
                closing_time: null,
                status: "open",
                created_date: date,
                created_time: time,
                updated_date: date,
                updated_time: time,
            },
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        console.error("[CREATE CASHIER SESSION ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   GET OPEN CASHIER SESSION
============================================================ */

export const getOpenCashierSession = (req, res) => {
    try {
        const user_id = req.user.id;
        const session = db
            .prepare(
                `
        SELECT
            cashier_sessions.id,
            cashier_sessions.business_day_id,
            cashier_sessions.user_id,
            cashier_sessions.opening_time,
            cashier_sessions.closing_time,
            cashier_sessions.status,
            business_days.business_date,
            users.username
        FROM
            cashier_sessions
            INNER JOIN business_days ON cashier_sessions.business_day_id = business_days.id
            INNER JOIN users ON cashier_sessions.user_id = users.id
        WHERE
            cashier_sessions.user_id = ?
            AND cashier_sessions.status = ?
        `,
            )
            .get(user_id, "open");
        if (!session) {
            return res.status(404).json({
                message: "No tienes una sesión de caja abierta",
            });
        }
        return res.status(200).json(session);
    } catch (error) {
        console.error("[GET OPEN CASHIER SESSION ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   CLOSE CASHIER SESSION
============================================================ */

export const closeCashierSession = (req, res) => {
    try {
        const { closing_time } = req.body;
        const user_id = req.user.id;
        if (!closing_time) {
            return res.status(400).json({
                message: "La hora de cierre es requerida",
            });
        }
        const session = db
            .prepare(
                `
        SELECT
            id,
            business_day_id,
            user_id,
            opening_time,
            status
        FROM
            cashier_sessions
        WHERE
            user_id = ?
            AND status = ?
        `,
            )
            .get(user_id, "open");
        if (!session) {
            return res.status(409).json({
                message: "No tienes una sesión de caja abierta",
            });
        }
        const { date, time } = getCurrentDateTime();
        const result = db
            .prepare(
                `
        UPDATE cashier_sessions
        SET
            status = ?,
            closing_time = ?,
            updated_date = ?,
            updated_time = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE
            id = ?
            AND status = ?
        `,
            )
            .run("closed", closing_time, date, time, session.id, "open");
        if (result.changes === 0) {
            return res.status(409).json({
                message: "La sesión ya fue cerrada o no pudo actualizarse",
            });
        }
        return res.status(200).json({
            message: "Sesión cerrada exitosamente",
            session: {
                id: session.id,
                closing_time,
                status: "closed",
                updated_date: date,
                updated_time: time,
            },
        });
    } catch (error) {
        console.error("[CLOSE CASHIER SESSION ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   CASHIER DAILY REPORT BY DATE
============================================================ */

export const cashierDailyReportByDate = (req, res) => {
    try {
        const {
            startDate,
            endDate,
            cashierType = "all",
            userId = "",
        } = req.query;
        if (
            !["all", "caja", "vendedor", "unclassified"].includes(cashierType)
        ) {
            return res.status(400).json({
                message: "INVALID_CASHIER_TYPE",
            });
        }
        const employeeId = userId === "" ? null : Number(userId);
        if (
            employeeId !== null &&
            (!Number.isSafeInteger(employeeId) || employeeId <= 0)
        ) {
            return res.status(400).json({
                message: "INVALID_USER_ID",
            });
        }
        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha inicial y final son requeridas",
            });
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
                    "La fecha inicial no puede ser mayor que la fecha final.",
            });
        }
        const days = (end - start) / (1000 * 60 * 60 * 24);
        if (days > 31) {
            return res.status(400).json({
                message:
                    "Por rendimiento, el reporte está limitado a un máximo de 31 días.",
            });
        }
        const result = reportDb
            .prepare(
                `
        SELECT
            sales.business_date AS business_date,
            users.id AS user_id,
            users.username,
            COALESCE(users.cashier_type, 'unclassified') AS cashier_type,
            COALESCE(SUM(sales.fondo), 0) AS fondo,
            COALESCE(SUM(sales.efectivo), 0) AS efectivo,
            COALESCE(SUM(sales.tarjeta), 0) AS tarjeta,
            COALESCE(SUM(sales.dolares), 0) AS dolares,
            COALESCE(SUM(sales.reposicion_tarjeta), 0) AS reposicion_tarjeta,
            COALESCE(SUM(sales.promocion), 0) AS promocion,
            COALESCE(SUM(sales.pago), 0) AS pago,
            COALESCE(SUM(sales.pago_balance), 0) AS pago_balance,
            COALESCE(SUM(sales.pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(sales.pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(sales.jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(sales.efectivo, 0) + COALESCE(sales.tarjeta, 0) + COALESCE(sales.dolares, 0)
                    + COALESCE(sales.reposicion_tarjeta, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                ),
                0
            ) AS netwin,
            COALESCE(
                SUM(
                    COALESCE(sales.fondo, 0) + COALESCE(sales.efectivo, 0) + COALESCE(sales.dolares, 0)
                    + COALESCE(sales.reposicion_tarjeta, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                    + COALESCE(w.federal_cents + w.state_cents + COALESCE(w.other_tax_cents, 0), 0) / 100.0
                ),
                0
            ) AS enCaja
        FROM
            sales
            INNER JOIN users ON sales.user_id = users.id
            LEFT JOIN sale_withdrawal_breakdown w ON w.sale_id = sales.id
        WHERE
            sales.business_date >= ?
            AND sales.business_date <= ?
            AND sales.status = ?
            AND (
                ? = 'all'
                OR COALESCE(users.cashier_type, 'unclassified') = ?
            )
            AND (
                ? IS NULL
                OR users.id = ?
            )
        GROUP BY
            sales.business_date,
            users.id,
            users.username,
            users.cashier_type
        ORDER BY
            sales.business_date ASC,
            users.username ASC
        `,
            )
            .all(
                startDate,
                endDate,
                "active",
                cashierType,
                cashierType,
                employeeId,
                employeeId,
            );
        const funds = reportDb.prepare(`SELECT f.business_date, f.user_id, u.username, COALESCE(u.cashier_type, 'unclassified') AS cashier_type,
            SUM(f.amount_cents) AS cents
            FROM cashier_fund_movements f JOIN users u ON u.id = f.user_id
            WHERE f.business_date BETWEEN ? AND ?
            AND (? = 'all' OR COALESCE(u.cashier_type, 'unclassified') = ?)
            AND (? IS NULL OR f.user_id = ?)
            GROUP BY f.business_date, f.user_id, u.username, u.cashier_type`).all(startDate, endDate, cashierType, cashierType, employeeId, employeeId);
        const byUser = new Map(result.map((row) => [`${row.business_date}:${row.user_id}`, row]));
        const amounts = ["fondo", "efectivo", "tarjeta", "dolares", "reposicion_tarjeta", "promocion", "pago", "pago_balance", "pago_promotion_withdrawable", "pago_courtesy", "jackpot", "netwin", "enCaja"];
        for (const fund of funds) {
            const key = `${fund.business_date}:${fund.user_id}`;
            let row = byUser.get(key);
            if (!row) {
                row = { business_date: fund.business_date, user_id: fund.user_id, username: fund.username, cashier_type: fund.cashier_type, ...Object.fromEntries(amounts.map((field) => [field, 0])) };
                result.push(row);
                byUser.set(key, row);
            }
            row.fondo = (Math.round(row.fondo * 100) + fund.cents) / 100;
            row.enCaja = (Math.round(row.enCaja * 100) + fund.cents) / 100;
        }
        result.sort((a, b) => a.business_date.localeCompare(b.business_date) || a.username.localeCompare(b.username));
        const total = {
            business_date: "TOTAL",
            user_id: "",
            username: "",
            cashier_type: "",
            fondo: 0,
            efectivo: 0,
            tarjeta: 0,
            dolares: 0,
            reposicion_tarjeta: 0,
            promocion: 0,
            pago: 0,
            pago_balance: 0,
            pago_promotion_withdrawable: 0,
            pago_courtesy: 0,
            jackpot: 0,
            netwin: 0,
            enCaja: 0,
        };
        result.forEach((item) => {
            total.fondo += item.fondo || 0;
            total.efectivo += item.efectivo || 0;
            total.tarjeta += item.tarjeta || 0;
            total.dolares += item.dolares || 0;
            total.reposicion_tarjeta += item.reposicion_tarjeta || 0;
            total.promocion += item.promocion || 0;
            total.pago += item.pago || 0;
            total.pago_balance += item.pago_balance || 0;
            total.pago_promotion_withdrawable +=
                item.pago_promotion_withdrawable || 0;
            total.pago_courtesy += item.pago_courtesy || 0;
            total.jackpot += item.jackpot || 0;
            total.netwin += item.netwin || 0;
            total.enCaja += item.enCaja || 0;
        });
        for (const field of amounts) total[field] = Math.round(total[field] * 100) / 100;
        result.push(total);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[CASHIER DAILY REPORT ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   GET ALL CASHIER SESSIONS PER DAY
============================================================ */

export const getCashiersAllSessionsPerDay = (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({
                message: "La fecha es requerida",
            });
        }
        const sessions = db
            .prepare(
                `
        SELECT
            cashier_sessions.id AS session_id,
            cashier_sessions.business_day_id,
            cashier_sessions.user_id,
            cashier_sessions.opening_time,
            cashier_sessions.closing_time,
            cashier_sessions.status,
            business_date,
            users.username
        FROM
            cashier_sessions
            INNER JOIN business_days ON cashier_sessions.business_day_id = business_days.id
            INNER JOIN users ON cashier_sessions.user_id = users.id
        WHERE
            business_days.business_date = ?
        ORDER BY
            cashier_sessions.opening_time ASC,
            users.username ASC
        `,
            )
            .all(date);
        return res.status(200).json(sessions);
    } catch (error) {
        console.error("[GET CASHIER SESSIONS ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   CASH BALANCE BY DATE
============================================================ */

export const cashBalanceByDate = (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({
                message: "La fecha es requerida",
            });
        }
        const result = db
            .prepare(
                `
        SELECT
            business_date,
            COALESCE(SUM(fondo), 0) AS fondo,
            COALESCE(SUM(efectivo), 0) AS efectivo,
            COALESCE(SUM(tarjeta), 0) AS tarjeta,
            COALESCE(SUM(dolares), 0) AS dolares,
            COALESCE(SUM(reposicion_tarjeta), 0) AS reposicion_tarjeta,
            COALESCE(SUM(promocion), 0) AS promocion,
            COALESCE(SUM(pago), 0) AS pago,
            COALESCE(SUM(pago_balance), 0) AS pago_balance,
            COALESCE(SUM(pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(efectivo, 0) + COALESCE(tarjeta, 0) + COALESCE(dolares, 0)
                    + COALESCE(reposicion_tarjeta, 0) - COALESCE(pago, 0) - COALESCE(jackpot, 0)
                ),
                0
            ) AS netwin,
            COALESCE(
                SUM(
                    COALESCE(fondo, 0) + COALESCE(efectivo, 0) + COALESCE(dolares, 0)
                    + COALESCE(reposicion_tarjeta, 0) - COALESCE(pago, 0) - COALESCE(jackpot, 0)
                    + COALESCE(w.federal_cents + w.state_cents + COALESCE(w.other_tax_cents, 0), 0) / 100.0
                ),
                0
            ) AS enCaja
        FROM
            sales
            LEFT JOIN sale_withdrawal_breakdown w ON w.sale_id = sales.id
        WHERE
            business_date = ?
            AND status = ?
        `,
            )
            .get(date, "active");
        const additionalFund = db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS cents FROM cashier_fund_movements WHERE business_date=?").get(date).cents;
        return res.status(200).json({
            business_date: date,
            fondo: (Math.round((result.fondo || 0) * 100) + additionalFund) / 100,
            efectivo: result.efectivo || 0,
            tarjeta: result.tarjeta || 0,
            dolares: result.dolares || 0,
            reposicion_tarjeta: result.reposicion_tarjeta || 0,
            promocion: result.promocion || 0,
            pago: result.pago || 0,
            pago_balance: result.pago_balance || 0,
            pago_promotion_withdrawable:
                result.pago_promotion_withdrawable || 0,
            pago_courtesy: result.pago_courtesy || 0,
            jackpot: result.jackpot || 0,
            netwin: result.netwin || 0,
            enCaja: (Math.round((result.enCaja || 0) * 100) + additionalFund) / 100,
        });
    } catch (error) {
        console.error("[CASH BALANCE BY DATE ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   COUNT OPEN CASHIER SESSIONS
============================================================ */

export const countCashierOpenSessionsByDate = (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({
                message: "La fecha es requerida",
            });
        }
        const result = db
            .prepare(
                `
        SELECT
            business_days.business_date,
            COUNT(*) AS openSessions
        FROM
            cashier_sessions
            INNER JOIN business_days ON cashier_sessions.business_day_id = business_days.id
        WHERE
            business_days.business_date = ?
            AND cashier_sessions.status = 'open'
        `,
            )
            .get(date);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[COUNT OPEN CASHIER SESSIONS ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* ============================================================
   COUNT CLOSED CASHIER SESSIONS
============================================================ */

export const countCashierClosedSessionsByDate = (req, res) => {
    try {
        const { date } = req.query;
        if (!date) {
            return res.status(400).json({
                message: "La fecha es requerida",
            });
        }
        const result = db
            .prepare(
                `
        SELECT
            business_days.business_date,
            COUNT(*) AS closedSessions
        FROM
            cashier_sessions
            INNER JOIN business_days ON cashier_sessions.business_day_id = business_days.id
        WHERE
            business_days.business_date = ?
            AND cashier_sessions.status = 'closed'
        `,
            )
            .get(date);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[COUNT CLOSED CASHIER SESSIONS ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
