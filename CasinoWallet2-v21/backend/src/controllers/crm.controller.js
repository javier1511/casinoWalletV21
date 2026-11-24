import db from "../database/db.js";
export const crm = (req, res) => {
    try {
        const {
            startDate,
            endDate,
            lastSaleStartDate,
            lastSaleEndDate,
            nombre,
            primer_apellido,
            segundo_apellido,
            nacimiento,
            celular,
            registro,
            genero,
            category,
            efectivo,
            tarjeta,
            dolares,
            cortesia,
            totalVentas,
            pago,
            pago_balance,
            pago_promotion_withdrawable,
            pago_courtesy,
            jackpot,
            balance_coin_in_amount,
            balance_machine_win,
            promotion_coin_in_amount,
            promotion_machine_win,
            promotion_withdrawable_coin_in_amount,
            promotion_withdrawable_machine_win,
            courtesy_coin_in_amount,
            courtesy_machine_win,
            coin_in_amount,
            coin_out_amount,
        } = req.query;

        /* Validar importes antes de construir filtros SQL.
    Cero es un filtro válido; texto inválido no es cero. */
        const monetaryFilters = {
            efectivo,
            tarjeta,
            dolares,
            cortesia,
            totalVentas,
            pago,
            pago_balance,
            pago_promotion_withdrawable,
            pago_courtesy,
            jackpot,
            balance_coin_in_amount,
            balance_machine_win,
            promotion_coin_in_amount,
            promotion_machine_win,
            promotion_withdrawable_coin_in_amount,
            promotion_withdrawable_machine_win,
            courtesy_coin_in_amount,
            courtesy_machine_win,
            coin_in_amount,
            coin_out_amount,
        };
        for (const [field, value] of Object.entries(monetaryFilters)) {
            if (value == null || value === "") {
                continue;
            }
            if (
                !/^-?\d+(?:\.\d+)?$/.test(String(value).trim()) ||
                !Number.isFinite(Number(value))
            ) {
                return res.status(400).json({
                    message: `El filtro ${field} debe ser un número válido.`,
                });
            }
        }

        /* =====================================================
    VALIDAR FECHAS DE REGISTRO
    ===================================================== */

        if (Boolean(startDate) !== Boolean(endDate)) {
            return res.status(400).json({
                message: "Ingresa ambas fechas de registro o deja ambas vacías",
            });
        }
        if (startDate > endDate) {
            return res.status(400).json({
                message: "La fecha inicial no puede ser mayor a la fecha final",
            });
        }

        /* =====================================================
    VALIDAR FECHAS DE ÚLTIMA COMPRA
    ===================================================== */

        if (lastSaleStartDate && !lastSaleEndDate) {
            return res.status(400).json({
                message: "Debes ingresar fecha final de última compra",
            });
        }
        if (!lastSaleStartDate && lastSaleEndDate) {
            return res.status(400).json({
                message: "Debes ingresar fecha inicial de última compra",
            });
        }
        if (
            lastSaleStartDate &&
            lastSaleEndDate &&
            lastSaleStartDate > lastSaleEndDate
        ) {
            return res.status(400).json({
                message:
                    "La fecha inicial de última compra no puede ser mayor a la fecha final",
            });
        }

        // Las fechas que llegan por GET deben ser ISO (AAAA-MM-DD).
        const validIsoDate = (value) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
                return false;
            }
            const date = new Date(`${value}T12:00:00Z`);
            return (
                !Number.isNaN(date.getTime()) &&
                date.toISOString().slice(0, 10) === value
            );
        };
        for (const value of [
            startDate,
            endDate,
            lastSaleStartDate,
            lastSaleEndDate,
        ]) {
            if (value && !validIsoDate(value)) {
                return res.status(400).json({
                    message: "Fecha inválida. Usa AAAA-MM-DD",
                });
            }
        }

        /* =====================================================
    CONDITIONS
    ===================================================== */

        const conditions = [];
        const params = {
            startDate: startDate,
            endDate: endDate,
        };

        /* =====================================================
    FECHA DE REGISTRO
    ===================================================== */

        if (startDate && endDate) {
            conditions.push(`
                clients.registro >= @startDate
                AND clients.registro <= @endDate
            `);
        }

        /* =====================================================
    CLIENTE
    ===================================================== */

        if (nombre) {
            conditions.push("clients.nombre LIKE @nombre");
            params.nombre = `%${nombre}%`;
        }
        if (primer_apellido) {
            conditions.push("clients.primer_apellido LIKE @primer_apellido");
            params.primer_apellido = `%${primer_apellido}%`;
        }
        if (segundo_apellido) {
            conditions.push("clients.segundo_apellido LIKE @segundo_apellido");
            params.segundo_apellido = `%${segundo_apellido}%`;
        }
        if (nacimiento) {
            conditions.push("clients.nacimiento = @nacimiento");
            params.nacimiento = nacimiento;
        }
        if (celular) {
            conditions.push("clients.celular LIKE @celular");
            params.celular = `%${celular}%`;
        }
        if (registro) {
            conditions.push("clients.registro = @registro");
            params.registro = registro;
        }
        if (genero) {
            conditions.push("clients.genero = @genero");
            params.genero = genero;
        }
        if (category) {
            conditions.push("clients.category = @category");
            params.category = category;
        }

        /* =====================================================
    ÚLTIMA COMPRA
    ===================================================== */

        if (lastSaleStartDate && lastSaleEndDate) {
            conditions.push(`
                (
                    SELECT
                        MAX(
                            last_sale.business_date
                        )

                    FROM sales AS last_sale

                    WHERE
                        last_sale.client_id =
                            clients.id

                        AND last_sale.status =
                            'active'

                        AND (
                            last_sale.efectivo > 0
                            OR last_sale.tarjeta > 0
                            OR last_sale.dolares > 0
                        )
                )
                BETWEEN @lastSaleStartDate
                AND @lastSaleEndDate
            `);
            params.lastSaleStartDate = lastSaleStartDate;
            params.lastSaleEndDate = lastSaleEndDate;
        }

        /* =====================================================
    VENTAS
    ===================================================== */

        if (efectivo) {
            conditions.push("COALESCE(sales_totals.efectivo, 0) = @efectivo");
            params.efectivo = Number(efectivo);
        }
        if (tarjeta) {
            conditions.push("COALESCE(sales_totals.tarjeta, 0) = @tarjeta");
            params.tarjeta = Number(tarjeta);
        }
        if (dolares) {
            conditions.push("COALESCE(sales_totals.dolares, 0) = @dolares");
            params.dolares = Number(dolares);
        }
        if (cortesia) {
            conditions.push("COALESCE(sales_totals.cortesia, 0) = @cortesia");
            params.cortesia = Number(cortesia);
        }
        if (totalVentas) {
            conditions.push(
                "COALESCE(sales_totals.totalVentas, 0) = @totalVentas",
            );
            params.totalVentas = Number(totalVentas);
        }
        if (pago) {
            conditions.push("COALESCE(sales_totals.pago, 0) = @pago");
            params.pago = Number(pago);
        }
        if (pago_balance) {
            conditions.push(
                "COALESCE(sales_totals.pago_balance, 0) = @pago_balance",
            );
            params.pago_balance = Number(pago_balance);
        }
        if (pago_promotion_withdrawable) {
            conditions.push(
                "COALESCE(sales_totals.pago_promotion_withdrawable, 0) = @pago_promotion_withdrawable",
            );
            params.pago_promotion_withdrawable = Number(
                pago_promotion_withdrawable,
            );
        }
        if (pago_courtesy) {
            conditions.push(
                "COALESCE(sales_totals.pago_courtesy, 0) = @pago_courtesy",
            );
            params.pago_courtesy = Number(pago_courtesy);
        }
        if (jackpot) {
            conditions.push("COALESCE(sales_totals.jackpot, 0) = @jackpot");
            params.jackpot = Number(jackpot);
        }

        /* =====================================================
    MACHINE SESSIONS
    ===================================================== */

        if (balance_coin_in_amount) {
            conditions.push(
                "COALESCE(machine_totals.balance_coin_in_amount, 0) = @balance_coin_in_amount",
            );
            params.balance_coin_in_amount = Number(balance_coin_in_amount);
        }
        if (balance_machine_win) {
            conditions.push(
                "COALESCE(machine_totals.balance_machine_win, 0) = @balance_machine_win",
            );
            params.balance_machine_win = Number(balance_machine_win);
        }
        if (promotion_coin_in_amount) {
            conditions.push(
                "COALESCE(machine_totals.promotion_coin_in_amount, 0) = @promotion_coin_in_amount",
            );
            params.promotion_coin_in_amount = Number(promotion_coin_in_amount);
        }
        if (promotion_machine_win) {
            conditions.push(
                "COALESCE(machine_totals.promotion_machine_win, 0) = @promotion_machine_win",
            );
            params.promotion_machine_win = Number(promotion_machine_win);
        }
        if (promotion_withdrawable_coin_in_amount) {
            conditions.push(
                "COALESCE(machine_totals.promotion_withdrawable_coin_in_amount, 0) = @promotion_withdrawable_coin_in_amount",
            );
            params.promotion_withdrawable_coin_in_amount = Number(
                promotion_withdrawable_coin_in_amount,
            );
        }
        if (promotion_withdrawable_machine_win) {
            conditions.push(
                "COALESCE(machine_totals.promotion_withdrawable_machine_win, 0) = @promotion_withdrawable_machine_win",
            );
            params.promotion_withdrawable_machine_win = Number(
                promotion_withdrawable_machine_win,
            );
        }
        if (courtesy_coin_in_amount) {
            conditions.push(
                "COALESCE(machine_totals.courtesy_coin_in_amount, 0) = @courtesy_coin_in_amount",
            );
            params.courtesy_coin_in_amount = Number(courtesy_coin_in_amount);
        }
        if (courtesy_machine_win) {
            conditions.push(
                "COALESCE(machine_totals.courtesy_machine_win, 0) = @courtesy_machine_win",
            );
            params.courtesy_machine_win = Number(courtesy_machine_win);
        }
        if (coin_in_amount) {
            conditions.push(
                "COALESCE(machine_totals.coin_in_amount, 0) = @coin_in_amount",
            );
            params.coin_in_amount = Number(coin_in_amount);
        }
        if (coin_out_amount) {
            conditions.push(
                "COALESCE(machine_totals.coin_out_amount, 0) = @coin_out_amount",
            );
            params.coin_out_amount = Number(coin_out_amount);
        }

        /* =====================================================
    WHERE
    ===================================================== */

        let where = "";
        if (conditions.length > 0) {
            where = `WHERE ${conditions.join(" AND ")}`;
        }

        /* =====================================================
    QUERY
    ===================================================== */

        const clients = db
            .prepare(
                `

                SELECT

                    COALESCE(machine_totals.promotion_locked_coin_in_amount, 0) AS promotion_locked_coin_in_amount,
                    COALESCE(machine_totals.promotion_locked_machine_win, 0) AS promotion_locked_machine_win,
                    COALESCE(machine_totals.promotion_locked_winnings, 0) AS promotion_locked_winnings,
                    clients.id,

                    clients.nombre,

                    clients.primer_apellido,

                    clients.segundo_apellido,

                    clients.nacimiento,

                    clients.celular,

                    clients.registro,

                    clients.genero,

                    clients.category,

                    clients.promotion_withdrawable_balance,

                    clients.courtesy_balance,


                    /* =========================================
                       VENTAS
                    ========================================= */


                    COALESCE(
                        sales_totals.efectivo,
                        0
                    ) AS efectivo,

                    COALESCE(
                        sales_totals.tarjeta,
                        0
                    ) AS tarjeta,

                    COALESCE(
                        sales_totals.dolares,
                        0
                    ) AS dolares,

                    COALESCE(
                        sales_totals.cortesia,
                        0
                    ) AS cortesia,

                    COALESCE(
                        sales_totals.totalVentas,
                        0
                    ) AS totalVentas,

                    COALESCE(
                        sales_totals.pago,
                        0
                    ) AS pago,

                    COALESCE(
                        sales_totals.pago_balance,
                        0
                    ) AS pago_balance,

                    COALESCE(
                        sales_totals.pago_promotion_withdrawable,
                        0
                    ) AS pago_promotion_withdrawable,

                    COALESCE(
                        sales_totals.pago_courtesy,
                        0
                    ) AS pago_courtesy,

                    COALESCE(
                        sales_totals.jackpot,
                        0
                    ) AS jackpot,


                    /* =========================================
                       ÚLTIMA COMPRA
                    ========================================= */


                    (
                        SELECT
                            MAX(
                                last_sale.business_date
                            )

                        FROM sales AS last_sale

                        WHERE
                            last_sale.client_id =
                                clients.id

                            AND last_sale.status =
                                'active'

                            AND (
                                last_sale.efectivo > 0
                                OR last_sale.tarjeta > 0
                                OR last_sale.dolares > 0
                            )

                    ) AS ultima_compra,


                    /* =========================================
                       NETWIN
                    ========================================= */


                    (
                        COALESCE(
                            sales_totals.efectivo,
                            0
                        ) +

                        COALESCE(
                            sales_totals.tarjeta,
                            0
                        ) +

                        COALESCE(
                            sales_totals.dolares,
                            0
                        ) -

                        COALESCE(
                            sales_totals.pago,
                            0
                        ) -

                        COALESCE(
                            sales_totals.jackpot,
                            0
                        )

                    ) AS netwin,


                    /* =========================================
                       MACHINE SESSIONS
                    ========================================= */


                    COALESCE(
                        machine_totals.balance_coin_in_amount,
                        0
                    ) AS balance_coin_in_amount,

                    COALESCE(
                        machine_totals.balance_machine_win,
                        0
                    ) AS balance_machine_win,

                    COALESCE(
                        machine_totals.promotion_coin_in_amount,
                        0
                    ) AS promotion_coin_in_amount,

                    COALESCE(
                        machine_totals.promotion_machine_win,
                        0
                    ) AS promotion_machine_win,

                    COALESCE(
                        machine_totals.promotion_withdrawable_coin_in_amount,
                        0
                    ) AS promotion_withdrawable_coin_in_amount,

                    COALESCE(
                        machine_totals.promotion_withdrawable_machine_win,
                        0
                    ) AS promotion_withdrawable_machine_win,

                    COALESCE(
                        machine_totals.courtesy_coin_in_amount,
                        0
                    ) AS courtesy_coin_in_amount,

                    COALESCE(
                        machine_totals.courtesy_machine_win,
                        0
                    ) AS courtesy_machine_win,

                    COALESCE(
                        machine_totals.coin_in_amount,
                        0
                    ) AS coin_in_amount,

                    COALESCE(
                        machine_totals.coin_out_amount,
                        0
                    ) AS coin_out_amount


                FROM clients


                /* =============================================
                   TODAS LAS VENTAS DEL CLIENTE
                ============================================= */


                LEFT JOIN (

                    SELECT

                        client_id,

                        SUM(COALESCE(efectivo, 0)) AS efectivo,

                        SUM(COALESCE(tarjeta, 0)) AS tarjeta,

                        SUM(COALESCE(dolares, 0)) AS dolares,

                        SUM(COALESCE(cortesia, 0)) AS cortesia,

                        SUM(
                            COALESCE(efectivo, 0) +
                            COALESCE(tarjeta, 0) +
                            COALESCE(dolares, 0)
                        ) AS totalVentas,

                        SUM(COALESCE(pago, 0)) AS pago,

                        SUM(COALESCE(pago_balance, 0)) AS pago_balance,

                        SUM(COALESCE(pago_promotion_withdrawable, 0)) AS pago_promotion_withdrawable,

                        SUM(COALESCE(pago_courtesy, 0)) AS pago_courtesy,

                        SUM(COALESCE(jackpot, 0)) AS jackpot

                    FROM sales

                    WHERE
                        status =
                            'active'

                    GROUP BY
                        client_id

                ) AS sales_totals

                    ON sales_totals.client_id =
                        clients.id


                /* =============================================
                   TODAS LAS MACHINE SESSIONS DEL CLIENTE
                ============================================= */


                LEFT JOIN (

                    SELECT

                        client_id,

                        SUM(
                            balance_coin_in_amount
                        ) AS balance_coin_in_amount,

                        SUM(
                            balance_machine_win
                        ) AS balance_machine_win,

                        SUM(
                            promotion_coin_in_amount
                        ) AS promotion_coin_in_amount,

                        SUM(
                            promotion_machine_win
                        ) AS promotion_machine_win,

                        SUM(
                            promotion_withdrawable_coin_in_amount
                        ) AS promotion_withdrawable_coin_in_amount,

                        SUM(
                            promotion_withdrawable_machine_win
                        ) AS promotion_withdrawable_machine_win,

                        SUM(
                            courtesy_coin_in_amount
                        ) AS courtesy_coin_in_amount,

                        SUM(
                            courtesy_machine_win
                        ) AS courtesy_machine_win,

                        SUM(
                            coin_in_amount
                        ) AS coin_in_amount,

                        SUM(
                            coin_out_amount
                        ) AS coin_out_amount,

                        SUM(
                            promotion_locked_coin_in_amount
                        ) AS promotion_locked_coin_in_amount,

                        SUM(
                            promotion_locked_machine_win
                        ) AS promotion_locked_machine_win,

                        SUM(
                            promotion_locked_winnings
                        ) AS promotion_locked_winnings

                    FROM machine_sessions

                    WHERE status = 'completed'

                    GROUP BY
                        client_id

                ) AS machine_totals

                    ON machine_totals.client_id =
                        clients.id


                ${where}


                ORDER BY
                    clients.nombre ASC


            `,
            )
            .all(params);

        /* =====================================================
    RESPONSE
    ===================================================== */

        return res.status(200).json({
            message: "Clientes encontrados",
            startDate: startDate,
            endDate: endDate,
            total: clients.length,
            clients: clients,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: "Error buscando clientes",
        });
    }
};
export const updateClientsCategory = (req, res) => {
    try {
        const { client_ids, category } = req.body;
        if (!Array.isArray(client_ids) || client_ids.length === 0) {
            return res.status(400).json({
                message: "Debes seleccionar al menos un cliente",
            });
        }
        if (!category) {
            return res.status(400).json({
                message: "Debes ingresar una categoría",
            });
        }
        if (
            client_ids.length > 5000 ||
            client_ids.some((id) => {
                return !Number.isSafeInteger(Number(id)) || Number(id) < 1;
            })
        ) {
            return res.status(400).json({
                message:
                    "Selecciona hasta 5000 identificadores válidos de cliente.",
            });
        }
        const selectedIds = [...new Set(client_ids.map(Number))];
        const categoryNumber = Number(category);
        if (
            !Number.isInteger(categoryNumber) ||
            categoryNumber < 1 ||
            categoryNumber > 20
        ) {
            return res.status(400).json({
                message: "La categoría debe ser entre 1 y 20",
            });
        }
        const categoryText = String(categoryNumber);
        const updateClient = db.prepare(`
        UPDATE clients
        SET
            category = ?
        WHERE
            id = ?
        `);
        const findClient = db.prepare(`
        SELECT
            id
        FROM
            clients
        WHERE
            id = ?
        `);
        // La selección completa se valida dentro de la transacción.
        // Si falta un cliente, no se modifica una parte de la lista.
        const updateMany = db.transaction((clientIds) => {
            const missing = clientIds.filter((id) => {
                return !findClient.get(id);
            });
            if (missing.length) {
                throw Object.assign(
                    new Error(`No existen los clientes: ${missing.join(", ")}`),
                    {
                        status: 404,
                    },
                );
            }
            let affected = 0;
            for (const clientId of clientIds) {
                affected += updateClient.run(categoryText, clientId).changes;
            }
            return affected;
        });
        const affected = updateMany(selectedIds);
        return res.status(200).json({
            message: "Categoría actualizada correctamente",
            total: affected,
            category: categoryText,
        });
    } catch (error) {
        console.error(error);
        return res.status(error.status || 500).json({
            message: error.status
                ? error.message
                : "Error actualizando categoría",
        });
    }
};
