import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const sasEventsTitleContainer = document.querySelector(
    ".sasEvents__title-container",
);
const sasEventsTitle = new Title({
    text: "Eventos Sas Por ID de Maquina",
    className: "sasEvents__title",
});
sasEventsTitle.render(sasEventsTitleContainer);
const sasEventsInputContainer = document.querySelector(
    ".sasEvents__search-input-container",
);
const machineIdInputClass = new Inputs({
    type: "text",
    placeholder: "Machine ID",
    id: "machineIdInput",
});
machineIdInputClass.render(sasEventsInputContainer);
const crmHeadersContainer = document.querySelector(
    ".crm__table-headers-container",
);
const crmHeaders = [
    {
        text: "ID",
        field: "id",
    },
    {
        text: "ID de máquina",
        field: "machine_id",
    },
    {
        text: "ID de gateway",
        field: "gateway_id",
    },
    {
        text: "Device ID",
        field: "device_id",
    },
    {
        text: "Dirección SAS",
        field: "sas_address",
    },
    {
        text: "Codigo de Evento",
        field: "event_code",
    },
    {
        text: "Nombre de evento",
        field: "event_name",
    },
    {
        text: "Fecha de Evento",
        field: "event_date",
    },
    {
        text: "Hora de Evento",
        field: "event_time",
    },
    {
        text: "Fecha real de creación",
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
        text: "Creado · fecha y hora",
        field: "created_at",
    },
    {
        text: "Actualizado · fecha y hora",
        field: "updated_at",
    },
];
crmHeaders.forEach((header) => {
    const headers = new Headers(header);
    headers.render(crmHeadersContainer);
});
const sasEventsSearchButton = document.querySelector(
    ".sasEvents__search-button",
);
const kpisDailyAlertModal = new Modal();
const machineIdInput = document.querySelector("#machineIdInput");
const sasEventsSearchValidator = () => {
    const errors = [];
    const searchData = {
        machineId: machineIdInput ? machineIdInput.value.trim() : "",
    };
    const hasSearchValue = Object.values(searchData).some((value) => {
        return value !== "";
    });
    if (!hasSearchValue) {
        errors.push("Debes ingresar al menos un dato para buscar");
    }
    return {
        errors,
        searchData,
    };
};
sasEventsSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const { errors, searchData } = sasEventsSearchValidator();
    if (errors.length > 0) {
        kpisDailyAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/machines/${searchData.machineId}/sas-events`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            kpisDailyAlertModal.open(data.message);
            return;
        }
        renderSaSEvents(data.data.events);
    } catch (error) {
        // console.error(error)
        kpisDailyAlertModal.open(error.message);
    }
});
const crmMainDataContainer = document.querySelector(
    ".crm__table-data-container",
);
const renderSaSEvents = (data) => {
    crmMainDataContainer.innerHTML = "";
    data.forEach((item) => {
        const machinesDataRowContainer = document.createElement("div");
        machinesDataRowContainer.classList.add("crm__row-container");
        machinesDataRowContainer.innerHTML = `

        <p class="">${escapeReportText(formatReportValue("id", item.id))}</p>
        <p class="">${escapeReportText(formatReportValue("machine_id", item.machine_id))}</p>
        <p class="">${escapeReportText(formatReportValue("gateway_id", item.gateway_id))}</p>
        <p class="">${escapeReportText(formatReportValue("device_id", item.device_id))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_address", item.sas_address))}</p>
        <p class="">${escapeReportText(formatReportValue("event_code", item.event_code))}</p>
        <p class="">${escapeReportText(formatReportValue("event_name", item.event_name))}</p>
        <p class="">${escapeReportText(formatReportValue("event_date", item.event_date))}</p>
        <p class="">${escapeReportText(formatReportValue("event_time", item.event_time))}</p>
        <p class="">${escapeReportText(formatReportValue("created_date", item.created_date))}</p>
        <p class="">${escapeReportText(formatReportValue("created_time", item.created_time))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_date", item.updated_date))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_time", item.updated_time))}</p>
        <p class="">${escapeReportText(formatReportValue("created_at", item.created_at))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_at", item.updated_at))}</p>



        `;
        crmMainDataContainer.appendChild(machinesDataRowContainer);
    });
};
