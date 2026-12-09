import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   AUDITORÍA DE ADMINISTRACIÓN DE CAMPAÑAS

   Registrar cada transición del catálogo. No altera saldos,
   asignaciones de clientes ni el historial financiero.
========================================================= */
/* =========================================================
   VALIDAR IDENTIFICADOR DE CAMPAÑA
========================================================= */
const getPromotionId = (request) => {
    const id = Number(request.params.promotionId);
    if (!Number.isSafeInteger(id) || id < 1) {
        throw Object.assign(new Error("Identificador de promoción inválido"), {
            status: 400,
        });
    }
    return id;
};

/* =========================================================
   CAMPAÑA CON ASIGNACIONES QUE NO DEBEN INTERRUMPIRSE

   No desactivar una campaña si hay promociones en curso
   o disponibles para clientes. No cancela asignaciones.
========================================================= */
const countPendingAssignments = (id) => {
    return db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            client_promotions
        WHERE
            promotion_id = ?
            AND status IN ('available', 'active')
        `,
        )
        .get(id).total;
};

/* =========================================================
   CAMBIAR ESTADO DE UNA CAMPAÑA

   Parámetros: promotionId, body.status ('active'|'inactive').
   Devuelve el registro actualizado. Nunca toca carteras.
========================================================= */
export const changePromotionCatalogStatus = (req, res) => {
    try {
        const id = getPromotionId(req);
        const status = req.body?.status;
        if (!["active", "inactive"].includes(status)) {
            return res.status(400).json({
                ok: false,
                message: "Estado de campaña inválido",
            });
        }
        const result = db
            .transaction(() => {
                const prior = db
                    .prepare(
                        `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
                    )
                    .get(id);
                if (!prior) {
                    throw Object.assign(new Error("Promoción no encontrada"), {
                        status: 404,
                    });
                }
                if (db.prepare("SELECT 1 FROM marketing_campaign_promotions l JOIN marketing_campaigns c ON c.id=l.campaign_id WHERE l.promotion_id=? AND c.promotion_delivery_mode IS NOT NULL").get(id) || prior.valid_from_date === "9999-12-31") {
                    throw Object.assign(new Error("Configura el estado desde Campanas."),{status:409});
                }
                if (status === "inactive" && countPendingAssignments(id)) {
                    throw Object.assign(
                        new Error(
                            "La campaña tiene asignaciones activas o disponibles. No se puede desactivar sin resolverlas.",
                        ),
                        {
                            status: 409,
                        },
                    );
                }
                if (prior.status === status) {
                    return {
                        prior,
                        changed: false,
                    };
                }
                const clock = getCurrentDateTime();
                db.prepare(
                    `
        UPDATE promotions
        SET
            status = ?,
            updated_date = ?,
            updated_time = ?
        WHERE
            id = ?
        `,
                ).run(status, clock.date, clock.time, id);
                db.prepare(
                    `
        INSERT INTO
            promotion_management_audit (promotion_id, administrator_id, action, prior_json)
        VALUES
            (?, ?, ?, ?)
        `,
                ).run(
                    id,
                    req.user.id,
                    status === "inactive" ? "deactivate" : "activate",
                    JSON.stringify(prior),
                );
                return {
                    prior: db
                        .prepare(
                            `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
                        )
                        .get(id),
                    changed: true,
                };
            })
            .immediate();
        return res.json({
            ok: true,
            message: result.changed ? "Campaña actualizada" : "Sin cambios",
            data: result.prior,
        });
    } catch (error) {
        return res.status(error.status || 500).json({
            ok: false,
            message: error.message,
        });
    }
};

/* =========================================================
   ELIMINAR CAMPAÑA SIN USO

   Elimina exclusivamente definiciones sin asignaciones y
   sin referencias foráneas. Una campaña con actividad
   histórica DEBE conservarse. La transacción audita primero.
========================================================= */
export const deleteUnusedPromotion = (req, res) => {
    try {
        const id = getPromotionId(req);
        db.transaction(() => {
            const prior = db
                .prepare(
                    `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
                )
                .get(id);
            if (!prior) {
                throw Object.assign(new Error("Promoción no encontrada"), {
                    status: 404,
                });
            }
            const assignments = db
                .prepare(
                    `
        SELECT
            COUNT(*) AS total
        FROM
            client_promotions
        WHERE
            promotion_id = ?
        `,
                )
                .get(id).total;
            if (assignments > 0) {
                throw Object.assign(
                    new Error(
                        "Promoción con asignaciones: conserva el historial y desactívala cuando sea posible",
                    ),
                    {
                        status: 409,
                    },
                );
            }
            db.prepare(
                `
        INSERT INTO
            promotion_management_audit (promotion_id, administrator_id, action, prior_json)
        VALUES
            (?, ?, ?, ?)
        `,
            ).run(id, req.user.id, "delete_unassigned", JSON.stringify(prior));
            db.prepare(
                `
        DELETE FROM promotions
        WHERE
            id = ?
        `,
            ).run(id);
        }).immediate();
        return res.json({
            ok: true,
            message:
                "Promoción sin asignaciones eliminada; auditoría conservada",
        });
    } catch (error) {
        const referenced = error.code === "SQLITE_CONSTRAINT_FOREIGNKEY";
        return res.status(referenced ? 409 : error.status || 500).json({
            ok: false,
            message: referenced
                ? "Campaña con referencias: no se puede eliminar"
                : error.message,
        });
    }
};
