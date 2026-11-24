import db from "../audit/auditReportContext.js";
export const getSalesByDate = (req, res) => {
    try {
        const { business_date } = req.query;
        if (!business_date) {
            return res.status(400).json({
                message: "La fecha es requerida",
            });
        }
        const sales = db
            .prepare(
                `
        SELECT
            id,
            business_day_id,
            cashier_session_id,
            user_id,
            client_id,
            nombre,
            primer_apellido,
            segundo_apellido,
            card_uid,
            business_date,
            client_register_date,
            client_birth_date,
            client_gender,
            usuario,
            fecha_real,
            hora_real,
            fondo,
            efectivo,
            tarjeta,
            dolares,
            reposicion_tarjeta,
            promocion,
            cortesia,
            pago,
            pago_balance,
            pago_promotion_withdrawable,
            pago_courtesy,
            jackpot,
            status,
            cancelled_date,
            cancelled_time,
            cancelled_by_user_id,
            cancellation_reason,
            created_date,
            created_time,
            updated_date,
            updated_time,
            created_at,
            updated_at
        FROM
            sales
        WHERE
            business_date = ?
            AND status = ?
        ORDER BY
            hora_real ASC
        `,
            )
            .all(business_date, "active");
        const total = {
            id: "TOTAL",
            business_day_id: "",
            cashier_session_id: "",
            user_id: "",
            client_id: "",
            nombre: "",
            primer_apellido: "",
            segundo_apellido: "",
            card_uid: "",
            business_date: "",
            client_register_date: "",
            client_birth_date: "",
            client_gender: "",
            usuario: "",
            fecha_real: "",
            hora_real: "",
            fondo: 0,
            efectivo: 0,
            tarjeta: 0,
            dolares: 0,
            reposicion_tarjeta: 0,
            promocion: 0,
            cortesia: 0,
            pago: 0,
            pago_balance: 0,
            pago_promotion_withdrawable: 0,
            pago_courtesy: 0,
            jackpot: 0,
        };
        sales.forEach((sale) => {
            total.fondo = total.fondo + (sale.fondo || 0);
            total.efectivo = total.efectivo + (sale.efectivo || 0);
            total.tarjeta = total.tarjeta + (sale.tarjeta || 0);
            total.dolares = total.dolares + (sale.dolares || 0);
            total.reposicion_tarjeta += sale.reposicion_tarjeta || 0;
            total.promocion = total.promocion + (sale.promocion || 0);
            total.cortesia = total.cortesia + (sale.cortesia || 0);
            total.pago = total.pago + (sale.pago || 0);
            total.pago_balance = total.pago_balance + (sale.pago_balance || 0);
            total.pago_promotion_withdrawable =
                total.pago_promotion_withdrawable +
                (sale.pago_promotion_withdrawable || 0);
            total.pago_courtesy =
                total.pago_courtesy + (sale.pago_courtesy || 0);
            total.jackpot = total.jackpot + (sale.jackpot || 0);
        });
        sales.push(total);
        return res.status(200).json(sales);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};
