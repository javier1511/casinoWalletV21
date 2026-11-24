import clientPromotionsRepository from "../clientPromotions.repository.js";
import { replayHistory, setReplayPolicy } from "./promotionReplay.service.js";

/* =========================================================
   LEER HISTORIAL DE GANANCIAS JUGABLES

   Comprueba cliente/asignación. No consulta SAS ni mueve dinero.
   Expone saldo fuera de máquina, reservas y aportes de sesiones.
========================================================= */
const identity = (req) => {
    const clientId = Number(req.params.clientId);
    const promotionId = Number(req.params.clientPromotionId);
    if (
        ![clientId, promotionId].every((value) => {
            return Number.isSafeInteger(value) && value > 0;
        })
    ) {
        throw Object.assign(new Error("Identificadores inválidos"), {
            status: 400,
        });
    }
    const promotion = clientPromotionsRepository.findById(promotionId);
    if (!promotion || promotion.client_id !== clientId) {
        throw Object.assign(new Error("Promoción del cliente no encontrada"), {
            status: 404,
        });
    }
    return {
        clientId,
        promotionId,
        promotion,
    };
};
const respondError = (res, error) => {
    return res.status(error.status || 409).json({
        ok: false,
        code: error.message,
        message: error.message,
    });
};
export const getPromotionReplay = (req, res) => {
    try {
        const { promotionId, promotion } = identity(req);
        return res.json({
            ok: true,
            data: {
                promotion,
                ...replayHistory(promotionId),
            },
        });
    } catch (error) {
        return respondError(res, error);
    }
};

/* Una reautorización, únicamente para sesiones nuevas; no rehace saldos históricos. */
export const updatePromotionReplay = (req, res) => {
    try {
        const { clientId, promotionId } = identity(req);
        const result = setReplayPolicy({
            clientId,
            promotionId,
            enabled: req.body?.enabled,
            actorId: req.user.id,
        });
        return res.json({
            ok: true,
            data: result,
        });
    } catch (error) {
        return respondError(res, error);
    }
};
