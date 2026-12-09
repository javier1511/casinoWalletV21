import { confirmOperation } from "./ConfirmationDialog.js";
import { calculateSaleDeposit } from "../backend/src/services/saleDeposit.service.js";
import { hasRole } from "./RoleHome.js";
import PromotionWagerSummary from "./PromotionWagerSummary.js";
import PromotionDetails from "./PromotionDetails.js";
import DetailsModal from "./DetailsModal.js";
import { formatDate } from "./DateFormat.js";
import { initializeSaleLayout, updateCustomerSummary, resetCustomerSummary } from "./SaleLayout.js";
import "./PageSession.js";
import { apiFetch as fetch, hasPermission } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import TextContent from "./Text.js";
import Time from "./Time.js";
import Inputs from "./Inputs.js";
import Modal from "./AlertModal.js";
import Ticket from "./Ticket.js";
import WithdrawalPreview from "./WithdrawalPreview.js";
import BalanceWageringDetails from "./BalanceWageringDetails.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
import Popup from "./Popup.js";
import Calculator from "./Calculator.js";
import { configureMoneyInput, parseMoneyInput, moneyInputAmount, sumMoneyInputs } from "./MoneyInput.js";
import RfidKeyboard from "./RfidKeyboard.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import ChangesModal from "./ChangesModal.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
const auth = new Auth();
const currency = new CurrencyFormatter();
auth.protectPage();
let clientId = null;
let selectedClient = null;
let currentCashierSession = null;
let activeBusinessDay = null;
const role = localStorage.getItem("role");
const username = localStorage.getItem("username");
const userId = localStorage.getItem("userId");
/* =========================================================
   MENU
========================================================= */

const ventasMenuContainer = document.querySelector(".menu-container");
renderMenu(ventasMenuContainer);

/* =========================================================
   HEADER
========================================================= */

const ventasHeaderTextContainer = document.querySelector(
    ".ventas__text-container",
);
const ventasHeaderTitle = new Title({
    text: "Ventas",
    className: "ventas__header-title",
});
ventasHeaderTitle.render(ventasHeaderTextContainer);
const ventasHeaderSubtitle = new TextContent({
    parraf: "Registra una venta al cliente",
    className: "ventas__header-subtitle",
});
ventasHeaderSubtitle.render(ventasHeaderTextContainer);
const ventasHeaderDateContainer = document.querySelector(
    ".ventas__header-date-container",
);
const ventasHeaderTimeContainer = document.querySelector(
    ".ventas__header-time-container",
);
const time = new Time();
time.render(ventasHeaderDateContainer, ventasHeaderTimeContainer);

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
    type: "password",
    placeholder: "Buscar cliente por tarjeta",
    id: "clientVentasInput",
    className: "client__ventas-input",
});
clientVentasInputClass.render(clientVentasInputContainer);
const clientVentasInputValue = document.querySelector("#clientVentasInput");
clientVentasInputValue.setAttribute("autocomplete", "off");
const rfid = new RfidKeyboard({
    input: clientVentasInputValue,
    onRead: ({ cardUid }) => {},
});
const clientVentasButton = document.querySelector(".ventas__client-button");
const ventasAlertModal = new Modal();
const clientVentasSearchValidator = () => {
    const errors = [];
    if (!clientVentasInputValue.value.trim()) {
        errors.push("Acerca la tarjeta del cliente al lector antes de buscar.");
    } else if (rfid.timer && clientVentasInputValue.value === "Cargando...") {
        errors.push("Espera a que termine la lectura de la tarjeta.");
    }
    return errors;
};
// Consultar y sincronizar sólo el cliente seleccionado. El POST de sincronización
// evalúa campañas automáticas; nunca suma saldos directamente en el navegador.
const getAvailablePromotionsByClient = async (clientId) => {
    const customer = selectedClient;
    try {
        const sync = await fetch(
            `${API_URL}/promotions/clients/${clientId}/sync`,
            {
                method: "POST",
            },
        );
        if (!sync.ok) {
            const error = await sync.json();
            console.warn("Promociones automáticas:", error.message);
        }
        const response = await fetch(
            `${API_URL}/promotions/clients/${clientId}`,
        );
        const result = await response.json();
        if (!response.ok) {
            throw new Error(
                result.message ?? "No se pudieron obtener las promociones",
            );
        }
        if (selectedClient !== customer || Number(customer?.id) !== Number(clientId)) {
            return;
        }
        renderAvailablePromotions(result.data);
        const wallet = result.data?.client;
        if (wallet) {
            selectedClient = { ...customer, ...wallet };
            updateCustomerSummary(selectedClient);
        }
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    }
};
const activateAvailablePromotion = async (clientId, promotionId, button) => {
    button.disabled = true;
    try {
        const response = await fetch(
            `${API_URL}/promotions/clients/${clientId}/${promotionId}/activate`,
            {
                method: "POST",
            },
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message ?? "No se pudo activar la promoción");
        }
        await getAvailablePromotionsByClient(clientId);
        ventasAlertModal.open("Promoción activada correctamente");
    } catch (error) {
        ventasAlertModal.open(error.message);
    } finally {
        button.disabled = false;
    }
};
const promotionHistoryModal = new DetailsModal();
const promotionsAvailableContainer = document.querySelector(
    ".ventas__promotions-container",
);
const renderAvailablePromotions = ({
    activePromotion,
    availablePromotions = [],
    history = [],
} = {}) => {
    promotionsAvailableContainer.replaceChildren();
    const title = document.createElement("h3");
    title.textContent = "Promociones del cliente";
    promotionsAvailableContainer.appendChild(title);
    // El historial incluye asignaciones activas y anteriores del cliente consultado.
    // Cada botón conserva su propia identidad, aunque se busque otro cliente después.
    const historyButton = document.createElement("button");
    historyButton.type = "button";
    historyButton.className = "button-secondary";
    historyButton.textContent = `Historial de promociones (${history.length})`;
    historyButton.addEventListener("click", () => {
        const content = document.createElement("section");
        content.className = "promotion-cashier-history";
        if (history.length === 0)
            content.textContent =
                "El cliente no tiene asignaciones registradas.";
        history.forEach((promotion) => {
            const card = document.createElement("article");
            card.className = "promotion-status-card";
            const heading = document.createElement("h3");
            heading.textContent = `${promotion.promotion_name || "Promoción"} · Asignación ${promotion.id}`;
            const status = document.createElement("p");
            status.textContent = `Estado: ${promotion.status}`;
            card.append(heading, status);
            new PromotionWagerSummary(promotion).render(card);
            new PromotionDetails(promotion).render(card);
            content.appendChild(card);
        });
        promotionHistoryModal.open(
            "Historial de promociones del cliente",
            content,
        );
    });
    promotionsAvailableContainer.appendChild(historyButton);
    if (!activePromotion && !availablePromotions.length) {
        const empty = document.createElement("p");
        empty.textContent =
            "No hay promociones activas ni disponibles en este momento.";
        promotionsAvailableContainer.appendChild(empty);
        return;
    }
    const addPromotion = (promotion, active) => {
        const card = document.createElement("article");
        card.className = "promotion__available-row promotion-status-card";
        const name = document.createElement("strong");
        name.textContent =
            promotion.promotion_name ??
            `Promoción ${promotion.promotion_id ?? promotion.id}`;
        const status = document.createElement("p");
        status.textContent = active
            ? "Activa y vigente"
            : "Disponible para activar";
        const expiration = document.createElement("p");
        const campaignEndDate =
            promotion.campaign_valid_until_date ?? promotion.valid_until_date;
        const campaignEndTime =
            promotion.campaign_valid_until_time ?? promotion.valid_until_time;
        expiration.textContent = campaignEndDate
            ? `Vence con la campaña: ${formatDate(campaignEndDate)} ${campaignEndTime ?? "al cerrar el día operativo"}`
            : "Vigencia individual pendiente de activación";
        card.append(name, status, expiration);
        new PromotionWagerSummary(promotion).render(card);
        new PromotionDetails(promotion).render(card);
        if (!active) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "activate__promotion-button";
            button.textContent = "Activar promoción";
            button.addEventListener("click", () => {
                return activateAvailablePromotion(
                    promotion.client_id,
                    promotion.id,
                    button,
                );
            });
            card.appendChild(button);
        }
        promotionsAvailableContainer.appendChild(card);
    };
    if (activePromotion) {
        addPromotion(activePromotion, true);
    }
    availablePromotions.forEach((promotion) => {
        return addPromotion(promotion, false);
    });
};
let clientSearchInFlight = false;
clientVentasButton.addEventListener("click", async (e) => {
    e.preventDefault();
    if (clientSearchInFlight) return;
    const errors = clientVentasSearchValidator();
    if (errors.length > 0) {
        ventasAlertModal.open(errors[0]);
        return;
    }
    clientSearchInFlight = true;
    clientVentasButton.disabled = true;
    clientVentasButton.textContent = "Buscando…";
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
        await getAvailablePromotionsByClient(data.data.client.id);
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    } finally {
        clientSearchInFlight = false;
        clientVentasButton.disabled = false;
        clientVentasButton.textContent = "Buscar";
    }
});

/* =========================================================
   RENDER CLIENTE
========================================================= */

const clientVentasDataContainer = document.querySelector(
    ".ventas__client-fetch-container",
);
const clientVentasRender = (client) => {
    const changedClient = !selectedClient || Number(selectedClient.id) !== Number(client.id);
    if (
        selectedClient &&
        (Number(selectedClient.id) !== Number(client.id) ||
            selectedClient.card_uid !== client.card_uid)
    ) {
        clearCardReplacement();
    }
    updateCustomerSummary(client);
    clientVentasDataContainer.innerHTML = "";
    /* =====================================================
  VENTA: PERFIL DEL CLIENTE Y CARTERAS
  Los saldos aquí son informativos. Un dato de perfil no
  constituye autorización de retiro o movimiento contable.
  ===================================================== */
    const container = document.createElement("article");
    container.className = "sales-customer-card";
    const heading = document.createElement("h3");
    heading.textContent =
        `${client.nombre || ""} ${client.primer_apellido || ""} ${client.segundo_apellido || ""}`.trim();
    const meta = document.createElement("p");
    meta.className = "sales-customer-card__meta";
    meta.textContent = `Cliente #${client.id} · Categoría ${client.category ?? "Sin categoría"}`;
    const wallets = document.createElement("div");
    wallets.className = "sales-wallet-grid";
    for (const [title, field] of [
        ["Balance", "balance"],
        ["Crédito para juego (no retirable)", "deposit_play_only_balance"],
        ["Promoción", "promotion_balance"],
        ["Promoción retirable", "promotion_withdrawable_balance"],
        ["Cortesía", "courtesy_balance"],
    ]) {
        if (field === "deposit_play_only_balance" && !(Number(client[field]) > 0)) continue;
        const card = document.createElement("div");
        card.className = "sales-wallet-card";
        const label = document.createElement("span");
        label.textContent = title;
        const value = document.createElement("strong");
        value.textContent = currency.format(client[field] ?? 0);
        card.append(label, value);
        wallets.append(card);
    }
    const detail = document.createElement("dl");
    detail.className = "sales-customer-card__details";
    for (const [title, field] of [
        ["Celular", client.celular],
        ["Correo", client.email],
        ["CURP", client.curp],
        ["Género", client.genero],
        ["Nacimiento", formatDate(client.nacimiento)],
        ["Registro", formatDate(client.created_date ?? client.registro)],
        ["Hora de registro", client.created_time ?? client.hora],
    ]) {
        const pair = document.createElement("div");
        const term = document.createElement("dt");
        term.textContent = title;
        const value = document.createElement("dd");
        value.textContent = field == null ? "Sin registrar" : String(field);
        pair.append(term, value);
        detail.append(pair);
    }
    container.append(heading, meta, wallets);
    if (client.balance_wagering && (client.balance_wagering.enabled || client.balance_wagering.deposits?.length)) {
        new BalanceWageringDetails(client.balance_wagering).render(container);
    }
    if (Number(client.deposit_play_only_balance) > 0) {
        const gameCreditNotice = document.createElement("p");
        gameCreditNotice.className = "sales-customer-card__meta";
        gameCreditNotice.textContent = "Crédito para juego pendiente de habilitación en máquina.";
        container.append(gameCreditNotice);
    }
    container.append(detail);
    clientVentasDataContainer.append(container);
    selectedClient = client;
    clientId = client.id;
    if (changedClient) withdrawalPreview.kind.value = "full";
    withdrawalPreview.clear();
};

/* =========================================================
   MONTOS
========================================================= */

const amountsTitleContainer = document.querySelector(
    ".ventas__amounts-title-container",
);
const amountsTitle = new Title({
    text: "Montos",
    className: "amounts__title",
});
amountsTitle.render(amountsTitleContainer);
const ventasAmountsInputsFondoContainer = document.querySelector(
    ".ventas__amounts-inputs-fondo-container",
);
const ventasAmountsInputsEfEctivoContainer = document.querySelector(
    ".ventas__amounts-inputs-efectivo-container",
);
const ventasAmountsInputsTarjetaContainer = document.querySelector(
    ".ventas__amounts-inputs-tarjeta-container",
);
const ventasAmountsInputsDolaresContainer = document.querySelector(
    ".ventas__amounts-inputs-dolares-container",
);
const reposicionTarjetaContainer = document.querySelector(
    ".ventas__amounts-inputs-reposicion-container",
);
const ventasAmountsInputsPagoContainer = document.querySelector(
    ".ventas__amounts-inputs-pago-container",
);
const ventasAmountsInputsJackpotContainer = document.querySelector(
    ".ventas__amounts-inputs-jackpot-container",
);

const ventasAmountsInputsPromocionContainer = document.querySelector(
    ".ventas__amounts-inputs-promocion-container",
);
const ventasAmountsInputsCortesiaContainer = document.querySelector(
    ".ventas__amounts-inputs-cortesia-container",
);
const ventasAmountsInputsPagoPromocionRetirableContainer =
    document.querySelector(
        ".ventas__amounts-inputs-pago-promocion-retirable-container",
    );
const ventasAmountsInputsPagoCortesiaContainer = document.querySelector(
    ".ventas__amounts-inputs-pago-cortesia-container",
);

/* =========================================================
   FONDO
========================================================= */

const fondoInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "fondoInput",
    labelTextContent: "Fondo de caja (sin cliente)",
    readOnly: false,
});
fondoInputClass.render(ventasAmountsInputsFondoContainer);
const registerFundButton = document.createElement("button");
registerFundButton.type = "button";
registerFundButton.textContent = "Registrar fondo";
registerFundButton.className = "cashier-fund-button";
ventasAmountsInputsFondoContainer.appendChild(registerFundButton);

/* =========================================================
   EFECTIVO
========================================================= */

const efectivoInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "efectivoInput",
    labelTextContent: "Efectivo",
    readOnly: true,
});
efectivoInputClass.render(ventasAmountsInputsEfEctivoContainer);

/* =========================================================
   TARJETA
========================================================= */

const tarjetaInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "tarjetaInput",
    labelTextContent: "Tarjeta",
    readOnly: true,
});
tarjetaInputClass.render(ventasAmountsInputsTarjetaContainer);

/* =========================================================
   DOLARES
========================================================= */

const dolaresInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "dolaresInput",
    labelTextContent: "Dólares (importe en MXN)",
    readOnly: true,
});
dolaresInputClass.render(ventasAmountsInputsDolaresContainer);

const reposicionTarjetaField = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "reposicionTarjetaInput",
    labelTextContent: "Reposición de tarjeta",
    readOnly: true,
});
reposicionTarjetaField.render(reposicionTarjetaContainer);
const reposicionTarjetaInput = reposicionTarjetaField.input;
const replacementStatus = document.createElement("small");
replacementStatus.id = "reposicionTarjetaStatus";
replacementStatus.setAttribute("role", "status");
reposicionTarjetaContainer.append(replacementStatus);
reposicionTarjetaInput.setAttribute("aria-describedby", replacementStatus.id);
const canReplaceCard = hasPermission("cards_security");
const replacementHint = canReplaceCard
    ? "Captura el importe para abrir el lector de la tarjeta nueva."
    : "Requiere una cuenta de administrador o moderador.";
reposicionTarjetaInput.disabled = !canReplaceCard;
replacementStatus.textContent = replacementHint;

/* =========================================================
   PROMOCION
========================================================= */

const promocionInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "promocionInput",
    labelTextContent: "Promoción",
    readOnly: true,
});
promocionInputClass.render(ventasAmountsInputsPromocionContainer);

/* =========================================================
   CORTESIA
========================================================= */

const cortesiaInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "cortesiaInput",
    labelTextContent: "Cortesía",
    readOnly: true,
});
cortesiaInputClass.render(ventasAmountsInputsCortesiaContainer);

/* =========================================================
   PAGO
========================================================= */

const pagoInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "pagoInput",
    labelTextContent: "Pago balance",
});
pagoInputClass.render(ventasAmountsInputsPagoContainer);

/* =========================================================
   PAGO PROMOCION RETIRABLE
========================================================= */

const pagoPromotionWithdrawableInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "pagoPromotionWithdrawableInput",
    labelTextContent: "Pago promoción retirable",
});
pagoPromotionWithdrawableInputClass.render(
    ventasAmountsInputsPagoPromocionRetirableContainer,
);

/* =========================================================
   PAGO CORTESIA
========================================================= */

const pagoCourtesyInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "pagoCourtesyInput",
    labelTextContent: "Pago cortesía",
});
pagoCourtesyInputClass.render(ventasAmountsInputsPagoCortesiaContainer);

/* =========================================================
   JACKPOT
========================================================= */

const jackpotInputClass = new Inputs({
    type: "text",
    placeholder: "0.00",
    className: "ventas__amounts-inputs",
    id: "jackpotInput",
    labelTextContent: "Jackpot",
    readOnly: true,
});
jackpotInputClass.render(ventasAmountsInputsJackpotContainer);

/* =========================================================
   FECHA Y HORA OPERATIVA
========================================================= */

const ventasOperationalTitleContainer = document.querySelector(
    ".ventas__operational-time-title-container",
);
const ventasOperationalTitle = new Title({
    text: "Fecha y hora de operaciones",
    className: "ventas__operational-title",
});
ventasOperationalTitle.render(ventasOperationalTitleContainer);
const ventasOperationalTimeContainer = document.querySelector(
    ".ventas__operational-fecha-container",
);
const ventasOperationalDateClass = new Inputs({
    type: "text",
    placeholder: "Fecha operativa",
    id: "ventasOperationalDate",
    className: "ventas__operational-fecha",
    labelTextContent: "Día operativo abierto (solo lectura)",
    readOnly: true,
});
ventasOperationalDateClass.render(ventasOperationalTimeContainer);
const ventasOperationalHoraContainer = document.querySelector(
    ".ventas__operational-hora-container",
);
const ventasOperationalHoraClass = new Inputs({
    type: "text",
    placeholder: "Hora operativa",
    id: "ventasOperationalTime",
    className: "ventas__operational-hora",
    labelTextContent: "Hora operativa",
    readOnly: true,
});
ventasOperationalHoraClass.render(ventasOperationalHoraContainer);

/* =========================================================
   USUARIO
========================================================= */

const ventasOperationalUserTitleContainer = document.querySelector(
    ".ventas__operational-user-title-container",
);
const ventasOperationalUserTitle = new Title({
    text: "Información del usuario",
    className: "ventas__operational-user-title",
});
ventasOperationalUserTitle.render(ventasOperationalUserTitleContainer);
const ventasOperationalUserInputContainer = document.querySelector(
    ".ventas__operational-user-data-container",
);
const ventasOperationalUserInputClass = new Inputs({
    type: "text",
    placeholder: "Usuario",
    id: "ventasOperationalUser",
    labelTextContent: "Usuario",
    readOnly: true,
});
ventasOperationalUserInputClass.render(ventasOperationalUserInputContainer);
const ventasOperationalUserIdInputClass = new Inputs({
    type: "text",
    placeholder: "ID de usuario",
    id: "ventasOperationalUserId",
    labelTextContent: "ID de usuario",
    readOnly: true,
});
ventasOperationalUserIdInputClass.render(ventasOperationalUserInputContainer);
const ventasOperationalSessionInputClass = new Inputs({
    type: "text",
    placeholder: "Sesión",
    id: "ventasOperationalCashierSessionId",
    labelTextContent: "Sesión",
    readOnly: true,
});
ventasOperationalSessionInputClass.render(ventasOperationalUserInputContainer);
const ventasOperationalBusinessDayIdInputClass = new Inputs({
    type: "text",
    placeholder: "ID de día operativo",
    id: "ventasOperationalBusinessDayId",
    labelTextContent: "ID de día operativo",
    readOnly: true,
});
ventasOperationalBusinessDayIdInputClass.render(
    ventasOperationalUserInputContainer,
);
const ventasOperationalUserValue = document.querySelector(
    "#ventasOperationalUser",
);
const ventasOperationalUserIdValue = document.querySelector(
    "#ventasOperationalUserId",
);
const ventasOperationalBusinessDayId = document.querySelector(
    "#ventasOperationalBusinessDayId",
);
ventasOperationalUserValue.value = username;
ventasOperationalUserIdValue.value = userId;

/* =========================================================
   CALCULADORA
========================================================= */

const calculatorContainer = document.querySelector(".calculadora-container");
const calculatorDisplay = document.querySelector(".calculadora__display");
const calculatorButtons = document.querySelectorAll(".calculadora__button");
const clearButton = document.querySelector("#clear-btn");
const enterButton = document.querySelector("#enter-btn");
const calculatorPopup = new Popup(
    ".calculadora-container",
    "calculadora-container--active",
);
const calculator = new Calculator(
    calculatorDisplay,
    calculatorButtons,
    clearButton,
    enterButton,
    calculatorPopup,
);

/* =========================================================
   INPUT VALUES
========================================================= */

const fondoInput = document.querySelector("#fondoInput");
const efectivoInput = document.querySelector("#efectivoInput");
const tarjetaInput = document.querySelector("#tarjetaInput");
const dolaresInput = document.querySelector("#dolaresInput");
const promocionInput = document.querySelector("#promocionInput");
const cortesiaInput = document.querySelector("#cortesiaInput");
const pagoInput = document.querySelector("#pagoInput");
const pagoPromotionWithdrawableInput = document.querySelector(
    "#pagoPromotionWithdrawableInput",
);
const pagoCourtesyInput = document.querySelector("#pagoCourtesyInput");
const jackpotInput = document.querySelector("#jackpotInput");
const monetaryInputs = [fondoInput, efectivoInput, tarjetaInput, dolaresInput, reposicionTarjetaInput, promocionInput, cortesiaInput, pagoInput, pagoPromotionWithdrawableInput, pagoCourtesyInput, jackpotInput];
monetaryInputs.forEach(configureMoneyInput);

/* =========================================================
   DESGLOSE FISCAL DEL RETIRO
========================================================= */
let withdrawalPreviewInFlight = false;
const withdrawalPreview = new WithdrawalPreview(async () => {
    const errors = salesValidator();
    if (errors.length) return ventasAlertModal.open(errors[0]);
    if (!hasWithdrawalAmount()) return ventasAlertModal.open("Captura el importe que deseas retirar.");
    try {
        await requestWithdrawalPreview();
    } catch (error) {
        ventasAlertModal.open(error.message);
    }
});
withdrawalPreview.render(document.querySelector("#withdrawal-preview"));

const withdrawalInputs = [pagoInput, pagoPromotionWithdrawableInput, pagoCourtesyInput, jackpotInput];
const hasWithdrawalAmount = () => withdrawalInputs.some(input => moneyInputAmount(input) > 0);
function withdrawalAmounts() {
    const [pago_balance, pago_promotion_withdrawable, pago_courtesy, jackpot] = withdrawalInputs.map(moneyInputAmount);
    return {
        withdrawal_kind: withdrawalPreview.kind.value,
        efectivo: moneyInputAmount(efectivoInput),
        tarjeta: moneyInputAmount(tarjetaInput),
        dolares: moneyInputAmount(dolaresInput),
        cortesia: moneyInputAmount(cortesiaInput),
        pago: sumMoneyInputs(withdrawalInputs.slice(0, 3)),
        pago_balance,
        pago_promotion_withdrawable,
        pago_courtesy,
        jackpot,
    };
}
for (const input of [...withdrawalInputs, efectivoInput, tarjetaInput, dolaresInput, cortesiaInput]) {
    for (const event of ["input", "change"]) input.addEventListener(event, () => withdrawalPreview.clear());
}
async function requestWithdrawalPreview() {
    if (withdrawalPreviewInFlight || saleInFlight) throw new Error("Hay una consulta de retiro en curso.");
    const selectedId = clientId;
    const amounts = withdrawalAmounts();
    const expectedAmounts = JSON.stringify(amounts);
    const submitWasDisabled = ventasAmountsButton.disabled;
    withdrawalPreviewInFlight = true;
    withdrawalPreview.button.disabled = true;
    withdrawalPreview.kind.disabled = true;
    ventasAmountsButton.disabled = true;
    try {
        const response = await fetch(`${API_URL}/sales/withdrawal-preview/${selectedId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: expectedAmounts,
        });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || "No fue posible consultar el retiro.");
        if (Number(clientId) !== Number(selectedId) || JSON.stringify(withdrawalAmounts()) !== expectedAmounts) {
            withdrawalPreview.clear("Los importes o el cliente cambiaron. Calcula el retiro nuevamente.");
            throw new Error("Los importes o el cliente cambiaron durante la consulta.");
        }
        withdrawalPreview.show(data);
        return data;
    } finally {
        withdrawalPreviewInFlight = false;
        withdrawalPreview.button.disabled = false;
        withdrawalPreview.kind.disabled = false;
        ventasAmountsButton.disabled = submitWasDisabled;
    }
}

/* =========================================================
   REPOSICIÓN DE TARJETA
========================================================= */

const replacementModal = new ChangesModal({
    idInput: "reposicionNuevaTarjeta",
    IdButton: "reposicionConfirmarTarjeta",
    inputPlaceholder: "Escanea la tarjeta nueva",
    inputContainerClassName: "sales-replacement-card-input",
    inputClassName: "changes__modal-input",
    inputType: "text",
});
replacementModal.title.textContent = "Reposición de tarjeta";
replacementModal.modal.setAttribute("role", "dialog");
replacementModal.modal.setAttribute("aria-modal", "true");
replacementModal.modal.setAttribute("aria-label", "Reposición de tarjeta");
replacementModal.input.setAttribute("aria-label", "UID de la nueva tarjeta");
replacementModal.input.autocomplete = "off";
replacementModal.input.maxLength = 20;
const replacementError = document.createElement("p");
replacementError.setAttribute("role", "alert");
replacementModal.inputContainer.append(replacementError);

let replacementClient = null;
let replacementCard = null;
const readSaleAmount = moneyInputAmount;
const currentReplacementAmount = () => readSaleAmount(reposicionTarjetaInput);
const amountSummaryTitle = document.querySelector("#sales-amount-summary-title");
const amountSummary = amountSummaryTitle.nextElementSibling;
const amountSummaryPolicyNote = document.createElement("p");
amountSummaryPolicyNote.className = "sales-amount-summary__policy";
amountSummaryPolicyNote.hidden = true;
amountSummaryTitle.after(amountSummaryPolicyNote);

for (const [after, field, label] of [
    ["base", "component", "Componente del 25%"],
    ["reserve", "fiscalWithheld", "Impuestos retenidos en recarga"],
    ["custody", "credited", "Abono a Balance"],
    ["credited", "withdrawable", "Abono retirable"],
    ["withdrawable", "playOnly", "Crédito para juego (no retirable)"],
]) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const value = document.createElement("dd");
    value.dataset.saleAmount = field;
    row.append(term, value);
    amountSummary.querySelector(`[data-sale-amount="${after}"]`).parentElement.after(row);
}
const amountSummaryFiscalLines = document.createElement("ul");
amountSummaryFiscalLines.className = "sales-amount-summary__fiscal-lines";
amountSummaryFiscalLines.hidden = true;
amountSummary.after(amountSummaryFiscalLines);

const amountSummaryCells = document.querySelectorAll("[data-sale-amount]");
const creditedLabel = amountSummary.querySelector('[data-sale-amount="credited"]').previousElementSibling;
const reserveLabel = amountSummary.querySelector('[data-sale-amount="reserve"]').previousElementSibling;
let activeDepositState = null;
let latestDepositPreview = null;
let depositPreviewBlockedMessage = "";
let depositPreviewTimer = null;
let depositPreviewSequence = 0;

function formatRateBpsShort(bps) {
    const pct = Number(bps || 0) / 100;
    return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/0$/, "")}%`;
}

const renderSaleAmounts = (title, deposit = {}, replacement = 0, meta = null) => {
    amountSummaryTitle.textContent = title;
    const hasPlayCredit = deposit?.playOnly > 0;
    const isStructured = Boolean(deposit?.structured);
    const commercial = meta?.commercialPolicy ?? deposit?.commercialPolicy ?? activeDepositState?.commercialPolicy ?? null;
    const fiscalProfile = meta?.fiscalProfile ?? deposit?.fiscalProfile ?? activeDepositState?.fiscalProfile ?? null;
    const fiscalLines = meta?.fiscalLines ?? deposit?.fiscalLines ?? [];
    const hasFiscalDeposit = Boolean(
        (Array.isArray(fiscalLines) && fiscalLines.length > 0) ||
        Number(deposit?.fiscalWithheld) > 0 ||
        Number(deposit?.fiscalAssumed) > 0,
    );

    creditedLabel.textContent = hasPlayCredit ? "Abono total en tarjeta" : "Abono a Balance";
    if (isStructured) {
        const effRate = commercial ? formatRateBpsShort(commercial.effectiveReservePercentBps ?? commercial.effective_reserve_bps ?? 0) : "0%";
        reserveLabel.textContent = `Reserva comercial (${effRate})`;
    } else {
        reserveLabel.textContent = "Reserva";
    }

    const policyNotes = [];
    if (depositPreviewBlockedMessage && !meta?.deposit) {
        policyNotes.push(depositPreviewBlockedMessage);
    } else {
        if (commercial && (commercial.id != null || isStructured)) {
            const effRate = formatRateBpsShort(commercial.effectiveReservePercentBps ?? commercial.effective_reserve_bps ?? 0);
            policyNotes.push(`Política comercial: ${commercial.name} (${effRate})`);
        }
        if (fiscalProfile?.name) {
            policyNotes.push(`Perfil fiscal activo: ${fiscalProfile.name}${fiscalProfile.version ? ` v${fiscalProfile.version}` : ""}`);
        }
    }
    amountSummaryPolicyNote.textContent = policyNotes.join(" · ");
    amountSummaryPolicyNote.hidden = policyNotes.length === 0;

    for (const cell of amountSummaryCells) {
        const field = cell.dataset.saleAmount;
        if (field === "withdrawable" || field === "playOnly") {
            cell.parentElement.hidden = !hasPlayCredit;
        } else if (field === "fiscalWithheld") {
            cell.parentElement.hidden = !hasFiscalDeposit;
        } else if (field === "base" || field === "component" || field === "custody") {
            cell.parentElement.hidden = isStructured;
        }
        const value = field === "replacement"
            ? replacement
            : deposit?.[field];
        cell.textContent = value == null ? "—" : currency.format(value);
    }

    amountSummaryFiscalLines.replaceChildren();
    if (Array.isArray(fiscalLines) && fiscalLines.length > 0) {
        for (const line of fiscalLines) {
            const li = document.createElement("li");
            const rate = line.rateLabel || formatRateBpsShort(line.rateBps);
            li.textContent = line.settlementMode === "assumed_by_operator"
                ? `${line.conceptName} (${rate} · asumido por el operador): cliente $0.00 / operador ${currency.format(line.assumedByOperator)}`
                : `${line.conceptName} (${rate} · retenido en recarga): ${currency.format(line.withheld)}`;
            amountSummaryFiscalLines.append(li);
        }
        amountSummaryFiscalLines.hidden = false;
    } else {
        amountSummaryFiscalLines.hidden = true;
    }
};

async function requestAuthorizedDepositPreview({ silent = false } = {}) {
    const seq = ++depositPreviewSequence;
    const payload = {
        efectivo: readSaleAmount(efectivoInput),
        tarjeta: readSaleAmount(tarjetaInput),
        dolares: readSaleAmount(dolaresInput),
        ...(activeBusinessDay?.business_date ? { business_date: activeBusinessDay.business_date } : {}),
    };
    const response = await fetch(`${API_URL}/sales/deposit-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
        if (response.status === 409 && data.code === "OPERATION_CONFIGURATION_REQUIRED") {
            depositPreviewBlockedMessage = data.message || "Completa la configuración de Wagering de Balance antes de calcular depósitos.";
            activeDepositState = null;
            latestDepositPreview = null;
            const gross = Math.round((payload.efectivo + payload.tarjeta + payload.dolares) * 100) / 100;
            renderSaleAmounts(
                "Vista previa del depósito y reposición",
                { gross, reserve: null, fiscalWithheld: null, credited: null, structured: true },
                currentReplacementAmount(),
                null,
            );
        }
        if (!silent) throw new Error(data.message || "No fue posible calcular el desglose del depósito.");
        return null;
    }
    if (seq !== depositPreviewSequence) return data;
    depositPreviewBlockedMessage = "";
    latestDepositPreview = data;
    activeDepositState = {
        commercialPolicy: data.commercialPolicy,
        fiscalProfile: data.fiscalProfile,
    };
    renderSaleAmounts(
        "Vista previa del depósito y reposición",
        data.deposit,
        currentReplacementAmount(),
        data,
    );
    return data;
}

const previewSaleAmounts = () => {
    let deposit;
    try {
        const cash = readSaleAmount(efectivoInput);
        const card = readSaleAmount(tarjetaInput);
        const dollars = readSaleAmount(dolaresInput);
        const gross = Math.round((cash + card + dollars) * 100) / 100;
        deposit = {
            gross,
            reserve: null,
            fiscalWithheld: null,
            credited: null,
            structured: true,
        };
    } catch (error) {
        if (error.message !== "SALE_DEPOSIT_OUT_OF_RANGE") {
            throw error;
        }
    }
    latestDepositPreview = null;
    renderSaleAmounts(
        "Vista previa del depósito y reposición",
        deposit,
        currentReplacementAmount(),
        activeDepositState,
    );
    clearTimeout(depositPreviewTimer);
    depositPreviewTimer = setTimeout(() => {
        requestAuthorizedDepositPreview({ silent: true }).catch(() => {});
    }, 120);
};
document.addEventListener("operation-configuration-changed", () => {
    requestAuthorizedDepositPreview({ silent: true }).catch(() => {});
});
for (const input of [efectivoInput, tarjetaInput, dolaresInput, reposicionTarjetaInput]) {
    input.addEventListener("input", previewSaleAmounts);
    input.addEventListener("change", previewSaleAmounts);
}
previewSaleAmounts();

function clearCardReplacement() {
    replacementCard = null;
    replacementClient = null;
    reposicionTarjetaInput.value = "";
    replacementStatus.textContent = replacementHint;
    replacementModal.close();
    previewSaleAmounts();
}

const openCardReplacement = () => {
    if (replacementModal.modal.classList.contains("changesModal--active")) {
        return;
    }
    const raw = reposicionTarjetaInput.value.trim();
    if (!parseMoneyInput(raw)) {
        clearCardReplacement();
        ventasAlertModal.open("Ingresa un importe de reposición válido.");
        return;
    }
    const amount = currentReplacementAmount();
    if (!amount) {
        clearCardReplacement();
        return;
    }
    if (!selectedClient?.card_uid) {
        clearCardReplacement();
        ventasAlertModal.open("Busca al cliente antes de registrar la reposición.");
        return;
    }
    if (!canReplaceCard || sessionStorage.getItem("pendingSale")) {
        clearCardReplacement();
        ventasAlertModal.open(
            canReplaceCard
                ? "Primero resuelve la venta pendiente."
                : replacementHint,
        );
        return;
    }
    const customer = selectedClient;
    const name = [
        customer.nombre,
        customer.primer_apellido,
        customer.segundo_apellido,
    ].filter(Boolean).join(" ");
    replacementClient = { id: customer.id, oldUid: customer.card_uid };
    replacementModal.input.type = "password";
    replacementModal.input.setAttribute("autocomplete", "off");
    replacementModal.input.value = replacementCard?.newUid ?? "";
    replacementCard = null;
    replacementStatus.textContent = replacementHint;
    replacementError.textContent = "";
    replacementModal.open(
        `${name}. Tarjeta actual terminada en ${customer.card_uid.slice(-4)}. Ingreso de caja ${currency.format(amount)}.`,
    );
    replacementModal.input.focus();
};

reposicionTarjetaInput.addEventListener("change", openCardReplacement);
reposicionTarjetaInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !reposicionTarjetaInput.readOnly) {
        event.preventDefault();
        openCardReplacement();
    }
});
replacementModal.closeButton.addEventListener("click", () => {
    clearCardReplacement();
    reposicionTarjetaInput.focus();
});
replacementModal.button.addEventListener("click", () => {
    if (!replacementClient) {
        return;
    }
    let newUid = replacementModal.input.value.trim().toUpperCase();
    try {
        if (/^\d{10}$/.test(newUid)) {
            newUid = RfidKeyboard.fromKeyboard(newUid);
        }
        if (!/^(?:[A-F0-9]{8}|[A-F0-9]{14}|[A-F0-9]{20})$/.test(newUid)) {
            throw new Error("INVALID_UID");
        }
    } catch {
        replacementError.textContent = "Vuelve a escanear o ingresa un UID válido de 8, 14 o 20 caracteres.";
        replacementModal.input.focus();
        return;
    }
    if (newUid === replacementClient.oldUid.toUpperCase()) {
        replacementError.textContent = "Usa una tarjeta distinta a la actual.";
        replacementModal.input.focus();
        return;
    }
    replacementCard = {
        ...replacementClient,
        newUid,
        amount: currentReplacementAmount(),
    };
    replacementStatus.textContent = `Tarjeta terminada en ${newUid.slice(-4)}. El reemplazo se aplica al vender.`;
    replacementModal.close();
    ventasAmountsButton.focus();
});
replacementModal.modal.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        event.preventDefault();
        clearCardReplacement();
        reposicionTarjetaInput.focus();
    } else if (event.key === "Enter" && event.target === replacementModal.input) {
        event.preventDefault();
        replacementModal.button.click();
    } else if (event.key === "Tab") {
        const first = replacementModal.input;
        const last = replacementModal.closeButton;
        if (event.shiftKey && event.target === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && event.target === last) {
            event.preventDefault();
            first.focus();
        }
    }
});

/* =========================================================
   VALIDAR VENTA
========================================================= */

const salesValidator = () => {
    const errors = [];
    for (const input of monetaryInputs) {
        const parsed = parseMoneyInput(input.value);
        if (!parsed) {
            errors.push(
                "Los importes deben ser positivos y tener hasta dos decimales, sin separadores de miles ni importes fuera de rango.",
            );
        } else {
            input.value = parsed.normalized;
        }
    }
    try { sumMoneyInputs(withdrawalInputs.slice(0,3)); } catch (error) { errors.push(error.message); }
    if (errors.length) {
        return errors;
    }
    if (!clientId || !selectedClient) {
        errors.push("Primero debes buscar y seleccionar un cliente");
    }
    const fondo = moneyInputAmount(fondoInput);
    if (fondo > 0) {
        errors.push("El fondo de caja se registra con el botón Registrar fondo, sin seleccionar cliente.");
    }
    const efectivo = moneyInputAmount(efectivoInput);
    const tarjeta = moneyInputAmount(tarjetaInput);
    const dolares = moneyInputAmount(dolaresInput);
    const reposicionTarjeta = currentReplacementAmount();
    const promocion = moneyInputAmount(promocionInput);
    const cortesia = moneyInputAmount(cortesiaInput);
    const pago = moneyInputAmount(pagoInput);
    const pagoPromotionWithdrawable =
        moneyInputAmount(pagoPromotionWithdrawableInput);
    const pagoCourtesy = moneyInputAmount(pagoCourtesyInput);
    const jackpot = moneyInputAmount(jackpotInput);
    if (
        fondo < 0 ||
        efectivo < 0 ||
        tarjeta < 0 ||
        dolares < 0 ||
        promocion < 0 ||
        cortesia < 0 ||
        pago < 0 ||
        pagoPromotionWithdrawable < 0 ||
        pagoCourtesy < 0 ||
        jackpot < 0
    ) {
        errors.push("Los montos no pueden ser negativos");
    }
    if (
        fondo === 0 &&
        efectivo === 0 &&
        tarjeta === 0 &&
        dolares === 0 &&
        reposicionTarjeta === 0 &&
        promocion === 0 &&
        cortesia === 0 &&
        pago === 0 &&
        pagoPromotionWithdrawable === 0 &&
        pagoCourtesy === 0 &&
        jackpot === 0
    ) {
        errors.push("Debes ingresar al menos un monto");
    }
    if (
        reposicionTarjeta > 0 &&
        (!canReplaceCard ||
            replacementCard?.id !== selectedClient?.id ||
            replacementCard?.oldUid !== selectedClient?.card_uid ||
            replacementCard?.amount !== reposicionTarjeta)
    ) {
        errors.push("Confirma la nueva tarjeta en el popup de reposición.");
    }
    if (selectedClient && pago > Number(selectedClient.balance ?? 0)) {
        errors.push("El pago de balance supera el saldo disponible");
    }
    if (
        selectedClient &&
        pagoPromotionWithdrawable >
            Number(selectedClient.promotion_withdrawable_balance ?? 0)
    ) {
        errors.push(
            "El pago de promoción retirable supera el saldo disponible",
        );
    }
    if (
        selectedClient &&
        pagoCourtesy > Number(selectedClient.courtesy_balance ?? 0)
    ) {
        errors.push("El pago de cortesía supera el saldo disponible");
    }
    if (fechaOperativaInputValue.value === "") {
        errors.push("La fecha operativa no puede ir vacia");
    }
    if (tiempoOperativoInputValue.value === "") {
        errors.push("La hora operativa no puede ir vacia");
    }
    if (ventasOperationalUserValue.value === "") {
        errors.push("El usuario no puede ir vacio");
    }
    if (ventasOperationalUserIdValue.value === "") {
        errors.push("El id del usuario no puede ir vacio");
    }
    if (ventasOperationalCashierSessionIdValue.value === "") {
        errors.push("La sesion no puede ir vacia");
    }
    if (ventasOperationalBusinessDayId.value === "") {
        errors.push("El id del dia operativo no puede ir vacio");
    }
    if (!activeBusinessDay) {
        errors.push("No hay un día operativo abierto");
    }
    if (!currentCashierSession) {
        errors.push("No tienes una sesión de caja abierta");
    }
    if (currentCashierSession?.status !== "open") {
        errors.push("La sesión de caja no está abierta");
    }
    if (
        activeBusinessDay &&
        currentCashierSession &&
        currentCashierSession.business_day_id !== activeBusinessDay.id
    ) {
        errors.push("La sesión no pertenece al día operativo actual");
    }
    return errors;
};

/* =========================================================
   CASHIER SESSION
========================================================= */

const ventasOperationalCashierSessionIdValue = document.querySelector(
    "#ventasOperationalCashierSessionId",
);
const getCashierSession = async () => {
    try {
        const response = await fetch(`${API_URL}/cashier/currentSession`, {
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            ventasAlertModal.open(data.message);
            return;
        }
        currentCashierSession = data;
        ventasOperationalCashierSessionIdValue.value = data.id;
        ventasOperationalBusinessDayId.value = data.business_day_id;
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    }
};

/* =========================================================
   BOTON VENTA
========================================================= */

const ventasAmountsButton = document.querySelector(".ventas__amount-button");
ventasAmountsButton.disabled = true;

/* =========================================================
   FECHA OPERATIVA
========================================================= */

const { today, currentTime } = time.getDateTime();
const fechaOperativaInputValue = document.querySelector(
    "#ventasOperationalDate",
);
const tiempoOperativoInputValue = document.querySelector(
    "#ventasOperationalTime",
);
tiempoOperativoInputValue.value = currentTime;

/* =========================================================
   FETCH FECHA OPERATIVA
========================================================= */

const fetchFechaOperativa = async () => {
    try {
        const response = await fetch(`${API_URL}/days/operationDate`, {
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            ventasAlertModal.open(data.message);
            return;
        }
        activeBusinessDay = data;
        fechaOperativaInputValue.value = data.business_date;
    } catch (error) {
        console.error(error);
        ventasAlertModal.open(error.message);
    }
};

/* =========================================================
   INICIALIZAR
========================================================= */

const initializeSalesPage = async () => {
    await Promise.all([getCashierSession(), fetchFechaOperativa()]);
    if (currentCashierSession && activeBusinessDay) {
        ventasAmountsButton.disabled = false;
    }
    await requestAuthorizedDepositPreview({ silent: true }).catch(() => {});
};
initializeSalesPage();

/* =========================================================
   ENVIAR VENTA
========================================================= */

let saleInFlight = false;
function newRequestKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (value) => {
        return value.toString(16).padStart(2, "0");
    }).join("");
}
let fundInFlight = false;
registerFundButton.addEventListener("click", async () => {
    if (fundInFlight || saleInFlight) return;
    let pendingFund;
    try {
        pendingFund = JSON.parse(sessionStorage.getItem("pendingCashierFund") || "null");
    } catch {
        ventasAlertModal.open("Hay una solicitud de fondo pendiente que requiere revisión.");
        return;
    }
    if (pendingFund && pendingFund.userId !== Number(userId)) {
        ventasAlertModal.open("El fondo pendiente pertenece a otro usuario. Inicia su sesión para verificarlo.");
        return;
    }
    if (!pendingFund) {
        const parsed = parseMoneyInput(fondoInput.value);
        const amountCents = parsed?.cents ?? 0;
        if (!parsed || amountCents <= 0) {
            ventasAlertModal.open("Ingresa un importe de fondo de caja mayor a cero.");
            return;
        }
        if (currentCashierSession?.status !== "open" || !activeBusinessDay || currentCashierSession.business_day_id !== activeBusinessDay.id) {
            ventasAlertModal.open("Abre tu sesión de caja y el día operativo antes de registrar un fondo.");
            return;
        }
        fondoInput.value = parsed.normalized;
        if (!(await confirmOperation(`Registrar ${currency.format(amountCents / 100)} de fondo de caja. No se acredita el saldo de ningún cliente.`))) return;
        pendingFund = { userId: Number(userId), payload: { cashierSessionId: currentCashierSession.id, amountCents, requestKey: newRequestKey() } };
        sessionStorage.setItem("pendingCashierFund", JSON.stringify(pendingFund));
    }
    fundInFlight = true;
    registerFundButton.disabled = true;
    try {
        const response = await fetch(`${API_URL}/cashier/funds`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(pendingFund.payload),
        });
        const data = await response.json();
        if (!response.ok || data.ok !== true) {
            if (response.status === 400 || response.status === 403 || response.status === 409 || response.status === 404) {
                sessionStorage.removeItem("pendingCashierFund");
            }
            throw new Error(data.message || "No fue posible confirmar el fondo.");
        }
        sessionStorage.removeItem("pendingCashierFund");
        fondoInput.value = "";
        ventasAlertModal.open(`Fondo de caja #${data.data.id} registrado: ${currency.format(data.data.amount_cents / 100)}.`);
    } catch (error) {
        ventasAlertModal.open(`${error.message}${sessionStorage.getItem("pendingCashierFund") ? " Vuelve a pulsar Registrar fondo para consultar la misma solicitud." : ""}`);
    } finally {
        fundInFlight = false;
        registerFundButton.disabled = false;
    }
});
const pendingNotice = document.createElement("p");
pendingNotice.className = "pending-sale-notice";
ventasAmountsButton.parentElement.append(pendingNotice);
if (sessionStorage.getItem("pendingSale")) {
    pendingNotice.textContent =
        "Existe una venta con respuesta pendiente. El próximo envío consultará o retomará esa misma solicitud, sin crear otra.";
}
ventasAmountsButton.addEventListener("click", async (e) => {
    e.preventDefault();
    if (
        saleInFlight ||
        withdrawalPreviewInFlight ||
        replacementModal.modal.classList.contains("changesModal--active")
    ) {
        return;
    }
    let pending;
    try {
        pending = JSON.parse(sessionStorage.getItem("pendingSale") || "null");
    } catch {
        ventasAlertModal.open(
            "El registro local de la venta pendiente es ilegible. Consulta Transacciones (o solicita a Superadministración revisar Comprobantes) antes de continuar; no se enviará otra venta.",
        );
        return;
    }
    if (!pending) {
        const errors = salesValidator();
        if (errors.length) {
            ventasAlertModal.open(errors[0]);
            return;
        }
        const hasDeposit = [efectivoInput, tarjetaInput, dolaresInput].some(
            (input) => moneyInputAmount(input) > 0,
        );
        const replacementAmount = currentReplacementAmount();
        const hasWithdrawal = hasWithdrawalAmount();
        let depositPreview = null;
        if (hasDeposit) {
            try {
                depositPreview = await requestAuthorizedDepositPreview();
            } catch (error) {
                ventasAlertModal.open(error.message);
                return;
            }
        }
        let fiscalPreview = null;
        if (hasWithdrawal) {
            try {
                fiscalPreview = await requestWithdrawalPreview();
                if (!fiscalPreview.eligible || !fiscalPreview.fingerprint) {
                    ventasAlertModal.open(withdrawalPreview.message(fiscalPreview));
                    return;
                }
            } catch (error) {
                ventasAlertModal.open(error.message);
                return;
            }
        }
        const depositDetails = depositPreview?.deposit?.structured
            ? ` Recibido: ${currency.format(depositPreview.deposit.gross)}. Reserva comercial: ${currency.format(depositPreview.deposit.reserve)}.${depositPreview.deposit.fiscalWithheld > 0 ? ` Impuestos retenidos: ${currency.format(depositPreview.deposit.fiscalWithheld)}.` : ""} Saldo acreditado a Balance: ${currency.format(depositPreview.deposit.credited)}.`
            : "";
        const confirmation = hasDeposit
            ? `¿Confirmas el depósito?${depositDetails}`
            : "¿Confirmas registrar esta venta y emitir su comprobante digital?";
        const replacementConfirmation = replacementAmount
            ? ` Se cobrará ${currency.format(replacementAmount)} por la reposición de la tarjeta.`
            : "";
        const fiscalConfirmation = fiscalPreview
            ? ` ${withdrawalPreview.kind.value === "prize_only" ? "Retiro de premio." : "Retiro total."} Devolución: ${currency.format(fiscalPreview.withdrawal.refund)}. Premio: ${currency.format(fiscalPreview.withdrawal.prize)}. Retención federal: ${currency.format(fiscalPreview.withdrawal.federal)}. Retención estatal: ${currency.format(fiscalPreview.withdrawal.state)}. Total a entregar: ${currency.format(fiscalPreview.withdrawal.net)}. Saldo que permanece: ${currency.format(fiscalPreview.withdrawal.balanceAfter)}.`
            : "";
        if (!await confirmOperation(confirmation + replacementConfirmation + fiscalConfirmation)) {
            return;
        }
        const { today, currentTime } = time.getDateTime();
        pending = {
            key: newRequestKey(),
            userId: Number(userId),
            payload: {
                client_id: clientId,
                business_day_id: ventasOperationalBusinessDayId.value,
                cashier_session_id:
                    ventasOperationalCashierSessionIdValue.value,
                user_id: userId,
                nombre: selectedClient.nombre,
                primer_apellido: selectedClient.primer_apellido,
                segundo_apellido: selectedClient.segundo_apellido,
                client_gender: selectedClient.genero,
                client_register_date: selectedClient.registro,
                client_birth_date: selectedClient.nacimiento,
                card_uid: selectedClient.card_uid,
                business_date: fechaOperativaInputValue.value,
                fecha_real: today,
                hora_real: currentTime,
                hora_transaccion: currentTime,
                fondo: moneyInputAmount(fondoInput),
                efectivo: moneyInputAmount(efectivoInput),
                tarjeta: moneyInputAmount(tarjetaInput),
                dolares: moneyInputAmount(dolaresInput),
                ...(depositPreview?.fingerprint && { deposit_expected: depositPreview.fingerprint }),
                ...(replacementAmount > 0 && {
                    reposicion_tarjeta: replacementAmount,
                    replacement_card_uid: replacementCard.newUid,
                }),
                promocion: moneyInputAmount(promocionInput),
                cortesia: moneyInputAmount(cortesiaInput),
                pago: sumMoneyInputs(withdrawalInputs.slice(0,3)),
                pago_balance: moneyInputAmount(pagoInput),
                pago_promotion_withdrawable:
                    moneyInputAmount(pagoPromotionWithdrawableInput),
                pago_courtesy: moneyInputAmount(pagoCourtesyInput),
                jackpot: moneyInputAmount(jackpotInput),
                ...(fiscalPreview && { withdrawal_expected: fiscalPreview.fingerprint, withdrawal_kind: withdrawalPreview.kind.value }),
                usuario: ventasOperationalUserValue.value,
            },
        };
    }
    if (pending.userId !== Number(userId)) {
        ventasAlertModal.open(
            "La solicitud pendiente pertenece a otro usuario",
        );
        return;
    }
    saleInFlight = true;
    ventasAmountsButton.disabled = true;
    try {
        const isReplacement = Number(pending.payload.reposicion_tarjeta) > 0;
        if (isReplacement && !(await authorizeAdministrator())) {
            return;
        }
        sessionStorage.setItem("pendingSale", JSON.stringify(pending));
        const salePath = isReplacement ? "sales/card-replacement" : "sales";
        const response = await fetch(`${API_URL}/${salePath}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": pending.key,
            },
            body: JSON.stringify(pending.payload),
        });
        const contentType = response.headers.get("content-type") || "";
        const replacementRouteUnavailable = isReplacement && (
            (response.status === 404 && !contentType.includes("application/json")) ||
            contentType.includes("text/html")
        );
        const data = replacementRouteUnavailable ? null : await response.json();
        if (isReplacement && (!data || (response.status === 404 && data.saleCommitted !== false))) {
            throw new Error("El servidor debe actualizarse para registrar la reposición. La solicitud se conserva.");
        }
        if (!response.ok) {
            // Los errores de validación no generaron una venta. Un 5xx o un conflicto
            // desconocido conserva la clave hasta revisar el comprobante.
            if (
                [400, 403].includes(response.status) ||
                (!isReplacement && response.status === 404) ||
                data.saleCommitted === false
            ) {
                sessionStorage.removeItem("pendingSale");
            }
            if (data?.code === "DEPOSIT_PREVIEW_CHANGED") {
                requestAuthorizedDepositPreview({ silent: true }).catch(() => {});
            }
            throw new Error(data.message || "No se pudo registrar la venta");
        }
        sessionStorage.removeItem("pendingSale");
        const confirmationDetails = [`Venta ${data.id} registrada.`];
        if (data.receipt?.withdrawal) {
            confirmationDetails.push(`Total a entregar: ${currency.format(data.receipt.withdrawal.net)}.`);
            if (data.receipt.withdrawal.unclassified > 0) confirmationDetails.push("Retiro pendiente de clasificación fiscal.");
        }
        const deposit = data.receipt?.deposit;
        if (deposit) {
            const credited = deposit.credited ?? deposit.custody;
            if (deposit.playOnly > 0) {
                confirmationDetails.push(
                    `Abono total en tarjeta: ${currency.format(credited)}.`,
                    `Retirable: ${currency.format(credited - deposit.playOnly)}.`,
                    `Crédito para juego (no retirable): ${currency.format(deposit.playOnly)}.`,
                    "Crédito para juego pendiente de habilitación en máquina.",
                );
            } else {
                confirmationDetails.push(`Abono a Balance: ${currency.format(credited)}.`);
            }
            if (deposit.structured) {
                confirmationDetails.push(`Reserva comercial: ${currency.format(deposit.reserve)}.`);
                if (Number(deposit.fiscalWithheld) > 0) {
                    confirmationDetails.push(`Impuestos retenidos: ${currency.format(deposit.fiscalWithheld)}.`);
                }
            } else {
                confirmationDetails.push(`Reserva: ${currency.format(deposit.reserve)}.`);
            }
        }
        if (isReplacement) {
            confirmationDetails.push(
                `Reposición de tarjeta: ${currency.format(pending.payload.reposicion_tarjeta)}.`,
            );
        }
        confirmationDetails.push("Disponible en Comprobantes.");
        pendingNotice.textContent = confirmationDetails.join(" ");
        // Limpiar el RFID y deseleccionar el cliente tras cada venta o pago para evitar operaciones cruzadas.
        rfid.clear({ focus: false });
        selectedClient = null;
        clientId = null;
        clientVentasDataContainer.replaceChildren();
        promotionsAvailableContainer.replaceChildren();
        resetCustomerSummary();
        for (const input of [
            fondoInput,
            efectivoInput,
            tarjetaInput,
            dolaresInput,
            promocionInput,
            cortesiaInput,
            pagoInput,
            pagoPromotionWithdrawableInput,
            pagoCourtesyInput,
            jackpotInput,
        ]) {
            input.value = "0.00";
        }
        clearCardReplacement();
        if (data.receipt?.withdrawal) withdrawalPreview.show({ eligible: true, withdrawal: data.receipt.withdrawal }, true);
        else withdrawalPreview.clear();
        if (data.receipt) {
            renderSaleAmounts(
                `Importes registrados en la venta ${data.id}`,
                deposit && {
                    ...deposit,
                    component: (Math.round(deposit.gross * 100) - Math.round(deposit.base * 100)) / 100,
                    credited: deposit.credited ?? deposit.custody,
                    withdrawable: (deposit.credited ?? deposit.custody) - (deposit.playOnly ?? 0),
                },
                data.receipt.amounts?.reposicion_tarjeta ?? 0,
                deposit && {
                    commercialPolicy: deposit.commercialPolicy,
                    fiscalProfile: deposit.fiscalProfile,
                    fiscalLines: data.receipt.fiscal?.deposit?.lines || [],
                },
            );
            new Ticket(data.receipt).show();
        } else {
            ventasAlertModal.open(
                "Venta registrada. Consulta su comprobante en el historial; no vuelvas a registrarla.",
            );
        }
        time.update();
    } catch (error) {
        pendingNotice.textContent = sessionStorage.getItem("pendingSale")
            ? "Respuesta pendiente. Pulsa Vender para retomar la misma solicitud o consulta Comprobantes. No crees otra venta."
            : "Corrige los datos antes de volver a enviar.";
        ventasAlertModal.open(error.message);
    } finally {
        saleInFlight = false;
        ventasAmountsButton.disabled = false;
    }
});
initializeSaleLayout();
