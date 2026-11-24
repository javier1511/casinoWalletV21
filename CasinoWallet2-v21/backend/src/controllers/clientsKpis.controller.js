import db, { usesAuditDatabase } from "../audit/auditReportContext.js";
import { reportCardDigest } from "../audit/auditReportProjection.js";

function cardFilter(uid) {
    return usesAuditDatabase()
        ? { column: "clients.card_uid_hash", value: reportCardDigest(uid) }
        : { column: "clients.card_uid", value: uid };
}
export const clientsKpisByDate = (req, res) => {
    try {
        const { startDate, endDate, card_uid } = req.query;

        /* =====================================================
    VALIDATE DATES
    ===================================================== */

        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha de inicio y fecha final son requeridas",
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
                    "La fecha inicial no puede ser mayor que la fecha final",
            });
        }
        const days = (end - start) / (1000 * 60 * 60 * 24);
        if (days > 31) {
            return res.status(400).json({
                message: "El reporte está limitado a un máximo de 31 días",
            });
        }

        /* =====================================================
    QUERY
    ===================================================== */

        let result;

        /* =====================================================
    WITH CARD UID
    ===================================================== */

        if (card_uid && card_uid.trim() !== "") {
            const card = cardFilter(card_uid.trim());
            result = db
                .prepare(
                    `
        SELECT
            clients.id,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            clients.curp,
            clients.nacimiento,
            clients.genero,
            clients.registro,
            clients.hora,
            clients.created_date,
            clients.created_time,
            clients.card_uid,
            clients.balance,
            clients.promotion_balance,
            clients.promotion_withdrawable_balance,
            clients.courtesy_balance,
            COALESCE(SUM(sales.fondo), 0) AS fondo,
            COALESCE(SUM(sales.efectivo), 0) AS efectivo,
            COALESCE(SUM(sales.tarjeta), 0) AS tarjeta,
            COALESCE(SUM(sales.dolares), 0) AS dolares,
            COALESCE(SUM(sales.promocion), 0) AS promocion,
            COALESCE(SUM(sales.pago_balance), 0) AS pago_balance,
            COALESCE(SUM(sales.pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(sales.pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(sales.pago), 0) AS pago,
            COALESCE(SUM(sales.jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(sales.efectivo, 0) + COALESCE(sales.tarjeta, 0) + COALESCE(sales.dolares, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                ),
                0
            ) AS netwin
        FROM
            sales
            INNER JOIN clients ON sales.client_id = clients.id
        WHERE
            sales.business_date >= ?
            AND sales.business_date <= ?
            AND sales.status = 'active'
            AND ${card.column} = ?
        GROUP BY
            clients.id
        `,
                )
                .all(startDate, endDate, card.value);
        } else {
            /* =================================================
      WITHOUT CARD UID
      ================================================= */

            result = db
                .prepare(
                    `
        SELECT
            clients.id,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            clients.curp,
            clients.nacimiento AS nacimiento,
            clients.genero,
            clients.registro AS registro,
            clients.hora,
            clients.created_date,
            clients.created_time,
            clients.card_uid,
            clients.balance,
            clients.promotion_balance,
            clients.promotion_withdrawable_balance,
            clients.courtesy_balance,
            COALESCE(SUM(sales.fondo), 0) AS fondo,
            COALESCE(SUM(sales.efectivo), 0) AS efectivo,
            COALESCE(SUM(sales.tarjeta), 0) AS tarjeta,
            COALESCE(SUM(sales.dolares), 0) AS dolares,
            COALESCE(SUM(sales.promocion), 0) AS promocion,
            COALESCE(SUM(sales.pago_balance), 0) AS pago_balance,
            COALESCE(SUM(sales.pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(sales.pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(sales.pago), 0) AS pago,
            COALESCE(SUM(sales.jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(sales.efectivo, 0) + COALESCE(sales.tarjeta, 0) + COALESCE(sales.dolares, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                ),
                0
            ) AS netwin
        FROM
            sales
            INNER JOIN clients ON sales.client_id = clients.id
        WHERE
            sales.business_date >= ?
            AND sales.business_date <= ?
            AND sales.status = 'active'
        GROUP BY
            clients.id
        ORDER BY
            clients.nombre ASC
        `,
                )
                .all(startDate, endDate);
        }

        /* =====================================================
    TOTAL
    ===================================================== */

        const total = {
            id: "",
            nombre: "TOTAL",
            primer_apellido: "",
            segundo_apellido: "",
            curp: "",
            nacimiento: "",
            genero: "",
            registro: "",
            hora: "",
            card_uid: "",
            balance: 0,
            promotion_balance: 0,
            promotion_withdrawable_balance: 0,
            courtesy_balance: 0,
            fondo: 0,
            efectivo: 0,
            tarjeta: 0,
            dolares: 0,
            promocion: 0,
            pago_promotion_withdrawable: 0,
            pago_courtesy: 0,
            pago: 0,
            jackpot: 0,
            netwin: 0,
        };

        /* =====================================================
    BUILD TOTAL
    ===================================================== */

        result.forEach((item) => {
            total.balance = total.balance + (item.balance || 0);
            total.promotion_balance =
                total.promotion_balance + (item.promotion_balance || 0);
            total.promotion_withdrawable_balance =
                total.promotion_withdrawable_balance +
                (item.promotion_withdrawable_balance || 0);
            total.courtesy_balance =
                total.courtesy_balance + (item.courtesy_balance || 0);
            total.fondo = total.fondo + (item.fondo || 0);
            total.efectivo = total.efectivo + (item.efectivo || 0);
            total.tarjeta = total.tarjeta + (item.tarjeta || 0);
            total.dolares = total.dolares + (item.dolares || 0);
            total.promocion = total.promocion + (item.promocion || 0);
            total.pago_promotion_withdrawable =
                total.pago_promotion_withdrawable +
                (item.pago_promotion_withdrawable || 0);
            total.pago_courtesy =
                total.pago_courtesy + (item.pago_courtesy || 0);
            total.pago = total.pago + (item.pago || 0);
            total.jackpot = total.jackpot + (item.jackpot || 0);
            total.netwin = total.netwin + (item.netwin || 0);
        });

        /* =====================================================
    ADD TOTAL
    ===================================================== */

        result.push(total);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[CLIENTS KPIS BY DATE ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
export const clientsDailyKpisByDate = (req, res) => {
    try {
        const { startDate, endDate, card_uid } = req.query;

        /* =====================================================
    VALIDATE DATES
    ===================================================== */

        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha de inicio y fecha final son requeridas",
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
                    "La fecha inicial no puede ser mayor que la fecha final",
            });
        }
        const days = (end - start) / (1000 * 60 * 60 * 24);
        if (days > 31) {
            return res.status(400).json({
                message: "El reporte está limitado a un máximo de 31 días",
            });
        }

        /* =====================================================
    QUERY
    ===================================================== */

        let result;

        /* =====================================================
    WITH CARD UID
    ===================================================== */

        if (card_uid && card_uid.trim() !== "") {
            const card = cardFilter(card_uid.trim());
            result = db
                .prepare(
                    `
        SELECT
            sales.business_date AS business_date,
            clients.id,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            clients.curp,
            clients.nacimiento,
            clients.genero,
            clients.registro,
            clients.hora,
            clients.card_uid,
            clients.balance,
            clients.promotion_balance,
            clients.promotion_withdrawable_balance,
            clients.courtesy_balance,
            COALESCE(SUM(sales.fondo), 0) AS fondo,
            COALESCE(SUM(sales.efectivo), 0) AS efectivo,
            COALESCE(SUM(sales.tarjeta), 0) AS tarjeta,
            COALESCE(SUM(sales.dolares), 0) AS dolares,
            COALESCE(SUM(sales.promocion), 0) AS promocion,
            COALESCE(SUM(sales.pago_balance), 0) AS pago_balance,
            COALESCE(SUM(sales.pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(sales.pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(sales.pago), 0) AS pago,
            COALESCE(SUM(sales.jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(sales.efectivo, 0) + COALESCE(sales.tarjeta, 0) + COALESCE(sales.dolares, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                ),
                0
            ) AS netwin
        FROM
            sales
            INNER JOIN clients ON sales.client_id = clients.id
        WHERE
            sales.business_date >= ?
            AND sales.business_date <= ?
            AND sales.status = 'active'
            AND ${card.column} = ?
        GROUP BY
            sales.business_date,
            clients.id
        ORDER BY
            sales.business_date ASC,
            clients.nombre ASC
        `,
                )
                .all(startDate, endDate, card.value);
        } else {
            /* =================================================
      WITHOUT CARD UID
      ================================================= */

            result = db
                .prepare(
                    `
        SELECT
            sales.business_date AS business_date,
            clients.id,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            clients.curp,
            clients.nacimiento AS nacimiento,
            clients.genero,
            clients.registro AS registro,
            clients.hora,
            clients.card_uid,
            clients.balance,
            clients.promotion_balance,
            clients.promotion_withdrawable_balance,
            clients.courtesy_balance,
            COALESCE(SUM(sales.fondo), 0) AS fondo,
            COALESCE(SUM(sales.efectivo), 0) AS efectivo,
            COALESCE(SUM(sales.tarjeta), 0) AS tarjeta,
            COALESCE(SUM(sales.dolares), 0) AS dolares,
            COALESCE(SUM(sales.promocion), 0) AS promocion,
            COALESCE(SUM(sales.pago_balance), 0) AS pago_balance,
            COALESCE(SUM(sales.pago_promotion_withdrawable), 0) AS pago_promotion_withdrawable,
            COALESCE(SUM(sales.pago_courtesy), 0) AS pago_courtesy,
            COALESCE(SUM(sales.pago), 0) AS pago,
            COALESCE(SUM(sales.jackpot), 0) AS jackpot,
            COALESCE(
                SUM(
                    COALESCE(sales.efectivo, 0) + COALESCE(sales.tarjeta, 0) + COALESCE(sales.dolares, 0) - COALESCE(sales.pago, 0) - COALESCE(sales.jackpot, 0)
                ),
                0
            ) AS netwin
        FROM
            sales
            INNER JOIN clients ON sales.client_id = clients.id
        WHERE
            sales.business_date >= ?
            AND sales.business_date <= ?
            AND sales.status = 'active'
        GROUP BY
            sales.business_date,
            clients.id
        ORDER BY
            sales.business_date ASC,
            clients.nombre ASC
        `,
                )
                .all(startDate, endDate);
        }

        /* =====================================================
    TOTAL
    ===================================================== */

        const total = {
            business_date: "TOTAL",
            id: "",
            nombre: "",
            primer_apellido: "",
            segundo_apellido: "",
            curp: "",
            nacimiento: "",
            genero: "",
            registro: "",
            hora: "",
            card_uid: "",
            balance: 0,
            promotion_balance: 0,
            promotion_withdrawable_balance: 0,
            courtesy_balance: 0,
            fondo: 0,
            efectivo: 0,
            tarjeta: 0,
            dolares: 0,
            promocion: 0,
            pago_promotion_withdrawable: 0,
            pago_courtesy: 0,
            pago: 0,
            jackpot: 0,
            netwin: 0,
        };

        /* =====================================================
    BUILD TOTAL
    ===================================================== */

        result.forEach((item) => {
            total.balance = total.balance + (item.balance || 0);
            total.promotion_balance =
                total.promotion_balance + (item.promotion_balance || 0);
            total.promotion_withdrawable_balance =
                total.promotion_withdrawable_balance +
                (item.promotion_withdrawable_balance || 0);
            total.courtesy_balance =
                total.courtesy_balance + (item.courtesy_balance || 0);
            total.fondo = total.fondo + (item.fondo || 0);
            total.efectivo = total.efectivo + (item.efectivo || 0);
            total.tarjeta = total.tarjeta + (item.tarjeta || 0);
            total.dolares = total.dolares + (item.dolares || 0);
            total.promocion = total.promocion + (item.promocion || 0);
            total.pago_promotion_withdrawable =
                total.pago_promotion_withdrawable +
                (item.pago_promotion_withdrawable || 0);
            total.pago_courtesy =
                total.pago_courtesy + (item.pago_courtesy || 0);
            total.pago = total.pago + (item.pago || 0);
            total.jackpot = total.jackpot + (item.jackpot || 0);
            total.netwin = total.netwin + (item.netwin || 0);
        });

        /* =====================================================
    ADD TOTAL
    ===================================================== */

        result.push(total);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[CLIENTS DAILY KPIS BY DATE ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
