import { validateReportDates } from "./ReportFilters.js";
import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Inputs from "./Inputs.js";
import { API_URL } from "./config.js";
const menuContainer = document.querySelector(".menu-container");
const reportTextContainer = document.querySelector(".report__text-container");
const searchGatewayInputContainer = document.querySelector(
    ".gatewaysEvents__search-input-container",
);
const searchButton = document.querySelector(".gatewaysEvents__search-button");
const allButton = document.querySelector(".sasEvents__all-button");
const headersContainer = document.querySelector(
    ".sasEvents__headers-container",
);
const dataContainer = document.querySelector(".sasEvents__data-container");
const summaryContainer = document.querySelector(
    ".sasEvents__summary-container",
);
renderMenu(menuContainer);
const sasEventsTitle = new Title({
    text: "Eventos SAS",
    className: "cashiersReport__title",
});
sasEventsTitle.render(reportTextContainer);
const sasEventsSubtitle = new TextContent({
    parraf: "Consulta eventos por fecha operativa y, opcionalmente, por ID de gateway.",
    className: "cashier__report-subtitle",
});
sasEventsSubtitle.render(reportTextContainer);
const gatewayInputClass = new Inputs({
    type: "number",
    placeholder: "ID del gateway",
    id: "sasGatewayInput",
});
gatewayInputClass.render(searchGatewayInputContainer);
const startDateClass = new Inputs({
    type: "date",
    id: "sasStartDate",
    labelTextContent: "Fecha operativa inicial",
});
const endDateClass = new Inputs({
    type: "date",
    id: "sasEndDate",
    labelTextContent: "Fecha operativa final",
});
startDateClass.render(searchGatewayInputContainer);
endDateClass.render(searchGatewayInputContainer);
const startDate = document.querySelector("#sasStartDate");
const endDate = document.querySelector("#sasEndDate");
startDate.value = "";
endDate.value = "";
allButton.textContent = "Todos los gateways del periodo";
summaryContainer.textContent =
    "Selecciona las fechas operativas y presiona Buscar. Los eventos sin un intervalo operativo identificable no se atribuyen a otra fecha.";
const gatewayInput = document.querySelector("#sasGatewayInput");
const sasEventsAlert = new Modal();
const headers = [
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "ID",
        field: "id",
    },
    {
        text: "ID de gateway",
        field: "gateway_id",
    },
    {
        text: "Nombre del gateway",
        field: "gateway_name",
    },
    {
        text: "Código de máquina",
        field: "machine_code",
    },
    {
        text: "Nombre de máquina",
        field: "machine_name",
    },
    {
        text: "Dirección SAS",
        field: "sas_address",
    },
    {
        text: "Código",
        field: "event_code",
    },
    {
        text: "Evento",
        field: "event_name",
    },
    {
        text: "Fecha",
        field: "event_date",
    },
    {
        text: "Hora",
        field: "event_time",
    },
];
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(headersContainer);
});
const renderSasEvents = (events) => {
    dataContainer.innerHTML = "";
    if (!events || events.length === 0) {
        dataContainer.innerHTML = `
            <p class="events__empty">
                No hay eventos SAS registrados
            </p>
        `;
        return;
    }
    events.forEach((event) => {
        const row = document.createElement("div");
        row.classList.add("sasEvents__data-row");
        row.innerHTML = `
<p class="event__text">${escapeReportText(event.business_date ?? "Sin atribución operativa")}</p>
                <p class="event__text">${escapeReportText(formatReportValue("id", event.id ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("gateway_id", event.gateway_id ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("gateway_name", event.gateway_name ?? ""))}</p>
                <p class="event__text">${escapeReportText(event.machine_code ?? event.machine_id ?? "")}</p>
                <p class="event__text">${escapeReportText(formatReportValue("machine_name", event.machine_name ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("sas_address", event.sas_address ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("event_code", event.event_code ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("event_name", event.event_name ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("event_date", event.event_date ?? ""))}</p>
                <p class="event__text">${escapeReportText(formatReportValue("event_time", event.event_time ?? ""))}</p>
            `;
        dataContainer.appendChild(row);
    });
};
const getSasEvents = async (gatewayId = "") => {
    const dateError = validateReportDates(startDate.value, endDate.value);
    if (dateError) {
        sasEventsAlert.open(dateError);
        return;
    }
    if (
        gatewayId &&
        (!Number.isSafeInteger(Number(gatewayId)) || Number(gatewayId) <= 0)
    ) {
        sasEventsAlert.open("El ID de gateway debe ser un entero positivo.");
        return;
    }
    const query = new URLSearchParams({
        startDate: startDate.value,
        endDate: endDate.value,
    });
    searchButton.disabled = true;
    allButton.disabled = true;
    try {
        let url = `${API_URL}/gateway/sas-events`;
        if (gatewayId) {
            url = `${API_URL}/gateway/${gatewayId}/sas-events`;
        }
        const response = await fetch(`${url}?${query}`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            sasEventsAlert.open(
                data.message ?? "No se pudieron obtener los eventos SAS",
            );
            return;
        }
        const events = data.data?.events ?? [];
        summaryContainer.textContent = gatewayId
            ? `Eventos SAS del gateway ${gatewayId}: ${events.length}`
            : `Todos los eventos SAS: ${events.length}`;
        renderSasEvents(events);
    } catch (error) {
        console.error(error);
        sasEventsAlert.open(error.message);
    } finally {
        searchButton.disabled = false;
        allButton.disabled = false;
    }
};
searchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const gatewayId = gatewayInput.value.trim();
    await getSasEvents(gatewayId);
});
allButton.addEventListener("click", async (e) => {
    e.preventDefault();
    gatewayInput.value = "";
    await getSasEvents();
});
