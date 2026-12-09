import { confirmOperation } from "./ConfirmationDialog.js";
import { formatDate } from "./DateFormat.js";
import DetailsModal from "./DetailsModal.js";
import { formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Modal from "./AlertModal.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import { usingAuditReportSource } from "./ReportSource.js";

/* =========================================================
   HISTORIAL DE PROMOCIONES CREADAS

   Obtiene las definiciones de campañas por fecha, muestra
   todos los campos recibidos y permite desactivar/activar
   o eliminar sólo campañas sin clientes vinculados.

   La API valida autorización y restricciones financieras.
========================================================= */
renderMenu(document.querySelector(".menu-container"));
new Title({
    text: "Historial de promociones creadas",
    className: "cashiersReport__title",
}).render(document.querySelector(".report__text-container"));
const modal = new Modal();
const campaignDetailsModal = new DetailsModal();
const money = new CurrencyFormatter();
const filters = document.querySelector(
    ".createdPromotions__search-inputs-container",
);
new Inputs({
    type: "date",
    id: "startDate",
    labelTextContent: "Fecha inicial",
}).render(filters);
new Inputs({
    type: "date",
    id: "endDate",
    labelTextContent: "Fecha final",
}).render(filters);
const start = document.querySelector("#startDate");
const end = document.querySelector("#endDate");
const container = document.querySelector(".createdPromotions__data-container");
const readOnly = usingAuditReportSource();
if (!readOnly) {
    const note = document.createElement("p");
    note.className = "ops-note";
    note.textContent =
        "Puedes eliminar una campaña sin asignaciones. Las campañas con historial se conservan y no se desactivan mientras tengan asignaciones activas.";
    container.parentElement.before(note);
}
const fields = [
    ["ID", "id"],
    ["Nombre", "name"],
    ["Descripción", "description"],
    ["Monto", "amount"],
    ["Estado", "status"],
    ["Fecha inicial", "valid_from_date"],
    ["Fecha final", "valid_until_date"],
    ["Hora inicial", "valid_from_time"],
    ["Hora final", "valid_until_time"],
    ["Entrega", "delivery_mode"],
    ["Autoactivar", "auto_activate"],
    ["Confiscar al vencer", "forfeit_winnings_on_expiration"],
    ["Ganancias bloqueadas jugables", "reuse_locked_winnings"],
    ["Fecha operativa de creación", "created_date"],
    ["Hora creación", "created_time"],
    ["Creada por", "creator_name"],
    ["Actualización", "updated_date"],
    ["Hora actualización", "updated_time"],
];
const booleans = new Set([
    "auto_activate",
    "forfeit_winnings_on_expiration",
    "reuse_locked_winnings",
]);
const formatValue = (key, value) => {
    if (value == null || value === "") {
        return "Sin configurar";
    }
    if (key === "delivery_mode") {
        return (
            {
                operator: "Por operador",
                rule_manual: "Por campaña con confirmación",
                rule_automatic: "Automática por campaña",
            }[value] || value
        );
    }
    if (key === "amount") {
        return money.format(Number(value));
    }
    if (booleans.has(key)) {
        if (Number(value) === 1) {
            return "Sí";
        } else {
            return "No";
        }
    }
    if (typeof value === "object") {
        return JSON.stringify(value);
    }
    return formatReportValue(key, value);
};

/* =========================================================
   ADMINISTRAR CAMPAÑA

   Desactivar no revoca las promociones otorgadas. El servidor
   bloquea ambas operaciones si existen fondos o asignaciones
   incompatibles y conserva auditoría.
========================================================= */
async function manageCampaign(promotion, action) {
    const message =
        action === "delete"
            ? "Eliminar campaña sin asignaciones"
            : promotion.status === "active"
              ? "Desactivar campaña"
              : "Activar campaña";
    if (!await confirmOperation(`${message}: ${promotion.name} (#${promotion.id})?`)) {
        return;
    }
    if (!(await authorizeAdministrator())) {
        return;
    }
    try {
        const deleting = action === "delete";
        const response = await fetch(
            `${API_URL}/promotions/${promotion.id}${deleting ? "" : "/catalog-status"}`,
            {
                method: deleting ? "DELETE" : "PATCH",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(
                    deleting
                        ? {}
                        : {
                              status:
                                  promotion.status === "active"
                                      ? "inactive"
                                      : "active",
                          },
                ),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message ?? "No se pudo cambiar la campaña");
        }
        modal.open(data.message ?? "Operación registrada");
        await loadReportData();
    } catch (error) {
        modal.open(error.message);
    }
}

/* =========================================================
   RENDER DE CAMPAÑAS

   Textos con textContent, sin incrustar datos de usuarios
   en HTML. El desplegable muestra todos los campos.
========================================================= */
function renderReportData(promotions) {
    container.replaceChildren();
    for (const promotion of promotions) {
        const card = document.createElement("article");
        card.className = "promotion-catalog-card";
        const head = document.createElement("div");
        head.className = "promotion-catalog-card__head";
        const title = document.createElement("h3");
        title.textContent = `${promotion.name} · #${promotion.id}`;
        const status = document.createElement("span");
        status.className = "ops-badge";
        status.dataset.state = promotion.status;
        status.textContent = formatReportValue("status", promotion.status);
        head.append(title, status);
        const synopsis = document.createElement("p");
        const template = promotion.valid_from_date === "9999-12-31";
        synopsis.textContent = template
            ? `${money.format(Number(promotion.amount ?? 0))} · Plantilla en borrador (adquiere vigencia y estado al guardarse en Campañas)`
            : `${money.format(Number(promotion.amount ?? 0))} · ${formatDate(promotion.valid_from_date)} a ${formatDate(promotion.valid_until_date)}${promotion.managed_campaign_id ? " · Administrada por Campaña #"+promotion.managed_campaign_id : ""}`;
        const detail = document.createElement("button");
        detail.type = "button";
        detail.textContent = "Ver detalles de la promoción";
        const list = document.createElement("dl");
        list.className = "promotion-catalog-card__fields";
        for (const [label, key] of fields) {
            const item = document.createElement("div");
            const dt = document.createElement("dt");
            const dd = document.createElement("dd");
            dt.textContent = label;
            dd.textContent = template && ["valid_from_date","valid_until_date","delivery_mode","auto_activate","forfeit_winnings_on_expiration"].includes(key) ? "Se asigna al guardar la campaña" : formatValue(key, promotion[key]);
            item.append(dt, dd);
            list.append(item);
        }
        detail.addEventListener("click", () => {
            campaignDetailsModal.open(
                `Promoción ${promotion.name} · ${promotion.id}`,
                list,
            );
        });
        card.append(head, synopsis, detail);
        if (template) {
            const note = document.createElement("small");
            note.className = "promotion-catalog-card__note";
            note.textContent = "Sin vigencia propia todavía: vincúlala y guarda en Campañas para activarla y definir sus fechas.";
            card.append(note);
        }
        if (!readOnly) {
            const actions = document.createElement("div");
            actions.className = "promotion-catalog-card__actions";
            if (!promotion.managed_campaign_id && !template && ["active", "inactive"].includes(promotion.status)) {
                const toggle = document.createElement("button");
                toggle.type = "button";
                toggle.textContent =
                    promotion.status === "active" ? "Desactivar" : "Activar";
                toggle.addEventListener("click", () => {
                    return manageCampaign(promotion, "status");
                });
                actions.append(toggle);
            }
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "button-secondary";
            remove.textContent = "Eliminar si no tiene asignaciones";
            remove.addEventListener("click", () => {
                return manageCampaign(promotion, "delete");
            });
            actions.append(remove);
            card.append(actions);
        }
        container.append(card);
    }
    if (!promotions.length) {
        container.textContent = "No hay campañas para el periodo seleccionado.";
    }
}

/* =========================================================
   BUSCAR POR FECHA DE CREACIÓN
========================================================= */
async function loadReportData() {
    if (!start.value || !end.value || start.value > end.value) {
        modal.open("Selecciona un rango de fechas válido");
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/promotions/allPromotions?${new URLSearchParams({
                startDate: start.value,
                endDate: end.value,
            })}`,
        );
        const result = await response.json();
        if (!response.ok) {
            throw new Error(
                result.message ?? "No se pudieron consultar las promociones",
            );
        }
        renderReportData(result);
    } catch (error) {
        modal.open(error.message);
    }
}
document
    .querySelector(".createdPromotions__search-button")
    .addEventListener("click", (event) => {
        event.preventDefault();
        loadReportData();
    });
