import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ChangesModal from "./ChangesModal.js";
import ExportExcel from "./ExportExcel.js";
import { API_URL } from "./config.js";
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const userId = localStorage.getItem("userId");
const username = localStorage.getItem("username");
const cajerosSesionDataContainer = document.querySelector(
    ".sesion-data-container",
);
const cajerosSesionDataClass = new TextContent({
    parraf: "",
    id: "sesionData",
});
cajerosSesionDataClass.render(cajerosSesionDataContainer);
const cajerosSesionDataTextContent = document.querySelector("#sesionData");
cajerosSesionDataTextContent.textContent = username;
const cashiersReportTextContainer = document.querySelector(".text-container");
const cashiersReportTitleClass = new Title({
    text: "Transacciones por fecha",
    className: "report__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);
const cashierReportSubtitleClass = new TextContent({
    parraf: "Consulta las ventas realizadas en un dia especifico",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const startAndEndDatesContainer = document.querySelector(
    ".transaccionesCanceladas__startAndEndDates-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    id: "startDate",
    className: "dias__header-fechaInicio",
    labelTextContent: "Fecha",
});
fechaInicioClass.render(startAndEndDatesContainer);
const cashierReportExcelButtonContainer = document.querySelector(
    ".export__button-container",
);
const exportExcel = new ExportExcel({
    id: "exportExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "datos.xlsx",
});
exportExcel.render(cashierReportExcelButtonContainer);
const exportButton = document.querySelector("#exportExcel");
exportButton.addEventListener("click", () => {
    exportExcel.export(
        ".transaccionesCanceladas__headers-container",
        ".transaccionesCanceladas__data-container",
    );
});
const transaccionesHeaderContainer = document.querySelector(
    ".transaccionesCanceladas__headers-container",
);
const headers = [
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "Hora real de registro",
        field: "hora_real",
    },
    {
        text: "ID de día operativo",
        field: "business_day_id",
    },
    {
        text: "Motivo de cancelación",
        field: "cancellation_reason",
    },
    {
        text: "Cancelador por",
        field: "cancelled_by",
    },
    {
        text: "Cancelado por id",
        field: "cancelled_by_user_id",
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
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "ID de sesión de caja",
        field: "cashier_session_id",
    },
    {
        text: "Fecha de nacimiento",
        field: "client_birth_date",
    },
    {
        text: "Genero",
        field: "client_gender",
    },
    {
        text: "ID de cliente",
        field: "client_id",
    },
    {
        text: "Registro",
        field: "client_register_date",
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
        text: "Reposición de tarjeta",
        field: "reposicion_tarjeta",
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
        text: "Estado",
        field: "status",
    },
    {
        text: "ID de usuario",
        field: "user_id",
    },
    {
        text: "Usuario",
        field: "usuario",
    },
];
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(transaccionesHeaderContainer);
});
const transaccionesCanceladasDataContainer = document.querySelector(
    ".transaccionesCanceladas__data-container",
);
const startDate = document.querySelector("#startDate");
const searchTransaccionesValidator = () => {
    const errors = [];
    if (startDate.value === "") {
        errors.push("La fecha no puede ir vacia");
    }
    return errors;
};
const transaccionesCanceladasAlertModal = new Modal();
const transaccionesSeachButton = document.querySelector(
    ".transaccionesCanceladas__search-button",
);
transaccionesSeachButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = searchTransaccionesValidator();
    if (errors.length > 0) {
        transaccionesCanceladasAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/sales/audit?business_date=${startDate.value}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            transaccionesCanceladasAlertModal.open(data.message);
            return;
        }
        renderTransaccionesData(data.data.sales);
    } catch (error) {
        console.error(error);
        transaccionesCanceladasAlertModal.open(error.message);
    }
});
const transaccionesChangesModal = new ChangesModal({
    idInput: "transaccionesChangesInputModal",
    IdButton: "transaccionesChangesButtonModal",
    inputPlaceholder: "RAZON DE LA CANCELACION",
    inputContainerClassName: "transacciones__input-container_changes-modal",
    inputClassName: "transacciones__changes-modal-input",
    inputType: "text",
});

/*const headers = [
    "Dia operativo",
    "Hora de venta",
    "Dia operativo id",
    "Razon de cancelacion",
    "Cancelador por",
    "Cancelado por id",
    "Fecha de cancelacion",
    "Hora de cancelacion",
    "Rfid",
    "Sesion del cajero id",
    "Fecha de nacimiento",
    "Genero",
    "Cliente id",
    "Registro",
    "Efectivo",
    "Tarjeta",
    "Dolares",
    "Pago total",
    "Pago balance",
    "Pago promoción retirable",
    "Pago cortesía",
    "Jackpot",
    "Nombre",
    "Primer apellido",
    "Segundo apellido",
    "Estatus",
    "Usuario id",
    "Usuario"
];*/

const renderTransaccionesData = (data) => {
    transaccionesCanceladasDataContainer.innerHTML = "";
    transaccionesCanceladasDataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const transaccionesCanceladasDataRowContainer =
            document.createElement("div");
        transaccionesCanceladasDataRowContainer.classList.add(
            "transaccionesCanceladas__data-row-container",
        );
        transaccionesCanceladasDataRowContainer.innerHTML = `
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("business_date", item.business_date ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("hora_real", item.hora_real ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("business_day_id", item.business_day_id ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cancellation_reason", item.cancellation_reason ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cancelled_by", item.cancelled_by ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cancelled_by_user_id", item.cancelled_by_user_id ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cancelled_date", item.cancelled_date ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cancelled_time", item.cancelled_time ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("card_uid", item.card_uid ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("cashier_session_id", item.cashier_session_id ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_birth_date", item.client_birth_date ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_gender", item.client_gender ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_id", item.client_id ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_register_date", item.client_register_date ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("efectivo", item.efectivo ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("tarjeta", item.tarjeta ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("dolares", item.dolares ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("reposicion_tarjeta", item.reposicion_tarjeta ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago", item.pago ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_balance", item.pago_balance ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_promotion_withdrawable", item.pago_promotion_withdrawable ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_courtesy", item.pago_courtesy ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("jackpot", item.jackpot ?? 0))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("nombre", item.nombre ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("primer_apellido", item.primer_apellido ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("segundo_apellido", item.segundo_apellido ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("status", item.status ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("user_id", item.user_id ?? ""))}</p>
            <p class="transacciones__data-row">${escapeReportText(formatReportValue("usuario", item.usuario ?? ""))}</p>
        `;
        transaccionesCanceladasDataContainer.appendChild(
            transaccionesCanceladasDataRowContainer,
        );
    });
};
