import { runWriteTransaction } from "../database/writeTransaction.js";
import { sweepPromotionExpirations } from "../promotions/promotionExpiration.service.js";
import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   GET BUSINESS DAYS
========================================================= */

export const getBusinessDays = (req, res) => {
    try {
        const { startDate, endDate } = req.query;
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
        const day = (end - start) / (1000 * 60 * 60 * 24);
        if (day > 31) {
            return res.status(400).json({
                message:
                    "Por rendimiento, el reporte está limitado a un máximo de 31 días.",
            });
        }
        const days = db
            .prepare(
                `
        SELECT
            business_days.id,
            business_date,
            business_days.opening_time,
            business_days.closing_time,
            business_days.status,
            business_days.created_date,
            business_days.created_time,
            business_days.updated_date,
            business_days.updated_time,
            business_days.created_at,
            business_days.updated_at,
            openUser.username AS opened_by,
            closeUser.username AS closed_by
        FROM
            business_days
            LEFT JOIN users AS openUser ON business_days.opened_by_user_id = openUser.id
            LEFT JOIN users AS closeUser ON business_days.closed_by_user_id = closeUser.id
        WHERE
            business_days.business_date >= ?
            AND business_days.business_date <= ?
        ORDER BY
            business_days.business_date ASC
        `,
            )
            .all(startDate, endDate);
        return res.status(200).json(days);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* =========================================================
   OPEN BUSINESS DAY
========================================================= */

export const createOpenBusinessDay = (req, res) => {
    try {
        const { business_date, opening_time } = req.body;
        const openedByUserId = req.user.id;
        if (!business_date || !opening_time) {
            return res.status(400).json({
                message: "La fecha y la hora son requeridas para abrir el día",
            });
        }
        const alreadyOpen = db
            .prepare(
                `
        SELECT
            id,
            business_date
        FROM
            business_days
        WHERE
            status = ?
        `,
            )
            .get("open");
        if (alreadyOpen) {
            return res.status(409).json({
                message: `Ya existe el día operativo ${alreadyOpen.business_date} abierto`,
            });
        }
        const existing = db
            .prepare(
                `
        SELECT
            id,
            business_date,
            status
        FROM
            business_days
        WHERE
            business_date = ?
        `,
            )
            .get(business_date);
        if (existing) {
            return res.status(409).json({
                message: `El día ${business_date} ya existe con estado ${existing.status}`,
            });
        }
        const { date, time } = getCurrentDateTime();
        const result = db
            .prepare(
                `
        INSERT INTO
            business_days (
                business_date,
                opening_time,
                closing_time,
                status,
                closed_by_user_id,
                opened_by_user_id,
                created_date,
                created_time,
                updated_date,
                updated_time
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
            )
            .run(
                business_date,
                opening_time,
                null,
                "open",
                null,
                openedByUserId,
                date,
                time,
                date,
                time,
            );
        return res.status(201).json({
            message: "Día operativo abierto exitosamente",
            day: {
                id: result.lastInsertRowid,
                business_date,
                opening_time,
                closing_time: null,
                status: "open",
                opened_by_user_id: openedByUserId,
                created_date: date,
                created_time: time,
                updated_date: date,
                updated_time: time,
            },
        });
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* =========================================================
   GET OPERATIONAL DATE
========================================================= */

export const getOperationalDate = (req, res) => {
    try {
        const day = db
            .prepare(
                `
        SELECT
            id,
            business_date,
            opening_time,
            status
        FROM
            business_days
        WHERE
            status = ?
        `,
            )
            .get("open");
        if (!day) {
            return res.status(404).json({
                message: "No hay un día operativo abierto",
            });
        }
        return res.status(200).json(day);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* =========================================================
   GET CURRENT BUSINESS DAY
========================================================= */

export const getCurrentBusinessDay = (req, res) => {
    try {
        const day = db
            .prepare(
                `
        SELECT
            business_days.id,
            business_date,
            business_days.opening_time,
            business_days.closing_time,
            business_days.status,
            business_days.created_date,
            business_days.created_time,
            business_days.updated_date,
            business_days.updated_time,
            business_days.created_at,
            business_days.updated_at,
            openUser.username AS opened_by,
            closeUser.username AS closed_by
        FROM
            business_days
            LEFT JOIN users AS openUser ON business_days.opened_by_user_id = openUser.id
            LEFT JOIN users AS closeUser ON business_days.closed_by_user_id = closeUser.id
        WHERE
            business_days.status = ?
        `,
            )
            .get("open");
        if (!day) {
            return res.status(404).json({
                message: "No existe un día operativo abierto",
            });
        }
        return res.status(200).json(day);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* =========================================================
   REOPEN BUSINESS DAY
========================================================= */

export const reopenBusinessDay = (req, res) => {
    try {
        const { business_date, opening_time } = req.body;
        if (!business_date || !opening_time) {
            return res.status(400).json({
                message: "La fecha y la nueva hora de apertura son requeridas",
            });
        }
        const alreadyOpen = db
            .prepare(
                `
        SELECT
            id,
            business_date
        FROM
            business_days
        WHERE
            status = ?
        `,
            )
            .get("open");
        if (alreadyOpen) {
            return res.status(409).json({
                message: `Ya existe el día operativo ${alreadyOpen.business_date} abierto`,
            });
        }
        const day = db
            .prepare(
                `
        SELECT
            id,
            business_date,
            status
        FROM
            business_days
        WHERE
            business_date = ?
        `,
            )
            .get(business_date);
        if (!day) {
            return res.status(404).json({
                message: `No existe el día ${business_date}`,
            });
        }
        if (day.status !== "closed") {
            return res.status(409).json({
                message: `El día ${business_date} no está cerrado. Estado actual: ${day.status}`,
            });
        }
        const { date, time } = getCurrentDateTime();
        const result = db
            .prepare(
                `
        UPDATE business_days
        SET
            status = ?,
            opening_time = ?,
            closing_time = NULL,
            closed_by_user_id = NULL,
            opened_by_user_id = ?,
            updated_date = ?,
            updated_time = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE
            id = ?
            AND status = ?
        `,
            )
            .run(
                "open",
                opening_time,
                req.user.id,
                date,
                time,
                day.id,
                "closed",
            );
        if (result.changes === 0) {
            return res.status(409).json({
                message: "El día no pudo ser reabierto",
            });
        }
        return res.status(200).json({
            message: "Día operativo reabierto exitosamente",
            id: day.id,
            business_date,
            opening_time,
            status: "open",
            opened_by_user_id: req.user.id,
            updated_date: date,
            updated_time: time,
        });
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};

/* =========================================================
   CLOSE BUSINESS DAY
========================================================= */

/*
 * Cierra la jornada y liquida las campañas cuyo último día terminó.
 * Las sesiones/AFT abiertos se informan como pendientes, sin retirar
 * físicamente dinero ni inventar confirmaciones. Un error de SQLite
 * revierte el cierre y la liquidación juntos; repetir no duplica cargos.
 */
export const closeBusinessDay = (req, res) => {
    try {
        const { business_date, closing_time } = req.body || {};
        const closedByUserId = req.user.id;
        if (!business_date || !closing_time) {
            return res.status(400).json({
                message: "La fecha y la hora de cierre son requeridas",
            });
        }
        const result = runWriteTransaction(() => {
            const day = db
                .prepare(
                    `
        SELECT
            id,
            business_date,
            status
        FROM
            business_days
        WHERE
            business_date = ?
            AND status = 'open'
        `,
                )
                .get(business_date);
            if (!day) {
                throw Object.assign(
                    new Error(
                        "No existe un día operativo abierto con esa fecha",
                    ),
                    {
                        status: 404,
                    },
                );
            }
            const openSession = db
                .prepare(
                    `
        SELECT
            id
        FROM
            cashier_sessions
        WHERE
            business_day_id = ?
            AND status = 'open'
        LIMIT
            1
        `,
                )
                .get(day.id);
            if (openSession) {
                throw Object.assign(
                    new Error(
                        "No puedes cerrar el día porque todavía existen sesiones de cajero abiertas",
                    ),
                    {
                        status: 409,
                    },
                );
            }
            const stamp = getCurrentDateTime();
            const promotions = sweepPromotionExpirations({
                closingBusinessDate: business_date,
            });
            const update = db
                .prepare(
                    `
        UPDATE business_days
        SET
            status = 'closed',
            closed_by_user_id = @user_id,
            closing_time = @closing_time,
            updated_date = @date,
            updated_time = @time,
            updated_at = CURRENT_TIMESTAMP
        WHERE
            id = @id
            AND status = 'open'
        `,
                )
                .run({
                    id: day.id,
                    user_id: closedByUserId,
                    closing_time,
                    date: stamp.date,
                    time: stamp.time,
                });
            if (update.changes !== 1) {
                throw Object.assign(
                    new Error(
                        "El día operativo ya fue cerrado o no pudo actualizarse",
                    ),
                    {
                        status: 409,
                    },
                );
            }
            return {
                day,
                stamp,
                promotions,
            };
        });
        return res.status(200).json({
            message: result.promotions.deferredClients.length
                ? "Día cerrado. Hay promociones vencidas con conciliación pendiente de máquina."
                : "Día operativo cerrado exitosamente",
            id: result.day.id,
            business_date,
            closing_time,
            status: "closed",
            closed_by_user_id: closedByUserId,
            updated_date: result.stamp.date,
            updated_time: result.stamp.time,
            promotion_expirations: result.promotions,
        });
    } catch (error) {
        return res.status(error.status || 500).json({
            message: error.message,
        });
    }
};
