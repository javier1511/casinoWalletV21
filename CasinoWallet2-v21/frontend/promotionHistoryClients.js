import PromotionDetails from "./PromotionDetails.js";
import {
    fieldLabel,
    escapeReportText,
    formatReportValue,
} from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ChangesModal from "./ChangesModal.js";
import Auth from "./Auth.js";
import RfidKeyboard from "./RfidKeyboard.js";
import { API_URL } from "./config.js";
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
let clientId = null;
let promotionId = null;
const role = localStorage.getItem("role");
const cashiersReportTextContainer = document.querySelector(
    ".report__text-container",
);
const cashiersReportTitleClass = new Title({
    text: "Historial de promociones",
    className: "cashiersReport__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);

/* =========================================================
   CLIENTE
========================================================= */

const clientVentasTitleContainer = document.querySelector(
    ".ventas__client-title-container",
);
const clientVentasTitle = new Title({
    text: "Cliente",
    className: "client__ventas-title",
});
clientVentasTitle.render(clientVentasTitleContainer);
const clientVentasInputContainer = document.querySelector(
    ".ventas__client-input-container",
);
const clientVentasInputClass = new Inputs({
    type: "text",
    placeholder: "Buscar cliente por tarjeta",
    id: "clientVentasInput",
    className: "client__ventas-input",
});
clientVentasInputClass.render(clientVentasInputContainer);
const clientVentasInputValue = document.querySelector("#clientVentasInput");
const rfid = new RfidKeyboard({
    input: clientVentasInputValue,
    onRead: ({ cardUid }) => {},
});
const clientVentasButton = document.querySelector(".ventas__client-button");
const ventasAlertModal = new Modal();
const clientVentasSearchValidator = () => {
    const errors = [];
    if (clientVentasInputValue.value === "") {
        errors.push("No puede ir vacio buscar cliente por tarjeta");
    }
    return errors;
};

/* =========================================================
RENDER CLIENTE
========================================================= */

const clientVentasDataContainer = document.querySelector(
    ".ventas__client-fetch-container",
);
/* Datos generales del cliente y sus saldos actuales.
   Los importes se muestran; esta función no modifica carteras. */
const clientVentasRender = (client) => {
    clientVentasDataContainer.replaceChildren();
    const card = document.createElement("dl");
    card.className = "promotion-client-summary";
    const fields = [
        "id",
        "nombre",
        "primer_apellido",
        "segundo_apellido",
        "card_uid",
        "balance",
        "promotion_balance",
        "promotion_withdrawable_balance",
        "courtesy_balance",
        "celular",
        "curp",
        "genero",
        "nacimiento",
        "registro",
        "hora",
    ];
    fields.forEach((field) => {
        const item = document.createElement("div");
        const label = document.createElement("dt");
        label.textContent = fieldLabel(field);

        const value = document.createElement("dd");
        value.textContent = formatReportValue(field, client[field]);
        item.append(label, value);
        card.appendChild(item);
    });
    clientVentasDataContainer.appendChild(card);
};
const headers = [
    {
        text: "Nombre de promoción",
        field: "promotion_name",
    },
    {
        text: "Descripción de promoción",
        field: "promotion_description",
    },
    {
        text: "ID",
        field: "id",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "ID de cliente",
        field: "client_id",
    },
    {
        text: "ID de campaña promocional",
        field: "promotion_id",
    },
    {
        text: "Importe promocional otorgado",
        field: "granted_amount",
    },
    {
        text: "Requisito de apuesta pendiente",
        field: "remaining_amount",
    },
    {
        text: "Wagering confirmado",
        field: "wagered_amount",
    },
    {
        text: "Importe retirable de la asignación",
        field: "withdrawable_amount",
    },
    {
        text: "Ganancias promocionales acumuladas",
        field: "gross_winnings_amount",
    },
    {
        text: "Ganancias bloqueadas jugables",
        field: "locked_winnings_amount",
    },
    {
        text: "Ganancias liberadas",
        field: "released_winnings_amount",
    },
    {
        text: "Ganancias confiscadas",
        field: "forfeited_winnings_amount",
    },
    {
        text: "Estado de ganancias",
        field: "winnings_status",
    },
    {
        text: "Liberación de ganancias · fecha operativa",
        field: "winnings_released_date",
    },
    {
        text: "Liberación de ganancias · hora",
        field: "winnings_released_time",
    },
    {
        text: "Capital confiscado al vencer",
        field: "expired_remaining_amount",
    },
    {
        text: "Importe retirable confiscado al vencer",
        field: "expired_withdrawable_amount",
    },
    {
        text: "Origen de asignación",
        field: "assignment_type",
    },
    {
        text: "ID del usuario que asignó",
        field: "assigned_by_user_id",
    },
    {
        text: "Asignación · fecha operativa",
        field: "assigned_date",
    },
    {
        text: "Asignación · hora",
        field: "assigned_time",
    },
    {
        text: "Primer día operativo válido",
        field: "valid_from_date",
    },
    {
        text: "Hora inicial de campaña",
        field: "valid_from_time",
    },
    {
        text: "Fecha de finalización de vigencia",
        field: "campaign_valid_until_date",
    },
    {
        text: "Hora de finalización de vigencia",
        field: "campaign_valid_until_time",
    },
    {
        text: "Activación · fecha operativa",
        field: "activated_date",
    },
    {
        text: "Activación · hora",
        field: "activated_time",
    },
    {
        text: "Desactivación · fecha operativa",
        field: "deactivated_date",
    },
    {
        text: "Desactivación · hora",
        field: "deactivated_time",
    },
    {
        text: "Finalización · fecha operativa",
        field: "completed_date",
    },
    {
        text: "Finalización · hora",
        field: "completed_time",
    },
    {
        text: "Vencimiento · fecha operativa",
        field: "expired_date",
    },
    {
        text: "Vencimiento · hora",
        field: "expired_time",
    },
    {
        text: "Cancelación · fecha operativa",
        field: "cancelled_date",
    },
    {
        text: "Cancelación · hora",
        field: "cancelled_time",
    },
    {
        text: "Motivo de cancelación",
        field: "cancellation_reason",
    },
    {
        text: "Fecha operativa de creación",
        field: "created_date",
    },
    {
        text: "Hora de creación",
        field: "created_time",
    },
    {
        text: "Fecha real de actualización",
        field: "updated_date",
    },
    {
        text: "Hora de actualización",
        field: "updated_time",
    },
    {
        text: "Modalidad de entrega",
        field: "delivery_mode",
    },
    {
        text: "Activación automática",
        field: "auto_activate",
    },
    {
        text: "Eliminar ganancias cuando venza la promoción",
        field: "forfeit_winnings_on_expiration",
    },
];
const headerContainer = document.querySelector(
    ".ventas__promotions-headers-container",
);
headers.push("Acción");
headers.forEach((item) => {
    const header = new Headers(item);
    header.render(headerContainer);
});
const getHistoryPromotionsByClient = async (clientId) => {
    try {
        const response = await fetch(
            `${API_URL}/promotions/clients/${clientId}`,
            {
                method: "GET",
            },
        );
        const data = await response.json();
        if (!response.ok) {
            ventasAlertModal.open(
                data.message ?? "No se pudieron obtener las promociones",
            );
            return;
        }
        renderHistoryPromotions(data.data.history);
    } catch (error) {
        console.error(error);
    }
};
const promotionsAvailableContainer = document.querySelector(
    ".ventas__promotions-container",
);
const promotionHistoryChangesModal = new ChangesModal({
    idInput: "promotionHistoryChangesInputModal",
    IdButton: "promotionHistoryChangesButtonModal",
    inputPlaceholder: "RAZON DE LA CANCELACION",
    inputContainerClassName: "transacciones__input-container_changes-modal",
    inputClassName: "transacciones__changes-modal-input",
    inputType: "text",
});
const renderHistoryPromotions = (data) => {
    promotionsAvailableContainer.innerHTML = "";
    data.forEach((promotion) => {
        const promotionRow = document.createElement("div");
        promotionRow.classList.add("promotion__history-row");
        promotionRow.innerHTML = `

         <p class="data__row">${escapeReportText(formatReportValue("promotion_name", promotion.promotion_name ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("promotion_description", promotion.promotion_description ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("id", promotion.id ?? ""))}</p>
                  <p class="data__row">${escapeReportText(formatReportValue("status", promotion.status ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("client_id", promotion.client_id ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("promotion_id", promotion.promotion_id ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("granted_amount", promotion.granted_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("remaining_amount", promotion.remaining_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("wagered_amount", promotion.wagered_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("withdrawable_amount", promotion.withdrawable_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("gross_winnings_amount", promotion.gross_winnings_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("locked_winnings_amount", promotion.locked_winnings_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("released_winnings_amount", promotion.released_winnings_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("forfeited_winnings_amount", promotion.forfeited_winnings_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("winnings_status", promotion.winnings_status ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("winnings_released_date", promotion.winnings_released_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("winnings_released_time", promotion.winnings_released_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("expired_remaining_amount", promotion.expired_remaining_amount ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("expired_withdrawable_amount", promotion.expired_withdrawable_amount ?? ""))}</p>
      
            <p class="data__row">${escapeReportText(formatReportValue("assignment_type", promotion.assignment_type ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("assigned_by_user_id", promotion.assigned_by_user_id ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("assigned_date", promotion.assigned_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("assigned_time", promotion.assigned_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("valid_from_date", promotion.valid_from_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("valid_from_time", promotion.valid_from_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("campaign_valid_until_date", promotion.campaign_valid_until_date ?? promotion.valid_until_date))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("campaign_valid_until_time", promotion.campaign_valid_until_time ?? promotion.valid_until_time))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("activated_date", promotion.activated_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("activated_time", promotion.activated_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("deactivated_date", promotion.deactivated_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("deactivated_time", promotion.deactivated_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("completed_date", promotion.completed_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("completed_time", promotion.completed_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("expired_date", promotion.expired_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("expired_time", promotion.expired_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("cancelled_date", promotion.cancelled_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("cancelled_time", promotion.cancelled_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("cancellation_reason", promotion.cancellation_reason ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("created_date", promotion.created_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("created_time", promotion.created_time ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("updated_date", promotion.updated_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("updated_time", promotion.updated_time ?? ""))}</p>
           
            <p class="data__row">${escapeReportText(formatReportValue("delivery_mode", promotion.delivery_mode ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("auto_activate", promotion.auto_activate ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("forfeit_winnings_on_expiration", promotion.forfeit_winnings_on_expiration ?? ""))}</p>
        `;
        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.textContent = "Cancelar asignación";
        cancelButton.disabled = !["available", "active"].includes(
            promotion.status,
        );
        promotionRow.appendChild(cancelButton);
        cancelButton.addEventListener("click", () => {
            promotionId = promotion.id;
            clientId = promotion.client_id;
            promotionHistoryChangesModal.open(`
            Estas seguro que deseas cancelar la promocion ${promotion.promotion_name} 
            La cancelación se aplicará a esta asignación. Las futuras asignaciones dependen de las reglas y de la vigencia de la campaña.
            `);
        });
        // Cancelación y consulta comparten la columna Acción; no se inserta
        // una fila adicional sin encabezados entre las asignaciones.
        const actions = document.createElement("div");
        actions.className = "promotion-history-actions";
        actions.appendChild(cancelButton);
        new PromotionDetails(promotion).render(actions);
        promotionRow.appendChild(actions);
        promotionsAvailableContainer.appendChild(promotionRow);
    });
};
const promotionHistoryChangesButtonModal = document.querySelector(
    "#promotionHistoryChangesButtonModal",
);
const promotionHistoryChangesInputModal = document.querySelector(
    "#promotionHistoryChangesInputModal",
);
const transacionesChangesModalInputValidator = () => {
    const errors = [];
    if (!promotionId) {
        errors.push("Selecciona una promocion");
    }
    if (promotionHistoryChangesInputModal.value.trim() === "") {
        errors.push("La razon no puede ir vacia");
    }
    return errors;
};
const cancelActivatedPromotion = async () => {
    const errors = transacionesChangesModalInputValidator();
    if (errors.length > 0) {
        ventasAlertModal.open(errors[0]);
        return;
    }
    if (promotionHistoryChangesButtonModal.disabled) return;
    promotionHistoryChangesButtonModal.disabled = true;
    try {
        const response = await fetch(
            `${API_URL}/promotions/clients/${clientId}/${promotionId}/cancel`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    clientId: clientId,
                    clientPromotionId: promotionId,
                    reason: promotionHistoryChangesInputModal.value.trim(),
                }),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            ventasAlertModal.open(data.message);
            return;
        }
        promotionHistoryChangesModal.close();
        promotionHistoryChangesInputModal.value = "";
        promotionId = null;
        ventasAlertModal.open("Promoción cancelada correctamente");
        if (clientId) {
            await getHistoryPromotionsByClient(clientId);
        }
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    } finally {
        promotionHistoryChangesButtonModal.disabled = false;
    }
};
promotionHistoryChangesButtonModal.addEventListener("click", async (e) => {
    await cancelActivatedPromotion();
});
clientVentasButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = clientVentasSearchValidator();
    if (errors.length > 0) {
        ventasAlertModal.open(errors[0]);
        return;
    }
    try {
        const cardUid = clientVentasInputValue.value.trim().toUpperCase();
        const response = await fetch(
            `${API_URL}/rfid/${encodeURIComponent(cardUid)}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            ventasAlertModal.open(
                data.message ?? "No se pudo buscar el cliente",
            );
            return;
        }
        clientVentasRender(data.data.client);
        await getHistoryPromotionsByClient(data.data.client.id);
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    }
});
