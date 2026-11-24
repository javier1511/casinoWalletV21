import { formatReportValue } from "./ReportFields.js";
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
const reporteMensualTextContainer = document.querySelector(
    ".report__text-container",
);
const reporteMensualTitle = new Title({
    text: "Reporte mensual de ventas",
    className: "cashiersReport__title",
});
reporteMensualTitle.render(reporteMensualTextContainer);
const reporteMensualSubtitle = new TextContent({
    parraf: "Buscar reporte de ventas por mes",
    className: "cashier__report-subtitle",
});
reporteMensualSubtitle.render(reporteMensualTextContainer);
const reporteMensualSearchInputsContainer = document.querySelector(
    ".reporteMensual__search-input-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    placeholder: "Fecha de inicio",
    id: "startDate",
    labelTextContent: "Fecha de inicio",
});
fechaInicioClass.render(reporteMensualSearchInputsContainer);
const fechaFinalClass = new Inputs({
    type: "date",
    placeholder: "Fecha final",
    id: "endDate",
    labelTextContent: "Fecha final",
});
fechaFinalClass.render(reporteMensualSearchInputsContainer);
const headers = [
    {
        text: "Mes operativo",
        field: "month",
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
        text: "Resultado neto de caja",
        field: "netwin",
    },
    {
        text: "Importe en caja",
        field: "enCaja",
    },
    {
        text: "Total de ventas",
        field: "totalVentas",
    },
    {
        text: "Fondo de caja",
        field: "fondo",
    },
    {
        text: "Promoción otorgada",
        field: "promocion",
    },
    {
        text: "Cortesía otorgada",
        field: "cortesia",
    },
];
const reporteMensualHeadersContainer = document.querySelector(
    ".reporteMensual__headers",
);
headers.forEach((header) => {
    const headerText = new Headers(header);
    headerText.render(reporteMensualHeadersContainer);
});
const fechaDeInicio = document.querySelector("#startDate");
const fechaFinal = document.querySelector("#endDate");
const reporteMensualSearchValidator = () => {
    const errors = [];
    if (fechaDeInicio.value === "") {
        errors.push("La fecha de inicio no puede ir vacia");
    }
    if (fechaFinal.value === "") {
        errors.push("La fecha final no puede ir vacía");
    }
    return errors;
};
const reporteMensualSearchButton = document.querySelector(
    ".reporteMensual__search-button",
);
const reporteMensualAlertModal = new Modal();
reporteMensualSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = reporteMensualSearchValidator();
    if (errors.length > 0) {
        reporteMensualAlertModal.open(errors[0]);
        return;
    }
    try {
        const dates = new URLSearchParams({
            startDate: fechaDeInicio.value,
            endDate: fechaFinal.value,
        });
        const response = await fetch(`${API_URL}/reporteMensual?${dates}`);
        const data = await response.json();
        if (!response.ok) {
            reporteMensualAlertModal.open(data.message);
            return;
        }
        renderReporteMensual(data);
        renderSalesChart(data);
    } catch (error) {
        console.error(error);
        reporteMensualAlertModal.open(error.message);
    }
});
const reporteMensualDataMainContainer = document.querySelector(
    ".reporteMensual__fetch",
);
const renderReporteMensual = (data) => {
    reporteMensualDataMainContainer.innerHTML = "";
    reporteMensualDataMainContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const reporteMensualDataRow = document.createElement("div");
        reporteMensualDataRow.classList.add("reporte__mensual-data-row");
        for (const { field } of headers) {
            const cell = document.createElement("p");
            cell.className = "text__data";
            const value = field === "month"
                ? item[field]
                : currency.format(item[field] ?? 0);
            cell.textContent = formatReportValue(field, value);
            reporteMensualDataRow.appendChild(cell);
        }
        reporteMensualDataMainContainer.appendChild(reporteMensualDataRow);
    });
};

/* =========================================================
   REPORTE MENSUAL DE VENTAS

   Compara los importes del endpoint /reporteMensual.
   Excluye TOTAL para evitar duplicar el cálculo y oculta
   series secundarias inicialmente para mejorar la lectura.
========================================================= */
const monthlyChart = new ReportChart(
    document.querySelector(".reporteMensual__chart-container"),
);
const renderSalesChart = (data) => {
    const rows = data.filter((item) => {
        return item.month !== "TOTAL";
    });
    const indicators = [
        ["Ventas", "totalVentas", "bar"],
        ["Pagos", "pago", "bar"],
        ["Netwin", "netwin", "line"],
        ["Efectivo", "efectivo", "bar"],
        ["Tarjeta", "tarjeta", "bar"],
        ["Dólares (MXN)", "dolares", "bar"],
        ["Jackpot", "jackpot", "line"],
        ["En caja", "enCaja", "line"],
        ["Pago balance", "pago_balance", "bar"],
        ["Pago promoción retirable", "pago_promotion_withdrawable", "bar"],
        ["Pago cortesía", "pago_courtesy", "bar"],
    ];
    monthlyChart.render({
        labels: rows.map((item) => {
            return item.month;
        }),
        series: indicators.map(([name, key, type]) => {
            return {
                name,
                type,
                data: rows.map((item) => {
                    return Number(item[key] ?? 0);
                }),
            };
        }),
        initialVisible: 3,
    });
};
const reporteMensualExcelButtonContainer = document.querySelector(
    ".export__button-container",
);
const exportExcel = new ExportExcel({
    id: "exportExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "datos.xlsx",
});
exportExcel.render(reporteMensualExcelButtonContainer);
const exportButton = document.querySelector("#exportExcel");
exportButton.addEventListener("click", () => {
    exportExcel.export(".reporteMensual__headers", ".reporteMensual__fetch");
});
