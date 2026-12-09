import { API_URL } from "./config.js";
import { api, node, field, input, select, loyaltyTable, submit, button, setOptions, today, money, pointText, statusLabel, statusPill } from "./LoyaltyUi.js";
const form = document.querySelector("#campaign-form"),
    status = document.querySelector("#status"),
    list = document.querySelector("#campaigns");
const name = input("name", "text", {
        required: "",
        maxlength: 100
    }),
    objective = node("textarea", null, {
        name: "objective",
        required: "",
        maxlength: 300
    });
const starts = input("starts_on", "date", {
        required: ""
    }),
    ends = input("ends_on", "date", {
        required: ""
    }),
    budget = input("budget", "number", {
        min: 0,
        step: "0.01"
    });
const state = select("status", [["draft", "Borrador"], ["active", "Activa"], ["inactive", "Inactiva"]]);
const segments = select("segments", [], {
        multiple: "",
        size: 4
    }),
    rules = select("rules", [], {
        multiple: "",
        size: 4
    }),
    promotions = select("promotions", [], {
        multiple: "",
        size: 4
    });
const startsTime=input("starts_time","time",{step:1}), endsTime=input("ends_time","time",{step:1});
const delivery=select("promotion_delivery_mode",[["rule_automatic","Automática por regla"],["rule_manual","Confirmación por operador"]]);
const autoActivate=select("promotion_auto_activate",[["1","Automática cuando esté disponible"],["0","Por operador"]]);
const forfeit=select("promotion_forfeit_winnings",[["1","Confiscar al vencer"],["0","Conservar bloqueadas para resolución"]]);
const raffleEnabled=input("raffleEnabled","checkbox"), raffleRule=select("raffle_rule",[]);
const claimUntil=input("claim_until","datetime-local",{step:1});
const raffleTerms=node("textarea",null,{maxlength:2000}), raffleEligibility=node("textarea",null,{maxlength:500});
const drawList=node("div",null,{class:"loyalty-field--wide campaign-draws"});
const drawEditor=node("div",null,{class:"loyalty-form campaign-raffle-editor"});
const localDateTime=value=>value?new Date(value).toLocaleString("sv-SE",{timeZone:"America/Mexico_City"}).replace(" ","T"):"";
const utcInput=value=>value?(value.length===16?value+":00":value)+"-06:00":null;
function addDraw(draw={}) {
    const row=node("div",null,{class:"campaign-draw-row"});
    const at=input("draw_at","datetime-local",{step:1}), prize=input("prize","number",{min:"0.01",step:"0.01"});
    at.value=localDateTime(draw.at);prize.value=draw.prizeCents==null?"":draw.prizeCents/100;
    row.append(field("Fecha y hora del sorteo",at),field("Premio",prize),button("Quitar",()=>row.remove()));
    drawList.append(row);
}
const raffleRuleNotice=node("p","",{class:"loyalty-campaign-notice loyalty-field--wide"});
drawEditor.append(field("Regla que genera los folios",raffleRule),field("Reclamar hasta",claimUntil),raffleRuleNotice,
    field("Público y requisitos",raffleEligibility),field("Términos y condiciones",raffleTerms),
    node("h3","Horarios y premios"),drawList,button("Agregar horario",()=>addDraw()));
function setRaffleVisibility(){drawEditor.hidden=!raffleEnabled.checked;}
raffleEnabled.addEventListener("change",()=>{if(raffleEnabled.checked&&!drawList.children.length)addDraw();setRaffleVisibility();refreshRaffleOptions();});
setRaffleVisibility();
function refreshRaffleOptions(){
    const value=raffleRule.value;
    const bases={total_deposits:"Depósitos acumulados",coin_in:"Coin In",machine_win:"Créditos redimibles agotados"};
    const compatible=ruleOptions.filter(r=>selected(rules).includes(r.id)&&r.recurrence==="per_threshold"&&r.analysis_scope==="campaign"&&Object.hasOwn(bases,r.threshold_parameter)&&r.event===(r.threshold_parameter==="total_deposits"?"deposit_created":"machine_session_completed"));
    setOptions(raffleRule,compatible.length?compatible.map(r=>[r.id,`${r.name} · ${bases[r.threshold_parameter]} · $${r.threshold_amount} por folio`]):[["","Vincula una regla compatible"]]);
    raffleRule.disabled=compatible.length===0;
    raffleRuleNotice.textContent=compatible.length?"Los folios se generan según los tramos definidos en la regla seleccionada.":"En Regla, crea una regla con periodo desde el inicio de la campaña y repetición por cada nuevo tramo acumulado. Después selecciónala en Reglas vinculadas.";
    if(Array.from(raffleRule.options).some(o=>o.value===value))raffleRule.value=value;
}
const save = node("button", "Guardar campaña", {
    type: "submit"
});
let editing = null;
let ruleOptions = [];
let promotionOptions = [];
let businessDate = null;
const operatingDay = node("p", "", { class: "loyalty-campaign-notice" });
const formTitle = node("h2", "Datos de la campaña");
const automationNotice = node("p", "", { class: "loyalty-campaign-notice", id: "campaignAutomationNotice" });
const selectionSummary = node("div", null, { class: "campaign-selection-summary" });
const actions = node("div", null, { class: "loyalty-actions" });
actions.append(save, button("Nueva campaña", reset));
form.append(
    formTitle,
    operatingDay,
    field("Nombre", name),
    field("Estado", state),
    field("Inicio", starts),
    field("Fin", ends),
    field("Hora inicio", startsTime), field("Hora fin", endsTime),
    field("Presupuesto (opcional)", budget),
    field("Objetivo", objective),
    node("h3", "Público y automatizaciones"),
    node("p", "Usa los segmentos para elegir el público, las reglas para definir cuándo cumple un cliente y las promociones para indicar qué entregará la campaña. Sin segmentos, aplica a todos los clientes. Puedes seleccionar varias opciones con Ctrl o Cmd."),
    field("Segmentos del CRM", segments),
    field("Reglas vinculadas", rules),
    field("Promociones vinculadas", promotions),
    node("h3","Política de promociones"),
    field("Entrega",delivery),field("Activación del saldo",autoActivate),field("Ganancias bloqueadas al vencer",forfeit),
    node("h3","Sorteo automático"),field("Activar sorteo",raffleEnabled),drawEditor,
    selectionSummary,
    automationNotice,
    actions,
);
const selected = (element) => Array.from(element.selectedOptions, (option) => Number(option.value))
    .filter((value) => Number.isSafeInteger(value) && value > 0);

const deliveryModeText = (mode) => ({
    rule_automatic: "Entrega automática",
    rule_manual: "Requiere confirmación",
    operator: "Sólo asignación manual",
}[mode] || mode || "Sin modalidad disponible");

const ruleConditionText = ({ label, parameter, operator, value, second_value }) => {
    const second =
        second_value != null &&
        String(second_value).trim() !== "" &&
        String(second_value).trim().toLowerCase() !== "null"
            ? ` y ${second_value}`
            : "";
    return `${label || parameter} ${operator} ${value}${second}`;
};

const automationReasons = {
    CAMPAIGN_NOT_AVAILABLE: "Promoción fuera de vigencia o inactiva",
    CAMPAIGN_AUDIENCE_OR_PERIOD: "Fuera del segmento o vigencia",
    PROMOTION_EVENT_ALREADY_GRANTED: "Evento ya atendido",
    PROMOTION_RULE_CYCLE_PREVENTED: "Entrega repetida bloqueada",
    MAX_GRANTS: "Límite de entregas alcanzado",
    RAFFLE_SCHEDULE_INCOMPATIBLE: "Horario del sorteo incompatible con la jornada efectiva (requiere revisión autorizada)",
    RAFFLE_DRAW_ALREADY_STARTED: "Sorteo ya iniciado; sin emisión automática (requiere revisión autorizada)",
};

function latestResult(result) {
    const latest = result.latest_automation;
    if (!latest) return "Sin evaluaciones registradas";
    const messages = [`${latest.business_date} · Regla #${latest.rule_id}`, latest.matched ? "Cumple" : "No cumple"];
    for (const action of latest.actions || []) {
        if (action.promotion_id) {
            const outcome = action.executed ? `${action.quantity || 1} entrega(s)` : (automationReasons[action.reason] || action.reason || "Sin entrega");
            messages.push(`Promoción #${action.promotion_id}: ${outcome}`);
        } else if (action.action_type === "raffle") {
            const outcome = action.executed ? `${action.quantity || 0} folio(s)` : (automationReasons[action.reason] || action.reason || "Sin emisión");
            messages.push(`Sorteo: ${outcome}`);
        }
    }
    return messages.join(" · ");
}

function campaignResults(result) {
    const cell = node("div", null, { class: "campaign-result" });
    cell.append(node("strong", `${result.promotion_assigned_count ?? 0} promociones entregadas`),
        node("span", `${result.promotion_pending_count ?? 0} por confirmar · ${money(result.promotion_assigned_cents ?? 0)}`),
        node("span", `${pointText(result.points_earned)} puntos asignados`));
    const details = node("details");
    details.append(node("summary", "Ver métricas de lealtad"));
    const metrics = node("dl");
    for (const [label, value] of [["Clientes con puntos", result.participants], ["Puntos anulados", pointText(result.points_reversed ?? 0)], ["Puntos canjeados", pointText(result.points_redeemed)], ["Canjes", result.redemptions], ["Cortesías", money(result.courtesy_cost_cents)]]) {
        const row = node("div");
        row.append(node("dt", label), node("dd", value));
        metrics.append(row);
    }
    details.append(metrics);
    cell.append(node("span",`${result.raffle_folios??0} folios vigentes | ${result.raffle_tickets??0} tickets`),details);
    return cell;
}

function campaignAutomation(campaign) {
    const cell = node("div", null, { class: "campaign-result" });
    const warnings = campaignWarnings(campaign.rules, campaign.promotions, campaign.starts_on, campaign.ends_on, campaign.status);
    if (campaign.raffle?.schedule && !campaign.raffle.schedule.compatible) {
        warnings.push("Horario del sorteo incompatible con la apertura real de la jornada; sin emisión automática, requiere revisión autorizada.");
    }
    if ((campaign.results?.raffle_review_events || 0) > 0) {
        warnings.push(`${campaign.results.raffle_review_events} evento(s) de sorteo retenido(s) para revisión autorizada.`);
    }
    const enabled = campaign.status === "active" && campaign.rules.length > 0;
    const headline = campaign.status !== "active" ? "Sin ejecución" : warnings.length ? "Requiere revisión" : enabled ? "Reglas configuradas" : "Sin automatización";
    cell.append(statusPill(warnings.length ? "warning" : enabled ? "active" : "inactive", headline));
    for (const warning of warnings) cell.append(node("span", warning));
    cell.append(node("small", latestResult(campaign.results)));
    return cell;
}

function campaignWarnings(ruleIds, promotionIds, from, until, currentStatus) {
    const warnings = [];
    if (currentStatus !== "active") return warnings;
    if (!ruleIds.length) warnings.push("Sin reglas vinculadas no hay automatización. Vincular una promoción no la entrega automáticamente al cliente.");
    if (!businessDate) warnings.push("No hay un día operativo abierto.");
    else if (businessDate < from || businessDate > until) warnings.push(`Fuera de vigencia para el día operativo ${businessDate}.`);
    for (const id of ruleIds) {
        const rule = ruleOptions.find((item) => item.id === id);
        if (!rule || rule.status !== "active") warnings.push(`Regla #${id} no activa o no disponible.`);
    }
    for (const id of promotionIds) {
        const promo = promotionOptions.find((item) => item.id === id);
        if (!promo || promo.status === "cancelled") warnings.push(`Promoción #${id} no activa o no disponible.`);

    }
    return [...new Set(warnings)];
}

function updateAutomationNotice() {
    const hasRules = selected(rules).length > 0;
    const selectedRules = selected(rules);
    const selectedPromotions = selected(promotions);
    const selectedSegments = selected(segments);
    const warnings = campaignWarnings(selectedRules, selectedPromotions, starts.value, ends.value, state.value);
    const audience = selectedSegments.length ? `${selectedSegments.length} segmento(s) del CRM unidos` : "Todos los clientes";
    selectionSummary.replaceChildren(node("strong", `Público: ${audience}`));
    const ruleList = node("ul");
    for (const id of selectedRules) {
        const rule = ruleOptions.find(item => item.id === id);
        if (!rule) continue;
        const description = (rule.conditions || []).map(ruleConditionText).join(" y ");
        ruleList.append(node("li", `${rule.name} · ${rule.eventLabel || rule.event} · ${description || "Sin condiciones disponibles"}`));
    }
    if (ruleList.children.length) selectionSummary.append(node("strong", "Reglas (se evalúa cada una de forma independiente)"), ruleList);
    const promoList = node("ul");
    for (const id of selectedPromotions) {
        const promo = promotionOptions.find(item => item.id === id);
        if (promo) promoList.append(node("li", `${promo.name} · ${deliveryModeText(delivery.value)} · ${starts.value} a ${ends.value}`));
    }
    if (promoList.children.length) selectionSummary.append(node("strong", "Promociones a entregar al cumplirse una regla"), promoList);
    else selectionSummary.append(node("p", "No se entregarán promociones desde esta campaña. Las reglas pueden acreditar puntos o ejecutar otras acciones."));
    if (warnings.length) {
        automationNotice.dataset.warning = "true";
        automationNotice.textContent = warnings.join(" ");
        return;
    }
    automationNotice.dataset.warning = String(state.value === "active" && !hasRules);
    automationNotice.textContent = hasRules
        ? "Las condiciones de cada regla se evalúan con el día operativo, la vigencia y los segmentos de esta campaña."
        : "Sin reglas vinculadas no hay automatización. Vincular una promoción no la entrega automáticamente al cliente.";
}

state.addEventListener("change", updateAutomationNotice);
rules.addEventListener("change", () => {refreshRaffleOptions();updateAutomationNotice();});
segments.addEventListener("change", updateAutomationNotice);
promotions.addEventListener("change", updateAutomationNotice);
delivery.addEventListener("change", updateAutomationNotice);
starts.addEventListener("change", updateAutomationNotice);
ends.addEventListener("change", updateAutomationNotice);

function reset(force = false) {
    if (form.dataset.pending === "true" && force !== true) return;
    editing = null;
    form.reset();
    drawList.replaceChildren();setRaffleVisibility();
    starts.value = businessDate || today();
    ends.value = businessDate || today();
    for (const element of [segments, rules, promotions]) {
        for (const option of element.options) option.selected = false;
    }
    refreshRaffleOptions();
    formTitle.textContent = "Datos de la campaña";
    save.textContent = "Guardar campaña";
    updateAutomationNotice();
}
function selectLinks(element, values) {
    const ids = new Set(values || []);
    for (const id of ids) {
        if (!Array.from(element.options).some((option) => Number(option.value) === id)) {
            element.add(new Option(`Vinculación existente #${id} (no disponible en el catálogo)`, id));
        }
    }
    for (const option of element.options) option.selected = ids.has(Number(option.value));
}

function edit(c, scroll = true) {
    if (scroll && form.dataset.pending === "true") return;
    editing = c.id;
    name.value = c.name;
    objective.value = c.objective;
    starts.value = c.starts_on;
    ends.value = c.ends_on;
    startsTime.value=c.starts_time||"";endsTime.value=c.ends_time||"";
    delivery.value=c.promotion_delivery_mode||"rule_automatic";
    autoActivate.value=String(c.promotion_auto_activate??1);
    forfeit.value=String(c.promotion_forfeit_winnings??1);
    raffleEnabled.checked=Boolean(c.raffle);drawList.replaceChildren();
    claimUntil.value=localDateTime(c.raffle?.claim_until);raffleTerms.value=c.raffle?.terms||"";raffleEligibility.value=c.raffle?.eligibility_text||"";
    for(const draw of c.raffle?.draws||[])addDraw(draw);
    setRaffleVisibility();
    budget.value = c.budget_cents == null ? "" : c.budget_cents / 100;
    state.value = c.status;
    for (const [element, values] of [[segments, c.segments], [rules, c.rules], [promotions, c.promotions]]) {
        selectLinks(element, values);
    }
    refreshRaffleOptions();if(c.raffle)raffleRule.value=c.raffle.rule_id;
    formTitle.textContent = `Editar campaña #${c.id} · ${c.name}`;
    save.textContent = "Actualizar campaña";
    updateAutomationNotice();
    if (scroll) form.scrollIntoView({ block: "start" });
}
async function load(selectedId = null) {
    const [options, campaigns] = await Promise.all([api("/loyalty/campaigns/options"), api("/loyalty/campaigns")]);
    ruleOptions = options.rules;
    promotionOptions = options.promotions;
    businessDate = options.businessDate;
    if (editing === null && starts.value === today() && ends.value === today() && businessDate) {
        starts.value = businessDate;
        ends.value = businessDate;
    }
    if (activityDate.value === today() && businessDate) activityDate.value = businessDate;
    operatingDay.textContent = businessDate ? `Día operativo abierto: ${businessDate}` : "No hay día operativo abierto.";
    setOptions(segments, options.segments.map(s => [s.id, `${s.name} (${s.clients})`]));
    setOptions(rules, options.rules.map((r) => [r.id, `${r.name} · ${statusLabel(r.status)}`]));
    setOptions(promotions, options.promotions.map((p) => [p.id, `#${p.id} ${p.name} · ${statusLabel(p.status)}`]));
    refreshRaffleOptions();
    list.replaceChildren(loyaltyTable(
        ["Campaña y vigencia", "Estado", "Público y vínculos", "Automatización", "Resultados", "Editar"],
        campaigns.map((c) => {
            const identity = node("div", null, { class: "campaign-result" });
            identity.append(node("strong", c.name), node("span", `${c.starts_on} a ${c.ends_on}`),
                node("small", `Presupuesto: ${c.budget_cents == null ? "Sin definir" : money(c.budget_cents)}`));
            const audience = node("div", null, { class: "campaign-result" });
            audience.append(node("strong", c.segments.length ? `${c.segments.length} segmento(s)` : "Todos los clientes"), node("span", `${c.rules.length} regla(s) · ${c.promotions.length} promoción(es)`));
            const action=node("div",null,{class:"campaign-result"});
            action.append(button("Editar",()=>edit(c)));
            if(c.raffle)action.append(button("Tickets",()=>listTickets(c)));
            identity.append(node("small",c.starts_time?c.starts_time+" a "+(c.ends_time||"cierre"):"Todo el día"));
            return [identity, statusPill(c.status), audience, campaignAutomation(c), campaignResults(c.results), action];
        }),
    ));
    if (selectedId !== null) {
        const saved = campaigns.find((campaign) => campaign.id === selectedId);
        if (saved) edit(saved, false);
    }
    updateAutomationNotice();
    return campaigns;
}
submit(form, status, async () => {
    if (raffleEnabled.checked && !raffleRule.value) throw Error("Vincula y selecciona una regla compatible para generar los folios del sorteo.");
    const previousId = editing;
    const payload = {
        name: name.value,
        objective: objective.value,
        starts_on: starts.value,
        starts_time:startsTime.value||null,ends_time:endsTime.value||null,
        promotion_delivery_mode:delivery.value,promotion_auto_activate:Number(autoActivate.value),promotion_forfeit_winnings:Number(forfeit.value),
        raffle:raffleEnabled.checked?{rule_id:Number(raffleRule.value),claim_until:utcInput(claimUntil.value),terms:raffleTerms.value,eligibility_text:raffleEligibility.value,
            draws:Array.from(drawList.children,row=>({at:utcInput(row.querySelector("[name=draw_at]").value),prizeCents:Math.round(Number(row.querySelector("[name=prize]").value)*100)}))}:null,
        ends_on: ends.value,
        budget_cents: budget.value === "" ? null : Math.round(Number(budget.value) * 100),
        status: state.value,
        segments: selected(segments),
        rules: selected(rules),
        promotions: selected(promotions)
    };
    const saved = await api(`/loyalty/campaigns${previousId ? `/${previousId}` : ""}`, previousId ? "PUT" : "POST", payload);
    const id = saved.id;
    const message = `Campaña #${id} ${previousId ? "actualizada" : "creada"} correctamente.`;
    // Se conserva el identificador por si solamente falla la recarga posterior.
    edit({ ...payload, id }, false);
    try {
        await load(id);
        await loadActivities();
    } catch (error) {
        return `${message} No se pudo refrescar el listado: ${error.message}`;
    }
    if (!previousId) {
        // Después de crear, deja el formulario dispuesto para una nueva campaña.
        reset(true);
    }
    return message;
});
const activities = document.createElement("section"),
    activityForm = node("form", null, {
        class: "loyalty-form"
    }),
    participantForm = node("form", null, {
        class: "loyalty-form"
    }),
    activityList = node("div");
const activityCampaign = select("campaign", [], {
        required: ""
    }),
    activityKind = select("kind", [["event", "Evento"]]),
    activityName = input("activityName", "text", {
        required: "",
        maxlength: 100
    }),
    activityDescription = node("textarea", null, {
        required: "",
        maxlength: 500
    }),
    activityDate = input("activityDate", "date", {
        required: "",
        value: today()
    });
const participantActivity = select("activity", [], {
        required: ""
    }),
    participantId = input("clientId", "number", {
        required: "",
        min: 1
    });
activityForm.append(node("h3", "Nueva actividad"), field("Campaña", activityCampaign), field("Tipo de actividad", activityKind), field("Nombre", activityName), field("Descripción", activityDescription), field("Fecha", activityDate), node("button", "Registrar actividad", {
    type: "submit"
}));
participantForm.append(node("h3", "Registrar participante"), field("Actividad", participantActivity), field("ID del cliente", participantId), node("button", "Registrar participación", {
    type: "submit"
}));
activities.append(node("h2", "Eventos con registro manual"), node("p", "Registra actividades y participantes. Los eventos pueden acreditar puntos según la equivalencia configurada; el sorteo conserva su padrón."), activityForm, participantForm, activityList);
list.after(activities);
async function loadActivities() {
    const [campaigns, rows] = await Promise.all([api("/loyalty/campaigns"), api("/loyalty/activities")]);
    setOptions(activityCampaign, campaigns.map(c => [c.id, c.name]));
    setOptions(participantActivity, rows.map(r => [r.id, `${r.name} · ${r.scheduled_on}`]));
    activityList.replaceChildren(loyaltyTable(["Campaña", "Tipo", "Actividad", "Fecha", "Participantes"], rows.map(r => [r.campaign_name, r.kind === "event" ? "Evento" : "Sorteo", r.name, r.scheduled_on, r.participants])));
}
submit(activityForm, status, async () => {
    await api("/loyalty/activities", "POST", {
        campaign_id: Number(activityCampaign.value),
        kind: activityKind.value,
        name: activityName.value,
        description: activityDescription.value,
        scheduled_on: activityDate.value
    });
    activityForm.reset();
    activityDate.value = businessDate || today();
    await loadActivities();
});
submit(participantForm, status, async () => {
    await api(`/loyalty/activities/${Number(participantActivity.value)}/participants`, "POST", {
        clientId: Number(participantId.value)
    });
    participantId.value = "";
    await loadActivities();
});
reset();
Promise.all([load(), loadActivities()]).catch(e => status.textContent = e.message);

const raffleTickets=node("section",null,{class:"loyalty-card"});
raffleTickets.hidden=true;
list.after(raffleTickets);
async function listTickets(campaign){
    raffleTickets.hidden=false;
    raffleTickets.replaceChildren(node("h2","Tickets de sorteo: "+campaign.name));
    try{
        const rows=await api("/loyalty/campaigns/"+campaign.id+"/raffle-tickets");
        raffleTickets.append(loyaltyTable(["Ticket","Cliente","Fecha","Folios","Vigentes","Imprimir"],rows.map(row=>[
            row.id,row.nombre+" "+(row.primer_apellido||""),row.business_date,row.folios,row.valid_folios,
            node("a","Abrir PDF",{href:API_URL+"/loyalty/raffle-tickets/"+row.id+"/pdf",target:"_blank",rel:"noopener",class:"button-primary"})
        ])));
    }catch(error){raffleTickets.append(node("p",error.message));}
    raffleTickets.scrollIntoView({block:"start"});
}
