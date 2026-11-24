import db from "../audit/auditReportContext.js";

/* Agrupa movimientos por ID de campaña y día operativo de reconocimiento.
   Cada SUM opera sobre centavos enteros; las etapas no se suman entre sí. */
export const findPromotionActivity = ({ startDate, endDate }) => {
    return db
        .prepare(
            `
        SELECT
            a.business_date,
            a.promotion_id,
            p.name AS promotion_name,
            SUM(
                CASE
                    WHEN a.activity_type = 'cancelled' THEN a.amount_cents
                    ELSE 0
                END
            ) AS cancelled_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'reserved' THEN a.amount_cents
                    ELSE 0
                END
            ) AS reserved_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'assigned' THEN a.amount_cents
                    ELSE 0
                END
            ) AS assigned_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'activated' THEN a.amount_cents
                    ELSE 0
                END
            ) AS activated_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'wagered' THEN a.amount_cents
                    ELSE 0
                END
            ) AS wagered_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'replayed' THEN a.amount_cents
                    ELSE 0
                END
            ) AS replayed_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'won' THEN a.amount_cents
                    ELSE 0
                END
            ) AS won_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'released' THEN a.amount_cents
                    ELSE 0
                END
            ) AS released_cents,
            SUM(
                CASE
                    WHEN a.activity_type = 'capital_expired' THEN a.amount_cents
                    ELSE 0
                END
            ) AS capital_expired_cents,
            SUM(
                CASE
                    WHEN a.activity_type IN ('withdrawable_expired', 'winnings_forfeited') THEN a.amount_cents
                    ELSE 0
                END
            ) AS winnings_expired_cents
        FROM
            promotion_activity a
            INNER JOIN promotions p ON p.id = a.promotion_id
        WHERE
            a.business_date BETWEEN @startDate AND @endDate
        GROUP BY
            a.business_date,
            a.promotion_id
        ORDER BY
            a.business_date,
            a.promotion_id
        `,
        )
        .all({
            startDate,
            endDate,
        });
};

/* Foto actual de TODAS las asignaciones de campañas presentes en el periodo.
   Los saldos no representan el cierre histórico de las fechas consultadas. */
export const findPromotionBalances = ({ startDate, endDate }) => {
    return db
        .prepare(
            `
        SELECT
            p.id AS promotion_id,
            p.name AS promotion_name,
            COALESCE(
                (
                    SELECT
                        SUM(CAST(ROUND(c.amount * 100) AS INTEGER))
                    FROM
                        rule_grant_claims c
                    WHERE
                        c.promotion_id = p.id
                        AND c.status = 'pending'
                ),
                0
            ) AS pending_cents,
            COALESCE(
                SUM(
                    CASE
                        WHEN cp.status = 'available' THEN CAST(ROUND(cp.remaining_amount * 100) AS INTEGER)
                        ELSE 0
                    END
                ),
                0
            ) AS available_cents,
            COALESCE(
                SUM(
                    CASE
                        WHEN cp.status = 'active' THEN CAST(ROUND(cp.remaining_amount * 100) AS INTEGER)
                        ELSE 0
                    END
                ),
                0
            ) AS active_cents,
            COALESCE(SUM(CAST(ROUND(cp.locked_winnings_amount * 100) AS INTEGER)), 0) AS locked_cents,
            COALESCE(SUM(CAST(ROUND(cp.withdrawable_amount * 100) AS INTEGER)), 0) AS withdrawable_cents
        FROM
            promotions p
            LEFT JOIN client_promotions cp ON cp.promotion_id = p.id
        WHERE
            EXISTS (
                SELECT
                    1
                FROM
                    promotion_activity a
                WHERE
                    a.promotion_id = p.id
                    AND a.business_date BETWEEN @startDate AND @endDate
            )
        GROUP BY
            p.id
        ORDER BY
            p.id
        `,
        )
        .all({
            startDate,
            endDate,
        });
};
