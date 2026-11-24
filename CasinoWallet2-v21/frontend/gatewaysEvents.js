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
renderMenu(menuContainer);
const gatewaysTitle = new Title({
    text: "Gateways",
    className: "cashiersReport__title",
});
gatewaysTitle.render(reportTextContainer);
const gatewaysSubtitle = new TextContent({
    parraf: "Obtener historial de eventos",
    className: "cashier__report-subtitle",
});
gatewaysSubtitle.render(reportTextContainer);
const searchGatewayInputContainer = document.querySelector(
    ".gatewaysEvents__search-input-container",
);
const searchGatewayInputClass = new Inputs({
    type: "text",
    placeholder: "Ingresa el id del gateway",
    id: "searchGatewayInput",
});
searchGatewayInputClass.render(searchGatewayInputContainer);
const searchGatewayInput = document.querySelector("#searchGatewayInput");
const searchGatewayValidator = () => {
    const errors = [];
    if (searchGatewayInput.value.trim() === "") {
        errors.push("Debes ingresar el id del gateway");
    }
    return errors;
};
const gatewayEventsSearchButton = document.querySelector(
    ".gatewaysEvents__search-button",
);
const gatewayAlerts = new Modal();
gatewayEventsSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = searchGatewayValidator();
    if (errors.length > 0) {
        gatewayAlerts.open(errors[0]);
        return;
    }
    try {
        const gatewayId = searchGatewayInput.value.trim();
        const response = await fetch(`${API_URL}/gateway/${gatewayId}/events`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            gatewayAlerts.open(data.message);
            return;
        }
        renderEventsHistory(data.data?.events);
    } catch (error) {
        console.error(error);
        gatewayAlerts.open(error.message);
    }
});

/* =========================
   Encabezados
========================= */

const gatewayEventsHeadersContainer = document.querySelector(
    ".gatewaysEvents__headers-container",
);
const headers = [
    {
        text: "ID de gateway",
        field: "gateway_id",
    },
    {
        text: "Descripcion",
        field: "description",
    },
    {
        text: "Tipo de evento",
        field: "event_type",
    },
    {
        text: "Fecha de evento",
        field: "event_date",
    },
    {
        text: "Hora de evento",
        field: "event_time",
    },
    {
        text: "ID de usuario",
        field: "user_id",
    },
];
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(gatewayEventsHeadersContainer);
});
const dataEventsMainContainer = document.querySelector(
    ".gatewaysEvents__dataMain-container",
);
const renderEventsHistory = (events) => {
    dataEventsMainContainer.innerHTML = "";
    if (events.length === 0) {
        dataEventsMainContainer.innerHTML = `
        <p class= 'events__empty'>No hay eventos registrados</p>
        `;
        return;
    }
    events.forEach((event) => {
        const eventContainer = document.createElement("div");
        eventContainer.classList.add("event__container");
        eventContainer.innerHTML = `
        <p class = 'event__text'>${escapeReportText(formatReportValue("gateway_id", event.gateway_id))}</p>
         <p class = 'event__text'>${escapeReportText(formatReportValue("description", event.description))}</p>
          <p class = 'event__text'>${escapeReportText(formatReportValue("event_type", event.event_type))}</p>
           <p class = 'event__text'>${escapeReportText(formatReportValue("event_date", event.event_date))}</p>
            <p class = 'event__text'>${escapeReportText(formatReportValue("event_time", event.event_time))}</p> 
             <p class = 'event__text'>${escapeReportText(formatReportValue("user_id", event.user_id))}</p> 
        `;
        dataEventsMainContainer.appendChild(eventContainer);
    });
};
