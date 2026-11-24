import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ExportExcel from "./ExportExcel.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const machinesReportTitleContainer = document.querySelector(
    ".machinesReport__title-container",
);
const machinesReportTitle = new Title({
    text: "Máquinas",
    className: "machinesReport__title",
});
machinesReportTitle.render(machinesReportTitleContainer);
const crmHeadersContainer = document.querySelector(
    ".machinesReport__headers-container",
);
const crmHeaders = [
    {
        text: "ID",
        field: "id",
    },
    {
        text: "ID de gateway",
        field: "gateway_id",
    },
    {
        text: "Código de máquina",
        field: "machine_code",
    },
    {
        text: "Nombre",
        field: "name",
    },
    {
        text: "Zona",
        field: "zone",
    },
    {
        text: "Fabricante",
        field: "manufacturer",
    },
    {
        text: "Modelo",
        field: "model",
    },
    {
        text: "Número de serie",
        field: "serial_number",
    },
    {
        text: "Código de denominación SAS",
        field: "sas_denomination_code",
    },
    {
        text: "Denominación de juego",
        field: "denomination",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "Protocolo",
        field: "protocol",
    },
    {
        text: "Tipo de conexión",
        field: "connection_type",
    },
    {
        text: "Versión de conexión",
        field: "connection_version",
    },
    {
        text: "Configuración de conexión",
        field: "connection_config",
    },
    {
        text: "SAS en línea",
        field: "sas_online",
    },
    {
        text: "Dirección SAS",
        field: "sas_address",
    },
    {
        text: "Puerta abierta",
        field: "door_open",
    },
    {
        text: "Código del último evento SAS",
        field: "sas_last_event_code",
    },
    {
        text: "Último evento SAS",
        field: "sas_last_event_name",
    },
    {
        text: "Fecha y hora del último evento SAS",
        field: "sas_last_event_at",
    },
    {
        text: "Última comunicación SAS",
        field: "sas_last_seen_at",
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
    {
        text: "Dispositivo del gateway",
        field: "gateway_device_id",
    },
    {
        text: "Nombre del gateway",
        field: "gateway_name",
    },
    {
        text: "Estado de conexión del gateway",
        field: "gateway_connection_status",
    },
];
crmHeaders.forEach((header) => {
    const headers = new Headers(header);
    headers.render(crmHeadersContainer);
});
const machinesSearchButton = document.querySelector(
    ".machinesReport__search-button",
);
const kpisDailyAlertModal = new Modal();
machinesSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();

    // const errors = machineSearchValidator()

    // if(errors.length > 0){
    //     kpisDailyAlertModal.open(errors[0])
    //     return
    // }

    try {
        const response = await fetch(`${API_URL}/machines`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            kpisDailyAlertModal.open(data.message);
            return;
        }
        renderMachinesData(data.machines);
    } catch (error) {
        // console.error(error)
        kpisDailyAlertModal.open(error.message);
    }
});
const crmMainDataContainer = document.querySelector(
    ".machinesReport__data-container",
);
const renderMachinesData = (data) => {
    crmMainDataContainer.innerHTML = "";
    data.forEach((item) => {
        const machinesDataRowContainer = document.createElement("div");
        machinesDataRowContainer.classList.add("machinesReport__data-row");
        machinesDataRowContainer.innerHTML = `

        <p class="">${escapeReportText(formatReportValue("id", item.id))}</p>
        <p class="">${escapeReportText(formatReportValue("gateway_id", item.gateway_id))}</p>        
        <p class="">${escapeReportText(formatReportValue("machine_code", item.machine_code))}</p>   
        <p class="">${escapeReportText(formatReportValue("name", item.name))}</p>
        <p>${escapeReportText(formatReportValue("zone", item.zone))}</p>
        <p class="">${escapeReportText(formatReportValue("manufacturer", item.manufacturer))}</p>
        <p class="">${escapeReportText(formatReportValue("model", item.model))}</p>
        <p class="">${escapeReportText(formatReportValue("serial_number", item.serial_number))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_denomination_code", item.sas_denomination_code))}</p>
        <p class="">${escapeReportText(formatReportValue("denomination", item.denomination))}</p>
        <p class="">${escapeReportText(formatReportValue("status", item.status))}</p>
        <p class="">${escapeReportText(formatReportValue("protocol", item.protocol))}</p>
        <p class="">${escapeReportText(formatReportValue("connection_type", item.connection_type))}</p>
        <p class="">${escapeReportText(formatReportValue("connection_version", item.connection_version))}</p>
        <p class="">${escapeReportText(formatReportValue("connection_config", item.connection_config))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_online", item.sas_online))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_address", item.sas_address))}</p>
        <p class="">${escapeReportText(formatReportValue("door_open", item.door_open))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_last_event_code", item.sas_last_event_code))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_last_event_name", item.sas_last_event_name))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_last_event_at", item.sas_last_event_at))}</p>
        <p class="">${escapeReportText(formatReportValue("sas_last_seen_at", item.sas_last_seen_at))}</p>
        <p class="">${escapeReportText(formatReportValue("created_date", item.created_date))}</p>
        <p class="">${escapeReportText(formatReportValue("created_time", item.created_time))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_date", item.updated_date))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_time", item.updated_time))}</p>
        <p class="">${escapeReportText(formatReportValue("created_at", item.created_at))}</p>
        <p class="">${escapeReportText(formatReportValue("updated_at", item.updated_at))}</p>
        <p>${escapeReportText(formatReportValue("gateway_device_id", item.gateway_device_id))}</p>
        <p>${escapeReportText(formatReportValue("gateway_name", item.gateway_name))}</p>
        <p>${escapeReportText(formatReportValue("gateway_connection_status", item.gateway_connection_status))}</p>

        `;
        crmMainDataContainer.appendChild(machinesDataRowContainer);
    });
};

// Exporta el inventario consultado con las mismas columnas de la vista.
const machinesExcel = new ExportExcel({
    id: "machinesExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "maquinas.xlsx",
});
machinesExcel.render(
    document.querySelector(".exportMachines__button-container"),
);
machinesExcel.button.addEventListener("click", () => {
    return machinesExcel.export(
        ".machinesReport__headers-container",
        ".machinesReport__data-container",
    );
});
