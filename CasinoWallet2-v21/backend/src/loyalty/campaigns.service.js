import db from "../database/db.js";
import { awardPoints, POINT_SCALE, getLoyaltySettings } from "./loyalty.service.js";
import rulesRepository from "../repositories/rules.repository.js";
import { findRuleParameter } from "../rules/ruleParameters.js";
import { findRuleEvent } from "../rules/ruleEvents.js";
import { normalizeCampaignTime, campaignEventClock, syncCampaignPromotions } from "./campaignPolicy.service.js";
import { getRaffleConfig, saveRaffleConfig, raffleResults } from "./campaignRaffle.service.js";
const fail = (message, status = 400) => {
    throw Object.assign(new Error(message), {
        status
    });
};
const validId = id => Number.isSafeInteger(id) && id > 0;
const date = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
const ids = value => Array.isArray(value) && value.length <= 10000 && value.every(validId) && new Set(value).size === value.length;
export const listSegments = () => db.prepare(`SELECT s.id,s.name,s.created_at,COUNT(m.client_id) AS clients FROM crm_segments s LEFT JOIN crm_segment_members m ON m.segment_id=s.id GROUP BY s.id ORDER BY s.name`).all();
export function getSegment(id) {
    if (!validId(id)) fail("Segmento inválido.");
    const segment = db.prepare("SELECT id,name FROM crm_segments WHERE id=?").get(id);
    if (!segment) fail("Segmento no encontrado.", 404);
    const members = db.prepare(`SELECT c.id,c.nombre,c.primer_apellido,c.segundo_apellido FROM clients c
        JOIN crm_segment_members m ON m.client_id=c.id WHERE m.segment_id=? ORDER BY c.nombre,c.id`).all(id);
    return { ...segment, clientIds: members.map(member => member.id), members };
}
export function saveSegment({
    name,
    clientIds
}, actorId, id = null) {
    if (!text(name, 100) || !ids(clientIds) || !clientIds.length) fail("Indica un nombre y clientes del segmento.");
    return db.transaction(() => {
        const duplicate = db.prepare("SELECT id FROM crm_segments WHERE name=? COLLATE NOCASE AND id IS NOT ?").get(name.trim(), id);
        if (duplicate) fail("Ya existe un segmento con ese nombre.", 409);
        const exists = db.prepare("SELECT 1 FROM clients WHERE id=?");
        if (!clientIds.every(clientId => exists.get(clientId))) fail("Hay clientes inexistentes en el segmento.");
        if (id !== null) {
            if (!validId(id) || !db.prepare("UPDATE crm_segments SET name=? WHERE id=?").run(name.trim(), id).changes) fail("Segmento no encontrado.", 404);
            db.prepare("DELETE FROM crm_segment_members WHERE segment_id=?").run(id);
        } else {
            id = Number(db.prepare("INSERT INTO crm_segments(name,created_by) VALUES(?,?)").run(name.trim(), actorId).lastInsertRowid);
        }
        const insert = db.prepare("INSERT INTO crm_segment_members(segment_id,client_id) VALUES(?,?)");
        for (const clientId of clientIds) insert.run(id, clientId);
        return id;
    }).immediate();
}
const connections = {
    segments: ["marketing_campaign_segments", "segment_id"],
    rules: ["marketing_campaign_rules", "rule_id"],
    promotions: ["marketing_campaign_promotions", "promotion_id"]
};
function campaignPromotionResults(campaignId) {
    const grants = db.prepare(`SELECT COUNT(CASE WHEN status='assigned' THEN 1 END) AS promotion_assigned_count,
        COUNT(CASE WHEN status='pending' THEN 1 END) AS promotion_pending_count,
        CAST(ROUND(COALESCE(SUM(CASE WHEN status='assigned' THEN amount ELSE 0 END),0)*100) AS INTEGER) AS promotion_assigned_cents
        FROM rule_grant_claims WHERE json_extract(evidence_json,'$.marketingCampaignId')=?`).get(campaignId);
    const row = db.prepare(`SELECT business_date,rule_id,result_json FROM rule_evaluation_audit a
        WHERE EXISTS(SELECT 1 FROM json_each(a.result_json,'$.marketing_campaign_evaluated_ids') WHERE value=?)
        ORDER BY id DESC LIMIT 1`).get(campaignId);
    let latest_automation = null;
    if (row) {
        const result = JSON.parse(row.result_json);
        const actions = (result.actions || []).filter(action => action.marketing_campaign_id === campaignId);
        latest_automation = { business_date: row.business_date, rule_id: row.rule_id,
            matched: (result.marketing_campaign_ids || []).includes(campaignId),
            actions: actions.map(action => ({
                action_type: action.action_type || null,
                promotion_id: action.promotion_id ?? null,
                executed: Boolean(action.executed),
                reason: action.reason || null,
                quantity: action.quantity || 0,
                requires_review: Boolean(action.requires_review),
            })) };
    }
    return { ...grants, latest_automation };
}
export function listCampaigns() {
    return db.prepare("SELECT * FROM marketing_campaigns ORDER BY id DESC").all().map(campaign => ({
        ...campaign,
        ...Object.fromEntries(Object.entries(connections).map(([key, [table, field]]) => [key, db.prepare(`SELECT ${field} FROM ${table} WHERE campaign_id=? ORDER BY ${field}`).pluck().all(campaign.id)])),
        raffle: getRaffleConfig(campaign.id),
        results: { ...raffleResults(campaign.id), ...db.prepare(`SELECT COUNT(DISTINCT client_id) AS participants,COALESCE(SUM(CASE WHEN points_units>0 THEN points_units ELSE 0 END),0)/${POINT_SCALE}.0 AS points_earned,
            COALESCE(-SUM(CASE WHEN source='reversal' AND points_units<0 THEN points_units ELSE 0 END),0)/${POINT_SCALE}.0 AS points_reversed,
            COALESCE((SELECT SUM(a.points_units) FROM loyalty_redemption_allocations a JOIN loyalty_movements m ON m.id=a.movement_id WHERE m.campaign_id=?),0)/${POINT_SCALE}.0 AS points_redeemed,
            COALESCE((SELECT COUNT(DISTINCT a.redemption_id) FROM loyalty_redemption_allocations a JOIN loyalty_movements m ON m.id=a.movement_id WHERE m.campaign_id=?),0) AS redemptions,
            COALESCE((SELECT ROUND(SUM(r.courtesy_cents*1.0*a.points_units/r.points_units)) FROM loyalty_redemption_allocations a JOIN loyalty_movements m ON m.id=a.movement_id JOIN loyalty_redemptions r ON r.id=a.redemption_id WHERE m.campaign_id=?),0) AS courtesy_cost_cents
            FROM loyalty_movements WHERE campaign_id=?`).get(campaign.id, campaign.id, campaign.id, campaign.id), ...campaignPromotionResults(campaign.id) }
    }));
}
export function saveCampaign(input, actorId, id = null) {
    const {
        name,
        objective,
        starts_on,
        ends_on,
        budget_cents,
        status,
        segments = [],
        rules = [],
        promotions = [],
        promotion_delivery_mode = null,
        promotion_auto_activate = null,
        promotion_forfeit_winnings = null,
        raffle = null
    } = input;
    if (!text(name, 100) || !text(objective, 300)) {
        fail("Captura el nombre y objetivo de la campaña (máximo 100 y 300 caracteres respectivamente).");
    }
    if (!date(starts_on) || !date(ends_on) || starts_on > ends_on) {
        fail("La fecha de inicio y fin deben ser válidas; el fin no puede ser anterior al inicio.");
    }
    if (!['draft', 'active', 'inactive'].includes(status)) {
        fail("Seleccione un estado válido para la campaña.");
    }
    if (![segments, rules, promotions].every(ids)) {
        fail("Hay segmentos, reglas o promociones vinculadas inválidas.");
    }
    if (budget_cents !== null && (!Number.isSafeInteger(budget_cents) || budget_cents < 0)) {
        fail("El presupuesto debe ser un importe válido o quedar vacío.");
    }
    const starts_time = normalizeCampaignTime(input.starts_time);
    const ends_time = normalizeCampaignTime(input.ends_time);
    if (starts_time && starts_time === ends_time) fail("Las horas de inicio y fin deben ser distintas.");
    if (promotion_delivery_mode !== null && (!["rule_manual","rule_automatic"].includes(promotion_delivery_mode) ||
        ![0,1].includes(promotion_auto_activate) || ![0,1].includes(promotion_forfeit_winnings))) fail("Configura la entrega, activacion y vencimiento de la promocion.");
    return db.transaction(() => {
        for (const [values, table, extra] of [[segments, "crm_segments", ""], [rules, "rules", " AND deleted_at IS NULL"], [promotions, "promotions", ""]]) {
            const exists = db.prepare(`SELECT 1 FROM ${table} WHERE id=?${extra}`);
            if (!values.every(value => exists.get(value))) fail("Hay segmentos, reglas o promociones que ya no existen.");
        }
        const previous = id ? db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(id) : null;
        if (id && !previous) fail("Campana no encontrada.",404);
        if (previous && db.prepare("SELECT 1 FROM campaign_raffle_events WHERE campaign_id=? LIMIT 1").get(id) &&
            (previous.starts_on!==starts_on || previous.ends_on!==ends_on || previous.starts_time!==starts_time || previous.ends_time!==ends_time))
            fail("Conserva la vigencia del sorteo que ya tiene participaciones.",409);
        if (previous?.promotion_delivery_mode && !promotion_delivery_mode) fail("Conserva la politica de promociones de la campana.",409);
        if (previous?.promotion_delivery_mode) {
            const removed = db.prepare("SELECT promotion_id FROM marketing_campaign_promotions WHERE campaign_id=?").pluck().all(id).filter(pid=>!promotions.includes(pid));
            for(const pid of removed){
                if(db.prepare("SELECT 1 FROM client_promotions WHERE promotion_id=? UNION ALL SELECT 1 FROM rule_grant_claims WHERE promotion_id=? LIMIT 1").get(pid,pid)) fail("No retires una promocion que ya tiene entregas.",409);
                db.prepare("UPDATE promotions SET status='draft',valid_from_date='9999-12-31',valid_until_date='9999-12-31',valid_from_time=NULL,valid_until_time=NULL WHERE id=?").run(pid);
            }
        }
        if (id) {
            db.prepare("UPDATE marketing_campaigns SET name=?,objective=?,starts_on=?,ends_on=?,starts_time=?,ends_time=?,budget_cents=?,status=?,promotion_delivery_mode=?,promotion_auto_activate=?,promotion_forfeit_winnings=? WHERE id=?")
                .run(name.trim(),objective.trim(),starts_on,ends_on,starts_time,ends_time,budget_cents,status,promotion_delivery_mode,promotion_auto_activate,promotion_forfeit_winnings,id);
        } else {
            id = Number(db.prepare("INSERT INTO marketing_campaigns(name,objective,starts_on,ends_on,starts_time,ends_time,budget_cents,status,promotion_delivery_mode,promotion_auto_activate,promotion_forfeit_winnings,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
                .run(name.trim(),objective.trim(),starts_on,ends_on,starts_time,ends_time,budget_cents,status,promotion_delivery_mode,promotion_auto_activate,promotion_forfeit_winnings,actorId,new Date().toISOString()).lastInsertRowid);
        }
        syncCampaignPromotions(id,{promotion_delivery_mode},promotions);
        saveRaffleConfig(id,raffle,rules);
        for (const [key, [table, field]] of Object.entries(connections)) {
            db.prepare(`DELETE FROM ${table} WHERE campaign_id=?`).run(id);
            const insert = db.prepare(`INSERT INTO ${table}(campaign_id,${field}) VALUES(?,?)`);
            for (const value of {
                segments,
                rules,
                promotions
            }[key]) insert.run(id, value);
        }
        const markRule = db.prepare("UPDATE rules SET campaign_managed=1 WHERE id=? AND campaign_managed=0");
        for (const ruleId of rules) markRule.run(ruleId);
        return id;
    }).immediate();
}
const openBusinessDate = () => db.prepare("SELECT business_date FROM business_days WHERE status='open' ORDER BY id DESC LIMIT 1").pluck().get() ?? null;
export function eligibleCampaigns(ruleId, clientId, businessDate = openBusinessDate(), occurredAt = null) {
    const linked = db.prepare("SELECT campaign_id FROM marketing_campaign_rules WHERE rule_id=?").pluck().all(ruleId);
    if (!linked.length) return db.prepare("SELECT campaign_managed FROM rules WHERE id=?").pluck().get(ruleId) ? [] : [null];
    return db.prepare(`SELECT c.* FROM marketing_campaigns c JOIN marketing_campaign_rules r ON r.campaign_id=c.id
        WHERE r.rule_id=? AND c.status='active' AND ? BETWEEN c.starts_on AND c.ends_on
        AND (NOT EXISTS(SELECT 1 FROM marketing_campaign_segments s WHERE s.campaign_id=c.id)
          OR EXISTS(SELECT 1 FROM marketing_campaign_segments s JOIN crm_segment_members m ON m.segment_id=s.segment_id WHERE s.campaign_id=c.id AND m.client_id=?)) ORDER BY c.id`).all(ruleId, businessDate, clientId).filter(campaign => campaignEventClock(campaign,businessDate,occurredAt)).map(campaign=>campaign.id);
}
export function eligibleCampaignTargets(ruleId, clientId, businessDate, occurredAt = null) {
    const campaigns = eligibleCampaigns(ruleId, clientId, businessDate, occurredAt);
    const campaign = db.prepare("SELECT id,starts_on,ends_on FROM marketing_campaigns WHERE id=? AND (? IS NULL OR julianday(created_at)<=julianday(?))");
    const promotions = db.prepare(`SELECT p.* FROM marketing_campaign_promotions cp JOIN promotions p ON p.id=cp.promotion_id
        WHERE cp.campaign_id=? ORDER BY p.id`);
    return campaigns.flatMap(campaignId => {
        if (campaignId === null) return [{ campaign: null, promotion: null }];
        const item = campaign.get(campaignId, occurredAt, occurredAt);
        if (!item) return [];
        const targets = promotions.all(campaignId);
        return targets.length ? targets.map(promotion => ({ campaign: item, promotion })) : [{ campaign: item, promotion: null }];
    });
}
export function campaignAllowsPromotion(ruleId, clientId, businessDate, promotionId) {
    const eligible = eligibleCampaigns(ruleId, clientId, businessDate);
    const linked = db.prepare("SELECT promotion_id FROM marketing_campaign_promotions WHERE campaign_id = ?").pluck();
    return eligible.some((campaignId) => {
        if (campaignId === null) return true;
        const promotions = linked.all(campaignId);
        return promotions.includes(Number(promotionId));
    });
}
export function awardRulePoints({
    rule,
    action,
    clientId,
    sourceEvent,
    window,
    context,
    campaignId: matchedCampaignId
}) {
    if (!sourceEvent?.event_key) return {
        executed: false,
        action_type: "award_points",
        reason: "EVENT_REQUIRED"
    };
    const quantity = Number(action.action_value);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) return {
        executed: false,
        action_type: "award_points",
        reason: "INVALID_POINTS"
    };
    const businessDate = sourceEvent.business_date || openBusinessDate();
    const campaigns = eligibleCampaigns(rule.id, clientId, businessDate, sourceEvent.occurred_at);
    if (!campaigns.length) return { executed: false, action_type: "award_points", reason: "CAMPAIGN_AUDIENCE_OR_PERIOD", points: 0 };
    // Una regla compartida no se convierte en dos entregas por pertenecer a dos
    // campañas. Se atribuye a la primera elegible (orden de ID); reglas distintas
    // conservan su propio derecho. También reconoce las claves históricas.
    const campaignId = campaigns.includes(matchedCampaignId) ? matchedCampaignId : campaigns[0];
    const period = rule.recurrence === "once_per_period"
        ? (window.scope === "campaign" && campaignId
            ? `campaign:${campaignId}`
            : `${window.scope || "period"}:${window.startDate ?? "history"}:${window.creationCutoff ?? ""}`)
        : context.root_event_key || sourceEvent.event_key;
    const prefix = `rule-points:${rule.id}:${action.id ?? quantity}:${clientId}:`;
    const previous = rule.recurrence === "once_per_period"
        ? db.prepare(`SELECT 1 FROM loyalty_movements WHERE rule_id=? AND client_id=? AND source='rule'
            AND (? IS NULL OR business_date>=?) AND business_date<=?
            AND (? IS NULL OR julianday(created_at)>=julianday(?)) LIMIT 1`)
            .get(rule.id, clientId, window.startDate, window.startDate, window.endDate, window.creationCutoff ?? null, window.creationCutoff ?? null)
        : db.prepare(`SELECT 1 FROM loyalty_movements WHERE rule_id=? AND client_id=? AND source='rule'
            AND event_key = ? || COALESCE(campaign_id, 0) || ':' || ? LIMIT 1`)
            .get(rule.id, clientId, prefix, period);
    if (previous) return { executed: false, action_type: "award_points", reason: "ALREADY_GRANTED", points: 0 };
    if (rule.max_grants != null) {
        const count = db.prepare(`SELECT COUNT(*) FROM loyalty_movements WHERE rule_id=? AND client_id=? AND source='rule'
            AND (? IS NULL OR business_date>=?) AND business_date<=?
            AND (? IS NULL OR julianday(created_at)>=julianday(?))`).pluck()
            .get(rule.id, clientId, window.startDate, window.startDate, window.endDate, window.creationCutoff ?? null, window.creationCutoff ?? null);
        if (count >= rule.max_grants) return { executed: false, action_type: "award_points", reason: "MAX_GRANTS", points: 0 };
    }
    const granted = awardPoints({
            clientId,
            units: quantity * POINT_SCALE,
            eventKey: `${prefix}${campaignId ?? 0}:${period}`,
            source: "rule",
            campaignId,
            ruleId: rule.id,
            businessDate,
            sourceSaleId: sourceEvent.subject_type === "sale" ? sourceEvent.subject_id : null,
            description: rule.name
        }) ? quantity : 0;
    return {
        executed: granted > 0,
        action_type: "award_points",
        points: granted
    };
}
export function listMarketingMessages() {
    return db.prepare(`SELECT m.*,c.name AS campaign_name FROM marketing_messages m JOIN marketing_campaigns c ON c.id=m.campaign_id ORDER BY m.id DESC`).all();
}
export function saveMarketingMessage(input, actorId, id = null) {
    const {
        campaign_id,
        channel,
        subject,
        body,
        status,
        rule_id = null
    } = input;
    if (!validId(campaign_id) || !['internal', 'sms', 'email'].includes(channel) || !text(subject, 150) || !text(body, 2000) || !['draft', 'ready', 'archived'].includes(status)) fail("Completa los datos de la comunicación.");
    if (rule_id !== null && (!validId(rule_id) || !db.prepare("SELECT 1 FROM marketing_campaign_rules WHERE campaign_id=? AND rule_id=?").get(campaign_id, rule_id))) fail("Selecciona una regla vinculada a la campaña.");
    if (id) {
        if (!db.prepare("UPDATE marketing_messages SET campaign_id=?,rule_id=?,channel=?,subject=?,body=?,status=? WHERE id=?").run(campaign_id, rule_id, channel, subject.trim(), body.trim(), status, id).changes) fail("Comunicación no encontrada.", 404);
        return id;
    }
    return Number(db.prepare("INSERT INTO marketing_messages(campaign_id,rule_id,channel,subject,body,status,created_by) VALUES(?,?,?,?,?,?,?)").run(campaign_id, rule_id, channel, subject.trim(), body.trim(), status, actorId).lastInsertRowid);
}
export const campaignOptions = () => ({
    businessDate: openBusinessDate(),
    segments: listSegments(),
    rules: rulesRepository.findAll().map(rule => ({
        id: rule.id, name: rule.name, event: rule.event, eventLabel: findRuleEvent(rule.event)?.label || rule.event,
        status: rule.status, analysis_scope: rule.analysis_scope, recurrence: rule.recurrence, threshold_parameter: rule.threshold_parameter, threshold_amount: rule.threshold_amount, max_grants: rule.max_grants, campaign_managed: Boolean(rule.campaign_managed),
        conditions: rule.conditions.map(condition => ({ ...condition, label: findRuleParameter(condition.parameter)?.label || condition.parameter })),
        legacyPromotionTargets: rule.actions.filter(action => action.action_type === 'assign_promotion').map(action => Number(action.action_value)),
    })),
    promotions: db.prepare("SELECT id,name,status,valid_from_date,valid_until_date,delivery_mode,amount FROM promotions ORDER BY name").all()
});
export const listActivities = () => db.prepare(`SELECT a.*,c.name AS campaign_name,COUNT(p.client_id) AS participants
    FROM marketing_activities a JOIN marketing_campaigns c ON c.id=a.campaign_id LEFT JOIN marketing_activity_participants p ON p.activity_id=a.id GROUP BY a.id ORDER BY a.scheduled_on DESC,a.id DESC`).all();
export function saveActivity(input, actorId) {
    const {
        campaign_id,
        kind,
        name,
        description,
        scheduled_on
    } = input;
    if (!validId(campaign_id) || !["event", "raffle"].includes(kind) || !text(name, 100) || !text(description, 500) || !date(scheduled_on)) fail("Completa los datos de la actividad.");
    const campaign = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(campaign_id);
    if (!campaign || scheduled_on < campaign.starts_on || scheduled_on > campaign.ends_on) fail("La actividad debe estar dentro de la vigencia de la campaña.");
    return Number(db.prepare("INSERT INTO marketing_activities(campaign_id,kind,name,description,scheduled_on,active,created_by) VALUES(?,?,?,?,?,1,?)").run(campaign_id, kind, name.trim(), description.trim(), scheduled_on, actorId).lastInsertRowid);
}
export function registerActivityParticipant(activityId, clientId, actorId) {
    if (!validId(activityId) || !validId(clientId)) fail("Indica un cliente válido.");
    return db.transaction(() => {
        const today = openBusinessDate();
        if (!today) fail("Abre un día operativo antes de registrar la participación.", 409);
        const activity = db.prepare(`SELECT a.*,c.status,c.starts_on,c.ends_on,c.starts_time,c.ends_time FROM marketing_activities a JOIN marketing_campaigns c ON c.id=a.campaign_id WHERE a.id=?`).get(activityId);
        if (!activity?.active || activity.status !== "active" || today < activity.starts_on || today > activity.ends_on || today !== activity.scheduled_on || !campaignEventClock(activity, today)) fail("La actividad no está vigente hoy.", 409);
        const segment = db.prepare("SELECT 1 FROM marketing_campaign_segments WHERE campaign_id=? LIMIT 1").get(activity.campaign_id);
        if (segment && !db.prepare("SELECT 1 FROM marketing_campaign_segments s JOIN crm_segment_members m ON m.segment_id=s.segment_id WHERE s.campaign_id=? AND m.client_id=?").get(activity.campaign_id, clientId)) fail("El cliente no pertenece al público objetivo.", 409);
        const inserted = db.prepare("INSERT OR IGNORE INTO marketing_activity_participants(activity_id,client_id,registered_by,business_date) VALUES(?,?,?,?)").run(activityId, clientId, actorId, today).changes;
        const rule = getLoyaltySettings().rules.find(r => r.source === "event");
        if (inserted && activity.kind === "event" && rule.enabled) awardPoints({
            clientId,
            units: rule.points * POINT_SCALE,
            eventKey: `event:${activityId}:${clientId}`,
            source: "event",
            campaignId: activity.campaign_id,
            actorId,
            businessDate: today,
            description: activity.name
        });
        return {
            registered: true,
            duplicate: !inserted
        };
    }).immediate();
}
