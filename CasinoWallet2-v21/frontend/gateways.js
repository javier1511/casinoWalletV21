import "./PageSession.js";
import GatewayMachineForm, { gatewayMachineDisplayName } from "./GatewayMachineForm.js";
import GatewayInstallationPanel from "./GatewayInstallationPanel.js";
import { apiFetch as fetch, hasPermission } from "./ApiFetch.js";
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
let activeMachineForm = null;
let activeInstallationPanel = null;
let gatewaysRequestsPending = 0;
let gatewaysRequestSequence = 0;

const clearActiveInstallationPanel = () => {
    if (activeInstallationPanel) {
        activeInstallationPanel.destroy();
        activeInstallationPanel = null;
    }
};

const setActiveModalMenu = (menuItem) => {
    for (const el of gatewayModalMenuContainer.querySelectorAll(".gateways__modal-menu")) {
        el.classList.toggle("gateways__modal-menu--active", el === menuItem?.text);
    }
};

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

/* Alta de Raspberry. La credencial se entrega una sola vez al administrador. */
const createProvisioningButton = document.createElement("button");
createProvisioningButton.type = "button";
createProvisioningButton.textContent = "Crear credencial de Raspberry";
createProvisioningButton.hidden = !hasPermission("gateways_admin");
reportTextContainer.appendChild(createProvisioningButton);
createProvisioningButton.addEventListener("click", () => {
    clearActiveInstallationPanel();
    selectedGateway = null;
    activeMachineForm = null;
    gatewayModalTitleContainer.innerHTML = "";
    const wizardTitle = new Title({ text: "Nueva Raspberry / Credencial" });
    wizardTitle.render(gatewayModalTitleContainer);
    const wizardClose = document.createElement("button");
    wizardClose.type = "button";
    wizardClose.className = "gateways__modal-close";
    wizardClose.setAttribute("aria-label", "Cerrar modal");
    wizardClose.textContent = "✕";
    wizardClose.addEventListener("click", () => {
        clearActiveInstallationPanel();
        gatewayModalContainer.classList.remove("gateways__modal--active");
        selectedGateway = null;
        activeMachineForm = null;
    });
    gatewayModalTitleContainer.appendChild(wizardClose);
    gatewayModalMenuContainer.hidden = true;
    gatewayModalContainer.classList.add("gateways__modal--active");
    gatewayModalMainContainer.innerHTML = `
        <form class="gateway__machine-form" id="gatewayProvisioningForm">
            <label>IP de la Raspberry <input name="ip" required placeholder="192.168.1.106" autocomplete="off"></label>
            <p>El servidor asignará automáticamente un Device ID único, puerto 3001, la clave y su URL de conexión. Al generarla se abrirá la interfaz de instalación y reprovisionamiento.</p>
            <details>
                <summary>Opciones avanzadas (opcional)</summary>
                <label>Device ID <input name="deviceId" pattern="[a-zA-Z0-9][a-zA-Z0-9_\\-]{2,79}" placeholder="Automático"></label>
                <label>Puerto <input name="port" type="number" min="1024" max="65535" value="3001" required></label>
                <label>Red <select name="networkMode"><option value="dhcp">DHCP (conservar la red)</option><option value="static">IPv4 fija por Ethernet</option></select></label>
                <label>Prefijo IPv4 (para fija) <input name="prefix" type="number" min="8" max="30" value="24"></label>
                <label>Puerta de enlace (para fija) <input name="gateway" placeholder="192.168.1.1"></label>
                <label>DNS (para fija) <input name="dns" placeholder="192.168.1.1"></label>
                <label>URL del backend para Raspberry <input name="apiUrl" type="url" placeholder="Detectar automáticamente"></label>
            </details>
            <button type="submit">Generar credencial y abrir instalador</button>
        </form>`;
    const form = gatewayModalMainContainer.querySelector("#gatewayProvisioningForm");
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const values = new FormData(form);
        const apiUrl=String(values.get("apiUrl")||"").trim();
        const network = {networkMode:values.get("networkMode"),prefix:values.get("prefix"),gateway:String(values.get("gateway")||"").trim(),dns:String(values.get("dns")||"").trim()};
        const button = form.querySelector("button");
        button.disabled = true;
        try {
            const response = await fetch(`${API_URL}/gateway/provisioning/credentials`, {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({deviceId:String(values.get("deviceId")||"").trim()||undefined, ip:String(values.get("ip")||"").trim(), port:Number(values.get("port")), apiUrl:apiUrl||undefined, autoBackend:true,...network}),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message);
            await getGatewaysData();
            const id = Number(result.data.gatewayId);
            const createdGateway = gatewaysList.find(row => Number(row.id) === id) ?? {
                id,
                device_id: result.data.deviceId,
                ip: result.data.ip,
                authorization_status: "pending",
                provisioning: { assignedIp: result.data.ip, port: result.data.port, reportedAt: null, ready: false, missing: [] },
            };
            openGatewayModal(createdGateway, { initialTab: "installation", freshCredentials: result.data });
        } catch (error) {
            gatewaysAlertModal.open(error.message);
            button.disabled = false;
        }
    });
});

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
const installationMenu = new TextContent({
    parraf: "Instalación",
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
installationMenu.render(gatewayModalMenuContainer);
configurationMenu.render(gatewayModalMenuContainer);
const machineDataMenu = new TextContent({
    parraf: "Datos de máquina",
    className: "gateways__modal-menu",
});
machineDataMenu.render(gatewayModalMenuContainer);
const diagnosticMenu = new TextContent({parraf:"Diagnóstico", className:"gateways__modal-menu"});
diagnosticMenu.render(gatewayModalMenuContainer);
const diagnosticLabels = {
    engine:"Motor SAS", ftdi:"Adaptador FTDI", sas:"Comunicación SAS", rfid:"Lector RFID", display:"Monitor", touch:"Pantalla táctil", calibration:"Calibración", history:"Identidad e historial", diagnostic_freshness:"Diagnóstico reciente", assigned_ip:"IP asignada", serial_number:"Número de serie", machine_identity:"Identidad de máquina", zone:"Zona de máquina", transfer_confirmation:"Confirmación de traslado", serialNumber:"Número de serie", manufacturer:"Fabricante", model:"Modelo", gameName:"Nombre del juego", gameId:"Código SAS", additionalGameId:"Código adicional", platform:"Plataforma SAS", sasVersion:"Versión SAS", assetNumber:"Número de activo",
};
const missingDiagnosticText = provisioning => provisioning.missing.map(field=>diagnosticLabels[field] ?? field).join(", ");
const freshAftReading = provisioning => {
    const aft = provisioning?.report?.aft;
    const age = Date.now() - Date.parse(aft?.updatedAt);
    return provisioning?.reportedAt && !provisioning.missing.includes("diagnostic_freshness") &&
        Number.isFinite(age) && age >= -5000 && age <= 60000 && aft.success === true ? aft : null;
};
const operatorAlertText = gateway => {
    const messages = [];
    const doorOpen = gateway.door_open === 1 || gateway.door_open === true;
    const doorClosed = gateway.door_open === 0 || gateway.door_open === false;
    if (doorOpen) messages.push("Puerta abierta: revisar gabinete.");
    const aft = freshAftReading(gateway.provisioning);
    if (aft && (aft.availableTransfers === 0 || aft.inHouseEnabled === false || aft.anyAftEnabled === false || aft.transferToMachine === false || aft.transferFromMachine === false)) {
        const allUnavailable = aft.availableTransfers === 0 || aft.inHouseEnabled === false || aft.anyAftEnabled === false || (aft.transferToMachine === false && aft.transferFromMachine === false);
        messages.push(allUnavailable ? "Transferencias AFT no disponibles en la última lectura." : aft.transferToMachine === false ? "Carga AFT no disponible en la última lectura." : "Retiro AFT no disponible en la última lectura.");
        if (!doorOpen && !doorClosed) messages.push("Puerta sin confirmación; revisar gabinete.");
    }
    return messages.join(" ");
};
const operatorAlertMarkup = (gateway, detail = false) => {
    const message = operatorAlertText(gateway);
    return message ? `<span class="gateways__operator-alert${detail ? " gateways__operator-alert--detail" : ""}"${detail ? ' role="status"' : ""}>${escapeHtml(message)}</span>` : "";
};
const operatorAlertSlotMarkup = gateway => `<div class="gateways__operator-alert-slot">${operatorAlertMarkup(gateway, true)}</div>`;
const renderAftDiagnostic = (container, provisioning) => {
    const aft = provisioning.report?.aft;
    const age = Date.now() - Date.parse(aft?.updatedAt);
    const status = document.createElement("p");
    if (!freshAftReading(provisioning)) {
        status.textContent = "Carga AFT: Sin comprobación LP74 reciente y válida.";
    } else if (aft.inHouseEnabled === true && aft.anyAftEnabled === true && aft.transferToMachine === true && aft.availableTransfers > 0) {
        status.textContent = "Carga AFT: Habilitada en la última lectura LP74.";
    } else {
        status.textContent = "Carga AFT: No disponible en la última lectura LP74. Puede ser temporal.";
    }
    container.appendChild(status);
    if (!aft) return;
    const flag = value => value === true ? "Sí" : value === false ? "No" : "Sin datos";
    const hex = value => Number.isInteger(value) ? `0x${value.toString(16).toUpperCase().padStart(2, "0")}` : "Sin datos";
    const fields = [
        `Transferencias disponibles (LP74): ${hex(aft.availableTransfers)}`,
        `Carga a máquina: ${flag(aft.transferToMachine)}`,
        `Retiro desde máquina: ${flag(aft.transferFromMachine)}`,
        `In-House: ${flag(aft.inHouseEnabled)}`,
        `AFT habilitado: ${flag(aft.anyAftEnabled)}`,
        `Estado AFT: ${hex(aft.aftStatus)}`,
        `Bloqueo de juego: ${hex(aft.gameLockStatus)}`,
        `Estado de retiro host: ${hex(aft.hostCashoutStatus)}`,
    ];
    const details = document.createElement("p");
    details.textContent = fields.join(" · ");
    container.appendChild(details);
    if (Number.isFinite(age)) {
        const date = document.createElement("p");
        date.textContent = `Última lectura AFT: ${new Date(aft.updatedAt).toLocaleString("es-MX")}`;
        container.appendChild(date);
    }
};
const renderDiagnosticSummary = (result, gateway) => {
    const provisioning = gateway.provisioning;
    result.innerHTML = operatorAlertSlotMarkup(gateway);
    if (!provisioning) {
        result.append("Gateway registrado mediante configuración anterior.");
        return;
    }
    const summary = document.createElement("p");
    summary.textContent = `IP asignada: ${provisioning.assignedIp} · ${!provisioning.reportedAt ? "Credencial creada, esperando el primer diagnóstico de la Raspberry" : provisioning.ready ? "Diagnóstico correcto" : "Pendiente: " + missingDiagnosticText(provisioning)}`;
    result.appendChild(summary);
    const date = document.createElement("p");
    date.textContent = `Último diagnóstico: ${provisioning.reportedAt ? new Date(provisioning.reportedAt).toLocaleString("es-MX") : "Sin conexión"}`;
    result.appendChild(date);
    if(provisioning.recalibrationRequestedAt && provisioning.recalibrationRequestedAt!==provisioning.report?.calibrationRequestId){
        const calibration=document.createElement("p");
        calibration.textContent="Recalibración solicitada: esperando que la Raspberry abra y complete el asistente de cinco puntos.";
        result.appendChild(calibration);
    }
    if(!provisioning.reportedAt){
        const waiting=document.createElement("p");
        waiting.textContent="Consulta la pantalla de estado de la Raspberry. Si ya terminó la instalación, comprueba que el servicio casino-node esté activo y conectado al servidor. Esta pantalla se actualiza automáticamente cada 15 segundos.";
        result.appendChild(waiting);
        const reprovCallout = document.createElement("div");
        reprovCallout.className = "gw-install__diag-callout";
        const reprovTitle = document.createElement("strong");
        reprovTitle.textContent = "¿Esta Raspberry ya tenía casino-node instalado?";
        const reprovDesc = document.createElement("p");
        reprovDesc.textContent = "Cambiar /boot/firmware/casino-node.env en la microSD no actualiza automáticamente /opt/casino-node/.env por seguridad: el servicio sigue usando la credencial anterior hasta reprovisionarlo.";
        const reprovBtn = document.createElement("button");
        reprovBtn.type = "button";
        reprovBtn.className = "gw-install__btn gw-install__btn--primary";
        reprovBtn.textContent = "Abrir asistente de instalación / reprovisionamiento";
        reprovBtn.addEventListener("click", () => {
            void renderInstallationData();
        });
        reprovCallout.append(reprovTitle, reprovDesc, reprovBtn);
        result.appendChild(reprovCallout);
    }
    const hasBindingConflict = Boolean(
        provisioning.report?.binding &&
            provisioning.report?.checks?.history === false &&
            !provisioning.transfer,
    );
    if (provisioning.requiresTransfer || hasBindingConflict) {
        const transferStatus = document.createElement("p");
        transferStatus.setAttribute("role", "status");
        transferStatus.textContent = provisioning.report?.transferSafe === true
            ? "Traslado disponible: el diagnóstico local confirma que no hay crédito ni evidencia pendiente. Comprueba además la conciliación en la base anterior antes de preparar el traslado."
            : "Traslado bloqueado: se necesita un diagnóstico reciente, crédito SAS verificado en cero y ninguna entrega u operación local pendiente. Revisa las comprobaciones y concilia la base anterior; el historial se conserva.";
        result.appendChild(transferStatus);
    }
    if (provisioning.transfer) {
        const transferProgress = document.createElement("p");
        transferProgress.setAttribute("role", "status");
        transferProgress.textContent =
            "Traslado conciliado en curso: guarda los datos obligatorios en Datos de máquina (si falta) y espera ~15 segundos a que la Raspberry confirme la nueva asignación.";
        result.appendChild(transferProgress);
    }
    if (
        provisioning.reportedAt &&
        !provisioning.report?.binding &&
        provisioning.report?.checks?.history === false
    ) {
        const missingBinding = document.createElement("div");
        missingBinding.className = "gw-install__diag-callout";
        const missingBindingTitle = document.createElement("strong");
        missingBindingTitle.textContent =
            "Identidad e historial pendiente sin vínculo local (machine-binding.json)";
        const missingBindingDesc = document.createElement("p");
        missingBindingDesc.textContent =
            "La Raspberry conserva historial local SAS de una base anterior, pero no tiene el archivo machine-binding.json necesario para habilitar el traslado conciliado. Ejecuta de nuevo el reprovisionamiento por SSH desde Instalación para restaurar su respaldo automáticamente.";
        const missingBindingBtn = document.createElement("button");
        missingBindingBtn.type = "button";
        missingBindingBtn.className = "gw-install__btn gw-install__btn--primary";
        missingBindingBtn.textContent = "Ir a Instalación para restaurar vínculo";
        missingBindingBtn.addEventListener("click", () => {
            void renderInstallationData();
        });
        missingBinding.append(missingBindingTitle, missingBindingDesc, missingBindingBtn);
        result.appendChild(missingBinding);
    }
    if(gateway.machine_id) {
        const identity=document.createElement("p");
        identity.textContent=`Máquina #${gateway.machine_id}: ${gateway.machine_name ?? "Sin nombre"}`;
        result.appendChild(identity);
    } else if (provisioning.suggestedMachineName) {
        const suggestion = document.createElement("p");
        suggestion.textContent = `Nombre de máquina: ${gatewayMachineDisplayName(gateway)}`;
        result.appendChild(suggestion);
    }
    for (const [field,value] of Object.entries(provisioning.report?.identity ?? {})) {
        const row = document.createElement("p");
        row.textContent = `${diagnosticLabels[field] ?? field}: ${value ?? "No detectado"}`;
        result.appendChild(row);
    }
    for (const [field,value] of Object.entries(provisioning.report?.checks ?? {})) {
        const row = document.createElement("p");
        row.textContent = `${diagnosticLabels[field] ?? field}: ${value ? "Correcto" : "Pendiente"}`;
        result.appendChild(row);
    }
    const aftDiagnostics = document.createElement("div");
    aftDiagnostics.className = "gateways__aft-diagnostics";
    renderAftDiagnostic(aftDiagnostics, provisioning);
    result.appendChild(aftDiagnostics);
    for (const [peripheral, details] of Object.entries(provisioning.report?.hardware ?? {})) {
        const row = document.createElement("p");
        const diagnostics = Object.entries(details)
            .map(([key, value]) => `${key}=${value ?? "No detectado"}`)
            .join(" · ");
        row.textContent = `${peripheral}: ${diagnostics}`;
        result.appendChild(row);
    }
};
const renderDiagnosticData = async () => {
    if (!selectedGateway) return;
    clearActiveInstallationPanel();
    setActiveModalMenu(diagnosticMenu);
    const id = selectedGateway.id;
    const previousContent = gatewayModalMainContainer.firstElementChild;
    const response = await fetch(`${API_URL}/gateway/${id}`);
    const data = await response.json();
    if (selectedGateway?.id !== id || gatewayModalMainContainer.firstElementChild !== previousContent) return;
    if (!response.ok) return gatewaysAlertModal.open(data.message);
    selectedGateway = data.data.gateway;
    const provisioning = selectedGateway.provisioning;
    const currentSummary = gatewayModalMainContainer.querySelector("[data-gateway-diagnostic-summary]");
    if (currentSummary) {
        renderDiagnosticSummary(currentSummary, selectedGateway);
        syncDiagnosticTransferForm(selectedGateway);
        return;
    }
    gatewayModalMainContainer.replaceChildren();
    const result = document.createElement("div");
    result.dataset.gatewayDiagnosticSummary = "";
    renderDiagnosticSummary(result, selectedGateway);
    gatewayModalMainContainer.appendChild(result);
    if (!provisioning) return;
    const button = document.createElement("button"); button.textContent = "Solicitar diagnóstico";
    button.addEventListener("click", async () => {
        const reply = await fetch(`${API_URL}/gateway/${selectedGateway.id}/diagnostic`, {method:"POST"});
        const body = await reply.json(); gatewaysAlertModal.open(body.message);
    });
    const refresh = document.createElement("button"); refresh.type="button"; refresh.textContent="Actualizar diagnóstico";
    refresh.addEventListener("click",renderDiagnosticData);
    const recalibrate = document.createElement("button"); recalibrate.type="button"; recalibrate.textContent="Recalibrar pantalla";
    recalibrate.addEventListener("click", async () => {
        const reply=await fetch(`${API_URL}/gateway/${selectedGateway.id}/diagnostic`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({recalibrate:true})});
        const data=await reply.json(); gatewaysAlertModal.open(data.message);
        if(reply.ok) await renderDiagnosticData();
    });
    const testRfid=document.createElement("button"); testRfid.type="button";testRfid.textContent="Probar lector RFID";
    testRfid.addEventListener("click",async()=>{
        const id=selectedGateway.id;
        testRfid.disabled=true;
        testRfid.textContent="Comprobando lector…";
        try{
            const reply=await fetch(`${API_URL}/gateway/${id}/diagnostic`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({rfid:true})});
            const response=await reply.json();
            if(!reply.ok) throw Error(response.message);
            const requested=response.data.requestedAt;
            for(let attempt=0;attempt<12;attempt++){
                await new Promise(resolve=>setTimeout(resolve,4000));
                const update=await fetch(`${API_URL}/gateway/${id}`);
                const body=await update.json();
                if(!update.ok) throw Error(body.message);
                const diagnostic=body.data.gateway.provisioning;
                if(diagnostic?.reportedAt>=requested){
                    if (selectedGateway?.id === id && testRfid.isConnected) {
                        await renderDiagnosticData();
                        const info = diagnostic.report?.hardware?.rfid;
                        const reasons = {
                            PCSC_ENUMERATION_FAILED: "No respondió la enumeración PC/SC",
                            PCSC_ACR122_NOT_FOUND: "No se encontró un ACR122U",
                            PCSC_PERMISSION_DENIED: "El lector fue detectado, pero falta permiso PC/SC",
                        };
                        const message = diagnostic.report?.checks?.rfid
                            ? "Lector RFID correcto: detectado y autorizado."
                            : `Lector RFID pendiente: ${reasons[info?.reason] ?? "la Raspberry no ha confirmado acceso"}${info?.reader ? " (" + info.reader + ")" : ""}.`;
                        gatewaysAlertModal.open(message);
                    }
                    return;
                }
            }
            if(selectedGateway?.id===id)gatewaysAlertModal.open("La Raspberry no envió un diagnóstico nuevo. Comprueba su conexión.");
        }catch(error){gatewaysAlertModal.open(error.message);}
        finally{testRfid.disabled=false;testRfid.textContent="Probar lector RFID";}
    });
    gatewayModalMainContainer.append(button,refresh,recalibrate,testRfid);
    syncDiagnosticTransferForm(selectedGateway);
};
const syncDiagnosticTransferForm = (gateway) => {
    const provisioning = gateway.provisioning;
    const existingForm = gatewayModalMainContainer.querySelector("[data-gateway-transfer-form]");
    if (!(provisioning?.report?.binding && !provisioning.report?.checks?.history && provisioning.report?.transferSafe && !provisioning.transfer)) {
        existingForm?.remove();
        return;
    }
    if (!existingForm) {
        const form=document.createElement("form"); form.className="gateway__machine-form";
        form.dataset.gatewayTransferForm = "";
        const label=document.createElement("label"); label.textContent="Describe cómo comprobaste que la máquina/base anterior quedó conciliada.";
        const reason=document.createElement("textarea"); reason.required=true; reason.minLength=10; reason.maxLength=250;
        const approve=document.createElement("button"); approve.type="submit"; approve.textContent="Preparar traslado (conservar historial)";
        form.append(label,reason,approve);
        form.addEventListener("submit",async event=>{
            event.preventDefault();
            const result=await fetch(`${API_URL}/gateway/${selectedGateway.id}/transfer`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reason:reason.value})});
            const data=await result.json(); gatewaysAlertModal.open(data.message);
            if (result.ok) { await getGatewaysData(); selectedGateway=gatewaysList.find(row=>row.id===selectedGateway.id); renderMachineData(); }
        });
        gatewayModalMainContainer.appendChild(form);
    }
};
diagnosticMenu.text.addEventListener("click",renderDiagnosticData);
authorizationMenu.render(gatewayModalMenuContainer);
commandsMenu.render(gatewayModalMenuContainer);
machineStatusMenu.render(gatewayModalMenuContainer);

const renderInstallationData = async ({ freshCredentials = null } = {}) => {
    if (!selectedGateway) return;
    clearActiveInstallationPanel();
    setActiveModalMenu(installationMenu);
    const panel = new GatewayInstallationPanel({
        gateway: selectedGateway,
        apiUrl: API_URL,
        fetchImpl: fetch,
        alertModal: gatewaysAlertModal,
        canAdmin: hasPermission("gateways_admin"),
        freshCredentials,
        onGatewayUpdated: (updatedGateway) => {
            selectedGateway = updatedGateway;
            void getGatewaysData({ silent: true });
        },
        onOpenDiagnostic: () => {
            void renderDiagnosticData();
        },
        onOpenAuthorization: () => {
            authorizationMenu.text.click();
        },
    });
    activeInstallationPanel = panel;
    await panel.render(gatewayModalMainContainer);
};
installationMenu.text.addEventListener("click", () => {
    void renderInstallationData();
});

/* =========================
   Obtener gateways
========================= */

const getGatewaysData = async ({silent = false} = {}) => {
    if (silent && gatewaysRequestsPending) return;
    const requestSequence = ++gatewaysRequestSequence;
    gatewaysRequestsPending++;
    try {
        const response = await fetch(`${API_URL}/gateway`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (requestSequence !== gatewaysRequestSequence || !gatewaysDataContainer.isConnected) return;
        if (!response.ok) {
            if (!silent) gatewaysAlertModal.open(data.message);
            return;
        }
        gatewaysList = data.data?.gateways ?? [];
        renderGatewaysData(gatewaysList);
        const liveGateway = selectedGateway && gatewaysList.find(gateway => Number(gateway.id) === Number(selectedGateway.id));
        if (silent && liveGateway) {
            const previousGateway = selectedGateway;
            selectedGateway = liveGateway;
            const diagnosticSummary = gatewayModalMainContainer.querySelector("[data-gateway-diagnostic-summary]");
            if (diagnosticSummary) {
                renderDiagnosticSummary(diagnosticSummary, liveGateway);
                syncDiagnosticTransferForm(liveGateway);
            }
            if (gatewayModalMainContainer.querySelector("#authorizationStatus")) {
                updateAuthorizationAvailability(liveGateway, previousGateway);
            }
            if (activeMachineForm?.gatewayId === liveGateway.id) {
                activeMachineForm.form.updateGateway(liveGateway);
            }
            if (activeInstallationPanel && Number(activeInstallationPanel.gateway?.id) === Number(liveGateway.id)) {
                activeInstallationPanel.updateGateway(liveGateway);
            }
            const machineName = gatewayModalMainContainer.querySelector("[data-gateway-live-machine-name]");
            if (machineName) machineName.textContent = gatewayMachineDisplayName(liveGateway);
            const slot = gatewayModalMainContainer.querySelector(".gateways__operator-alert-slot");
            if (slot && slot.textContent !== operatorAlertText(liveGateway)) slot.innerHTML = operatorAlertMarkup(liveGateway, true);
            const door = gatewayModalMainContainer.querySelector("[data-gateway-live-door]");
            if (door) door.textContent = liveGateway.door_open === 1 ? "Abierta" : liveGateway.door_open === 0 ? "Cerrada" : "Desconocido";
            const sas = gatewayModalMainContainer.querySelector("[data-gateway-live-sas]");
            if (sas) sas.textContent = liveGateway.sas_online === 1 ? "Online" : liveGateway.sas_online === 0 ? "Offline" : "Desconocido";
        }
    } catch (error) {
        if (!silent) {
            console.error(error);
            gatewaysAlertModal.open(error.message);
        }
    } finally {
        gatewaysRequestsPending--;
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
            <p class="gateways__data">${escapeHtml(gateway.name ?? "")}${operatorAlertMarkup(gateway)}</p>
            <p class="gateways__data">${escapeHtml(gateway.role ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.hostname ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.ip ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.mac ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.architecture ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.operating_system ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.firmware_version ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gateway.serial_number ?? "")}</p>
            <p class="gateways__data">${escapeHtml(gatewayMachineDisplayName(gateway))}</p>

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

const openGatewayModal = (gateway, { initialTab = "resume", freshCredentials = null } = {}) => {
    clearActiveInstallationPanel();
    selectedGateway = gateway;
    activeMachineForm = null;
    gatewayModalMenuContainer.hidden = false;
    gatewayModalTitleContainer.innerHTML = "";
    const title = new Title({
        text: gateway.device_id ?? "Gateway",
    });
    title.render(gatewayModalTitleContainer);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "gateways__modal-close";
    closeBtn.setAttribute("aria-label", "Cerrar modal");
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => {
        clearActiveInstallationPanel();
        gatewayModalContainer.classList.remove("gateways__modal--active");
        selectedGateway = null;
        activeMachineForm = null;
    });
    gatewayModalTitleContainer.appendChild(closeBtn);
    gatewayModalContainer.classList.add("gateways__modal--active");
    if (initialTab === "installation") {
        void renderInstallationData({ freshCredentials });
    } else if (initialTab === "diagnostic") {
        void renderDiagnosticData();
    } else {
        renderResumeData();
    }
};

/* =========================
   Resumen
========================= */

const renderResumeData = () => {
    if (!selectedGateway) {
        return;
    }
    clearActiveInstallationPanel();
    setActiveModalMenu(resumeMenu);
    const gateway = gatewaysList.find(gateway => Number(gateway.id) === Number(selectedGateway.id)) ?? selectedGateway;
    gatewayModalMainContainer.innerHTML = `
        ${operatorAlertSlotMarkup(gateway)}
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
    <span data-gateway-live-machine-name>${escapeHtml(gatewayMachineDisplayName(gateway))}</span>
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">SAS:</span>
    <span data-gateway-live-sas>${gateway.sas_online === 1 ? "Online" : gateway.sas_online === 0 ? "Offline" : "Desconocido"}</span>
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Dirección SAS:</span>
    ${escapeHtml(gateway.sas_address ?? "")}
</p>

<p class="gateways__resume-data">
    <span class="gateways__label">Puerta:</span>
    <span data-gateway-live-door>${gateway.door_open === 1 ? "Abierta" : gateway.door_open === 0 ? "Cerrada" : "Desconocido"}</span>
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
    clearActiveInstallationPanel();
    setActiveModalMenu(configurationMenu);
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
    clearActiveInstallationPanel();
    setActiveModalMenu(machineDataMenu);
    gatewayModalMainContainer.replaceChildren();
    const gatewayId = selectedGateway.id;
    if (activeMachineForm?.gatewayId === gatewayId) {
        activeMachineForm.form.updateGateway(selectedGateway);
        activeMachineForm.form.render(gatewayModalMainContainer);
        return;
    }
    const machineForm = new GatewayMachineForm(selectedGateway);
    activeMachineForm = { gatewayId, form: machineForm };
    machineForm.render(gatewayModalMainContainer);
    machineForm.form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (machineForm.saveButton.disabled || !machineForm.form.reportValidity()) return;
        machineForm.setSaving(true);
        try {
            const response = await fetch(
                `${API_URL}/gateway/${gatewayId}/machine-configuration`,
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(machineForm.getValues()),
                },
            );
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.message || "No se guardaron los datos.");
            if (selectedGateway?.id === gatewayId && activeMachineForm?.form === machineForm) {
                selectedGateway = data.data.gateway;
                machineForm.updateGateway(selectedGateway);
            }
            await getGatewaysData();
            gatewaysAlertModal.open(
                data.data.gateway.provisioning && !data.data.gateway.provisioning.ready
                    ? "Datos de máquina guardados. Completa el diagnóstico antes de autorizar el gateway."
                    : "Datos de máquina guardados. Ya puedes autorizar el gateway en Autorización.",
            );
        } catch (error) {
            gatewaysAlertModal.open(error.message);
        } finally {
            machineForm.setSaving(false);
        }
    });
};
machineDataMenu.text.addEventListener("click", renderMachineData);

const renderAuthorizationData = () => {
    if (!selectedGateway) {
        return;
    }
    clearActiveInstallationPanel();
    setActiveModalMenu(authorizationMenu);
    gatewayModalMainContainer.innerHTML = `
        <p data-gateway-diagnostic-instruction hidden></p>
        <p data-gateway-machine-instruction hidden>Antes de autorizar, guarda número de serie, zona, fabricante y nombre en Datos de máquina. El modelo es opcional.</p>
        <div class="gateway__authorization-container">

            <p>
                Estado actual:
                <span data-gateway-authorization-state></span>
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
    statusSelect.value = selectedGateway.authorization_status ?? "pending";
    updateAuthorizationAvailability(selectedGateway);
    const saveButton =
        gatewayModalMainContainer.querySelector("#saveAuthorization");
    saveButton.addEventListener("click", updateGatewayAuthorization);
};
const updateAuthorizationAvailability = (gateway, previousGateway) => {
    const statusSelect = gatewayModalMainContainer.querySelector("#authorizationStatus");
    const provisioning = gateway.provisioning;
    const diagnosticPending = Boolean(provisioning && !provisioning.ready);
    statusSelect.querySelector('[value="authorized"]').disabled = !gateway.configuration_complete || diagnosticPending;
    gatewayModalMainContainer.querySelector("[data-gateway-machine-instruction]").hidden = Boolean(gateway.configuration_complete);
    const diagnosticInstruction = gatewayModalMainContainer.querySelector("[data-gateway-diagnostic-instruction]");
    diagnosticInstruction.hidden = !diagnosticPending;
    diagnosticInstruction.textContent = diagnosticPending ? `Diagnóstico pendiente: ${missingDiagnosticText(provisioning)}` : "";
    gatewayModalMainContainer.querySelector("[data-gateway-authorization-state]").textContent = gateway.authorization_status ?? "";
    if (previousGateway && statusSelect.value === previousGateway.authorization_status) {
        statusSelect.value = gateway.authorization_status ?? "pending";
    }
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
        (!selectedGateway.configuration_complete || (selectedGateway.provisioning && !selectedGateway.provisioning.ready))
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
    clearActiveInstallationPanel();
    setActiveModalMenu(commandsMenu);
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
    clearActiveInstallationPanel();
    setActiveModalMenu(machineStatusMenu);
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
authorizationMenu.text.addEventListener("click", async () => {
    if (!selectedGateway) return;
    if (!selectedGateway.provisioning) return renderAuthorizationData();
    try {
        const response = await fetch(`${API_URL}/gateway/${selectedGateway.id}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.message);
        selectedGateway = data.data.gateway;
        renderAuthorizationData();
    } catch (error) { gatewaysAlertModal.open(error.message); }
});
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
    clearActiveInstallationPanel();
    gatewayModalContainer.classList.remove("gateways__modal--active");
    selectedGateway = null;
    activeMachineForm = null;
});

/* =========================
   Inicio
========================= */

getGatewaysData();
const gatewaysLiveRefresh = window.setInterval(() => {
    if (!gatewaysDataContainer.isConnected) {
        window.clearInterval(gatewaysLiveRefresh);
        return;
    }
    if (document.visibilityState === "visible") void getGatewaysData({silent:true});
}, 15000);
window.addEventListener("pagehide", () => window.clearInterval(gatewaysLiveRefresh), {once:true});
