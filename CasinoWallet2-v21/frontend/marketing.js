import { api, node, field, input, select, loyaltyTable, submit, button, setOptions, statusPill } from "./LoyaltyUi.js";
import { confirmOperation } from "./ConfirmationDialog.js";
const form = document.querySelector("#message-form"),
    status = document.querySelector("#status"),
    list = document.querySelector("#messages");
const campaign = select("campaign", [], {
        required: ""
    }),
    channel = select("channel", [["internal", "Pantalla del cliente"], ["sms", "SMS"], ["email", "Correo"]]);
const linkedRule = select("rule", [["", "Todo el segmento"]]);
let campaignRows = [],
    ruleRows = [];
function updateRules() {
    const ids = campaignRows.find(c => String(c.id) === campaign.value)?.rules ?? [];
    setOptions(linkedRule, [["", "Todo el segmento"], ...ruleRows.filter(r => ids.includes(r.id)).map(r => [r.id, r.name])]);
}
campaign.addEventListener("change", updateRules);
const subject = input("subject", "text", {
        required: "",
        maxlength: 150
    }),
    body = node("textarea", null, {
        name: "body",
        required: "",
        maxlength: 2000
    });
const state = select("status", [["draft", "Borrador"], ["ready", "Listo"], ["archived", "Archivado"]]);
let editing = null;
const save = node("button", "Guardar comunicación", {
    type: "submit"
});
const heading = node("h2", "Configurar comunicación");
const actions = node("div", null, { class: "loyalty-actions" });
const reset = () => {
    editing = null;
    form.reset();
    heading.textContent = "Configurar comunicación";
    save.textContent = "Guardar comunicación";
    updateRules();
};
actions.append(save, button("Nueva comunicación", reset));
form.append(
    heading,
    field("Campaña", campaign),
    field("Regla de entrega (opcional)", linkedRule),
    field("Canal", channel),
    field("Título", subject),
    field("Estado", state),
    field("Mensaje", body),
    actions,
);
async function load() {
    const [campaigns, messages, options] = await Promise.all([api("/loyalty/campaigns"), api("/loyalty/messages"), api("/loyalty/campaigns/options")]);
    campaignRows = campaigns;
    ruleRows = options.rules;
    setOptions(campaign, campaigns.map(c => [c.id, c.name]));
    updateRules();
    list.replaceChildren(node("h2", "Comunicaciones registradas"), loyaltyTable(["Campaña", "Canal", "Título", "Estado", "Acciones"], messages.map(m => {
        const rowActions = node("div", null, { class: "loyalty-actions" });
        rowActions.append(button("Editar", () => {
            editing = m.id;
            campaign.value = m.campaign_id;
            updateRules();
            linkedRule.value = m.rule_id ?? "";
            channel.value = m.channel;
            subject.value = m.subject;
            body.value = m.body;
            state.value = m.status;
            heading.textContent = `Editar comunicación #${m.id}`;
            save.textContent = "Actualizar comunicación";
            form.scrollIntoView({ block: "start" });
        }));
        if (m.channel === "sms" && m.status === "ready") {
            const sendBtn = button("Enviar SMS", async () => {
                if (sendBtn.disabled) return;
                const ok = await confirmOperation(`¿Confirmas enviar el SMS "${m.subject}" a los clientes de la campaña "${m.campaign_name}" vía Contacta.mx?`);
                if (!ok) return;
                sendBtn.disabled = true;
                status.textContent = "Enviando SMS vía Contacta.mx...";
                try {
                    const res = await api(`/sms/messages/${m.id}/send`, "POST", {});
                    status.textContent = res.message || `SMS enviados: ${res.sent ?? 0}, fallidos: ${res.failed ?? 0}, omitidos: ${res.skipped ?? 0}.`;
                } catch (error) {
                    status.textContent = error.message || "No se pudo enviar el SMS.";
                } finally {
                    sendBtn.disabled = false;
                }
            });
            rowActions.append(sendBtn);
        }
        return [m.campaign_name, ({ internal: "Pantalla del cliente", sms: "SMS", email: "Correo" })[m.channel] || m.channel, m.subject, statusPill(m.status), rowActions];
    })));
}
submit(form, status, async () => {
    await api(`/loyalty/messages${editing ? `/${editing}` : ""}`, editing ? "PUT" : "POST", {
        campaign_id: Number(campaign.value),
        rule_id: linkedRule.value ? Number(linkedRule.value) : null,
        channel: channel.value,
        subject: subject.value,
        body: body.value,
        status: state.value
    });
    reset();
    await load();
});
load().catch(e => status.textContent = e.message);
