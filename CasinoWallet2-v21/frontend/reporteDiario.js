import { fieldLabel, formatReportValue } from "./ReportFields.js";
import {
    dailyReportSections as reportSections,
    dailyReportTitles as reportTitles,
} from "../backend/src/utils/dailyReportFields.js";
import { createIncidentDailyPanel } from "./IncidentDailyPanel.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ExportExcel from "./ExportExcel.js";
import ReportChart from "./ReportChart.js";
import { API_URL } from "./config.js";
import { reportRequestUrl } from "./ReportSource.js";
const updateIncidents = createIncidentDailyPanel(
    document.querySelector(".report__table-container").parentElement,
    "caja",
);
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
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
const reportTextContainer = document.querySelector(".report__text-container");
const reportTitleClass = new Title({
    text: "Reporte diario",
    className: "report__title",
});
reportTitleClass.render(reportTextContainer);
const ReportSubtitleClass = new TextContent({
    parraf: "Los depósitos muestran el desglose de custodia. Los retiros distinguen devolución, premio, retenciones y pago neto. Los abonos de origen de los retiros son importes de referencia del historial. Las apuestas y premios por cartera corresponden a sesiones liquidadas.",
    className: "report-subtitle",
});
ReportSubtitleClass.render(reportTextContainer);
const startAndEndDatesContainer = document.querySelector(
    ".report__startAndEndDates-container",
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
const reportHeadersContainer = document.querySelector(
    ".report__headers-container",
);
const reportFields = reportSections.flatMap(({ fields }) => fields);
const dailyTable = document.querySelector(".daily-report-table");
const groupContainer = document.querySelector(".daily-report__groups-container");
const tableSectionSelector = document.querySelector("#daily-table-section");
const chartOptions = document.querySelector("#daily-chart-options");
const chartSectionSelector = document.querySelector("#daily-chart-section");
const groupHeadings = new Map();
reportSections.forEach(({ key, title, fields }) => {
    const groupHeading = document.createElement("p");
    groupHeading.textContent = key === "day" ? "" : title;
    groupHeading.style.gridColumn = `span ${fields.length}`;
    groupContainer.append(groupHeading);
    groupHeadings.set(key, groupHeading);
    tableSectionSelector.add(new Option(title, key));
    if (key !== "day") {
        chartSectionSelector.add(new Option(title, key));
    }
    fields.forEach((field, index) => {
        const headerClass = new Headers({ field, text: reportTitles[field] });
        if (index === 0) {
            headerClass.container.classList.add("daily-report__section-start");
        }
        headerClass.render(reportHeadersContainer);
    });
});
const sectionStarts = new Set(reportSections.map(({ fields }) => fields[0]));
tableSectionSelector.addEventListener("change", () => {
    const groupHeading = groupHeadings.get(tableSectionSelector.value);
    const left = tableSectionSelector.value === "day"
        ? 0
        : groupHeading.offsetLeft - reportHeadersContainer.firstElementChild.offsetWidth;
    dailyTable.scrollLeft = left;
});
const fechaDeInicio = document.querySelector("#startDate");
const fechaFinal = document.querySelector("#endDate");
const cashierReportDataValidator = () => {
    const errors = [];
    if (fechaDeInicio.value === "") {
        errors.push("La fecha de inicio no puede ir vacia");
    }
    if (fechaFinal.value === "") {
        errors.push("La fecha final no puede ir vacía");
    }
    if (
        fechaDeInicio.value &&
        fechaFinal.value &&
        fechaDeInicio.value > fechaFinal.value
    ) {
        errors.push("La fecha inicial no puede ser mayor que la final.");
    }
    return errors;
};
const reportAlertModal = new Modal();
const reportSearchButton = document.querySelector(".report__search-button");
const exportActions = document.querySelector(".export__button-container");
exportActions.classList.add("daily-report__export-actions");
const printButton = document.createElement("button");
printButton.type = "button";
printButton.className = "button-secondary";
printButton.id = "printDailyPdf";
printButton.textContent = "Imprimir PDF";
printButton.disabled = true;
exportActions.append(printButton);
reportSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = cashierReportDataValidator();
    if (errors.length > 0) {
        reportAlertModal.open(errors[0]);
        return;
    }
    const startDate = fechaDeInicio.value;
    const endDate = fechaFinal.value;
    reportSearchButton.disabled = true;
    printButton.disabled = true;
    try {
        const response = await fetch(
            `${API_URL}/dailyReport?startDate=${startDate}&endDate=${endDate}`,
        );
        const data = await response.json();
        if (!response.ok) {
            reportAlertModal.open(data.message);
            return;
        }
        if (!Array.isArray(data)) {
            throw new Error("El reporte recibido no es una lista válida.");
        }
        renderReportData(data);
        reportDataContainer.dataset.reportDates = JSON.stringify([
            startDate,
            endDate,
        ]);
        printButton.disabled = false;
        renderDailyChart(data);
        try {
            await updateIncidents({
                startDate,
                endDate,
            });
        } catch (error) {
            reportAlertModal.open(
                `Reporte cargado. No se pudieron consultar incidencias: ${error.message}`,
            );
        }
    } catch (error) {
        reportAlertModal.open(error.message);
    } finally {
        reportSearchButton.disabled = false;
    }
});
const reportDataContainer = document.querySelector(".report__data-container");
printButton.addEventListener("click", () => {
    const [startDate, endDate] = JSON.parse(reportDataContainer.dataset.reportDates);
    const query = new URLSearchParams({ startDate, endDate });
    const pdf = new URL(`${API_URL}/dailyReport/pdf?${query}`, location.href);
    window.open(reportRequestUrl(pdf, "GET"), "_blank", "noopener");
});
const renderReportData = (data) => {
    reportDataContainer.replaceChildren();
    data.forEach((item) => {
        const reportRowContainer = document.createElement("div");
        reportRowContainer.classList.add("report-row-container");
        if (item.business_date === "TOTAL") {
            reportRowContainer.classList.add("report-total-row");
        }
        reportFields.forEach((field) => {
            const cell = document.createElement("p");
            cell.className = "cashierReportRow";
            if (sectionStarts.has(field)) {
                cell.classList.add("daily-report__section-start");
            }
            cell.textContent = formatReportValue(field, item[field]);
            if (typeof item[field] === "number") {
                cell.dataset.exportValue = String(item[field]);
            }
            reportRowContainer.appendChild(cell);
        });
        reportDataContainer.appendChild(reportRowContainer);
    });
};
const dailyChart = new ReportChart(
    document.querySelector(".report__chart-container"),
);
chartSectionSelector.value = "games";
let chartRows = [];
chartSectionSelector.addEventListener("change", () => renderDailyChart(chartRows));
const renderDailyChart = (data) => {
    chartRows = data;
    const chartData = data.filter(({ business_date }) => business_date !== "TOTAL");
    const { title, fields } = reportSections.find(({ key }) => key === chartSectionSelector.value);
    chartOptions.hidden = chartData.length === 0;
    // En caja se muestran primero la reposición y el total sin ocultar los otros canales.
    const indicators = chartSectionSelector.value === "income"
        ? ["reposicion_tarjeta", "totalVentas", "efectivo", "tarjeta", "dolares", "fondo"]
        : fields;
    dailyChart.render({
        title,
        labels: chartData.map(({ business_date }) => formatReportValue("business_date", business_date)),
        series: indicators.map((field) => ({
            name: reportTitles[field] ?? fieldLabel(field),
            data: chartData.map((item) => item[field] ?? null),
        })),
    });
};
const exportExcel = new ExportExcel({
    id: "exportExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "datos.xlsx",
});
exportExcel.render(exportActions);
const exportButton = document.querySelector("#exportExcel");
exportButton.addEventListener("click", () => {
    exportExcel.export(".report__headers-container", ".report__data-container");
});
