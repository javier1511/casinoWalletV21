import { cancelPromotionAssignment } from "./promotionCancellation.service.js";
import db from "../database/db.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import { activatePromotion } from "./promotionActivation.service.js";
import { autoAssignPromotions } from "./promotionAssignment.service.js";
import { refreshClientPromotions } from "./promotionExpiration.service.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { dispatchPendingRuleEvents } from "../rules/ruleEvents.service.js";

/* =========================================================
   GET CLIENT PROMOTIONS

   Devuelve:
   - active
   - available
   - history
========================================================= */

const getClientPromotions = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_ID_INVALID",
            });
        }
        const client = db
            .prepare(
                `
        SELECT
            id,
            nombre,
            primer_apellido,
            segundo_apellido,
            category,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(clientId);
        if (!client) {
            return res.status(404).json({
                ok: false,
                message: "CLIENT_NOT_FOUND",
            });
        }

        /* =================================================
    REFRESH
     Primero expiramos lo vencido y,
    si aplica, autoactivamos una nueva.
    ================================================= */

        const refresh = refreshClientPromotions(clientId);
        const activePromotion =
            clientPromotionsRepository.findActiveByClientId(clientId);
        const { date, time, timestamp } = getCurrentDateTime();
        const availablePromotions =
            clientPromotionsRepository.findAvailableByClientId(
                clientId,
                date,
                time,
            );
        const history = clientPromotionsRepository.findByClientId(clientId);
        return res.status(200).json({
            ok: true,
            data: {
                client: {
                    ...client,
                    ...refresh.client,
                },
                activePromotion,
                availablePromotions,
                history,
                refresh,
            },
        });
    } catch (error) {
        console.error("Error consultando promociones del cliente:", error);
        return res.status(500).json({
            ok: false,
            message: error.message ?? "CLIENT_PROMOTIONS_FETCH_FAILED",
        });
    }
};

/* =========================================================
   SYNC AUTOMATIC PROMOTIONS (POST)
   Expiraciones y asignaciones se hacen explícitamente,
   con idempotencia y sin usar GET para modificar carteras.
========================================================= */

const syncClientPromotions = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        if (!Number.isSafeInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_ID_INVALID",
            });
        }
        const refresh = refreshClientPromotions(clientId);
        const assignment = autoAssignPromotions(clientId);
        return res.status(200).json({
            ok: true,
            data: {
                refresh,
                assignment,
            },
        });
    } catch (error) {
        const status = error.message === "CLIENT_NOT_FOUND" ? 404 : 409;
        return res.status(status).json({
            ok: false,
            message: error.message,
        });
    }
};

/* =========================================================
   GET ACTIVE PROMOTION
========================================================= */

const getActivePromotion = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_ID_INVALID",
            });
        }
        refreshClientPromotions(clientId);
        const promotion =
            clientPromotionsRepository.findActiveByClientId(clientId);
        return res.status(200).json({
            ok: true,
            data: {
                promotion: promotion ?? null,
            },
        });
    } catch (error) {
        console.error("Error consultando promoción activa:", error);
        return res.status(500).json({
            ok: false,
            message: error.message ?? "ACTIVE_PROMOTION_FETCH_FAILED",
        });
    }
};

/* =========================================================
   ACTIVATE CLIENT PROMOTION

   Activación manual desde frontend.
========================================================= */

const activateClientPromotion = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        const clientPromotionId = Number(req.params.clientPromotionId);
        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_ID_INVALID",
            });
        }
        if (!Number.isInteger(clientPromotionId) || clientPromotionId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_PROMOTION_ID_INVALID",
            });
        }
        const result = activatePromotion({
            clientId,
            clientPromotionId,
        });
        let rulesResult = null;
        try {
            rulesResult = dispatchPendingRuleEvents({
                clientId: Number(clientId),
            });
        } catch (rulesError) {
            console.error(
                "Error procesando reglas de promoción activada:",
                rulesError,
            );
        }
        return res.status(200).json({
            ok: true,
            message: "Promoción activada correctamente",
            data: result,
            rules: rulesResult,
        });
    } catch (error) {
        console.error("Error activando promoción:", error);
        const message = error.message ?? "PROMOTION_ACTIVATE_FAILED";
        let status = 400;
        if (message === "CLIENT_PROMOTION_NOT_FOUND") {
            status = 404;
        }
        return res.status(status).json({
            ok: false,
            message,
        });
    }
};

/* =========================================================
   CANCEL CLIENT PROMOTION

   Puede cancelar:
   - available
   - active

   Si cancela la ACTIVE:
   clients.promotion_balance -> 0
   y después buscamos una autoactivable.
========================================================= */

const cancelClientPromotion = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        const clientPromotionId = Number(req.params.clientPromotionId);
        const reason = String(req.body?.reason ?? "").trim();
        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_ID_INVALID",
            });
        }
        if (!Number.isInteger(clientPromotionId) || clientPromotionId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "CLIENT_PROMOTION_ID_INVALID",
            });
        }
        if (!reason) {
            return res.status(400).json({
                ok: false,
                message: "CANCELLATION_REASON_REQUIRED",
            });
        }
        const promotion =
            clientPromotionsRepository.findById(clientPromotionId);
        if (!promotion) {
            return res.status(404).json({
                ok: false,
                message: "CLIENT_PROMOTION_NOT_FOUND",
            });
        }
        if (Number(promotion.client_id) !== clientId) {
            return res.status(409).json({
                ok: false,
                message: "CLIENT_PROMOTION_NOT_OWNED",
            });
        }
        if (promotion.status !== "available" && promotion.status !== "active") {
            return res.status(409).json({
                ok: false,
                message: "CLIENT_PROMOTION_NOT_CANCELLABLE",
            });
        }
        cancelPromotionAssignment({
            clientId,
            clientPromotionId,
            actorId: req.user?.id ?? null,
            reason,
        });

        // El evento se conserva con la cancelación y se despacha sólo tras
        // confirmar el COMMIT. Un error de regla no deshace la cancelación.
        const rulesResult = dispatchPendingRuleEvents({
            clientId,
        });
        let refresh;
        try {
            refresh = refreshClientPromotions(clientId);
        } catch (refreshError) {
            // La cancelación ya fue contabilizada. Informar el refresco pendiente
            // sin presentar como fallido el ajuste ni pedir que se repita.
            refresh = {
                pending: true,
                message: refreshError.message,
            };
        }
        return res.status(200).json({
            ok: true,
            message: "Promoción cancelada correctamente",
            data: {
                cancelledPromotion:
                    clientPromotionsRepository.findById(clientPromotionId),
                refresh,
                rules: rulesResult,
            },
        });
    } catch (error) {
        console.error("Error cancelando promoción:", error);
        return res.status(error.status === 409 ? 409 : 500).json({
            ok: false,
            message: error.message ?? "CLIENT_PROMOTION_CANCEL_FAILED",
        });
    }
};
export {
    getClientPromotions,
    getActivePromotion,
    activateClientPromotion,
    cancelClientPromotion,
    syncClientPromotions,
};
