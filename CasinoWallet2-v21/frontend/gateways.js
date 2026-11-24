import "./PageSession.js";
import GatewayMachineForm from "./GatewayMachineForm.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import { API_URL } from "./config.js";

/* Convierte valores externos en texto seguro para HTML y atributos. */
const escapeHtml = (value) => {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
};

/* =========================
   Datos de sesión
========================= */

/* =========================
   Contenedores principales
========================= */

const menuContainer = document.querySelector(".menu-container");
const reportTextContainer = document.querySelector(".report__text-container");
const gatewaysHeadersContainer = document.querySelector(
    ".gateways__headers-container",
);
const gatewaysDataContainer = document.querySelector(
    ".gateways__data-container",
);

/* =========================
   Contenedores del modal
========================= */

const gatewayModalContainer = document.querySelector(".gateways__modal");
const gatewayModalTitleContainer = document.querySelector(
    ".gateways__modal-title-container",
);
const gatewayModalMenuContainer = document.querySelector(
    ".gateways__modal-menu-container",
);
const gatewayModalMainContainer = document.querySelector(
    ".gateway__modal-main-container",
);

/* =========================
   Estado
========================= */

const gatewaysAlertModal = new Modal();
let gatewaysList = [];
let selectedGateway = null;

/* =========================
   Menú general
========================= */

renderMenu(menuContainer);

/* =========================
   Título y subtítulo
========================= */

const gatewaysTitle = new Title({
    text: "Gateways",
    className: "cashiersReport__title",
});
gatewaysTitle.render(reportTextContainer);
const gatewaysSubtitle = new TextContent({
    parraf: "Resumen de interfaces de Raspberry",
    className: "cashier__report-subtitle",
});
gatewaysSubtitle.render(reportTextContainer);

/* =========================
   Encabezados
========================= */

const headers = [
    {
        text: "ID",
        field: "id",
    },
    {
        text: "Device ID",
        field: "device_id",
    },
    {
        text: "Nombre",
        field: "name",
    },
    {
        text: "Rol",
        field: "role",
    },
    {
        text: "Hostname",
        field: "hostname",
    },
    {
        text: "IP",
        field: "ip",
    },
    {
        text: "MAC",
        field: "mac",
    },
    {
        text: "Arquitectura",
        field: "architecture",
    },
    {
        text: "Sistema Operativo",
        field: "operating_system",
    },
    {
        text: "Versión",
        field: "version",
    },
    {
        text: "Firmware",
        field: "firmware_version",
    },
    {
        text: "Número de serie",
        field: "serial_number",
    },
    {
        text: "Nombre de máquina",
        field: "machine_name",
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
        text: "Último evento SAS",
        field: "sas_last_event_name",
    },
    {
        text: "Código del último evento SAS",
        field: "sas_last_event_code",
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
        text: "Autorización",
        field: "authorization_status",
    },
    {
        text: "Conexión",
        field: "connection_status",
    },
    {
        text: "Estado Máquina",
        field: "machine_status",
    },
    {
        text: "Protocolo",
        field: "machine_protocol",
    },
    {
        text: "Tipo Conexión",
        field: "machine_connection_type",
    },
    {
        text: "Versión Conexión",
        field: "machine_connection_version",
    },
    {
        text: "Configuración",
        field: "machine_connection_config",
    },
    {
        text: "Heartbeat (seg)",
        field: "heartbeat_interval",
    },
    {
        text: "Último Heartbeat",
        field: "last_seen_at",
    },
    {
        text: "Última IP",
        field: "last_ip",
    },
    {
        text: "Última versión",
        field: "last_version",
    },
    {
        text: "Uptime (seg)",
        field: "uptime",
    },
    {
        text: "Temperatura (°C)",
        field: "temperature",
    },
    {
        text: "Autorizado",
        field: "authorized_at",
    },
    {
        text: "Autorizado por",
        field: "authorized_by",
    },
    {
        text: "Rechazado",
        field: "rejected_at",
    },
    {
        text: "Deshabilitado",
        field: "disabled_at",
    },
    {
        text: "Motivo Deshabilitado",
        field: "disabled_reason",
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
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(gatewaysHeadersContainer);
});

/* =========================
   Menú del modal
========================= */

const resumeMenu = new TextContent({
    parraf: "Resumen",
    className: "gateways__modal-menu",
});
const configurationMenu = new TextContent({
    parraf: "Configuración",
    className: "gateways__modal-menu",
});
const authorizationMenu = new TextContent({
    parraf: "Autorización",
    className: "gateways__modal-menu",
});
const commandsMenu = new TextContent({
    parraf: "Comandos",
    className: "gateways__modal-menu",
});
const machineStatusMenu = new TextContent({
    parraf: "Estado máquina",
    className: "gateways__modal-menu",
});
resumeMenu.render(gatewayModalMenuContainer);
configurationMenu.render(gatewayModalMenuContainer);
const machineDataMenu = new TextContent({
    parraf: "Datos de máquina",
    className: "gateways__modal-menu",
});
machineDataMenu.render(gatewayModalMenuContainer);
authorizationMenu.render(gatewayModalMenuContainer);
commandsMenu.render(gatewayModalMenuContainer);
machineStatusMenu.render(gatewayModalMenuContainer);

/* =========================
   Obtener gateways
========================= */

const getGatewaysData = async () => {
    try {
        const response = await fetch(`${API_URL}/gateway`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            gatewaysAlertModal.open(data.message);
            return;
        }
        gatewaysList = data.data?.gateways ?? [];
        renderGatewaysData(gatewaysList);
    } catch (error) {
        console.error(error);
        gatewaysAlertModal.open(error.message);
    }
};

/* =========================
   Render de tabla
========================= */

const renderGatewaysData = (gateways) => {
    gatewaysDataContainer.innerHTML = "";
    gateways.forEach((gateway) => {
        const row = document.createElement("div");
        row.classList.add("gateways__data-row");
        row.dataset.gatewayId = gateway.id;
        row.innerHTML = `
            <p class="gateways__data">${escapeHtml(gateway.id ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.device_id ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.name ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.role ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.hostname ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.ip ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.mac ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.architecture ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.operating_system ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.firmware_version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.serial_number ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_name ?? "")}</p>

<p class="gateways__data">
    ${gateway.sas_online === 1 ? "Online" : gateway.sas_online === 0 ? "Offline" : ""}
</p>

<p class="gateways__data">
    ${escapeHtml(gateway.sas_address ?? "")}
</p>

<p class="gateways__data">
    ${gateway.door_open === 1 ? "Abierta" : gateway.door_open === 0 ? "Cerrada" : ""}
</p>

<p class="gateways__data">
    ${escapeHtml(gateway.sas_last_event_name ?? "")}
</p>

<p class="gateways__data">
    ${escapeHtml(gateway.sas_last_event_code ?? "")}
</p>

<p class="gateways__data">
    ${escapeHtml(gateway.sas_last_event_at ?? "")}
</p>

<p class="gateways__data">
    ${escapeHtml(gateway.sas_last_seen_at ?? "")}
</p>
            <p class="gateways__data">${escapeHtml(gateway.authorization_status ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.connection_status ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_status ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_protocol ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_connection_type ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_connection_version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.machine_connection_config ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.heartbeat_interval ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.last_seen_at ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.last_ip ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.last_version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.uptime ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.temperature ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.authorized_at ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.authorized_by ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.rejected_at ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.disabled_at ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.disabled_reason ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.created_at ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.updated_at ?? "")}</p>
        `;
        gatewaysDataContainer.appendChild(row);
    });
};

/* =========================
   Abrir modal
========================= */

const openGatewayModal = (gateway) => {
    selectedGateway = gateway;
    gatewayModalTitleContainer.innerHTML = "";
    const title = new Title({
        text: gateway.device_id ?? "Gateway",
    });
    title.render(gatewayModalTitleContainer);
    renderResumeData();
    gatewayModalContainer.classList.add("gateways__modal--active");
};

/* =========================
   Resumen
========================= */

const renderResumeData = () => {
    if (!selectedGateway) {
        return;
    }
    const gateway = selectedGateway;
    gatewayModalMainContainer.innerHTML = `
        <div class="gatewaysResume__data-row">

            <p class="gateways__resume-data">
                <span class="gateways__label">ID:</span>
                ${escapeHtml(gateway.id ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Device ID:</span>
                ${escapeHtml(gateway.device_id ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Nombre:</span>
                ${escapeHtml(gateway.name ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Rol:</span>
                ${escapeHtml(gateway.role ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Hostname:</span>
                ${escapeHtml(gateway.hostname ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">IP:</span>
                ${escapeHtml(gateway.ip ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">MAC:</span>
                ${escapeHtml(gateway.mac ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Arquitectura:</span>
                ${escapeHtml(gateway.architecture ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Sistema Operativo:</span>
                ${escapeHtml(gateway.operating_system ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Versión:</span>
                ${escapeHtml(gateway.version ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Firmware:</span>
                ${escapeHtml(gateway.firmware_version ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Número de serie:</span>
                ${escapeHtml(gateway.serial_number ?? "")}
            </p>

            <p class="gateways__resume-data">
    <span class="gateways__label">Máquina:</span>
    ${escapeHtml(gateway.machine_name ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">SAS:</span>
    ${gateway.sas_online === 1 ? "Online" : gateway.sas_online === 0 ? "Offline" : "Desconocido"}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Dirección SAS:</span>
    ${escapeHtml(gateway.sas_address ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Puerta:</span>
    ${gateway.door_open === 1 ? "Abierta" : gateway.door_open === 0 ? "Cerrada" : "Desconocido"}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Último evento SAS:</span>
    ${escapeHtml(gateway.sas_last_event_name ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Código SAS:</span>
    ${escapeHtml(gateway.sas_last_event_code ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Fecha evento SAS:</span>
    ${escapeHtml(gateway.sas_last_event_at ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Última comunicación SAS:</span>
    ${escapeHtml(gateway.sas_last_seen_at ?? "")}
</p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Autorización:</span>
                ${escapeHtml(gateway.authorization_status ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Conexión:</span>
                ${escapeHtml(gateway.connection_status ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Estado máquina:</span>
                ${escapeHtml(gateway.machine_status ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Protocolo:</span>
                ${escapeHtml(gateway.machine_protocol ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Tipo conexión:</span>
                ${escapeHtml(gateway.machine_connection_type ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Versión conexión:</span>
                ${escapeHtml(gateway.machine_connection_version ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Configuración:</span>
                ${escapeHtml(gateway.machine_connection_config ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Heartbeat:</span>
                ${escapeHtml(gateway.heartbeat_interval ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Último heartbeat:</span>
                ${escapeHtml(gateway.last_seen_at ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Última IP:</span>
                ${escapeHtml(gateway.last_ip ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Última versión:</span>
                ${escapeHtml(gateway.last_version ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Uptime:</span>
                ${escapeHtml(gateway.uptime ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Temperatura:</span>
                ${escapeHtml(gateway.temperature ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Autorizado:</span>
                ${escapeHtml(gateway.authorized_at ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Autorizado por:</span>
                ${escapeHtml(gateway.authorized_by ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Rechazado:</span>
                ${escapeHtml(gateway.rejected_at ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Deshabilitado:</span>
                ${escapeHtml(gateway.disabled_at ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Motivo:</span>
                ${escapeHtml(gateway.disabled_reason ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Creado:</span>
                ${escapeHtml(gateway.created_at ?? "")}
            </p>

            <p class="gateways__resume-data">
                <span class="gateways__label">Actualizado:</span>
                ${escapeHtml(gateway.updated_at ?? "")}
            </p>

        </div>
    `;
};

/* =========================
   Configuración
========================= */

const getConnectionConfig = () => {
    const configuration = selectedGateway?.machine_connection_config;
    if (!configuration) {
        return {};
    }
    if (typeof configuration === "object") {
        return configuration;
    }
    try {
        return JSON.parse(configuration);
    } catch {
        return {};
    }
};
const renderConfigurationData = () => {
    if (!selectedGateway) {
        return;
    }
    const config = getConnectionConfig();
    gatewayModalMainContainer.innerHTML = `
        <div class="gateway__configuration-data-content">

            <input
                type="number"
                id="heartbeatInterval"
                placeholder="Heartbeat interval"
                min="10"
                max="300"
                value="${escapeHtml(selectedGateway.heartbeat_interval ?? "")}"
            >

            <input
                type="text"
                id="machineProtocol"
                placeholder="Machine protocol"
                value="${escapeHtml(selectedGateway.machine_protocol ?? "")}"
            >

            <input
                type="text"
                id="machineConnectionType"
                placeholder="Machine connection type"
                value="${escapeHtml(selectedGateway.machine_connection_type ?? "")}"
            >

            <input
                type="text"
                id="machineConnectionVersion"
                placeholder="Machine connection version"
                value="${escapeHtml(selectedGateway.machine_connection_version ?? "")}"
            >

            <input
                type="text"
                id="connectionPort"
                placeholder="Port"
                value="${escapeHtml(config.port ?? "")}"
            >

            <input
                type="number"
                id="connectionBaudRate"
                placeholder="Baud rate"
                value="${escapeHtml(config.baudRate ?? "")}"
            >

            <input
                type="text"
                id="connectionParity"
                placeholder="Parity"
                value="${escapeHtml(config.parity ?? "")}"
            >

            <button
                type="button"
                id="saveGatewayConfiguration"
            >
                Guardar configuración
            </button>

        </div>
    `;
    const saveButton = gatewayModalMainContainer.querySelector(
        "#saveGatewayConfiguration",
    );
    saveButton.addEventListener("click", updateGatewayConfiguration);
};
const updateGatewayConfiguration = async () => {
    if (!selectedGateway) {
        return;
    }
    const heartbeatInterval = Number(
        gatewayModalMainContainer.querySelector("#heartbeatInterval").value,
    );
    const machineProtocol = gatewayModalMainContainer
        .querySelector("#machineProtocol")
        .value.trim();
    const machineConnectionType = gatewayModalMainContainer
        .querySelector("#machineConnectionType")
        .value.trim();
    const machineConnectionVersion = gatewayModalMainContainer
        .querySelector("#machineConnectionVersion")
        .value.trim();
    const port = gatewayModalMainContainer
        .querySelector("#connectionPort")
        .value.trim();
    const baudRate = Number(
        gatewayModalMainContainer.querySelector("#connectionBaudRate").value,
    );
    const parity = gatewayModalMainContainer
        .querySelector("#connectionParity")
        .value.trim();
    if (
        !Number.isInteger(heartbeatInterval) ||
        heartbeatInterval < 10 ||
        heartbeatInterval > 300
    ) {
        gatewaysAlertModal.open(
            "El heartbeat debe estar entre 10 y 300 segundos",
        );
        return;
    }
    const body = {
        heartbeatInterval,
        machineProtocol: machineProtocol || null,
        machineConnectionType: machineConnectionType || null,
        machineConnectionVersion: machineConnectionVersion || null,
        machineConnectionConfig: {
            port: port || null,
            baudRate: baudRate || null,
            parity: parity || null,
        },
    };
    try {
        const response = await fetch(
            `${API_URL}/gateway/${escapeHtml(selectedGateway.id)}`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(body),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            gatewaysAlertModal.open(data.message);
            return;
        }
        selectedGateway = data.data.gateway;
        gatewaysAlertModal.open("Configuración actualizada correctamente");
        renderConfigurationData();
        await getGatewaysData();
    } catch (error) {
        console.error(error);
        gatewaysAlertModal.open(error.message);
    }
};

/* =========================
   Autorización
========================= */

const renderMachineData = () => {
    if (!selectedGateway) return;
    gatewayModalMainContainer.replaceChildren();
    const machineForm = new GatewayMachineForm(selectedGateway);
    machineForm.render(gatewayModalMainContainer);
    machineForm.form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!machineForm.form.reportValidity()) return;
        machineForm.saveButton.disabled = true;
        try {
            const response = await fetch(
                `${API_URL}/gateway/${selectedGateway.id}/machine-configuration`,
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(machineForm.getValues()),
                },
            );
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.message || "No se guardaron los datos.");
            selectedGateway = data.data.gateway;
            await getGatewaysData();
            gatewaysAlertModal.open(
                "Datos de máquina guardados. Ya puedes autorizar el gateway en Autorización.",
            );
        } catch (error) {
            gatewaysAlertModal.open(error.message);
        } finally {
            machineForm.saveButton.disabled = false;
        }
    });
};
machineDataMenu.text.addEventListener("click", renderMachineData);

const renderAuthorizationData = () => {
    if (!selectedGateway) {
        return;
    }
    gatewayModalMainContainer.innerHTML = `
        <div class="gateway__authorization-container">

            <p>
                Estado actual:
                ${escapeHtml(selectedGateway.authorization_status ?? "")}
            </p>

            <select id="authorizationStatus">
                <option value="pending">
                    Pendiente
                </option>

                <option value="authorized">
                    Autorizar
                </option>

                <option value="rejected">
                    Rechazar
                </option>

                <option value="disabled">
                    Deshabilitar
                </option>
            </select>

            <input
                type="text"
                id="disabledReason"
                placeholder="Motivo de deshabilitación"
            >

            <button
                type="button"
                id="saveAuthorization"
            >
                Guardar autorización
            </button>

        </div>
    `;
    const statusSelect = gatewayModalMainContainer.querySelector(
        "#authorizationStatus",
    );
    statusSelect.querySelector('[value="authorized"]').disabled =
        !selectedGateway.configuration_complete;
    if (!selectedGateway.configuration_complete) {
        const instruction = document.createElement("p");
        instruction.textContent =
            "Antes de autorizar, guarda número de serie, zona, fabricante y nombre en Datos de máquina. El modelo es opcional.";
        gatewayModalMainContainer.prepend(instruction);
    }
    statusSelect.value = selectedGateway.authorization_status ?? "pending";
    const saveButton =
        gatewayModalMainContainer.querySelector("#saveAuthorization");
    saveButton.addEventListener("click", updateGatewayAuthorization);
};
const updateGatewayAuthorization = async () => {
    if (!selectedGateway) {
        return;
    }
    const authorizationStatus = gatewayModalMainContainer.querySelector(
        "#authorizationStatus",
    ).value;
    if (
        authorizationStatus === "authorized" &&
        !selectedGateway.configuration_complete
    ) {
        gatewaysAlertModal.open(
            "Primero guarda los datos obligatorios de la máquina.",
        );
        return;
    }
    const disabledReason = gatewayModalMainContainer
        .querySelector("#disabledReason")
        .value.trim();
    const body = {
        authorizationStatus,
    };
    if (authorizationStatus === "disabled") {
        if (!disabledReason) {
            gatewaysAlertModal.open(
                "Debes indicar el motivo de deshabilitación",
            );
            return;
        }
        body.disabledReason = disabledReason;
    }
    try {
        const response = await fetch(
            `${API_URL}/gateway/${escapeHtml(selectedGateway.id)}/authorization`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(body),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            gatewaysAlertModal.open(data.message);
            return;
        }
        selectedGateway = data.data.gateway;
        gatewaysAlertModal.open("Autorización actualizada correctamente");
        renderAuthorizationData();
        await getGatewaysData();
    } catch (error) {
        console.error(error);
        gatewaysAlertModal.open(error.message);
    }
};

/* =========================
   Comandos
========================= */

const renderCommandsData = () => {
    if (!selectedGateway) {
        return;
    }
    gatewayModalMainContainer.innerHTML = `
        <div class="gateway__commands-container">

            <button data-command="READ_RFID">
                Leer RFID
            </button>

            <button data-command="READ_SYSTEM_INFO">
                Leer información
            </button>

            <button data-command="SYNC_TIME">
                Sincronizar hora
            </button>

            <button data-command="UPDATE_CONFIGURATION">
                Aplicar configuración
            </button>

            <button data-command="REBOOT">
                Reiniciar
            </button>

            <button data-command="SHUTDOWN">
                Apagar
            </button>

        </div>
    `;
    const buttons =
        gatewayModalMainContainer.querySelectorAll("[data-command]");
    buttons.forEach((button) => {
        button.addEventListener("click", () => {
            sendGatewayCommand(button.dataset.command);
        });
    });
};
const sendGatewayCommand = async (command) => {
    if (!selectedGateway) {
        return;
    }
    const body = {
        command,
        payload: null,
    };
    if (command === "UPDATE_CONFIGURATION") {
        body.payload = {
            heartbeatInterval: selectedGateway.heartbeat_interval,
            machineProtocol: selectedGateway.machine_protocol,
            machineConnectionType: selectedGateway.machine_connection_type,
            machineConnectionVersion:
                selectedGateway.machine_connection_version,
            machineConnectionConfig: getConnectionConfig(),
        };
    }
    try {
        const response = await fetch(
            `${API_URL}/gateway/${escapeHtml(selectedGateway.id)}/commands`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(body),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            gatewaysAlertModal.open(data.message);
            return;
        }
        gatewaysAlertModal.open("Comando creado correctamente");
    } catch (error) {
        console.error(error);
        gatewaysAlertModal.open(error.message);
    }
};
const renderMachineStatusData = () => {
    if (!selectedGateway) {
        return;
    }
    gatewayModalMainContainer.innerHTML = `
        <div class="gateway__machine-status-container">

            <p>
                Estado actual:
                ${escapeHtml(selectedGateway.machine_status ?? "")}
            </p>

            <select id="machineStatus">

                <option value="not_configured">
                    No configurada
                </option>

                <option value="connected">
                    Conectada
                </option>

                <option value="disconnected">
                    Desconectada
                </option>

                <option value="maintenance">
                    Mantenimiento
                </option>

                <option value="error">
                    Error
                </option>

                <option value="disabled">
                    Deshabilitada
                </option>

            </select>

            <button
                type="button"
                id="saveMachineStatus"
            >
                Guardar estado
            </button>

        </div>
    `;
    const status = gatewayModalMainContainer.querySelector("#machineStatus");
    status.value = selectedGateway.machine_status ?? "not_configured";
    gatewayModalMainContainer
        .querySelector("#saveMachineStatus")
        .addEventListener("click", updateMachineStatus);
};
const updateMachineStatus = async () => {
    if (!selectedGateway) {
        return;
    }
    const machineStatus =
        gatewayModalMainContainer.querySelector("#machineStatus").value;
    try {
        const response = await fetch(
            `${API_URL}/gateway/${escapeHtml(selectedGateway.id)}/machine-status`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    machineStatus,
                }),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            gatewaysAlertModal.open(data.message);
            return;
        }
        if (data.data?.machine) {
            selectedGateway.machine_status = data.data.machine.status;
        }
        gatewaysAlertModal.open("Estado actualizado correctamente");
        renderMachineStatusData();
        await getGatewaysData();
    } catch (error) {
        console.error(error);
        gatewaysAlertModal.open(error.message);
    }
};

/* =========================
   Listeners del modal
========================= */

resumeMenu.text.addEventListener("click", renderResumeData);
configurationMenu.text.addEventListener("click", renderConfigurationData);
authorizationMenu.text.addEventListener("click", renderAuthorizationData);
commandsMenu.text.addEventListener("click", renderCommandsData);
machineStatusMenu.text.addEventListener("click", renderMachineStatusData);

/* =========================
   Seleccionar gateway
========================= */

gatewaysDataContainer.addEventListener("click", (event) => {
    const row = event.target.closest(".gateways__data-row");
    if (!row) {
        return;
    }
    const gatewayId = Number(row.dataset.gatewayId);
    const gateway = gatewaysList.find((item) => {
        return Number(item.id) === gatewayId;
    });
    if (!gateway) {
        return;
    }
    openGatewayModal(gateway);
});

/* =========================
   Cerrar modal
========================= */

gatewayModalContainer.addEventListener("click", (event) => {
    if (event.target !== gatewayModalContainer) {
        return;
    }
    gatewayModalContainer.classList.remove("gateways__modal--active");
    selectedGateway = null;
});

/* =========================
   Inicio
========================= */

getGatewaysData();
