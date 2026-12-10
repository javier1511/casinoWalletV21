import {
    approveRuleGrant,
    pendingGrantReason,
} from "../rules/ruleGrant.service.js";
import db from "../database/db.js";
import reportDatabase from "../audit/auditReportContext.js";
import { getCampaignState } from "../promotions/promotionCampaign.service.js";
import { validateRuleInput } from "../rules/ruleInput.js";
import rulesRepository from "../repositories/rules.repository.js";
import rulesService from "../services/rules.service.js";
import { allowedRuleParameters } from "../rules/ruleParameters.js";
import { allowedRuleEvents, findRuleEvent } from "../rules/ruleEvents.js";
import {
    allowedRuleOperators,
    operatorsByType,
} from "../rules/ruleOperators.js";
import { allowedRuleActions } from "../rules/ruleActions.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";
export const getRuleCatalog = (req, res) => {
    return res.status(200).json({
        parameters: allowedRuleParameters,
        events: allowedRuleEvents,
        operators: allowedRuleOperators,
        operatorsByType,
        actions: allowedRuleActions,
        promotions: reportDatabase
            .prepare(
                `
        SELECT
            *
        FROM
            promotions
        WHERE
            status = 'active'
        ORDER BY
            valid_until_date ASC,
            id ASC
        `,
            )
            .all()
            .filter((row) => {
                return (
                    row.delivery_mode !== "operator" &&
                    !getCampaignState(row, {}, reportDatabase).expired
                );
            })
            .map((row) => {
                return {
                    id: row.id,
                    name: row.name,
                    amount: row.amount,
                    delivery_mode: row.delivery_mode,
                    valid_from_date: row.valid_from_date,
                    valid_until_date: row.valid_until_date,
                    valid_from_time: row.valid_from_time,
                    valid_until_time: row.valid_until_time,
                };
            }),
    });
};
/* =========================================================
   CREAR REGLA CON VALIDACIÓN DEL CONTRATO EN EL SERVIDOR

   Valida parámetros, operadores, listas y categorías antes de
   escribir. Una entrada inválida devuelve 400 sin guardar partes.
========================================================= */
export const createRule = (req, res) => {
    try {
        const input = validateRuleInput(req.body, { allowLegacyPromotion: false });
        const rule = rulesRepository.create({
            ...input,
            created_by: req.user.id,
        });
        return res.status(201).json({
            message: "Regla creada correctamente",
            data: rule,
        });
    } catch (error) {
        if (error.status !== 400) {
            console.error(error);
        }
        return res.status(error.status === 400 ? 400 : 500).json({
            message: error.message,
        });
    }
};
export const getRules = (req, res) => {
    try {
        const rules = rulesRepository.findAll();
        return res.status(200).json({
            data: rules,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
export const getRuleById = (req, res) => {
    try {
        const rule = rulesRepository.findById(req.params.ruleId);
        if (!rule) {
            return res.status(404).json({
                message: "Regla no encontrada",
            });
        }
        return res.status(200).json({
            data: rule,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
export const updateRuleStatus = (req, res) => {
    try {
        const { status } = req.body || {};
        if (status !== "active" && status !== "inactive") {
            return res.status(400).json({
                message: "El estado debe ser active o inactive",
            });
        }
        const existing = rulesRepository.findById(req.params.ruleId);
        if (!existing || existing.deleted_at) {
            return res.status(404).json({
                message: "Regla no encontrada o archivada",
            });
        }
        if (status === "inactive") {
            const linkedActiveCampaign = db
                .prepare(
                    `SELECT c.id FROM marketing_campaign_rules r
                     JOIN marketing_campaigns c ON c.id = r.campaign_id
                     WHERE r.rule_id = ? AND c.status = 'active' LIMIT 1`,
                )
                .get(existing.id);
            const linkedRaffle = db
                .prepare("SELECT campaign_id FROM campaign_raffles WHERE rule_id = ? LIMIT 1")
                .get(existing.id);
            if (linkedActiveCampaign || linkedRaffle) {
                return res.status(409).json({
                    message:
                        "No se puede desactivar una regla vinculada a una campaña activa o a un sorteo. Desactiva primero la campaña.",
                });
            }
        }
        // No reactivar reglas antiguas inválidas por saltarse el formulario.
        if (status === "active") {
            validateRuleInput(existing);
        }
        const result = rulesRepository.updateStatus({
            id: req.params.ruleId,
            status,
        });
        if (result.changes === 0) {
            return res.status(404).json({
                message: "Regla no encontrada",
            });
        }
        return res.status(200).json({
            message: "Estado actualizado correctamente",
        });
    } catch (error) {
        console.error(error);
        return res.status(error.status === 400 ? 400 : 500).json({
            message: error.message,
        });
    }
};
export const deleteRule = (req, res) => {
    try {
        const rule = rulesRepository.findById(req.params.ruleId);
        if (!rule) {
            return res.status(404).json({
                message: "Regla no encontrada",
            });
        }
        const linkedCampaign = db
            .prepare(
                `SELECT c.id FROM marketing_campaign_rules r
                 JOIN marketing_campaigns c ON c.id = r.campaign_id
                 WHERE r.rule_id = ? AND c.status = 'active' LIMIT 1`,
            )
            .get(rule.id);
        const linkedRaffle = db
            .prepare("SELECT campaign_id FROM campaign_raffles WHERE rule_id = ? LIMIT 1")
            .get(rule.id);
        if (linkedCampaign || linkedRaffle) {
            return res.status(409).json({
                message:
                    "No se puede archivar una regla vinculada a una campaña activa o a un sorteo.",
            });
        }
        rulesRepository.remove(req.params.ruleId);
        return res.status(200).json({
            message: "Regla archivada correctamente",
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
export const testRuleEvent = (req, res) => {
    try {
        const { event, clientId, context } = req.body || {};
        if (!event || !findRuleEvent(event)) {
            return res.status(400).json({
                message: "Evento inválido",
            });
        }
        if (!Number.isSafeInteger(Number(clientId)) || Number(clientId) <= 0) {
            return res.status(400).json({
                message: "clientId es requerido",
            });
        }
        if (
            !db
                .prepare(
                    `
        SELECT
            id
        FROM
            clients
        WHERE
            id = ?
        `,
                )
                .get(Number(clientId))
        ) {
            return res.status(404).json({
                message: "Cliente no encontrado",
            });
        }
        if (
            context != null &&
            (typeof context !== "object" || Array.isArray(context))
        ) {
            return res.status(400).json({
                message: "El contexto de prueba debe ser un objeto",
            });
        }
        if (req.body.rule && req.body.rule.event !== event) {
            return res.status(400).json({
                message: "El evento debe coincidir con el de la regla",
            });
        }
        if (
            context?.deposit_amount != null &&
            (typeof context.deposit_amount !== "number" ||
                !Number.isFinite(context.deposit_amount) ||
                context.deposit_amount < 0)
        ) {
            return res.status(400).json({
                message: "El depósito del ejemplo debe ser un importe válido",
            });
        }
        if (
            context?.machine_session_id != null &&
            !db
                .prepare(
                    `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            id = ?
            AND client_id = ?
            AND status = 'completed'
        `,
                )
                .get(context.machine_session_id, Number(clientId))
        ) {
            return res.status(400).json({
                message: "Selecciona una sesión terminada de este cliente",
            });
        }
        const result = rulesService.processEvent({
            event,
            clientId: Number(clientId),
            context: context ?? {},
            simulation: true,
            rulesOverride: req.body.rule
                ? [
                      {
                          ...validateRuleInput(req.body.rule, { allowLegacyPromotion: false }),
                          id: 0,
                          created_at: new Date().toISOString(),
                          start_sales_id: db
                              .prepare(
                                  `
        SELECT
            COALESCE(MAX(id), 0) n
        FROM
            sales
        `,
                              )
                              .get().n,
                          start_assignment_id: db
                              .prepare(
                                  `
        SELECT
            COALESCE(MAX(id), 0) n
        FROM
            client_promotions
        `,
                              )
                              .get().n,
                          start_event_id: db
                              .prepare(
                                  `
        SELECT
            COALESCE(MAX(id), 0) n
        FROM
            rule_event_outbox
        `,
                              )
                              .get().n,
                      },
                  ]
                : null,
        });
        return res.status(200).json({
            data: result,
        });
    } catch (error) {
        console.error(error);
        return res.status(error.status || 500).json({
            message: error.message,
        });
    }
};

/* Consulta para el popup de beneficios pendientes. No cambia saldos ni estados. */
export const getPendingRuleGrants = (req, res) => {
    const rows = db
        .prepare(
            `
        SELECT
            g.id,
            g.client_id,
            g.promotion_id,
            g.rule_id,
            g.business_date,
            g.amount,
            g.status,
            g.evidence_json,
            g.created_at,
            p.name AS promotion_name,
            c.nombre AS client_name
        FROM
            rule_grant_claims AS g
            INNER JOIN promotions AS p ON p.id = g.promotion_id
            INNER JOIN clients AS c ON c.id = g.client_id
        WHERE
            g.status = 'pending'
        ORDER BY
            g.id ASC
        LIMIT
            500
        `,
        )
        .all();
    return res.status(200).json({
        data: rows.map((row) => {
            return {
                ...row,
                confirmation_blocked: pendingGrantReason(row),
            };
        }),
    });
};

/* Un operador confirma una decisión ya calculada; no puede inventar importes. */
export const confirmRuleGrant = (req, res) => {
    try {
        const id = Number(req.params.claimId);
        if (!Number.isSafeInteger(id) || id <= 0) {
            return res.status(400).json({
                message: "Solicitud inválida",
            });
        }
        return res.status(200).json({
            data: approveRuleGrant({
                claimId: id,
                actorId: req.user.id,
            }),
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        return res.status(error.status || 409).json({
            message: error.message,
            reason: error.reason,
        });
    }
};
