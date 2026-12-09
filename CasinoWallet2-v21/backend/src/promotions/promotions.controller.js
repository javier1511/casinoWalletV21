import { validatePromotion } from "./promotionInput.js";
import promotionsRepository from "./promotions.repository.js";
import { assignPromotion } from "./promotionAssignment.service.js";
import { dispatchPendingRuleEvents } from "../rules/ruleEvents.service.js";
import reportDatabase from "../audit/auditReportContext.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";

/* =========================================================
   CREATE PROMOTION
========================================================= */

const createPromotion = (req, res) => {
    try {
        const input = req.body.template_only === true ? {
            name:req.body.name,description:req.body.description,amount:req.body.amount,
            valid_from_date:"9999-12-31",valid_until_date:"9999-12-31",status:"draft",delivery_mode:"rule_manual"
        } : req.body;
        const validation = validatePromotion(input);
        if (!validation.valid) {
            return res.status(400).json({
                ok: false,
                message: "Revisa los campos indicados",
                fields: validation.errors,
            });
        }
        const promotion = promotionsRepository.create({
            ...validation.value,
            created_by: req.user.id,
        });
        const automaticAssignment = null;
        return res.status(201).json({
            ok: true,
            message: "Promoción creada correctamente",
            data: {
                promotion,
                automaticAssignment,
            },
        });
    } catch (error) {
        console.error("Error creando promoción:", error);
        return res.status(500).json({
            ok: false,
            message: error.message ?? "PROMOTION_CREATE_FAILED",
        });
    }
};

/* =========================================================
   ASSIGN PROMOTION
========================================================= */

const assignPromotionToClient = (req, res) => {
    try {
        const clientId = Number(req.params.clientId);
        const promotionId = Number(req.params.promotionId);
        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "INVALID_CLIENT_ID",
            });
        }
        if (!Number.isInteger(promotionId) || promotionId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "INVALID_PROMOTION_ID",
            });
        }
        const {
            assignmentType = "manual",
            assignedByUserId = null,
            activateIfNone = true,
        } = req.body ?? {};
        const requestId = req.body?.requestId;
        if (requestId != null && !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) {
            return res.status(400).json({
                ok: false,
                message: "Identificador de solicitud inválido",
            });
        }
        const result = assignPromotion({
            clientId,
            promotionId,
            assignmentType: "manual",
            assignedByUserId: req.user.id,
            manualRequestKey: requestId
                ? `operator:${req.user.id}:${requestId}`
                : null,
            activateIfNone: activateIfNone !== false,
        });
        let rulesResult = null;
        try {
            rulesResult = dispatchPendingRuleEvents({
                clientId: Number(clientId),
            });
        } catch (rulesError) {
            console.error(
                "Error procesando reglas de promoción asignada:",
                rulesError,
            );
        }
        return res.status(201).json({
            ok: true,
            message: "Promoción asignada correctamente",
            data: result,
            rules: rulesResult,
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        console.error("Error asignando promoción:", error);
        const message = error.message ?? "PROMOTION_ASSIGN_FAILED";
        let status = 400;
        if (
            message === "CLIENT_NOT_FOUND" ||
            message === "PROMOTION_NOT_FOUND"
        ) {
            status = 404;
        }
        if (message === "CLIENT_ALREADY_HAS_THIS_PROMOTION") {
            status = 409;
        }
        return res.status(status).json({
            ok: false,
            message,
            reason: error.reason ?? null,
        });
    }
};

/* =========================================================
   FIND ACTIVE PROMOTION
========================================================= */

const getActivePromotions = (req, res) => {
    try {
        const promotions = promotionsRepository.findActive();
        return res.status(200).json({
            ok: true,
            data: promotions,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            ok: false,
            message: error.message,
        });
    }
};

/* =========================================================
   FIND ALL PROMOTIONS
========================================================= */

const getAllPromotionByDate = (req, res) => {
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
                    "La fecha inicial no puede ser mayor que la fecha final",
            });
        }
        const days = (end - start) / (1000 * 60 * 60 * 24);
        /* El catálogo suele contener pocas campañas; admite un año de historial.
       No cambia el límite de informes financieros por día operativo. */
        if (days > 366) {
            return res.status(400).json({
                message:
                    "El historial de campañas admite hasta 366 días por consulta",
            });
        }
        const getPromotions = promotionsRepository.findAll(startDate, endDate, reportDatabase);
        return res.status(200).json(getPromotions);
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            ok: false,
            message: error.message,
        });
    }
};
export {
    createPromotion,
    assignPromotionToClient,
    getActivePromotions,
    getAllPromotionByDate,
};
