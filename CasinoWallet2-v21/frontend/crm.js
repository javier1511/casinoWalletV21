import ExportExcel from "./ExportExcel.js";
import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import menuItems from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
import ChangesModal from "./ChangesModal.js";
import { confirmOperation } from "./ConfirmationDialog.js";
import CrmSegmentSelection from "./CrmSegmentSelection.js";
let crmIds = [];
const crmCategoryChangesModal = new ChangesModal({
    idInput: "categoryModalInput",
    IdButton: "categoryModalButton",
    inputType: "text",
    inputPlaceholder: "Categoría",
});
const cashiersReportTextContainer = document.querySelector(
    ".report__text-container",
);
const cashiersReportTitleClass = new Title({
    text: "CRM",
    className: "cashiersReport__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);

/* =========================================================
   AUTH
========================================================= */

const auth = new Auth();
auth.protectPage();
/* =========================================================
   MENU
========================================================= */

const menuContainer = document.querySelector(".menu-container");
menuItems(menuContainer);

/* =========================================================
   MODAL
========================================================= */

const crmAlertModal = new Modal();

/* =========================================================
   INPUTS CONTAINER
========================================================= */

const crmInputsContainer = document.querySelector(
    ".crm__main-search-inputs-container",
);

/* =========================================================
   FECHAS
========================================================= */

const startDateInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha de inicio",
    id: "startDate",
    className: "crm__input",
    labelTextContent: "Fecha de inicio",
});
startDateInputClass.render(crmInputsContainer);
const startDate = document.querySelector("#startDate");
const endDateInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha final",
    id: "endDate",
    className: "crm__input",
    labelTextContent: "Fecha final",
});
endDateInputClass.render(crmInputsContainer);
const endDate = document.querySelector("#endDate");
const lastSaleStartDateInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha de ultima compra inicio",
    id: "lastSaleStartDate",
    className: "crm__input",
    labelTextContent: "Fecha de ultima compra inicio",
});
lastSaleStartDateInputClass.render(crmInputsContainer);
const lastSaleStartDate = document.querySelector("#lastSaleStartDate");
const lastSaleEndDateInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha de ultima compra final",
    id: "lastSaleEndDate",
    className: "crm__input",
    labelTextContent: "Fecha de ultima compra final",
});
lastSaleEndDateInputClass.render(crmInputsContainer);
const lastSaleEndDate = document.querySelector("#lastSaleEndDate");

/* =========================================================
   CLIENTE
========================================================= */

const nombreInputClass = new Inputs({
    type: "text",
    placeholder: "Nombre",
    className: "crm__input",
    id: "nombre",
    labelTextContent: "Nombre",
});
nombreInputClass.render(crmInputsContainer);
const nombre = document.querySelector("#nombre");
const primerApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Primer apellido",
    className: "crm__input",
    id: "primer_apellido",
    labelTextContent: "Primer apellido",
});
primerApellidoInputClass.render(crmInputsContainer);
const primer_apellido = document.querySelector("#primer_apellido");
const segundoApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Segundo apellido",
    className: "crm__input",
    id: "segundo_apellido",
    labelTextContent: "Segundo apellido",
});
segundoApellidoInputClass.render(crmInputsContainer);
const segundo_apellido = document.querySelector("#segundo_apellido");
const nacimientoInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha de nacimiento",
    className: "crm__input",
    id: "nacimiento",
    labelTextContent: "Fecha de nacimiento",
});
nacimientoInputClass.render(crmInputsContainer);
const nacimiento = document.querySelector("#nacimiento");
const celularInputClass = new Inputs({
    type: "text",
    placeholder: "Celular",
    className: "crm__input",
    id: "celular",
    labelTextContent: "Celular",
});
celularInputClass.render(crmInputsContainer);
const celular = document.querySelector("#celular");
const registroInputClass = new Inputs({
    type: "date",
    placeholder: "Fecha de registro",
    className: "crm__input",
    id: "registro",
    labelTextContent: "Fecha de registro",
});
registroInputClass.render(crmInputsContainer);
const registro = document.querySelector("#registro");
const generoInputClass = new Inputs({
    type: "text",
    placeholder: "Género",
    className: "crm__input",
    id: "genero",
    labelTextContent: "Género",
});
generoInputClass.render(crmInputsContainer);
const genero = document.querySelector("#genero");
const categoryInputClass = new Inputs({
    type: "text",
    placeholder: "Categoría",
    className: "crm__input",
    id: "category",
    labelTextContent: "Categoría",
});
categoryInputClass.render(crmInputsContainer);
const category = document.querySelector("#category");

/* =========================================================
   VENTAS
========================================================= */

const efectivoInputClass = new Inputs({
    type: "number",
    placeholder: "Efectivo",
    className: "crm__input",
    id: "efectivo",
    labelTextContent: "Compras en efectivo",
});
efectivoInputClass.render(crmInputsContainer);
const efectivo = document.querySelector("#efectivo");
const tarjetaInputClass = new Inputs({
    type: "number",
    placeholder: "Tarjeta",
    className: "crm__input",
    id: "tarjeta",
    labelTextContent: "Compras con tarjeta",
});
tarjetaInputClass.render(crmInputsContainer);
const tarjeta = document.querySelector("#tarjeta");
const dolaresInputClass = new Inputs({
    type: "number",
    placeholder: "Dólares",
    className: "crm__input",
    id: "dolares",
    labelTextContent: "Compras en dólares",
});
dolaresInputClass.render(crmInputsContainer);
const dolares = document.querySelector("#dolares");
const cortesiaInputClass = new Inputs({
    type: "number",
    placeholder: "Cortesía",
    className: "crm__input",
    id: "cortesia",
    labelTextContent: "Cortesía otorgada",
});
cortesiaInputClass.render(crmInputsContainer);
const cortesia = document.querySelector("#cortesia");
const totalVentasInputClass = new Inputs({
    type: "number",
    placeholder: "Total ventas",
    className: "crm__input",
    id: "totalVentas",
    labelTextContent: "Total ventas",
});
totalVentasInputClass.render(crmInputsContainer);
const totalVentas = document.querySelector("#totalVentas");
const pagoInputClass = new Inputs({
    type: "number",
    placeholder: "Pago",
    className: "crm__input",
    id: "pago",
    labelTextContent: "Total pagado",
});
pagoInputClass.render(crmInputsContainer);
const pago = document.querySelector("#pago");
const pagoBalanceInputClass = new Inputs({
    type: "number",
    placeholder: "Pago balance",
    className: "crm__input",
    id: "pago_balance",
    labelTextContent: "Pago balance",
});
pagoBalanceInputClass.render(crmInputsContainer);
const pago_balance = document.querySelector("#pago_balance");
const pagoPromotionWithdrawableInputClass = new Inputs({
    type: "number",
    placeholder: "Pago promoción retirable",
    className: "crm__input",
    id: "pago_promotion_withdrawable",
    labelTextContent: "Pago promoción retirable",
});
pagoPromotionWithdrawableInputClass.render(crmInputsContainer);
const pago_promotion_withdrawable = document.querySelector(
    "#pago_promotion_withdrawable",
);
const pagoCourtesyInputClass = new Inputs({
    type: "number",
    placeholder: "Pago cortesía",
    className: "crm__input",
    id: "pago_courtesy",
    labelTextContent: "Pago con cortesía",
});
pagoCourtesyInputClass.render(crmInputsContainer);
const pago_courtesy = document.querySelector("#pago_courtesy");
const jackpotInputClass = new Inputs({
    type: "number",
    placeholder: "Jackpot",
    className: "crm__input",
    id: "jackpot",
    labelTextContent: "Jackpot",
});
jackpotInputClass.render(crmInputsContainer);
const jackpot = document.querySelector("#jackpot");

/* =========================================================
   BALANCE
========================================================= */

const balanceCoinInAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Apuestas con saldo",
    className: "crm__input",
    id: "balance_coin_in_amount",
    labelTextContent: "Apuestas con saldo",
});
balanceCoinInAmountInputClass.render(crmInputsContainer);
const balance_coin_in_amount = document.querySelector(
    "#balance_coin_in_amount",
);
const balanceMachineWinInputClass = new Inputs({
    type: "number",
    placeholder: "Ganancia máquina con saldo",
    className: "crm__input",
    id: "balance_machine_win",
    labelTextContent: "Ganancia máquina con saldo",
});
balanceMachineWinInputClass.render(crmInputsContainer);
const balance_machine_win = document.querySelector("#balance_machine_win");

/* =========================================================
   PROMOCION
========================================================= */

const promotionCoinInAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Apuestas con promoción",
    className: "crm__input",
    id: "promotion_coin_in_amount",
    labelTextContent: "Apuestas con promoción",
});
promotionCoinInAmountInputClass.render(crmInputsContainer);
const promotion_coin_in_amount = document.querySelector(
    "#promotion_coin_in_amount",
);
const promotionMachineWinInputClass = new Inputs({
    type: "number",
    placeholder: "Ganancia máquina con promoción",
    className: "crm__input",
    id: "promotion_machine_win",
    labelTextContent: "Ganancia máquina con promoción",
});
promotionMachineWinInputClass.render(crmInputsContainer);
const promotion_machine_win = document.querySelector("#promotion_machine_win");

/* =========================================================
   PROMOCION RETIRABLE
========================================================= */

const promotionWithdrawableCoinInAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Apuestas con promoción retirable",
    className: "crm__input",
    id: "promotion_withdrawable_coin_in_amount",
    labelTextContent: "Apuestas con promoción retirable",
});
promotionWithdrawableCoinInAmountInputClass.render(crmInputsContainer);
const promotion_withdrawable_coin_in_amount = document.querySelector(
    "#promotion_withdrawable_coin_in_amount",
);
const promotionWithdrawableMachineWinInputClass = new Inputs({
    type: "number",
    placeholder: "Ganancia máquina promoción retirable",
    className: "crm__input",
    id: "promotion_withdrawable_machine_win",
    labelTextContent: "Ganancia máquina promoción retirable",
});
promotionWithdrawableMachineWinInputClass.render(crmInputsContainer);
const promotion_withdrawable_machine_win = document.querySelector(
    "#promotion_withdrawable_machine_win",
);

/* =========================================================
   CORTESIA
========================================================= */

const courtesyCoinInAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Apuestas con cortesía",
    className: "crm__input",
    id: "courtesy_coin_in_amount",
    labelTextContent: "Apuestas con cortesía",
});
courtesyCoinInAmountInputClass.render(crmInputsContainer);
const courtesy_coin_in_amount = document.querySelector(
    "#courtesy_coin_in_amount",
);
const courtesyMachineWinInputClass = new Inputs({
    type: "number",
    placeholder: "Ganancia máquina con cortesía",
    className: "crm__input",
    id: "courtesy_machine_win",
    labelTextContent: "Ganancia máquina con cortesía",
});
courtesyMachineWinInputClass.render(crmInputsContainer);
const courtesy_machine_win = document.querySelector("#courtesy_machine_win");

/* =========================================================
   TOTALES MAQUINAS
========================================================= */

const coinInAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Total apostado",
    className: "crm__input",
    id: "coin_in_amount",
    labelTextContent: "Total apostado",
});
coinInAmountInputClass.render(crmInputsContainer);
const coin_in_amount = document.querySelector("#coin_in_amount");
const coinOutAmountInputClass = new Inputs({
    type: "number",
    placeholder: "Total pagado por máquina",
    className: "crm__input",
    id: "coin_out_amount",
    labelTextContent: "Total pagado por máquina",
});
coinOutAmountInputClass.render(crmInputsContainer);
const coin_out_amount = document.querySelector("#coin_out_amount");

/* Agrupa los controles existentes por finalidad sin cambiar sus IDs ni el
   contrato de búsqueda. Los filtros avanzados se abren sólo cuando se usan. */
const crmFilterGroups = [
    { title: "Datos del cliente", open: true, fields: [nombre, primer_apellido, segundo_apellido, celular, nacimiento, registro, genero, category] },
    { title: "Fechas operativas", open: true, fields: [startDate, endDate, lastSaleStartDate, lastSaleEndDate] },
    { title: "Ventas y pagos", fields: [efectivo, tarjeta, dolares, cortesia, totalVentas, pago, pago_balance, pago_promotion_withdrawable, pago_courtesy, jackpot] },
    { title: "Juego en máquinas", fields: [balance_coin_in_amount, balance_machine_win, promotion_coin_in_amount, promotion_machine_win, promotion_withdrawable_coin_in_amount, promotion_withdrawable_machine_win, courtesy_coin_in_amount, courtesy_machine_win, coin_in_amount, coin_out_amount] },
];
crmInputsContainer.classList.add("crm__filter-groups");
for (const { title, open, fields } of crmFilterGroups) {
    const details = document.createElement("details");
    details.open = Boolean(open);
    const summary = document.createElement("summary");
    summary.textContent = title;
    const controls = document.createElement("div");
    controls.className = "crm__filter-grid";
    for (const input of fields) {
        const label = crmInputsContainer.querySelector(`label[for="${input.id}"]`);
        const picker = input.nextElementSibling?.classList.contains("date-input-picker") ? input.nextElementSibling : null;
        const field = document.createElement("div");
        field.className = "crm__filter-field";
        if (label) field.append(label);
        field.append(input);
        if (picker) field.append(picker);
        controls.append(field);
    }
    details.append(summary, controls);
    crmInputsContainer.append(details);
}
const filterActions = document.querySelector(".crm__main-search-button-container");
const clearFilters = document.createElement("button");
clearFilters.type = "button";
clearFilters.textContent = "Limpiar filtros";
clearFilters.addEventListener("click", () => {
    for (const { fields } of crmFilterGroups) for (const input of fields) input.value = "";
});
filterActions.append(clearFilters);

const selection = new CrmSegmentSelection();
const segmentContainer = document.createElement("div");
document.querySelector(".crm__main-search-container").after(segmentContainer);
selection.render(segmentContainer);
const editId = Number(new URLSearchParams(location.search).get("segmentId"));
if (Number.isSafeInteger(editId) && editId > 0) selection.load(editId);

/* =========================================================
   VALIDACION CRM
========================================================= */

const crmSearchValidator = () => {
    const errors = [];
    if (Boolean(startDate.value) !== Boolean(endDate.value)) {
        errors.push("Ingresa ambas fechas de registro o deja ambas vacías");
    }
    if (startDate.value && endDate.value && startDate.value > endDate.value) {
        errors.push("La fecha de inicio no puede ser mayor a la fecha final");
    }
    if (lastSaleStartDate.value && !lastSaleEndDate.value) {
        errors.push("Ingresa la fecha final de última compra");
    }
    if (!lastSaleStartDate.value && lastSaleEndDate.value) {
        errors.push("Ingresa la fecha inicial de última compra");
    }
    if (
        lastSaleStartDate.value &&
        lastSaleEndDate.value &&
        lastSaleStartDate.value > lastSaleEndDate.value
    ) {
        errors.push(
            "La fecha inicial de última compra no puede ser mayor a la fecha final",
        );
    }
    if (efectivo.value && Number(efectivo.value) < 0) {
        errors.push("El efectivo no puede ser negativo");
    }
    if (tarjeta.value && Number(tarjeta.value) < 0) {
        errors.push("La tarjeta no puede ser negativa");
    }
    if (dolares.value && Number(dolares.value) < 0) {
        errors.push("Los dólares no pueden ser negativos");
    }
    if (cortesia.value && Number(cortesia.value) < 0) {
        errors.push("La cortesía no puede ser negativa");
    }
    if (pago.value && Number(pago.value) < 0) {
        errors.push("El pago no puede ser negativo");
    }
    if (
        pago_promotion_withdrawable.value &&
        Number(pago_promotion_withdrawable.value) < 0
    ) {
        errors.push("El pago de promoción retirable no puede ser negativo");
    }
    if (pago_courtesy.value && Number(pago_courtesy.value) < 0) {
        errors.push("El pago de cortesía no puede ser negativo");
    }
    if (jackpot.value && Number(jackpot.value) < 0) {
        errors.push("El jackpot no puede ser negativo");
    }
    if (
        balance_coin_in_amount.value &&
        Number(balance_coin_in_amount.value) < 0
    ) {
        errors.push("Las apuestas con saldo no pueden ser negativas");
    }
    if (
        promotion_coin_in_amount.value &&
        Number(promotion_coin_in_amount.value) < 0
    ) {
        errors.push("Las apuestas con promoción no pueden ser negativas");
    }
    if (
        promotion_withdrawable_coin_in_amount.value &&
        Number(promotion_withdrawable_coin_in_amount.value) < 0
    ) {
        errors.push(
            "Las apuestas con promoción retirable no pueden ser negativas",
        );
    }
    if (
        courtesy_coin_in_amount.value &&
        Number(courtesy_coin_in_amount.value) < 0
    ) {
        errors.push("Las apuestas con cortesía no pueden ser negativas");
    }
    if (coin_in_amount.value && Number(coin_in_amount.value) < 0) {
        errors.push("El total apostado no puede ser negativo");
    }
    if (coin_out_amount.value && Number(coin_out_amount.value) < 0) {
        errors.push("El total pagado por máquina no puede ser negativo");
    }
    return errors;
};

/* =========================================================
   HEADERS TABLA
========================================================= */

const crmHeadersContainer = document.querySelector(
    ".crm__table-headers-container",
);
const headers = [
    {
        text: "ID",
        field: "id",
    },
    {
        text: "Nombre",
        field: "nombre",
    },
    {
        text: "Primer apellido",
        field: "primer_apellido",
    },
    {
        text: "Segundo apellido",
        field: "segundo_apellido",
    },
    {
        text: "Fecha de nacimiento",
        field: "nacimiento",
    },
    {
        text: "Celular",
        field: "celular",
    },
    {
        text: "Fecha operativa de registro",
        field: "registro",
    },
    {
        text: "Género",
        field: "genero",
    },
    {
        text: "Categoría",
        field: "category",
    },
    {
        text: "Saldo promocional retirable",
        field: "promotion_withdrawable_balance",
    },
    {
        text: "Saldo de cortesía",
        field: "courtesy_balance",
    },
    {
        text: "Ventas en efectivo",
        field: "efectivo",
    },
    {
        text: "Ventas con tarjeta",
        field: "tarjeta",
    },
    {
        text: "Ventas en dólares",
        field: "dolares",
    },
    {
        text: "Cortesía otorgada",
        field: "cortesia",
    },
    {
        text: "Total de ventas",
        field: "totalVentas",
    },
    {
        text: "Pagos totales",
        field: "pago",
    },
    {
        text: "Pago de balance",
        field: "pago_balance",
    },
    {
        text: "Pago de promoción retirable",
        field: "pago_promotion_withdrawable",
    },
    {
        text: "Pago de cortesía",
        field: "pago_courtesy",
    },
    {
        text: "Jackpot pagado",
        field: "jackpot",
    },
    {
        text: "Última compra · fecha operativa",
        field: "ultima_compra",
    },
    {
        text: "Resultado de depósitos y pagos (sin reposición)",
        field: "netwin",
    },
    {
        text: "Apuestas con balance",
        field: "balance_coin_in_amount",
    },
    {
        text: "Principal consumido de balance",
        field: "balance_machine_win",
    },
    {
        text: "Apuestas con promoción",
        field: "promotion_coin_in_amount",
    },
    {
        text: "Principal consumido de promoción",
        field: "promotion_machine_win",
    },
    {
        text: "Apuestas con promoción retirable",
        field: "promotion_withdrawable_coin_in_amount",
    },
    {
        text: "Principal consumido de promoción retirable",
        field: "promotion_withdrawable_machine_win",
    },
    {
        text: "Apuestas con cortesía",
        field: "courtesy_coin_in_amount",
    },
    {
        text: "Principal consumido de cortesía",
        field: "courtesy_machine_win",
    },
    {
        text: "Total apostado · Coin in",
        field: "coin_in_amount",
    },
    {
        text: "Premios del juego · Coin out",
        field: "coin_out_amount",
    },
];
headers.push(
    {
        text: "Apuestas con ganancias bloqueadas",
        field: "promotion_locked_coin_in_amount",
    },
    {
        text: "Principal bloqueado consumido",
        field: "promotion_locked_machine_win",
    },
    {
        text: "Premios de ganancias bloqueadas",
        field: "promotion_locked_winnings",
    },
);
headers.forEach((item) => {
    const header = new Headers(item);
    header.render(crmHeadersContainer);
});

/* =========================================================
   RENDER DATA
========================================================= */

const crmDataContainer = document.querySelector(".crm__table-data-container");
const renderCrmData = (data) => {
    crmDataContainer.innerHTML = "";
    selection.beginResults(data);
    data.forEach((item) => {
        const crmRowContainer = document.createElement("div");
        crmRowContainer.classList.add("crm__row-container");
        crmRowContainer.innerHTML = `
                <p class="data__row">${escapeReportText(formatReportValue("id", item.id ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("nombre", item.nombre ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("primer_apellido", item.primer_apellido ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("segundo_apellido", item.segundo_apellido ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("nacimiento", item.nacimiento ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("celular", item.celular ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("registro", item.registro ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("genero", item.genero ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("category", item.category ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("promotion_withdrawable_balance", item.promotion_withdrawable_balance ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("courtesy_balance", item.courtesy_balance ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("efectivo", item.efectivo ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("tarjeta", item.tarjeta ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("dolares", item.dolares ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("cortesia", item.cortesia ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("totalVentas", item.totalVentas ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("pago", item.pago ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("pago_balance", item.pago_balance ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("pago_promotion_withdrawable", item.pago_promotion_withdrawable ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("pago_courtesy", item.pago_courtesy ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("jackpot", item.jackpot ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("ultima_compra", item.ultima_compra ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("netwin", item.netwin ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("balance_coin_in_amount", item.balance_coin_in_amount ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("balance_machine_win", item.balance_machine_win ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("promotion_coin_in_amount", item.promotion_coin_in_amount ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("promotion_machine_win", item.promotion_machine_win ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("promotion_withdrawable_coin_in_amount", item.promotion_withdrawable_coin_in_amount ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("promotion_withdrawable_machine_win", item.promotion_withdrawable_machine_win ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("courtesy_coin_in_amount", item.courtesy_coin_in_amount ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("courtesy_machine_win", item.courtesy_machine_win ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("coin_in_amount", item.coin_in_amount ?? ""))}</p>
                <p class="data__row">${escapeReportText(formatReportValue("coin_out_amount", item.coin_out_amount ?? ""))}</p>
            `;
        for (const field of [
            "promotion_locked_coin_in_amount",
            "promotion_locked_machine_win",
            "promotion_locked_winnings",
        ]) {
            const cell = document.createElement("p");
            cell.className = "data__row";
            cell.textContent = formatReportValue(field, item[field]);
            crmRowContainer.appendChild(cell);
        }
        selection.renderClientControl(crmRowContainer.firstElementChild, item, crmRowContainer);
        crmDataContainer.appendChild(crmRowContainer);
    });
    if (!data.length) {
        const empty = document.createElement("p");
        empty.className = "ops-empty";
        empty.textContent = "No se encontraron clientes con los filtros seleccionados.";
        crmDataContainer.append(empty);
    }
};

/* =========================================================
   BOTON BUSCAR
========================================================= */

const searchCrmButton = document.querySelector("#searchClient");
searchCrmButton.addEventListener("click", async (e) => {
    e.preventDefault();
    if (searchCrmButton.disabled) return;
    const errors = crmSearchValidator();
    if (errors.length > 0) {
        crmAlertModal.open(errors[0]);
        return;
    }
    const params = new URLSearchParams();
    if (startDate.value && endDate.value) {
        params.append("startDate", startDate.value);
        params.append("endDate", endDate.value);
    }
    if (lastSaleStartDate.value && lastSaleEndDate.value) {
        params.append("lastSaleStartDate", lastSaleStartDate.value);
        params.append("lastSaleEndDate", lastSaleEndDate.value);
    }
    if (nombre.value) {
        params.append("nombre", nombre.value);
    }
    if (primer_apellido.value) {
        params.append("primer_apellido", primer_apellido.value);
    }
    if (segundo_apellido.value) {
        params.append("segundo_apellido", segundo_apellido.value);
    }
    if (nacimiento.value) {
        params.append("nacimiento", nacimiento.value);
    }
    if (celular.value) {
        params.append("celular", celular.value);
    }
    if (registro.value) {
        params.append("registro", registro.value);
    }
    if (genero.value) {
        params.append("genero", genero.value);
    }
    if (category.value) {
        params.append("category", category.value);
    }
    if (efectivo.value) {
        params.append("efectivo", efectivo.value);
    }
    if (tarjeta.value) {
        params.append("tarjeta", tarjeta.value);
    }
    if (dolares.value) {
        params.append("dolares", dolares.value);
    }
    if (cortesia.value) {
        params.append("cortesia", cortesia.value);
    }
    if (totalVentas.value) {
        params.append("totalVentas", totalVentas.value);
    }
    if (pago.value) {
        params.append("pago", pago.value);
    }
    if (pago_balance.value) {
        params.append("pago_balance", pago_balance.value);
    }
    if (pago_promotion_withdrawable.value) {
        params.append(
            "pago_promotion_withdrawable",
            pago_promotion_withdrawable.value,
        );
    }
    if (pago_courtesy.value) {
        params.append("pago_courtesy", pago_courtesy.value);
    }
    if (jackpot.value) {
        params.append("jackpot", jackpot.value);
    }
    if (balance_coin_in_amount.value) {
        params.append("balance_coin_in_amount", balance_coin_in_amount.value);
    }
    if (balance_machine_win.value) {
        params.append("balance_machine_win", balance_machine_win.value);
    }
    if (promotion_coin_in_amount.value) {
        params.append(
            "promotion_coin_in_amount",
            promotion_coin_in_amount.value,
        );
    }
    if (promotion_machine_win.value) {
        params.append("promotion_machine_win", promotion_machine_win.value);
    }
    if (promotion_withdrawable_coin_in_amount.value) {
        params.append(
            "promotion_withdrawable_coin_in_amount",
            promotion_withdrawable_coin_in_amount.value,
        );
    }
    if (promotion_withdrawable_machine_win.value) {
        params.append(
            "promotion_withdrawable_machine_win",
            promotion_withdrawable_machine_win.value,
        );
    }
    if (courtesy_coin_in_amount.value) {
        params.append("courtesy_coin_in_amount", courtesy_coin_in_amount.value);
    }
    if (courtesy_machine_win.value) {
        params.append("courtesy_machine_win", courtesy_machine_win.value);
    }
    if (coin_in_amount.value) {
        params.append("coin_in_amount", coin_in_amount.value);
    }
    if (coin_out_amount.value) {
        params.append("coin_out_amount", coin_out_amount.value);
    }
    searchCrmButton.disabled = true;
    try {
        const response = await fetch(`${API_URL}/crm?${params.toString()}`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            crmAlertModal.open(data.message);
            return;
        }
        renderCrmData(data.clients);
        crmIds = data.clients.map((item) => {
            return item.id;
        });
    } catch (error) {
        console.error(error);
        crmAlertModal.open(error.message);
    } finally {
        searchCrmButton.disabled = false;
    }
});

/* =========================================================
   CAMBIAR CATEGORIA
========================================================= */

const triggerModalChangeCategoryButton = document.querySelector("#addCategory");
const categoryModalButton = document.querySelector("#categoryModalButton");
const categoryModalInput = document.querySelector("#categoryModalInput");

/* =========================================================
   VALIDAR CLIENTES
========================================================= */

const addCategoryValidator = () => {
    const errors = [];
    if (crmIds.length === 0) {
        errors.push("Debes tener al menos 1 cliente");
    }
    return errors;
};

/* =========================================================
   ABRIR MODAL
========================================================= */

triggerModalChangeCategoryButton.addEventListener("click", () => {
    const errors = addCategoryValidator();
    if (errors.length > 0) {
        crmAlertModal.open(errors[0]);
        return;
    }
    crmCategoryChangesModal.open(
        `Estás a punto de cambiar la categoría a ${crmIds.length} clientes`,
    );
});

/* =========================================================
   VALIDAR CATEGORIA
========================================================= */

const changeCategoryValidatorInput = () => {
    const errors = [];
    if (!categoryModalInput.value) {
        errors.push("Debes ingresar una categoría");
    }
    const categoryNumber = Number(categoryModalInput.value);
    if (
        categoryModalInput.value &&
        (!Number.isInteger(categoryNumber) ||
            categoryNumber < 1 ||
            categoryNumber > 20)
    ) {
        errors.push("La categoría debe ser del 1 al 20");
    }
    return errors;
};

/* =========================================================
   ACTUALIZAR CATEGORIA
========================================================= */

categoryModalButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = changeCategoryValidatorInput();
    if (errors.length > 0) {
        crmAlertModal.open(errors[0]);
        return;
    }
    if (crmIds.length === 0) {
        crmAlertModal.open("Debes tener al menos 1 cliente");
        return;
    }
    try {
        const categoryText = String(Number(categoryModalInput.value));
        const response = await fetch(`${API_URL}/crm/updateCategory`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                client_ids: crmIds,
                category: categoryText,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            crmAlertModal.open(data.message);
            return;
        }
        crmAlertModal.open(data.message);
        crmCategoryChangesModal.close();
        categoryModalInput.value = "";
        category.value = categoryText;
        const rows = crmDataContainer.querySelectorAll(".crm__row-container");
        rows.forEach((row) => {
            const columns = row.querySelectorAll(".data__row");
            if (columns[8]) {
                columns[8].textContent = categoryText;
            }
        });
    } catch (error) {
        console.error(error);
        crmAlertModal.open(error.message);
    }
});

const crmSmsChangesModal = new ChangesModal({
    idInput: "crmSmsModalInput",
    IdButton: "crmSmsModalButton",
    inputType: "text",
    inputPlaceholder: "Mensaje SMS (3 a 160 caracteres; puedes usar {nombre})",
});
const smsButton = document.querySelector("#addSMS");
const crmSmsModalInput = document.querySelector("#crmSmsModalInput");
const crmSmsModalButton = document.querySelector("#crmSmsModalButton");

if (smsButton && crmSmsModalInput && crmSmsModalButton) {
    crmSmsModalInput.maxLength = 160;
    smsButton.textContent = "Enviar SMS";
    smsButton.addEventListener("click", () => {
        if (crmIds.length === 0) {
            crmAlertModal.open("Busca y filtra al menos 1 cliente antes de enviar SMS.");
            return;
        }
        crmSmsModalInput.value = "";
        crmSmsChangesModal.open(
            `Escribe el mensaje SMS para ${crmIds.length} cliente(s) vía Contacta.mx (3 a 160 caracteres; variable opcional {nombre}).`,
        );
    });

    crmSmsModalButton.addEventListener("click", async (e) => {
        e.preventDefault();
        if (crmSmsModalButton.disabled) return;
        const message = crmSmsModalInput.value.trim();
        if (message.length < 3 || message.length > 160) {
            crmAlertModal.open("El mensaje SMS debe tener entre 3 y 160 caracteres.");
            return;
        }
        if (crmIds.length === 0) {
            crmAlertModal.open("Debes tener al menos 1 cliente.");
            return;
        }
        const confirmed = await confirmOperation(
            `¿Confirmas enviar este SMS vía Contacta.mx a ${crmIds.length} cliente(s)?`,
        );
        if (!confirmed) return;

        crmSmsModalButton.disabled = true;
        try {
            const response = await fetch(`${API_URL}/sms/send`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    client_ids: crmIds,
                    message,
                }),
            });
            const data = await response.json();
            if (!response.ok) {
                crmAlertModal.open(data.message || "No se pudo completar el envío SMS.");
                return;
            }
            crmSmsChangesModal.close();
            crmSmsModalInput.value = "";
            crmAlertModal.open(
                data.message ||
                    `SMS enviados: ${data.sent ?? 0} · Fallidos: ${data.failed ?? 0} · Omitidos: ${data.skipped ?? 0}`,
            );
        } catch (error) {
            console.error(error);
            crmAlertModal.open(error.message || "Error al enviar SMS.");
        } finally {
            crmSmsModalButton.disabled = false;
        }
    });
}
const crmExcel = new ExportExcel({
    id: "crmExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "crm-clientes.xlsx",
});
crmExcel.render(document.querySelector(".crm__main-search-button-container"));
crmExcel.button.addEventListener("click", () => {
    return crmExcel.export(
        ".crm__table-headers-container",
        ".crm__table-data-container",
    );
});
