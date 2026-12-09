import { apiFetch as fetch, hasPermission } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { confirmOperation } from "./ConfirmationDialog.js";
import RfidKeyboard from "./RfidKeyboard.js";
import { api, user, node, field, input, select, loyaltyTable, submit, button, setOptions, today, money, pointText, statusPill } from "./LoyaltyUi.js";
const view = document.querySelector("#view"),
    status = document.querySelector("#status"),
    title = document.querySelector("#title");
const route = new URLSearchParams(location.search).get("view") || (location.pathname.endsWith("reportePuntos.html") ? "reports" : "points");
const form = (variant = "") => node("form", null, {
    class: `loyalty-form ${variant}`.trim()
});
const sourceLabel = (source) => ({ deposit: "Depósitos", coin_in: "Coin In", coin_out: "Premio de juego", win: "Ganancia positiva", visit: "Visita", registration: "Registro", birthday: "Cumpleaños", event: "Evento", manual: "Puntos libres", rule: "Regla de campaña", redeem: "Canje", redemption: "Canje", reversal: "Anulación" }[source] || source);
const kindLabel = (kind) => ({ product: "Producto", service: "Servicio", courtesy: "Cortesía" }[kind] || kind);
const submitButton = text => node("button", text, {
    type: "submit"
});
const generateRequestKey = () => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
};
let requestIdentity;
function requestKey(payload) {
    const body = JSON.stringify(payload);
    if (requestIdentity?.body !== body) requestIdentity = {
        body,
        key: generateRequestKey()
    };
    return requestIdentity.key;
}
function clearRequest() {
    requestIdentity = null;
}
async function pointsView() {
    title.textContent = "Puntos de clientes";
    const auditAccount = user.role === "superadmin";
    const lookup = form("loyalty-form--lookup"),
        customerInput = input(auditAccount ? "clientId" : "cardUid", auditAccount ? "number" : "text", {
            ...(auditAccount ? { min: 1 } : { autocomplete: "off", placeholder: "Acerca la tarjeta al lector" }),
            required: ""
        }),
        result = node("div");
    const reader = auditAccount ? null : new RfidKeyboard({ input: customerInput });
    lookup.append(field(auditAccount ? "ID del cliente" : "Tarjeta RFID del cliente", customerInput), submitButton("Buscar"));
    view.append(lookup, result);
    let client;
    const load = async (id) => {
        client = await api(`/loyalty/clients/${id}`);
        const metrics = node("dl", null, { class: "loyalty-metrics" });
        for (const [label, value] of [["Disponibles", client.summary.available], ["Acumulados", client.summary.earned], ["Canjeados", client.summary.redeemed], ["Vencidos", client.summary.expired]]) {
            const metric = node("div");
            metric.append(node("dt", label), node("dd", `${pointText(value)} pts`));
            metrics.append(metric);
        }
        result.replaceChildren(node("h2", [client.client.nombre, client.client.primer_apellido, client.client.segundo_apellido].filter(Boolean).join(" ")), metrics);
        if(client.raffleTickets?.length){
            result.append(node("h2","Tickets de sorteos"),loyaltyTable(["Campana","Ticket","Fecha","Folios","Vigentes","Imprimir"],client.raffleTickets.map(t=>[
                t.campaign_name,t.id,t.business_date,t.folios,t.valid_folios,
                node("a","Abrir PDF",{href:API_URL+"/loyalty/raffle-tickets/"+t.id+"/pdf",target:"_blank",rel:"noopener",class:"button-primary"})
            ])));
        }
        if (["admin", "superadmin"].includes(user.role)) {
            const assign = form(),
                kind = select("kind", [["manual", "Puntos libres"], ["event", "Participación en evento"]]),
                amount = input("amount", "number", {
                    min: 1,
                    max: 1000000,
                    value: 1,
                    required: ""
                }),
                reason = input("reason", "text", {
                    required: "",
                    minlength: 3,
                    maxlength: 250
                }),
                campaign = select("campaign", [["", "Sin campaña"]]);
            if (user.role === "admin") {
                const campaigns = await api("/loyalty/campaigns");
                setOptions(campaign, [["", "Sin campaña"], ...campaigns.map(c => [c.id, c.name])]);
            }
            const assignActions = node("div", null, { class: "loyalty-actions" });
            assignActions.append(submitButton("Asignar"));
            assign.append(node("h3", "Asignar puntos libres"), field("Origen", kind), field("Puntos", amount), field("Motivo", reason), field("Campaña", campaign), assignActions);
            result.append(assign);
            submit(assign, status, async () => {
                const payload = {
                    clientId: client.client.id,
                    amount: Number(amount.value),
                    reason: reason.value,
                    campaignId: campaign.value ? Number(campaign.value) : null,
                    kind: kind.value
                };
                await api("/loyalty/assign", "POST", {
                    ...payload,
                    requestKey: requestKey(payload)
                });
                clearRequest();
                await load(client.client.id);
            });
        }
        if (hasPermission("loyalty_program")) {
            const redeem = form(),
                card = input("cardUid", "text", {
                    required: "",
                    autocomplete: "off"
                }),
                reward = select("reward", client.catalog.map(r => [r.id, `${r.name} · ${r.points} puntos`]));
            const redeemReader = new RfidKeyboard({ input: card });
            const redeemButton = submitButton("Confirmar canje");
            redeemButton.disabled = !client.catalog.length;
            redeem.append(node("h3", "Canje en caja"), field("Tarjeta RFID", card), field("Recompensa", reward), redeemButton);
            if (!client.catalog.length) redeem.append(node("p", "No hay recompensas disponibles para canjear."));
            result.append(redeem);
            submit(redeem, status, async () => {
                const item = client.catalog.find(r => String(r.id) === reward.value);
                if (!item) throw Error("Selecciona una recompensa.");
                const cardUid = redeemReader.getValue();
                if (!cardUid) throw Error("Acerca la tarjeta RFID y espera a que termine la lectura.");
                if (!await confirmOperation(`Canjear ${item.points} puntos por ${item.name}?`)) return false;
                const payload = {
                    clientId: client.client.id,
                    cardUid,
                    rewardId: item.id,
                    expectedPoints: item.points,
                    expectedCourtesyCents: item.courtesy_cents || 0
                };
                const r = await api("/loyalty/redeem", "POST", {
                    ...payload,
                    requestKey: requestKey(payload)
                });
                clearRequest();
                await load(client.client.id);
                return `Canje registrado: ${r.folio}`;
            });
        }
        result.append(node("h3", "Movimientos"), loyaltyTable(["Fecha operativa", "Origen", "Concepto", "Puntos", "Vencimiento"], client.movements.map(m => [m.business_date, sourceLabel(m.source), m.description, pointText(m.points), m.expires_on || "—"])), node("h3", "Canjes"), loyaltyTable(["Folio", "Fecha operativa", "Recompensa", "Puntos", "Estado"], client.redemptions.map(r => [r.folio, r.business_date, r.reward_name, pointText(r.points_units / 10000), statusPill(r.status)])));
    };
    submit(lookup, status, async () => {
        result.replaceChildren();
        if (auditAccount) return load(Number(customerInput.value));
        const cardUid = reader.getValue();
        if (!cardUid) throw Error("Acerca la tarjeta RFID y espera a que termine la lectura.");
        const { client: customer } = await api(`/rfid/${encodeURIComponent(cardUid)}`);
        await load(customer.id);
    }, "Consulta realizada correctamente.");
}
function imageData(file) {
    return new Promise((resolve, reject) => {
        if (!file || file.size > 500000 || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
            reject(Error("Selecciona una imagen JPG, PNG o WEBP de hasta 500 KB."));
            return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(Error("No se pudo leer la imagen."));
        reader.readAsDataURL(file);
    });
}
async function catalogView() {
    title.textContent = "Catálogo de recompensas";
    const editor = form("loyalty-form--catalog"),
        list = node("div");
    const name = input("name", "text", {
            required: "",
            maxlength: 100
        }),
        description = node("textarea", null, {
            required: "",
            maxlength: 500
        }),
        image = input("image", "file", {
            accept: "image/png,image/jpeg,image/webp"
        }),
        kind = select("kind", [["product", "Producto"], ["service", "Servicio"]]),
        pts = input("points", "number", {
            required: "",
            min: 1,
            value: 100
        }),
        stock = input("stock", "number", {
            required: "",
            min: 0,
            value: 1
        }),
        start = input("start", "date"),
        end = input("end", "date"),
        active = input("active", "checkbox"),
        preview = node("img", null, {
            class: "loyalty-preview",
            alt: "Vista previa"
        });
    let editing = null;
    const titleEditor = node("h2", "Nueva recompensa");
    const saveReward = submitButton("Guardar recompensa");
    const photoPanel = node("div", null, { class: "loyalty-image-panel" });
    const photoPlaceholder = node("p", "Sin imagen seleccionada", { class: "loyalty-image-placeholder" });
    const photoFrame = node("div", null, { class: "loyalty-image-frame" });
    photoFrame.append(preview, photoPlaceholder);
    photoPanel.append(field("Imagen", image), node("small", "JPG, PNG o WEBP · Máximo 500 KB", { class: "loyalty-field__help" }), photoFrame);
    const showPhoto = (src) => {
        preview.hidden = !src;
        photoPlaceholder.hidden = Boolean(src);
        if (src) preview.src = src;
        else preview.removeAttribute("src");
    };
    active.checked = true;
    preview.hidden = true;
    for (const control of [name, description]) control.addEventListener("input", () => control.value = control.value.toLocaleUpperCase("es-MX"));
    image.addEventListener("change", async () => {
        try {
            showPhoto(await imageData(image.files[0]));
        } catch (e) {
            status.textContent = e.message;
        }
    });
    function reset() {
        editing = null;
        editor.reset();
        active.checked = true;
        titleEditor.textContent = "Nueva recompensa";
        saveReward.textContent = "Guardar recompensa";
        showPhoto(null);
    }
    const editorActions = node("div", null, { class: "loyalty-actions" });
    editorActions.append(saveReward, button("Nueva recompensa", reset));
    editor.append(titleEditor, field("Nombre", name), field("Tipo", kind), field("Puntos requeridos", pts), field("Existencias", stock), field("Vigente desde (opcional)", start), field("Vigente hasta (opcional)", end), field("Descripción", description), photoPanel, field("Disponible", active), editorActions);
    view.append(editor, node("h2", "Recompensas registradas"), list);
    const load = async () => {
        const catalog = await api("/loyalty/rewards");
        list.replaceChildren(loyaltyTable(["Imagen", "Recompensa", "Tipo", "Descripción", "Puntos", "Existencias", "Estado", "Editar"], catalog.map(r => {
            const img = node("img", null, {
                src: r.image_data,
                alt: r.name,
                class: "loyalty-thumb"
            });
            return [img, r.name, kindLabel(r.kind), r.description, pointText(r.points), r.stock, statusPill(r.active ? "active" : "inactive"), button("Editar", () => {
                editing = r;
                name.value = r.name;
                description.value = r.description;
                kind.value = r.kind;
                pts.value = r.points;
                stock.value = r.stock;
                start.value = r.starts_on || "";
                end.value = r.ends_on || "";
                active.checked = Boolean(r.active);
                image.value = "";
                titleEditor.textContent = `Editar ${r.name}`;
                saveReward.textContent = "Actualizar recompensa";
                showPhoto(r.image_data);
                editor.scrollIntoView({
                    block: "start"
                });
            })];
        })));
    };
    submit(editor, status, async () => {
        const data = {
            name: name.value,
            description: description.value,
            kind: kind.value,
            points: Number(pts.value),
            stock: Number(stock.value),
            starts_on: start.value || null,
            ends_on: end.value || null,
            active: active.checked,
            image_data: image.files[0] ? await imageData(image.files[0]) : editing?.image_data,
            expectedStock: editing?.stock
        };
        await api(`/loyalty/rewards${editing ? `/${editing.id}` : ""}`, editing ? "PUT" : "POST", data);
        reset();
        await load();
    });
    await load();
}
async function redemptionsView() {
    title.textContent = "Canjes y entregas";
    const list = node("div");
    view.append(button("Actualizar", load), list);
    async function load() {
        const rows = await api("/loyalty/redemptions");
        list.replaceChildren(loyaltyTable(["Folio", "Cliente", "Recompensa", "Puntos", "Estado", "Entrega"], rows.map(r => [r.folio, `${r.nombre} ${r.primer_apellido || ""}`, r.reward_name, pointText(r.points_units / 10000), statusPill(r.status), r.status === "pending" && hasPermission("loyalty_program") ? button("Marcar entregado", async () => {
            try {
                if (!await confirmOperation(`Confirmar entrega de ${r.reward_name}?`)) return;
                await api(`/loyalty/redemptions/${r.id}/deliver`, "POST", {});
                await load();
            } catch (e) {
                status.textContent = e.message;
            }
        }) : "—"])));
    }
    await load();
}
async function reportsView() {
    title.textContent = "Reporte de puntos y canjes";
    const filters = form("loyalty-form--dates"),
        start = input("startDate", "date", {
            required: "",
            value: today()
        }),
        end = input("endDate", "date", {
            required: "",
            value: today()
        }),
        result = node("div");
    filters.append(field("Día operativo inicial", start), field("Día operativo final", end), submitButton("Consultar"));
    view.append(filters, result);
    submit(filters, status, async () => {
        const data = await api(`/loyalty/reports?startDate=${start.value}&endDate=${end.value}`);
        result.replaceChildren(node("h2", "Movimientos por día y campaña"), loyaltyTable(["Fecha operativa", "Origen", "Campaña", "Clientes", "Asignados", "Descontados"], data.movements.map(m => [m.business_date, sourceLabel(m.source), m.campaign || "—", m.clients, pointText(m.awarded), pointText(m.deducted)])), node("h2", "Canjes"), loyaltyTable(["Fecha operativa", "Tipo", "Estado", "Canjes", "Puntos", "Cortesía"], data.redemptions.map(r => [r.business_date, kindLabel(r.kind), statusPill(r.status), r.count, pointText(r.points), money(r.courtesy * 100)])));
    });
}
const views = {
    points: pointsView,
    catalog: catalogView,
    redemptions: redemptionsView,
    reports: reportsView
};
try {
    await (views[route] || pointsView)();
} catch (error) {
    status.textContent = error.message;
}
