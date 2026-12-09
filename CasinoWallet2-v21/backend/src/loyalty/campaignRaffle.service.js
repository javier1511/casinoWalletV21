import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { calculateRaffleProgress, raffleBases } from "./raffleProgress.logic.js";
import {
    normalizePromotionTime,
    calculateCampaignStart,
    calculateCampaignDeadline,
} from "../promotions/promotionValidity.service.js";

const fail = message => { throw Object.assign(new Error(message), {status:400}); };
const validTime = value => {
    if (typeof value !== "string") return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    if (hour > 23 || minute > 59 || second > 59) return false;
    const calendar = new Date(Date.UTC(year, month - 1, day));
    if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() + 1 !== month || calendar.getUTCDate() !== day) return false;
    if (match[8] !== "Z") {
        const offsetHour = Number(match[10]), offsetMinute = Number(match[11]);
        if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute > 0)) return false;
    }
    return Number.isFinite(Date.parse(value));
};
const toIso = value => {
    if (!validTime(value)) fail("Fecha u horario invalido.");
    return new Date(value).toISOString();
};
const cents = value => Math.round(Number(value || 0)*100);
const nextDay = value => new Date(Date.parse(value+"T00:00:00Z")+86400000).toISOString().slice(0,10);
const localAt = (date,time) => toIso(date+"T"+time+"-06:00");

export function resolveRaffleWindow(campaign) {
    if (!campaign?.starts_on || !campaign?.ends_on || !campaign?.starts_time || !campaign?.ends_time) {
        return null;
    }
    const from = normalizePromotionTime(campaign.starts_time);
    const until = normalizePromotionTime(campaign.ends_time);
    const windowCampaign = { valid_from_time: from, valid_until_time: until };
    const findDay = db.prepare("SELECT * FROM business_days WHERE business_date=?");
    const startDay = findDay.get(campaign.starts_on);
    const endDay = campaign.ends_on === campaign.starts_on ? startDay : findDay.get(campaign.ends_on);
    const startPoint = startDay
        ? calculateCampaignStart({ campaign: windowCampaign, businessDay: startDay })
        : { date: campaign.starts_on, time: from };
    const endPoint = endDay
        ? calculateCampaignDeadline({ campaign: windowCampaign, businessDay: endDay })
        : { date: from > until ? nextDay(campaign.ends_on) : campaign.ends_on, time: until };
    if (!startPoint || !endPoint) return null;
    return {
        startsAt: localAt(startPoint.date, startPoint.time),
        endsAt: localAt(endPoint.date, endPoint.time),
        effectiveStart: Boolean(startDay),
        effectiveEnd: Boolean(endDay),
    };
}

export function evaluateRaffleSchedule(campaign, config) {
    const window = resolveRaffleWindow(campaign);
    const draws = Array.isArray(config?.draws)
        ? [...config.draws].sort((a, b) => String(a.at).localeCompare(String(b.at)))
        : [];
    const firstDrawAt = draws[0]?.at || null;
    const lastDrawAt = draws.at(-1)?.at || null;
    const claimUntil = config?.claim_until || null;
    const startsMs = window ? Date.parse(window.startsAt) : Number.NaN;
    const endsMs = window ? Date.parse(window.endsAt) : Number.NaN;
    const firstDrawMs = firstDrawAt ? Date.parse(firstDrawAt) : Number.NaN;
    const lastDrawMs = lastDrawAt ? Date.parse(lastDrawAt) : Number.NaN;
    const claimMs = claimUntil ? Date.parse(claimUntil) : Number.NaN;
    const compatible = Boolean(
        window &&
        draws.length > 0 &&
        Number.isFinite(startsMs) &&
        Number.isFinite(endsMs) &&
        startsMs < endsMs &&
        Number.isFinite(firstDrawMs) &&
        Number.isFinite(lastDrawMs) &&
        Number.isFinite(claimMs) &&
        firstDrawMs >= endsMs &&
        claimMs >= lastDrawMs,
    );
    return {
        compatible,
        status: compatible ? "compatible" : "incompatible_schedule",
        reason: compatible ? null : "RAFFLE_SCHEDULE_INCOMPATIBLE",
        startsAt: window?.startsAt || null,
        endsAt: window?.endsAt || null,
        effectiveStart: Boolean(window?.effectiveStart),
        effectiveEnd: Boolean(window?.effectiveEnd),
        firstDrawAt,
        lastDrawAt,
        claimUntil,
    };
}

export function getRaffleConfig(campaignId) {
    const raffle = db.prepare("SELECT * FROM campaign_raffles WHERE campaign_id=?").get(campaignId);
    if (!raffle) return null;
    const draws = db.prepare("SELECT draw_at AS at,prize_cents AS prizeCents FROM campaign_raffle_draws WHERE campaign_id=? ORDER BY draw_at").all(campaignId);
    const campaign = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(campaignId);
    return {
        ...raffle,
        draws,
        schedule: evaluateRaffleSchedule(campaign, { ...raffle, draws }),
    };
}

export function saveRaffleConfig(campaignId, input, ruleIds) {
    const previous = getRaffleConfig(campaignId);
    const used = db.prepare("SELECT 1 FROM campaign_raffle_events WHERE campaign_id=? LIMIT 1").get(campaignId);
    if (!input) {
        if (used) fail("No se puede eliminar un sorteo con participaciones.");
        if (previous) {
            db.prepare("DELETE FROM campaign_raffle_draws WHERE campaign_id=?").run(campaignId);
            db.prepare("DELETE FROM campaign_raffles WHERE campaign_id=?").run(campaignId);
        }
        return;
    }
    const campaign = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(campaignId);
    const rule = db.prepare("SELECT * FROM rules WHERE id=? AND deleted_at IS NULL").get(input.rule_id);
    if (!campaign.starts_time || !campaign.ends_time) fail("El sorteo requiere hora de inicio y fin.");
    if (!rule || !ruleIds.includes(rule.id) || rule.recurrence!=="per_threshold" || rule.analysis_scope!=="campaign" || !Object.hasOwn(raffleBases,rule.threshold_parameter)) fail("Vincula una regla de acumulacion por umbral con alcance de campana para el sorteo.");
    const basis = rule.threshold_parameter;
    if (rule.event !== (basis==="total_deposits" ? "deposit_created" : "machine_session_completed")) fail("La regla requiere el evento de deposito o de cierre de sesion correspondiente.");
    const threshold = cents(rule.threshold_amount);
    if (!Number.isSafeInteger(threshold) || threshold <= 0) fail("El umbral de la regla debe ser positivo.");
    const effectiveWindow = resolveRaffleWindow(campaign);
    if (!effectiveWindow) fail("El sorteo requiere vigencia valida.");
    const { startsAt, endsAt } = effectiveWindow;
    if (!validTime(input.claim_until) || !Array.isArray(input.draws) || input.draws.length<1 || input.draws.length>100) fail("Configura los horarios, premios y vigencia de reclamacion.");
    if (!input.draws.every(d=>validTime(d.at)&&Number.isSafeInteger(d.prizeCents)&&d.prizeCents>0)) fail("Premio u horario invalido.");
    const draws = input.draws.map(d=>({at:toIso(d.at),prizeCents:d.prizeCents})).sort((a,b)=>a.at.localeCompare(b.at));
    const claim = toIso(input.claim_until);
    if (new Set(draws.map(d=>d.at)).size!==draws.length || Date.parse(startsAt)>=Date.parse(endsAt) || Date.parse(draws[0].at)<Date.parse(endsAt) || Date.parse(claim)<Date.parse(draws.at(-1).at) || !Number.isSafeInteger(draws.reduce((sum,d)=>sum+d.prizeCents,0))) fail("Los sorteos deben realizarse despues de la acumulacion efectiva y antes del vencimiento.");
    const terms = String(input.terms||"").trim(), eligibility = String(input.eligibility_text||"").trim();
    if (terms.length>2000 || eligibility.length>500) fail("Texto de condiciones demasiado largo.");
    const row = {campaign_id:campaignId,rule_id:rule.id,basis,threshold_cents:threshold,max_folios:rule.max_grants??null,claim_until:claim,terms,eligibility_text:eligibility};
    const unchanged = previous && Object.keys(row).every(key => previous[key]===row[key]) && JSON.stringify(previous.draws)===JSON.stringify(draws);
    if (used && !unchanged) fail("Conserva la configuracion del sorteo con participaciones existentes.");
    if (unchanged) return;
    db.prepare(`INSERT INTO campaign_raffles(campaign_id,rule_id,basis,threshold_cents,max_folios,claim_until,configured_at,terms,eligibility_text)
        VALUES(@campaign_id,@rule_id,@basis,@threshold_cents,@max_folios,@claim_until,@configured_at,@terms,@eligibility_text)
        ON CONFLICT(campaign_id) DO UPDATE SET rule_id=excluded.rule_id,basis=excluded.basis,threshold_cents=excluded.threshold_cents,max_folios=excluded.max_folios,claim_until=excluded.claim_until,configured_at=excluded.configured_at,terms=excluded.terms,eligibility_text=excluded.eligibility_text`).run({...row,configured_at:new Date().toISOString()});
    db.prepare("DELETE FROM campaign_raffle_draws WHERE campaign_id=?").run(campaignId);
    for(const draw of draws)db.prepare("INSERT INTO campaign_raffle_draws(campaign_id,draw_at,prize_cents) VALUES(?,?,?)").run(campaignId,draw.at,draw.prizeCents);
}

function eventAmount(event,basis) {
    if (basis==="total_deposits" && event.event_name==="deposit_created" && event.subject_type==="sale") {
        const sale = db.prepare("SELECT s.*,u.username FROM sales s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.client_id=? AND s.status='active'").get(event.subject_id,event.client_id);
        if(!sale)return null;
        const gross = db.prepare("SELECT gross_cents FROM sale_deposit_breakdown WHERE sale_id=?").pluck().get(sale.id);
        return {amount:gross??cents(sale.efectivo+sale.tarjeta+sale.dolares),cashier:sale.username,terminal:"CAJA "+sale.cashier_session_id};
    }
    if (basis!=="total_deposits" && event.event_name==="machine_session_completed" && event.subject_type==="machine_session") {
        const session = db.prepare("SELECT * FROM machine_sessions WHERE id=? AND client_id=? AND status='completed'").get(event.subject_id,event.client_id);
        if (!session || session.resolution_kind!=="normal") return null;
        // Credits exhausted = confirmed redeemable Balance lost, not promotional or courtesy credits.
        return {amount:cents(basis==="coin_in"?session.coin_in_amount:session.balance_machine_win),cashier:"SISTEMA",terminal:"MAQUINA "+session.machine_id};
    }
    return null;
}

function counts(campaignId,clientId) {
    const amount = db.prepare("SELECT COALESCE(SUM(amount_cents),0) FROM campaign_raffle_events WHERE campaign_id=? AND client_id=? AND reversed_at IS NULL").pluck().get(campaignId,clientId);
    const issued = db.prepare("SELECT COUNT(*) FROM campaign_raffle_folios f JOIN campaign_raffle_tickets t ON t.id=f.ticket_id WHERE t.campaign_id=? AND t.client_id=? AND f.voided_at IS NULL").pluck().get(campaignId,clientId);
    return {amount,issued};
}

export function issueRaffleFolios({campaignId,rule,event,simulation=false}) {
    const config = getRaffleConfig(campaignId);
    if (!config || config.rule_id!==rule.id || !event?.event_key) return null;
    const eventMs = Date.parse(event.occurred_at);
    if (!Number.isFinite(eventMs) || eventMs<Date.parse(config.configured_at)) {
        return {executed:false,action_type:"raffle",reason:"RAFFLE_NOT_CONFIGURED_AT_EVENT",marketing_campaign_id:campaignId};
    }
    const evidence = eventAmount(event,config.basis);
    if(!evidence || !Number.isSafeInteger(evidence.amount) || evidence.amount<=0) {
        return {executed:false,action_type:"raffle",reason:"NO_ELIGIBLE_AMOUNT",marketing_campaign_id:campaignId};
    }
    const earlier = db.prepare("SELECT 1 FROM campaign_raffle_events WHERE campaign_id=? AND event_key=?").get(campaignId,event.event_key);
    if(earlier) {
        return {executed:false,action_type:"raffle",reason:"RAFFLE_EVENT_ALREADY_APPLIED",marketing_campaign_id:campaignId};
    }
    const campaign=db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(campaignId);
    const schedule=evaluateRaffleSchedule(campaign,config);
    const issuedAt=getCurrentDateTime().timestamp;
    const issuedMs=Date.parse(issuedAt);
    const firstDrawMs=schedule.firstDrawAt ? Date.parse(schedule.firstDrawAt) : Number.NaN;
    if (!schedule.compatible) {
        return {
            executed:false,
            action_type:"raffle",
            reason:"RAFFLE_SCHEDULE_INCOMPATIBLE",
            requires_review:true,
            marketing_campaign_id:campaignId,
            event_key:event.event_key,
            subject_type:event.subject_type,
            subject_id:event.subject_id,
            business_date:event.business_date,
            occurred_at:event.occurred_at,
            checked_at:issuedAt,
            amount_cents:evidence.amount,
            effective_starts_at:schedule.startsAt,
            effective_ends_at:schedule.endsAt,
            first_draw_at:schedule.firstDrawAt,
            claim_until:config.claim_until,
        };
    }
    if (!Number.isFinite(firstDrawMs) || eventMs>=firstDrawMs || !Number.isFinite(issuedMs) || issuedMs>=firstDrawMs) {
        return {
            executed:false,
            action_type:"raffle",
            reason:"RAFFLE_DRAW_ALREADY_STARTED",
            deferred_after_draw:Number.isFinite(firstDrawMs) && eventMs<firstDrawMs && issuedMs>=firstDrawMs,
            requires_review:true,
            marketing_campaign_id:campaignId,
            event_key:event.event_key,
            subject_type:event.subject_type,
            subject_id:event.subject_id,
            business_date:event.business_date,
            occurred_at:event.occurred_at,
            checked_at:issuedAt,
            amount_cents:evidence.amount,
            effective_starts_at:schedule.startsAt,
            effective_ends_at:schedule.endsAt,
            first_draw_at:schedule.firstDrawAt,
        };
    }
    const progress = counts(campaignId,event.client_id);
    const remaining = Math.max(0,progress.amount-progress.issued*config.threshold_cents);
    const result = calculateRaffleProgress({rule:{recurrence:"per_threshold",threshold_parameter:config.basis,threshold_amount:config.threshold_cents/100,max_grants:config.max_folios},previousCents:remaining,eventCents:evidence.amount,issuedCount:progress.issued});
    if(simulation)return {simulated:true,action_type:"raffle",quantity:result.folios,marketing_campaign_id:campaignId};
    const client=db.prepare("SELECT * FROM clients WHERE id=?").get(event.client_id);
    const eventId=Number(db.prepare("INSERT INTO campaign_raffle_events(campaign_id,client_id,event_key,subject_type,subject_id,business_date,amount_cents,occurred_at) VALUES(?,?,?,?,?,?,?,?)").run(campaignId,event.client_id,event.event_key,event.subject_type,event.subject_id,event.business_date,evidence.amount,event.occurred_at).lastInsertRowid);
    const ticket={name:campaign.name,clientId:client.id,customer:[client.nombre,client.primer_apellido,client.segundo_apellido].filter(Boolean).join(" "),category:client.category,cardEnding:client.card_uid?.slice(-4),cashier:evidence.cashier,terminal:evidence.terminal,basis:config.basis,thresholdCents:config.threshold_cents,
        startsAt:schedule.startsAt,endsAt:schedule.endsAt,claimUntil:config.claim_until,issuedAt,draws:config.draws,terms:config.terms,eligibilityText:config.eligibility_text,nonTransferable:true};
    const insertTicket=db.prepare("INSERT INTO campaign_raffle_tickets(campaign_id,client_id,raffle_event_id,business_date,issued_at,snapshot_json) VALUES(?,?,?,?,?,?)");
    const insertFolio=db.prepare("INSERT INTO campaign_raffle_folios(ticket_id) VALUES(?)");
    for(let left=result.folios;left>0;left-=250){
        const ticketId=Number(insertTicket.run(campaignId,event.client_id,eventId,event.business_date,issuedAt,JSON.stringify(ticket)).lastInsertRowid);
        for(let i=0;i<Math.min(left,250);i++)insertFolio.run(ticketId);
    }
    return {executed:true,action_type:"raffle",quantity:result.folios,remaining_cents:result.remainingCents,marketing_campaign_id:campaignId};
}

export function reverseRaffleSale(saleId) {
    const clock=getCurrentDateTime().timestamp;
    const events=db.prepare("SELECT * FROM campaign_raffle_events WHERE subject_type='sale' AND subject_id=? AND reversed_at IS NULL").all(saleId);
    for(const event of events){
        db.prepare("UPDATE campaign_raffle_events SET reversed_at=? WHERE id=?").run(clock,event.id);
        const config=getRaffleConfig(event.campaign_id);
        const {amount,issued}=counts(event.campaign_id,event.client_id);
        const allowed=Math.min(Math.floor(amount/config.threshold_cents),config.max_folios??Number.MAX_SAFE_INTEGER);
        const excess=Math.max(0,issued-allowed);
        if(excess)db.prepare(`UPDATE campaign_raffle_folios SET voided_at=? WHERE id IN(
            SELECT f.id FROM campaign_raffle_folios f JOIN campaign_raffle_tickets t ON t.id=f.ticket_id
            WHERE t.campaign_id=? AND t.client_id=? AND f.voided_at IS NULL ORDER BY f.id DESC LIMIT ?)`).run(clock,event.campaign_id,event.client_id,excess);
    }
}

export function raffleResults(campaignId) {
    const totals = db.prepare(`SELECT COUNT(DISTINCT CASE WHEN f.voided_at IS NULL THEN t.id END) AS raffle_tickets,
        COUNT(CASE WHEN f.voided_at IS NULL THEN f.id END) AS raffle_folios,
        COUNT(DISTINCT CASE WHEN f.voided_at IS NULL THEN t.client_id END) AS raffle_clients
        FROM campaign_raffle_tickets t LEFT JOIN campaign_raffle_folios f ON f.ticket_id=t.id WHERE t.campaign_id=?`).get(campaignId);
    const review = db.prepare(`SELECT COUNT(*) FROM rule_evaluation_audit a
        WHERE EXISTS(
            SELECT 1 FROM json_each(a.result_json,'$.actions') act
            WHERE json_extract(act.value,'$.action_type')='raffle'
              AND json_extract(act.value,'$.marketing_campaign_id')=?
              AND json_extract(act.value,'$.requires_review')=1
        )`).pluck().get(campaignId);
    return { ...totals, raffle_review_events: review };
}

export function listRaffleTickets(campaignId,clientId=null) {
    return db.prepare(`SELECT t.id,t.client_id,t.business_date,t.issued_at,c.nombre,c.primer_apellido,m.name AS campaign_name,
        COUNT(f.id) AS folios,COUNT(CASE WHEN f.voided_at IS NULL THEN f.id END) AS valid_folios
        FROM campaign_raffle_tickets t JOIN clients c ON c.id=t.client_id JOIN marketing_campaigns m ON m.id=t.campaign_id JOIN campaign_raffle_folios f ON f.ticket_id=t.id
        WHERE (? IS NULL OR t.campaign_id=?) AND (? IS NULL OR t.client_id=?) GROUP BY t.id ORDER BY t.id DESC LIMIT 500`).all(campaignId,campaignId,clientId,clientId);
}

export function getRaffleTicket(id) {
    const row=db.prepare("SELECT * FROM campaign_raffle_tickets WHERE id=?").get(id);
    if(!row)throw Object.assign(new Error("Ticket no encontrado."),{status:404});
    const folios=db.prepare("SELECT id,voided_at FROM campaign_raffle_folios WHERE ticket_id=? ORDER BY id").all(id);
    return {...JSON.parse(row.snapshot_json),id,folios:folios.map(f=>f.id),voidedFolios:folios.filter(f=>f.voided_at).map(f=>f.id)};
}
