import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import {
    normalizePromotionTime,
    calculateCampaignStart,
    calculateCampaignDeadline,
} from "../promotions/promotionValidity.service.js";

export const normalizeCampaignTime = value => {
    try { return normalizePromotionTime(value); }
    catch { throw Object.assign(new Error("Hora de campana invalida."), { status: 400 }); }
};

export function campaignEventClock(campaign, businessDate, occurredAt = null) {
    if (!businessDate || businessDate < campaign.starts_on || businessDate > campaign.ends_on) return false;
    if (!campaign.starts_time && !campaign.ends_time) return true;
    const clock = occurredAt ? new Date(occurredAt) : new Date(getCurrentDateTime().timestamp);
    if (!Number.isFinite(clock.getTime())) return false;
    const time = clock.toLocaleTimeString("sv-SE", { timeZone: "America/Mexico_City", hour12: false });
    const civil = clock.toLocaleDateString("sv-SE", { timeZone: "America/Mexico_City" });
    const day = db.prepare("SELECT * FROM business_days WHERE business_date=?").get(businessDate);
    if (!day) return false;
    if (civil < day.created_date) return false;
    let starts, ends;
    try {
        starts = normalizePromotionTime(campaign.starts_time);
        ends = normalizePromotionTime(campaign.ends_time);
    } catch {
        return false;
    }
    const stamp = `${civil} ${time}`;
    const windowCampaign = { valid_from_time: starts, valid_until_time: ends };
    if (starts && businessDate === campaign.starts_on) {
        const start = calculateCampaignStart({
            campaign: windowCampaign,
            businessDay: day,
        });
        if (start && stamp < `${start.date} ${start.time}`) {
            return false;
        }
    }
    if (ends && businessDate === campaign.ends_on) {
        const deadline = calculateCampaignDeadline({
            campaign: windowCampaign,
            businessDay: day,
        });
        if (deadline && stamp > `${deadline.date} ${deadline.time}`) return false;
    }
    return true;
}

export function syncCampaignPromotions(campaignId, input, promotionIds) {
    const get = db.prepare("SELECT * FROM promotions WHERE id=?");
    const other = db.prepare("SELECT 1 FROM marketing_campaign_promotions WHERE promotion_id=? AND campaign_id<>?");
    if (!input.promotion_delivery_mode) {
        for (const id of promotionIds) {
            const promotion = get.get(id);
            if (!promotion || promotion.status === "cancelled") {
                throw Object.assign(new Error("No se puede vincular una promocion inexistente o cancelada."), { status: 409 });
            }
        }
        return;
    }
    const config = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(campaignId);
    const awarded = db.prepare("SELECT 1 FROM client_promotions WHERE promotion_id=? UNION ALL SELECT 1 FROM rule_grant_claims WHERE promotion_id=? LIMIT 1");
    const expired = db.prepare("SELECT 1 FROM promotion_campaign_expirations WHERE promotion_id=?");
    for (const id of promotionIds) {
        const promotion = get.get(id);
        if (!promotion || promotion.status === "cancelled" || other.get(id,campaignId)) throw Object.assign(new Error("Usa una promocion exclusiva para cada campana."), {status:409});
        const policyChanged = promotion.valid_from_date !== config.starts_on || promotion.valid_until_date !== config.ends_on ||
            promotion.valid_from_time !== config.starts_time || promotion.valid_until_time !== config.ends_time ||
            promotion.delivery_mode !== config.promotion_delivery_mode || promotion.auto_activate !== config.promotion_auto_activate ||
            promotion.forfeit_winnings_on_expiration !== config.promotion_forfeit_winnings;
        if ((policyChanged && awarded.get(id,id)) || (expired.get(id) && config.status === "active")) throw Object.assign(new Error("La promocion tiene entregas o vencimiento historico. Crea una nueva para cambiar la politica."), {status:409});
        if(promotion.status=== "active" && config.status!=="active" && db.prepare("SELECT 1 FROM client_promotions WHERE promotion_id=? AND (status IN ('active','available') OR (status='completed' AND replay_policy_version=1 AND (remaining_amount>0 OR locked_winnings_amount>0))) LIMIT 1").get(id)) throw Object.assign(new Error("Resuelve las promociones activas o disponibles antes de desactivar la campana."),{status:409});
        const clock = getCurrentDateTime();
        db.prepare(`UPDATE promotions SET valid_from_date=?,valid_until_date=?,valid_from_time=?,valid_until_time=?,delivery_mode=?,
            auto_activate=?,forfeit_winnings_on_expiration=?,status=?,updated_date=?,updated_time=? WHERE id=?`)
            .run(config.starts_on,config.ends_on,config.starts_time,config.ends_time,config.promotion_delivery_mode,
                config.promotion_auto_activate,config.promotion_forfeit_winnings,config.status,clock.date,clock.time,id);
    }
}
