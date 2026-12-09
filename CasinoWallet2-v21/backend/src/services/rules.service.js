import { getRuleWindow } from "../rules/ruleWindow.js";
import {
    grantPromotionFromRule,
    countCampaignGrants,
} from "../rules/ruleGrant.service.js";
import { getOpenBusinessDate } from "../promotions/promotionValidity.service.js";
import { findRuleParameter } from "../rules/ruleParameters.js";
import { isValidRuleCategory } from "../rules/ruleInput.js";
import db from "../database/db.js";
import rulesRepository from "../repositories/rules.repository.js";
import clientRuleProfileService from "./clientRuleProfile.service.js";
import { evaluateRule, evaluateCondition } from "../rules/ruleEvaluator.js";
import { autoAssignPromotions } from "../promotions/promotionAssignment.service.js";
import { eligibleCampaigns, eligibleCampaignTargets, awardRulePoints } from "../loyalty/campaigns.service.js";
import { issueRaffleFolios } from "../loyalty/campaignRaffle.service.js";
import {
    isSmsConfigured,
    normalizeMexicoPhone,
    renderSmsMessage,
    validateSmsMessage,
} from "./sms.service.js";
/* =========================================================
   APLICAR EL CAMBIO DE CATEGORÍA
   Recibe clientId, category y strict. Valida la categoría y compara el valor
   actual para evitar escrituras repetidas. Después intenta activar beneficios
   ya obtenidos; cambiar la categoría no crea promociones por sí solo. Devuelve
   el estado de ejecución y las categorías anterior/nueva. En modo strict propaga
   el error para que el motor revierta la transacción completa.
========================================================= */
const executeSetCategory = ({ clientId, category, strict = false }) => {
    if (!isValidRuleCategory(category)) {
        return {
            executed: false,
            reason: "INVALID_CATEGORY_ACTION",
        };
    }
    const client = db
        .prepare(
            `
        SELECT
            id,
            category
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(clientId);
    if (!client) {
        return {
            executed: false,
            reason: "CLIENT_NOT_FOUND",
        };
    }
    const newCategory = String(category);
    const oldCategory =
        client.category === null ? null : String(client.category);
    if (oldCategory === newCategory) {
        return {
            executed: false,
            reason: "CATEGORY_UNCHANGED",
            old_category: oldCategory,
            new_category: newCategory,
        };
    }
    db.prepare(
        `
        UPDATE clients
        SET
            category = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE
            id = ?
        `,
    ).run(newCategory, clientId);

    /* Activar una asignación ya obtenida puede esperar a que el cliente esté libre.
  Cambiar su categoría no crea beneficios por sí solo. */

    let automaticPromotions = null;
    try {
        automaticPromotions = autoAssignPromotions(clientId, {
            strict,
        });
    } catch (promotionError) {
        // El despachador persistente necesita revertir toda la acción para
        // reintentarlo sin perder asignaciones ni marcar el evento completo.
        if (strict) {
            throw promotionError;
        }
        console.error(
            "Error asignando promociones después del cambio de categoría:",
            promotionError,
        );
        automaticPromotions = {
            error: promotionError.message,
        };
    }
    return {
        executed: true,
        action_type: "set_category",
        old_category: oldCategory,
        new_category: newCategory,
        automatic_promotions: automaticPromotions,
    };
};
/* =========================================================
   ENTREGAR LA CAMPAÑA ELEGIDA EN LA ACCIÓN

   Cada evento raíz produce un único lote de beneficios por campaña y
   cliente. El lote puede contener varios tramos; dos reglas coincidentes
   no vuelven a otorgar ese mismo lote.
   Se revalidan los contadores/límites dentro del bloqueo de escritura.
   La categoría capturada antes de las acciones se conserva para esta
   regla: asignarla no invalida la condición que permitió clasificar.
========================================================= */
/* =========================================================
   EJECUTAR LA ACCIÓN DE ENTREGA
   Recibe la acción, cliente, regla, perfil, contexto, evento, periodo y simulación.
   Delega la reserva o asignación al servicio de beneficios, que comprueba
   modalidad, límites y repetición del evento. Devuelve el resultado de esa acción;
   no inventa otro evento ni modifica la categoría capturada en el perfil.
========================================================= */
const executeAssignPromotion = ({
    action,
    clientId,
    rule,
    profile,
    context,
    sourceEvent,
    window,
    simulation,
    marketingCampaignId = null,
}) => {
    const latest = clientRuleProfileService.getClientRuleProfile({
        clientId,
        context,
        businessDate: window.endDate,
        window,
        campaignId: Number(action.action_value),
    });
    const pending = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            rule_grant_claims
        WHERE
            client_id = ?
            AND status = 'pending'
            AND business_date <= ?
            AND (
                ? IS NULL
                OR business_date >= ?
            )
        `,
        )
        .get(
            clientId,
            window.endDate,
            window.startDate,
            window.startDate,
        ).total;
    const current = {
        ...profile,
    };
    for (const field of [
        "promotion_count",
        "promotion_available_count",
        "promotion_active_count",
        "promotion_completed_count",
        "promotion_expired_count",
        "promotion_canceled_count",
        "promotion_granted_amount",
        "campaign_promotion_count",
    ]) {
        current[field] = latest[field];
    }
    current.promotion_count += pending;
    current.campaign_promotion_count = countCampaignGrants({
        clientId,
        campaignId: Number(action.action_value),
        window,
    });
    if (
        !evaluateRule({
            conditions: rule.conditions,
            profile: current,
        })
    ) {
        return {
            executed: false,
            action_type: "assign_promotion",
            reason: "PROMOTION_RULE_LIMIT_REACHED",
        };
    }
    return grantPromotionFromRule({
        action,
        clientId,
        rule,
        profile: current,
        context,
        sourceEvent,
        window,
        simulation,
        marketingCampaignId,
    });
};
/* =========================================================
   SELECCIONAR LA ACCIÓN CONFIGURADA
   Recibe la acción y el contexto completo de evaluación. En simulación describe
   el cambio de categoría sin aplicarlo. En ejecución llama al servicio de cambio
   de categoría o de entrega. Devuelve executed/simulated y un motivo si el tipo
   no se puede ejecutar; strict conserva el manejo transaccional de errores.
========================================================= */
const executeAction = ({
    action,
    clientId,
    rule,
    profile,
    context,
    sourceEvent,
    strict = false,
    simulation = false,
    window = null,
    campaignId = undefined,
}) => {
    if (simulation && action.action_type !== "assign_promotion") {
        return {
            simulated: true,
            action_type: action.action_type,
            action_value: action.action_value,
        };
    }
    if (action.action_type === "award_points") {
        return awardRulePoints({ action, clientId, rule, context, sourceEvent, window, campaignId });
    }
    if (action.action_type === "set_category") {
        /* Los eventos category_changed derivados no deben formar A→B→A.
    La recepción y la acción viven en el mismo COMMIT; un rollback
    también elimina esta marca. Otro depósito conserva otra clave.
    No cambia las condiciones ni el orden de prioridad existentes. */
        if (
            sourceEvent?.event_key &&
            isValidRuleCategory(action.action_value)
        ) {
            const receipt = db
                .prepare(
                    `
        INSERT INTO
            rule_category_effects (root_event_key, client_id, rule_id, category)
        VALUES
            (?, ?, ?, ?)
        ON CONFLICT (root_event_key, client_id, rule_id) DO NOTHING
        `,
                )
                .run(
                    context.root_event_key || sourceEvent.event_key,
                    clientId,
                    rule.id,
                    String(action.action_value),
                );
            if (receipt.changes === 0) {
                return {
                    executed: false,
                    action_type: "set_category",
                    reason: "CATEGORY_RULE_CYCLE_PREVENTED",
                };
            }
        }
        return executeSetCategory({
            clientId,
            category: action.action_value,
            strict,
        });
    }
    if (action.action_type === "assign_promotion") {
        return executeAssignPromotion({
            action,
            clientId,
            rule,
            profile,
            context,
            sourceEvent,
            window,
            simulation,
        });
    }
    if (action.action_type === "send_sms") {
        if (!isSmsConfigured()) {
            return {
                executed: false,
                pending: true,
                action_type: "send_sms",
                action_value: action.action_value,
                reason: "SMS_PROVIDER_NOT_CONNECTED",
            };
        }

        const client = db
            .prepare(
                `SELECT id, nombre, primer_apellido, segundo_apellido, celular
                 FROM clients
                 WHERE id = ?`,
            )
            .get(clientId);
        const phone = normalizeMexicoPhone(client?.celular);
        if (!phone) {
            return {
                executed: false,
                action_type: "send_sms",
                action_value: action.action_value,
                reason: "CLIENT_PHONE_INVALID",
            };
        }

        let rawTemplate = String(action.action_value ?? "").trim();
        if (/^\d+$/.test(rawTemplate)) {
            const savedMsg = db
                .prepare(
                    `SELECT body FROM marketing_messages WHERE id = ? AND channel = 'sms'`,
                )
                .get(Number(rawTemplate));
            if (savedMsg?.body) rawTemplate = savedMsg.body;
        }
        const rendered = renderSmsMessage(rawTemplate, client);
        const msgCheck = validateSmsMessage(rendered);
        if (!msgCheck.valid) {
            return {
                executed: false,
                action_type: "send_sms",
                action_value: action.action_value,
                reason: "SMS_MESSAGE_INVALID",
            };
        }

        if (simulation) {
            return {
                executed: false,
                simulated: true,
                provider: "contacta",
                action_type: "send_sms",
                action_value: action.action_value,
                preview: {
                    phone,
                    msg: msgCheck.msg,
                },
            };
        }

        const eventRef = sourceEvent?.id || Date.now();
        return {
            executed: true,
            queued: true,
            provider: "contacta",
            action_type: "send_sms",
            action_value: action.action_value,
            sms_job: {
                clientId,
                ruleId: rule?.id ?? null,
                phone,
                msg: msgCheck.msg,
                externalId: `cw-r${rule?.id || 0}-c${clientId}-e${eventRef}`,
            },
        };
    }
    return {
        executed: false,
        reason: "UNKNOWN_ACTION",
    };
};
/* Una evaluación persistida conserva los mismos datos en sus reintentos.
   Los límites de entrega se vuelven a leer bajo la transacción de escritura. */
/* =========================================================
   OBTENER LAS MÉTRICAS QUE EVALÚA ESTA REGLA
   Recibe rule, clientId, context, sourceEvent y simulation. Resuelve campaña y
   periodo, consulta el perfil con el corte del evento y añade sus valores propios.
   La evaluación persistida permite que un reintento conserve las métricas
   originales, aunque lleguen depósitos posteriores. La simulación sólo consulta.
========================================================= */
const getEvaluationProfile = ({
    rule,
    clientId,
    context,
    sourceEvent,
    simulation = false,
    target = null,
}) => {
    if (!target && !simulation && sourceEvent?.event_key) {
        const saved = db
            .prepare(
                `
        SELECT
            profile_json,
            window_json
        FROM
            rule_evaluation_snapshots
        WHERE
            event_key = ?
            AND rule_id = ?
        `,
            )
            .get(sourceEvent.event_key, rule.id);
        if (saved) {
            return {
                profile: JSON.parse(saved.profile_json),
                window: JSON.parse(saved.window_json),
            };
        }
    }
    const campaignAction = !target && rule.actions.find((action) => {
        return action.action_type === "assign_promotion";
    });
    const promotion = target ? target.promotion : campaignAction
        ? db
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
              .get(Number(campaignAction.action_value))
        : null;
    const businessDate =
        sourceEvent?.business_date ||
        context.business_date ||
        getOpenBusinessDate(db);
    const window = getRuleWindow({
        rule,
        businessDate,
        campaign: target?.campaign || promotion,
    });
    const profile = clientRuleProfileService.getClientRuleProfile({
        clientId,
        context,
        businessDate,
        window,
        cutoff: sourceEvent?.occurred_at || context.occurred_at || null,
        campaignId: promotion?.id || null,
        eventId: sourceEvent?.id || null,
    });
    return {
        profile,
        window,
    };
};

// Por cada destino se calcula su propio periodo y contador. Así una misma
// condición puede reutilizarse en campañas con fechas o promociones distintas.
const getCampaignEvaluations = ({ rule, clientId, context, sourceEvent, simulation = false }) => {
    const businessDate = sourceEvent?.business_date || context.business_date || getOpenBusinessDate(db);
    const targets = eligibleCampaignTargets(rule.id, clientId, businessDate, sourceEvent?.occurred_at || null)
        .filter(target => target.campaign !== null);
    const keys = new Set(targets.map(target => `${target.campaign.id}:${target.promotion?.id ?? 0}`));
    if (!simulation && sourceEvent?.event_key) {
        const saved = db.prepare("SELECT profile_json FROM rule_evaluation_snapshots WHERE event_key=? AND rule_id=?")
            .get(sourceEvent.event_key, rule.id);
        if (saved) {
            const previous = JSON.parse(saved.profile_json);
            // Un destino retirado o un cliente que ya no participa no obtiene fondos.
            // Las evaluaciones históricas sin destinos conservan su evidencia y no
            // generan promociones nuevas por una configuración posterior.
            return (previous.campaignEvaluations || []).filter(item => keys.has(`${item.campaignId}:${item.promotionId ?? 0}`));
        }
    }
    return targets.map(target => ({
        campaignId: target.campaign.id,
        promotionId: target.promotion?.id ?? null,
        ...getEvaluationProfile({ rule, clientId, context, sourceEvent, simulation, target }),
    }));
};

const hasMarketingCampaign = rule => Boolean(rule.campaign_managed || db.prepare("SELECT 1 FROM marketing_campaign_rules WHERE rule_id=? LIMIT 1").get(rule.id));

/* Se confirma antes de intentar las acciones: un rollback de asignación
   no permite que un reintento use nuevas apuestas o depósitos. */
/* =========================================================
   PREPARAR LA EVIDENCIA ANTES DE EJECUTAR ACCIONES
   Recibe un evento de la cola. Obtiene y conserva los perfiles de las reglas
   que podían evaluarlo. Separa esa evidencia de la transacción de acciones para
   que un rollback no cambie el historial considerado durante el reintento.
========================================================= */
export const prepareRuleEventProfiles = (event) => {
    const context = JSON.parse(event.context_json);
    const ids = new Set(context.rule_ids || []);
    for (const rule of rulesRepository.findActiveByEvent(event.event_name)) {
        if (!ids.has(rule.id)) {
            continue;
        }
        const input = { rule, clientId: event.client_id, context, sourceEvent: event };
        const evaluation = hasMarketingCampaign(rule)
            ? { profile: { campaignEvaluations: getCampaignEvaluations(input) }, window: {} }
            : rule.analysis_scope === "campaign" && !rule.actions.some(action => action.action_type === "assign_promotion")
                ? { profile: null, window: {} }
                : getEvaluationProfile(input);
        db.prepare(
            `
        INSERT INTO
            rule_evaluation_snapshots (event_key, rule_id, profile_json, window_json)
        VALUES
            (?, ?, ?, ?)
        ON CONFLICT (event_key, rule_id) DO NOTHING
        `,
        ).run(
            event.event_key,
            rule.id,
            JSON.stringify(evaluation.profile),
            JSON.stringify(evaluation.window),
        );
    }
};
/* =========================================================
   EVALUAR LAS REGLAS DE UN EVENTO
   Recibe evento, cliente, contexto, evento persistido y opciones strict/simulation.
   Ordena reglas por prioridad, consulta sus perfiles y compara cada condición.
   Una categoría decidida por una regla de mayor prioridad impide otra decisión
   de categoría inferior. La simulación devuelve condiciones y acciones propuestas
   sin escribir; la ejecución mantiene auditoría e idempotencia del evento.
   Devuelve el conjunto de resultados para el despachador o el demo.
========================================================= */
const processEvent = ({
    event,
    clientId,
    context = {},
    sourceEvent = null,
    strict = false,
    simulation = false,
    rulesOverride = null,
}) => {
    const candidateRules =
        rulesOverride || rulesRepository.findActiveByEvent(event);
    // Un hecho anterior no recibe acciones que aún no existían cuando ocurrió.
    const eligibleIds =
        sourceEvent && Array.isArray(context.rule_ids)
            ? new Set(context.rule_ids.map(Number))
            : null;
    const rules = eligibleIds
        ? candidateRules.filter((rule) => {
              return eligibleIds.has(rule.id);
          })
        : candidateRules;
    const results = [];
    // Se procesan por prioridad descendente. Una regla de categoría de menor
    // prioridad no puede revertir el resultado de una de mayor prioridad.
    let categoryHandled = false;
    for (const rule of rules) {
        const linked = hasMarketingCampaign(rule);
        const eventDate = sourceEvent?.business_date || context.business_date || getOpenBusinessDate(db);
        if (!eligibleCampaigns(rule.id, clientId, eventDate, sourceEvent?.occurred_at || null).length) {
            results.push({rule_id:rule.id,rule_name:rule.name,matched:false,reason:"CAMPAIGN_AUDIENCE_OR_PERIOD"});
            continue;
        }
        const evaluationInput = {
            rule,
            clientId,
            context,
            sourceEvent,
            simulation,
        };
        if (!linked && rule.analysis_scope === "campaign" && !rule.actions.some(action => action.action_type === "assign_promotion")) {
            results.push({ rule_id: rule.id, rule_name: rule.name, matched: false, reason: "RULE_CAMPAIGN_REQUIRED" });
            continue;
        }
        const evaluated = linked ? getCampaignEvaluations(evaluationInput) : [getEvaluationProfile(evaluationInput)];
        if (!evaluated.length) {
            results.push({ rule_id: rule.id, rule_name: rule.name, matched: false, reason: "CAMPAIGN_CONFIGURATION_CHANGED" });
            continue;
        }
        const raffleActions = [];
        if (linked && sourceEvent) {
            const visited = new Set();
            for (const item of evaluated) {
                if (!item.profile || visited.has(item.campaignId)) continue;
                visited.add(item.campaignId);
                const conditions = rule.conditions.filter(condition => !(rule.recurrence === "per_threshold" &&
                    condition.parameter === rule.threshold_parameter && condition.operator === ">=" && Number(condition.value) === Number(rule.threshold_amount)));
                if (!evaluateRule({conditions,profile:item.profile}) && conditions.length) continue;
                const raffle = issueRaffleFolios({campaignId:item.campaignId,rule,event:sourceEvent,simulation});
                if (raffle) raffleActions.push(raffle);
            }
        }
        const matchedEvaluations = evaluated.filter(item => item.profile && evaluateRule({ conditions: rule.conditions, profile: item.profile }));
        const { profile, window, campaignId } = matchedEvaluations[0] || evaluated[0];
        if (!profile) {
            results.push({
                rule_id: rule.id,
                matched: false,
                reason: "CLIENT_NOT_FOUND",
            });
            continue;
        }
        const conditions = rule.conditions.map((condition) => {
            return {
                parameter: condition.parameter,
                label:
                    findRuleParameter(condition.parameter)?.label ||
                    condition.parameter,
                actual: profile[condition.parameter],
                operator: condition.operator,
                expected: condition.value,
                second_value: condition.second_value,
                matched: evaluateCondition({
                    condition,
                    profile,
                }),
            };
        });
        const matched = matchedEvaluations.length > 0;
        if (!matched) {
            results.push({
                rule_id: rule.id,
                matched: false,
                window,
                conditions,
                ...(raffleActions.length ? {actions:raffleActions} : {}),
                ...(linked ? { marketing_campaign_ids: [], marketing_campaign_evaluated_ids: [...new Set(evaluated.map(item => item.campaignId))] } : {}),
            });
            continue;
        }
        const actions = [...raffleActions];
        for (const action of rule.actions) {
            if (linked && action.action_type === "assign_promotion") continue;
            if (action.action_type === "set_category" && categoryHandled) {
                actions.push({
                    executed: false,
                    action_type: "set_category",
                    reason: "HIGHER_PRIORITY_CATEGORY_RULE_MATCHED",
                });
                continue;
            }
            const result = executeAction({
                action,
                clientId,
                rule,
                profile,
                context,
                sourceEvent,
                strict,
                window,
                simulation,
                campaignId,
            });
            actions.push(result);
            if (
                action.action_type === "set_category" &&
                (result.executed ||
                    result.simulated ||
                    [
                        "CATEGORY_UNCHANGED",
                        "CATEGORY_RULE_CYCLE_PREVENTED",
                    ].includes(result.reason))
            ) {
                categoryHandled = true;
            }
        }
        if (linked) {
            for (const item of matchedEvaluations) {
                if (item.promotionId === null) continue;
                const result = executeAssignPromotion({
                    action: { action_type: "assign_promotion", action_value: item.promotionId },
                    clientId, rule, profile: item.profile, context, sourceEvent, window: item.window, simulation,
                    marketingCampaignId: item.campaignId,
                });
                actions.push({ ...result, promotion_id: item.promotionId, marketing_campaign_id: item.campaignId });
            }
        }
        results.push({
            rule_id: rule.id,
            rule_name: rule.name,
            window,
            conditions,
            matched: true,
            ...(linked ? {
                marketing_campaign_ids: [...new Set(matchedEvaluations.map(item => item.campaignId))],
                marketing_campaign_evaluated_ids: [...new Set(evaluated.map(item => item.campaignId))],
            } : {}),
            actions,
        });
    }
    if (!simulation && sourceEvent?.event_key) {
        for (const result of results) {
            db.prepare(
                `
        INSERT INTO
            rule_evaluation_audit (event_key, rule_id, client_id, business_date, result_json, created_at)
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
            ).run(
                sourceEvent.event_key,
                result.rule_id,
                clientId,
                sourceEvent.business_date,
                JSON.stringify(result),
                new Date().toISOString(),
            );
        }
    }
    return {
        simulation,
        event,
        client_id: clientId,
        evaluated_rules: rules.length,
        results,
    };
};
export default {
    processEvent,
};
