import { escapeReportText, formatReportValue } from "./ReportFields.js";
import { formatDate } from "./DateFormat.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ExportExcel from "./ExportExcel.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import ReportChart from "./ReportChart.js";
const currency = new CurrencyFormatter();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const userId = localStorage.getItem("userId");
const username = localStorage.getItem("username");
const cajerosSesionDataContainer = document.querySelector(
    ".cajeros__sesion-data-container",
);
const cajerosSesionDataClass = new TextContent({
    parraf: "",
    id: "cajerosSesionData",
});
cajerosSesionDataClass.render(cajerosSesionDataContainer);
const cajerosSesionDataTextContent =
    document.querySelector("#cajerosSesionData");
cajerosSesionDataTextContent.textContent = username;
const cashiersReportTextContainer = document.querySelector(
    ".report__text-container",
);
const cashiersReportTitleClass = new Title({
    text: "Reporte diario por caja",
    className: "cashiersReport__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);
const cashierReportSubtitleClass = new TextContent({
    parraf: "Resumen de ventas y movimientos por cajero en el rango de fechas seleccionado",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const startAndEndDatesContainer = document.querySelector(
    ".cashierReport__startAndEndDates-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    id: "startDate",
    className: "dias__header-fechaInicio",
    labelTextContent: "Fecha inicio",
});
fechaInicioClass.render(startAndEndDatesContainer);
const fechaFinalClass = new Inputs({
    type: "date",
    id: "endDate",
    className: "dias__header-fechaFinal",
    labelTextContent: "Fecha final",
});
fechaFinalClass.render(startAndEndDatesContainer);
// Filtrar por tipo y por empleado, sin alterar el día operativo.
const createReportFilter = (id, label, options) => {
    const wrapper = document.createElement("label");
    wrapper.className = "report-filter";
    wrapper.textContent = label;
    const select = document.createElement("select");
    select.id = id;
    options.forEach(({ value, text }) => {
        return select.add(new Option(text, value));
    });
    wrapper.appendChild(select);
    startAndEndDatesContainer.appendChild(wrapper);
    return select;
};
const cashierTypeFilter = createReportFilter(
    "cashierTypeFilter",
    "Tipo de empleado",
    [
        {
            value: "all",
            text: "Todos",
        },
        {
            value: "caja",
            text: "Cajeros",
        },
        {
            value: "vendedor",
            text: "Vendedores",
        },
        {
            value: "unclassified",
            text: "Sin clasificar",
        },
    ],
);
const cashierUserFilter = createReportFilter("cashierUserFilter", "Empleado", [
    {
        value: "",
        text: "Todos los empleados",
    },
]);
const knownEmployees = new Map();
const updateEmployeeFilter = (rows) => {
    rows.filter((row) => {
        return row.user_id && row.username;
    }).forEach((row) => {
        return knownEmployees.set(String(row.user_id), row.username);
    });
    const previous = cashierUserFilter.value;
    cashierUserFilter.replaceChildren(new Option("Todos los empleados", ""));
    [...knownEmployees.entries()]
        .sort((a, b) => {
            return a[1].localeCompare(b[1], "es");
        })
        .forEach(([id, name]) => {
            return cashierUserFilter.add(new Option(name, id));
        });
    cashierUserFilter.value = previous;
};
const cashierReportHeadersContainer = document.querySelector(
    ".cashierReport__headers-container",
);
const businessDateHeaderClass = new Headers({
    text: "Fecha operativa",
    field: "business_date",
});
businessDateHeaderClass.render(cashierReportHeadersContainer);
const userIdHeaderClass = new Headers({
    text: "ID de usuario",
    field: "user_id",
});
userIdHeaderClass.render(cashierReportHeadersContainer);
const usernameHeaderClass = new Headers({
    text: "Usuario",
    field: "username",
});
usernameHeaderClass.render(cashierReportHeadersContainer);
new Headers({
    text: "Tipo de empleado",
    field: "cashier_type",
}).render(cashierReportHeadersContainer);
const fondoHeaderClass = new Headers({
    text: "Fondo de caja",
    field: "fondo",
});
fondoHeaderClass.render(cashierReportHeadersContainer);
const efectivoHeaderClass = new Headers({
    text: "Ventas en efectivo",
    field: "efectivo",
});
efectivoHeaderClass.render(cashierReportHeadersContainer);
const tarjetaHeaderClass = new Headers({
    text: "Ventas con tarjeta",
    field: "tarjeta",
});
tarjetaHeaderClass.render(cashierReportHeadersContainer);
const dolaresHeaderClass = new Headers({
    text: "Ventas en dólares",
    field: "dolares",
});
dolaresHeaderClass.render(cashierReportHeadersContainer);
new Headers({ field: "reposicion_tarjeta" }).render(cashierReportHeadersContainer);
const pagoHeaderClass = new Headers({
    text: "Pagos totales",
    field: "pago",
});
pagoHeaderClass.render(cashierReportHeadersContainer);
const pagoBalanceHeaderClass = new Headers({
    text: "Pago de balance",
    field: "pago_balance",
});
pagoBalanceHeaderClass.render(cashierReportHeadersContainer);
const pagoPromotionWithdrawableHeaderClass = new Headers({
    text: "Pago de promoción retirable",
    field: "pago_promotion_withdrawable",
});
pagoPromotionWithdrawableHeaderClass.render(cashierReportHeadersContainer);
const pagoCourtesyHeaderClass = new Headers({
    text: "Pago de cortesía",
    field: "pago_courtesy",
});
pagoCourtesyHeaderClass.render(cashierReportHeadersContainer);
const jackpotHeaderClass = new Headers({
    text: "Jackpot pagado",
    field: "jackpot",
});
jackpotHeaderClass.render(cashierReportHeadersContainer);
const netwinHeaderClass = new Headers({
    text: "Resultado neto de caja",
    field: "netwin",
});
netwinHeaderClass.render(cashierReportHeadersContainer);
const enCajaHeaderClass = new Headers({
    text: "Importe en caja",
    field: "enCaja",
});
enCajaHeaderClass.render(cashierReportHeadersContainer);
new Headers({
    text: "Promoción otorgada",
    field: "promocion",
}).render(cashierReportHeadersContainer);
const fechaDeInicio = document.querySelector("#startDate");
const fechaFinal = document.querySelector("#endDate");
const cashierReportDataValidator = () => {
    const errors = [];
    if (fechaDeInicio.value === "") {
        errors.push("La fecha de inicio no puede ir vacia");
    }
    if (fechaFinal.value === "") {
        errors.push("La fecha final no puede estar vacía");
    }
    if (
        fechaDeInicio.value &&
        fechaFinal.value &&
        fechaDeInicio.value > fechaFinal.value
    ) {
        errors.push("La fecha inicial no puede ser posterior a la final");
    }
    return errors;
};
const cashierReportAlertModal = new Modal();
const cashierReportSeachButton = document.querySelector(
    ".cashierReport__search-button",
);
cashierReportSeachButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = cashierReportDataValidator();
    if (errors.length > 0) {
        cashierReportAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/cashier/reportByDate?startDate=${fechaDeInicio.value}&endDate=${fechaFinal.value}&cashierType=${cashierTypeFilter.value}&userId=${cashierUserFilter.value}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            cashierReportAlertModal.open(data.message);
            return;
        }
        updateEmployeeFilter(data);
        renderCashierReportData(data);
        renderCashierChart(data);
    } catch (error) {
        console.error(error);
        cashierReportAlertModal.open(error.message);
    }
});
const cashierReportDataContainer = document.querySelector(
    ".cashierReport__data-container",
);
const renderCashierReportData = (data) => {
    cashierReportDataContainer.innerHTML = "";
    cashierReportDataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const cashierReportRowContainer = document.createElement("div");
        cashierReportRowContainer.classList.add(
            "cashier__report-row-container",
        );
        cashierReportRowContainer.innerHTML = `
    <p class="cashierReportRow">${escapeReportText(formatReportValue("business_date", formatDate(item.business_date)))}</p>
    <p class="cashierReportRow">${escapeReportText(formatReportValue("user_id", item.user_id))}</p>
    <p class="cashierReportRow">${escapeReportText(formatReportValue("username", item.username))}</p>
    <p class="cashierReportRow">${escapeReportText(formatReportValue("cashier_type", item.cashier_type === "caja" ? "Cajero" : item.cashier_type === "vendedor" ? "Vendedor" : item.cashier_type === "unclassified" ? "Sin clasificar" : ""))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.fondo))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.efectivo))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.tarjeta))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.dolares))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.reposicion_tarjeta))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.pago))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.pago_balance))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.pago_promotion_withdrawable))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.pago_courtesy))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.jackpot))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.netwin))}</p>
    <p class="cashierReportRow">${escapeReportText(currency.format(item.enCaja))}</p>
      <p class="cashierReportRow">${escapeReportText(currency.format(item.promocion))}</p>
    `;
        cashierReportDataContainer.appendChild(cashierReportRowContainer);
    });
};
const cashierChart = new ReportChart(
    document.querySelector(".cashierReport__chart-container"),
);
const renderCashierChart = (data) => {
    const chartData = data.filter((item) => {
        return item.business_date !== "TOTAL";
    });
    cashierChart.render({
        labels: chartData.map((item) => {
            return `${formatDate(item.business_date)} ${item.username ?? ""}`.trim();
        }),
        series: [
            {
                name: "Efectivo",
                data: chartData.map((item) => {
                    return item.efectivo ?? 0;
                }),
            },
            {
                name: "Tarjeta",
                data: chartData.map((item) => {
                    return item.tarjeta ?? 0;
                }),
            },
            {
                name: "Pago",
                data: chartData.map((item) => {
                    return item.pago ?? 0;
                }),
            },
            {
                name: "Netwin",
                data: chartData.map((item) => {
                    return item.netwin ?? 0;
                }),
            },
        ],
    });
};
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
        ".cashierReport__headers-container",
        ".cashierReport__data-container",
    );
});
