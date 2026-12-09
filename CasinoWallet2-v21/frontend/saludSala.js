import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { usingAuditReportSource } from "./ReportSource.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import AutoRefresh from "./AutoRefresh.js";
import RoomRiskMap from "./RoomRiskMap.js";
import { roomMachines, roomCounts, roomZones, sortRoomAlerts, machineKey, zoneName, stateNames, severityNames, alertStatusNames } from "./roomDashboardModel.js";
import "./PageSession.js";

const currency = new CurrencyFormatter();
const number = new NumberFormatter();
const dateTime = new DateTimeFormatter();
const $ = (id) => document.getElementById(id);
const own = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = String(text);
    return element;
};
renderMenu(document.querySelector(".menu-container"));
const auditSource = usingAuditReportSource();

const state = {
    health: null, alerts: [], history: [], machines: [], canAttend: false, alertScanAt: null,
    selectedAlertId: "", selectedMachineId: "", alertFresh: false,
    refreshing: false, attending: false, zone: "", attendDialogAlertId: "",
};
const map = new RoomRiskMap($("room-map"), {
    onSelect: (machine) => selectMachine(machine.id, true),
    onZoneSelect: (zone) => setZone(zone),
});

const request = async (path, options = {}) => {
    const response = await apiFetch(`${API_URL}/analytics/${path}`, options);
    const result = await response.json();
    if (!response.ok || result.ok !== true) throw new Error(result.message || "No se pudo consultar la operación.");
    return result.data;
};
function setStatus(message, error = false) {
    const status = $("page-status");
    status.textContent = message;
    status.classList.toggle("is-error", error);
    status.setAttribute("role", error ? "alert" : "status");
}
const selectedAlert = () => [...state.alerts, ...state.history].find((item) => machineKey(item.id) === state.selectedAlertId);
const selectedMachine = () => state.machines.find((item) => machineKey(item.id) === state.selectedMachineId);
const alertStatusLabel = (alert) => alert.status === "attended" && !state.alerts.some((item) => machineKey(item.id) === machineKey(alert.id)) ? "Atendida · revisión registrada" : alertStatusNames[alert.status] || alert.status;
const duration = (seconds) => {
    if (seconds == null || !Number.isFinite(Number(seconds))) return "Sin registro";
    const minutes = Math.max(0, Math.floor(seconds / 60));
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
const boolStatus = (value) => value == null ? "Sin verificar" : value ? "Sí" : "No";
const noteInput = $("room-note");

function selectAlert(alert, focus = true) {
    const nextId = machineKey(alert.id);
    if (nextId !== state.selectedAlertId) noteInput.value = "";
    state.selectedAlertId = nextId;
    state.selectedMachineId = machineKey(alert.machineId);
    const machine = selectedMachine();
    if (machine && state.zone && machine.zone !== state.zone) {
        state.zone = "";
        $("room-zone").value = "";
    }
    if (machine && !machine.alertCount && !["critical", "attention"].includes(machine.state)) $("room-only-alerts").checked = false;
    renderSelection();
    if (focus && machine) map.focusMachine(machine.id);
}

function selectMachine(id, focus = false) {
    const key = machineKey(id);
    const machine = state.machines.find((item) => machineKey(item.id) === key);
    if (!machine) return;
    const alert = machine.relatedAlerts[0];
    if (alert) {
        selectAlert(alert, focus);
        return;
    }
    if (state.selectedAlertId) noteInput.value = "";
    state.selectedMachineId = key;
    state.selectedAlertId = "";
    if (state.zone && machine.zone !== state.zone) {
        state.zone = "";
        $("room-zone").value = "";
    }
    if (!machine.alertCount && !["critical", "attention"].includes(machine.state)) $("room-only-alerts").checked = false;
    renderSelection();
    if (focus) map.focusMachine(machine.id);
}

function setZone(zone) {
    state.zone = zone == null ? "" : String(zone);
    $("room-zone").value = state.zone;
    const machine = selectedMachine();
    const alert = selectedAlert();
    if (state.zone && ((machine && machine.zone !== state.zone) || (alert?.zone && alert.zone !== state.zone))) {
        state.selectedAlertId = "";
        state.selectedMachineId = "";
        noteInput.value = "";
    }
    renderSelection();
    renderZones();
    renderInventory();
}

function renderKpis() {
    const counts = roomCounts(state.machines);
    const items = [
        ["total", "Máquinas", counts.total, "Inventario registrado"],
        ["available", "Disponibles", counts.available, "Operativas y sin sesión"],
        ["occupied", "Ocupadas", counts.activeSessions, "Con sesión activa, incluso con alerta"],
        ["offline", "Sin conexión", counts.disconnected, "Sin comunicación reciente"],
        ["maintenance", "Fuera de servicio", counts.outOfService, "Deshabilitadas o mantenimiento"],
        ["critical", "Incidencias", counts.incidents, `${number.format(counts.critical)} críticas · ${number.format(state.alerts.length)} alertas vigentes`],
    ];
    const container = $("summary");
    container.replaceChildren(...items.map(([kind, label, value, description]) => {
        const card = own("article", `room-kpi room-kpi--${kind}`);
        card.append(own("i", `room-state-dot ${kind}`), own("strong", "", state.health ? number.format(value) : "—"), own("span", "", label), own("small", "", state.health ? description : "Sin lectura"));
        return card;
    }));
    const zones = roomZones(state.machines);
    $("room-subtitle").textContent = state.health ? `Severidad operativa por máquina · ${number.format(counts.total)} máquinas · ${number.format(zones.length)} zonas${auditSource ? " · Base B (solo lectura)" : " · Actualización en vivo"}` : "Sin una lectura verificada de sala";
    const select = $("room-zone");
    select.replaceChildren(new Option(`Todas (${zones.length})`, ""), ...zones.map((zone) => new Option(`${zone.name} · ${number.format(zone.total)} máquinas`, zone.name)));
    if (!zones.some((zone) => zone.name === state.zone)) state.zone = "";
    select.value = state.zone;
}

function renderMap() {
    map.render({ machines: state.machines, selectedMachineId: state.selectedMachineId || null, zone: state.zone || null, onlyAlerts: $("room-only-alerts").checked });
}

function alertTitle(item) {
    return [severityNames[item.severity] || "Alerta", item.machineName || (item.machineId != null ? `Máquina ${item.machineId}` : "Sala")].filter(Boolean).join(" · ");
}

function alertButton(item, history = false) {
    const button = own("button", `room-alert-item room-alert-item--${item.severity || "info"}${machineKey(item.id) === state.selectedAlertId ? " is-selected" : ""}`);
    button.type = "button";
    button.setAttribute("aria-pressed", String(machineKey(item.id) === state.selectedAlertId));
    const icon = own("span", "room-alert-symbol", history ? "✓" : item.severity === "info" ? "i" : "!");
    icon.setAttribute("aria-hidden", "true");
    const body = own("span", "room-alert-body");
    body.append(own("strong", "", alertTitle(item)), own("span", "", item.message || item.code));
    if (history) {
        body.append(own("small", "", item.attendedAt ? `Atendida ${item.attendedBy ? "por " + item.attendedBy : ""} · ${dateTime.format(item.attendedAt)}` : `Resuelta · ${dateTime.format(item.resolvedAt)}`));
    } else {
        body.append(own("small", "", [item.machineId == null ? "General" : zoneName(item.zone), alertStatusLabel(item), dateTime.format(item.lastDetectedAt)].filter(Boolean).join(" · ")));
    }
    button.append(icon, body, own("span", "room-arrow", "›"));
    button.addEventListener("click", () => selectAlert(item));
    return button;
}

function renderAlerts() {
    const severity = $("room-severity").value;
    const status = $("room-alert-status").value;
    const matchesZone = (item) => !state.zone || item.machineId == null || zoneName(item.zone) === state.zone;
    const alerts = sortRoomAlerts(state.alerts).filter((item) => matchesZone(item) && (!severity || item.severity === severity) && (!status || item.status === status));
    $("room-alert-heading").textContent = `Alertas activas (${state.alertFresh || state.alerts.length ? number.format(alerts.length) : "—"})`;
    const notice = $("room-alert-notice");
    const scan = state.alertScanAt ? ` · Escaneo: ${dateTime.format(state.alertScanAt)}` : "";
    notice.textContent = !state.alertFresh ? `Alertas no verificadas o desactualizadas. Conservamos la última lectura disponible.${scan}` : (alerts.length ? `${alerts.filter((item) => item.status === "open").length} pendientes · ${alerts.filter((item) => item.status === "attended").length} atendidas y vigentes` : "Sin alertas para estos filtros.") + scan;
    const list = $("room-alerts");
    list.replaceChildren(...alerts.map((item) => alertButton(item)));
    const handled = [...state.alerts.filter((item) => item.attendedAt), ...state.history].filter(matchesZone);
    const unique = [...new Map(handled.map((item) => [machineKey(item.id), item])).values()]
        .sort((a, b) => String(b.attendedAt || b.resolvedAt || "").localeCompare(String(a.attendedAt || a.resolvedAt || "")));
    $("room-history").replaceChildren(...(unique.length ? unique.map((item) => alertButton(item, true)) : [own("p", "room-muted", "Sin historial para estos filtros.")]));
}

function field(list, label, value) {
    list.append(own("dt", "", label), own("dd", "", value == null || value === "" ? "Sin registro" : value));
}
function renderDetail() {
    const alert = selectedAlert();
    const machine = selectedMachine();
    const detail = $("room-detail");
    const oldInline = detail.querySelector(".room-machine-inline");
    const keepExpanded = oldInline?.open && detail.dataset.machineId === state.selectedMachineId;
    detail.dataset.machineId = state.selectedMachineId;
    detail.replaceChildren();
    $("room-attend").hidden = !(state.alertFresh && state.canAttend && alert?.status === "open" && state.alerts.some((item) => machineKey(item.id) === state.selectedAlertId));
    $("room-attend-button").disabled = state.attending || state.refreshing || !state.alertFresh;
    if (!alert && !machine) {
        detail.append(own("p", "room-muted", "Selecciona una máquina o alerta."));
        return;
    }
    const heading = own("div", `room-detail-heading ${alert ? "room-alert-item--" + alert.severity : ""}`);
    heading.append(own("strong", "", alert ? alertTitle(alert) : machine?.name || `Máquina ${machine?.id}`), own("span", "", alert?.message || stateNames[machine?.state]));
    detail.append(heading);
    const list = own("dl", "room-detail-fields");
    field(list, "Zona", machine?.zone || (alert?.machineId == null ? "Sala · general" : zoneName(alert.zone)));
    if (alert && machine && machine.zone !== zoneName(alert.zone)) field(list, "Zona detectada", zoneName(alert.zone));
    if (alert) {
        field(list, "Estado", alertStatusLabel(alert));
        field(list, "Detectada", dateTime.format(alert.firstDetectedAt));
        if (alert.lastDetectedAt !== alert.firstDetectedAt) field(list, "Última detección", dateTime.format(alert.lastDetectedAt));
        if (alert.attendedAt) {
            field(list, "Atendida", dateTime.format(alert.attendedAt));
            if (!auditSource) field(list, "Empleado", alert.attendedBy);
            if (!auditSource && alert.note) field(list, "Observación", alert.note);
        }
        if (alert.resolvedAt) field(list, "Resuelta", dateTime.format(alert.resolvedAt));
        const evidence = alert.details || {};
        if (evidence.amountCents != null) field(list, "Importe observado", currency.format(evidence.amountCents / 100));
        if (evidence.pendingAmountCents != null) field(list, "Saldo pendiente", currency.format(evidence.pendingAmountCents / 100));
        if (evidence.totalCents != null) field(list, "Crédito observado", currency.format(evidence.totalCents / 100));
        if (evidence.observedAt) field(list, "Lectura de evidencia", dateTime.format(evidence.observedAt));
        if (evidence.occurredAt) field(list, "Ocurrida", dateTime.format(evidence.occurredAt));
        if (evidence.lastSeenAt) field(list, "Último contacto registrado", dateTime.format(evidence.lastSeenAt));
        if (evidence.ageSeconds != null) field(list, "Antigüedad", `${number.format(evidence.ageSeconds)} s`);
        if (evidence.count != null) field(list, "Registros relacionados", number.format(evidence.count));
        if (evidence.activeSessions != null) field(list, "Sesiones al detectar", number.format(evidence.activeSessions));
        if (evidence.duplicateGroups != null) field(list, "Grupos a revisar", number.format(evidence.duplicateGroups));
        if (evidence.inconsistentCards != null) field(list, "Tarjetas a revisar", number.format(evidence.inconsistentCards));
        if (evidence.sessionId != null && !auditSource) field(list, "Sesión relacionada", number.format(evidence.sessionId));
        if (evidence.pendingClaims != null) field(list, "Reservas pendientes", number.format(evidence.pendingClaims));
        if (evidence.reservedCents != null) field(list, "Importe reservado", currency.format(evidence.reservedCents / 100));
        if (evidence.affectedGroups != null) field(list, "Grupos de folios afectados", number.format(evidence.affectedGroups));
        if (evidence.excessFolios != null) field(list, "Folios excedentes", number.format(evidence.excessFolios));
        if (evidence.pendingSince) field(list, "Pendiente desde", dateTime.format(evidence.pendingSince));
        if (evidence.lastPublishedAt) field(list, "Última publicación de B", dateTime.format(evidence.lastPublishedAt));
        if (evidence.transferToMachine != null) field(list, "Carga AFT", boolStatus(evidence.transferToMachine));
        if (evidence.transferFromMachine != null) field(list, "Retiro AFT", boolStatus(evidence.transferFromMachine));
    }
    detail.append(list);
    if (machine) {
        const machineFields = own("dl", "room-detail-fields");
        field(machineFields, "Conexión SAS", machine.connected ? "Conectada" : "Sin comunicación reciente");
        field(machineFields, "Sesión activa", boolStatus(machine.occupied));
        if (machine.occupied) field(machineFields, "Duración", duration(machine.activeSessionSeconds));
        field(machineFields, "Último contacto", machine.ageSeconds == null ? "Sin registro" : `${number.format(machine.ageSeconds)} s`);
        const credit = machine.telemetry?.credit;
        field(machineFields, "Último crédito observado", currency.format(credit?.totalCents == null ? null : credit.totalCents / 100));
        field(machineFields, "Lectura de crédito", credit ? `${dateTime.format(credit.updatedAt)}${machine.creditFresh === false ? " · No reciente" : ""}` : "Sin verificar");
        field(machineFields, "Puerta abierta", machine.doorFresh === true ? boolStatus(machine.door_open) : "Sin lectura reciente");
        field(machineFields, "Revisiones financieras", number.format(machine.reviews));
        if (machine.pendingLoadCount != null) field(machineFields, "Cargas pendientes", number.format(machine.pendingLoadCount));
        if (Number(machine.pendingLoadCount) > 0 && machine.pendingLoadAmount != null) field(machineFields, "Importe de cargas pendientes", currency.format(machine.pendingLoadAmount));
        if (machine.pendingCashouts != null) field(machineFields, "Retiros pendientes", number.format(machine.pendingCashouts));
        if (machine.aft) {
            field(machineFields, "Estado AFT reciente", boolStatus(machine.aftFresh));
            field(machineFields, "Transferencia a máquina", machine.aftFresh ? boolStatus(machine.aft.transferToMachine) : "Sin verificar");
            field(machineFields, "Transferencia desde máquina", machine.aftFresh ? boolStatus(machine.aft.transferFromMachine) : "Sin verificar");
        }
        if (machine.operationalAlert) field(machineFields, "Aviso operativo", machine.operationalAlert.message);
        const link = own("a", "ops-link room-session-link", "Ver sesiones de la máquina →");
        link.href = `./machineSessions.html?machineId=${encodeURIComponent(machine.id)}`;
        if (alert) {
            const expanded = own("details", "room-machine-inline");
            expanded.open = Boolean(keepExpanded);
            expanded.append(own("summary", "", "Ver estado y lecturas de la máquina"), machineFields, link);
            detail.append(expanded);
        } else {
            detail.append(machineFields, link);
        }
    }
}

function renderSelection() {
    renderMap();
    renderAlerts();
    renderDetail();
}

function renderZones() {
    const container = $("room-zone-summary");
    container.replaceChildren();
    for (const zone of roomZones(state.machines)) {
        const button = own("button", `room-zone-tile${zone.name === state.zone ? " is-selected" : ""}`);
        button.type = "button";
        button.setAttribute("aria-pressed", String(zone.name === state.zone));
        button.append(own("strong", "", zone.name), own("span", "room-zone-total", `${number.format(zone.total)} máquinas`));
        button.append(own("span", "", `${number.format(zone.available)} disponibles · ${number.format(zone.activeSessions)} con sesión`));
        button.append(own("small", "", `${number.format(zone.occupancyPercent?.toFixed(1))}% ocupación · ${zone.incidents} incidencias`));
        button.addEventListener("click", () => setZone(zone.name === state.zone ? "" : zone.name));
        container.append(button);
    }
    if (!container.childElementCount) container.append(own("p", "room-muted", "No hay zonas registradas."));
}

function renderInventory() {
    const rows = state.machines.filter((machine) => (!state.zone || machine.zone === state.zone) && (!$("room-only-alerts").checked || machine.alertCount > 0 || ["attention", "critical"].includes(machine.state)));
    const container = $("rows");
    container.replaceChildren();
    const table = own("table", "ops-table room-inventory");
    const head = own("thead"), headRow = own("tr");
    for (const label of ["Máquina", "Zona", "Estado", "Conexión", "Último contacto", "Sesiones", "Revisiones", "Unidad contable", "Último crédito", "Hora crédito"]) {
        const th = own("th", "", label); th.scope = "col"; headRow.append(th);
    }
    head.append(headRow); table.append(head);
    const body = own("tbody");
    for (const machine of rows) {
        const row = own("tr");
        const name = own("td");
        const button = own("button", "room-text-button", machine.name || machine.id);
        button.type = "button";
        button.addEventListener("click", () => selectMachine(machine.id, true));
        name.append(button);
        row.append(name);
        const credit = machine.telemetry?.credit;
        for (const value of [machine.zone, stateNames[machine.state], machine.connected ? "Conectada" : "Sin comunicación", machine.ageSeconds == null ? "Sin registro" : `${machine.ageSeconds} s`, number.format(machine.active_sessions), number.format(machine.reviews), currency.format(machine.telemetry?.accounting?.value), currency.format(credit?.totalCents == null ? null : credit.totalCents / 100), dateTime.format(credit?.updatedAt)]) row.append(own("td", "", value));
        body.append(row);
    }
    table.append(body); container.append(table);
    if (!rows.length) container.append(own("p", "room-muted", "No hay máquinas para estos filtros."));
}

function renderAll() {
    state.machines = roomMachines(state.health?.rows || [], state.alerts);
    const alert = selectedAlert();
    if (state.selectedAlertId && !alert) {
        state.selectedAlertId = "";
        noteInput.value = "";
    }
    if (state.selectedMachineId && !selectedMachine()) state.selectedMachineId = "";
    if (!state.selectedAlertId && !state.selectedMachineId && state.alerts.length) {
        const first = sortRoomAlerts(state.alerts)[0];
        state.selectedAlertId = machineKey(first.id);
        state.selectedMachineId = machineKey(first.machineId);
    }
    renderKpis(); renderSelection(); renderZones(); renderInventory();
}

async function loadReportData() {
    if (state.refreshing || state.attending) return;
    state.refreshing = true;
    $("refresh").disabled = true;
    $("room-attend-button").disabled = true;
    try {
        const [health, alertResult] = await Promise.allSettled([request("health"), request("room-alerts")]);
        const failures = [];
        if (health.status === "fulfilled") {
            state.health = health.value;
        } else {
            failures.push(health.reason.message || "Estado de sala no disponible.");
        }
        if (alertResult.status === "fulfilled") {
            state.alerts = Array.isArray(alertResult.value.alerts) ? alertResult.value.alerts : [];
            state.history = Array.isArray(alertResult.value.history) ? alertResult.value.history : [];
            state.canAttend = !auditSource && alertResult.value.canAttend === true;
            state.alertScanAt = alertResult.value.generatedAt || null;
            const scanTime = Date.parse(state.alertScanAt);
            const referenceTime = Date.parse(state.health?.generatedAt);
            const age = (Number.isFinite(referenceTime) ? referenceTime : Date.now()) - scanTime;
            state.alertFresh = Number.isFinite(age) && age >= -30000 && age <= 120000;
            if (!state.alertFresh && !auditSource) failures.push("El escaneo de alertas aún no está vigente.");
        } else {
            state.alertFresh = false;
            state.canAttend = false;
            failures.push(alertResult.reason.message || "Alertas no disponibles.");
        }
        renderAll();
        if (failures.length) setStatus(`Actualización incompleta. ${failures.join(" ")} ${state.health ? "Se conserva la última lectura." : ""}`, true);
        else setStatus(`${auditSource ? "Base B · Solo lectura · " : ""}Última consulta: ${dateTime.format(state.health.generatedAt)}`);
    } catch (error) {
        state.alertFresh = false;
        renderDetail();
        setStatus(error.message, true);
    } finally {
        state.refreshing = false;
        $("refresh").disabled = false;
        renderDetail();
    }
}

const attendDialog = $("room-attend-dialog");
$("room-attend-button").addEventListener("click", () => {
    const alert = selectedAlert();
    if (state.refreshing || state.attending || !state.alertFresh || !state.canAttend || alert?.status !== "open") return;
    state.attendDialogAlertId = machineKey(alert.id);
    $("room-attend-description").textContent = `${alertTitle(alert)} · ${alert.message}`;
    $("room-attend-error").textContent = "";
    attendDialog.showModal();
    noteInput.focus();
});
$("room-attend-cancel").addEventListener("click", () => {
    if (!state.attending) attendDialog.close();
});
attendDialog.addEventListener("cancel", (event) => {
    if (state.attending) event.preventDefault();
});
$("room-attend-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const alert = state.alerts.find((item) => machineKey(item.id) === state.attendDialogAlertId);
    const note = noteInput.value.trim();
    if (state.attending || state.refreshing || !state.canAttend || !state.alertFresh || alert?.status !== "open" || !note || note.length > 500) {
        $("room-attend-error").textContent = !note ? "Escribe una observación antes de registrar la atención." : "La alerta cambió o no está disponible. Cierra y actualiza la sala.";
        return;
    }
    // Se captura la selección antes de confirmar para no atender otra alerta
    // accidentalmente si cambia el foco. El backend valida el estado y el actor.
    state.attending = true;
    $("room-attend-button").disabled = true;
    $("room-attend-confirm").disabled = true;
    $("room-attend-cancel").disabled = true;
    let outcome = null;
    try {
        const updated = await request(`room-alerts/${encodeURIComponent(alert.id)}/attend`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }),
        });
        if (updated && machineKey(updated.id) === machineKey(alert.id)) {
            state.alerts = state.alerts.map((item) => machineKey(item.id) === machineKey(alert.id) ? updated : item);
            renderAll();
        }
        noteInput.value = "";
        attendDialog.close();
        outcome = { message: "Atención registrada. Cualquier condición de riesgo vigente permanece visible.", error: false };
    } catch (error) {
        outcome = { message: error.message || "No se pudo confirmar la atención.", error: true };
        $("room-attend-error").textContent = outcome.message;
    } finally {
        state.attending = false;
        $("room-attend-confirm").disabled = false;
        $("room-attend-cancel").disabled = false;
        renderDetail();
        await loadReportData();
        if (outcome) setStatus(outcome.message, outcome.error);
    }
});
$("room-zone").addEventListener("change", (event) => setZone(event.target.value));
$("room-only-alerts").addEventListener("change", () => { renderMap(); renderInventory(); });
$("room-severity").addEventListener("change", renderAlerts);
$("room-alert-status").addEventListener("change", renderAlerts);
$("refresh").addEventListener("click", loadReportData);
window.addEventListener("pagehide", () => map.destroy(), { once: true });
new AutoRefresh(loadReportData, $("live")).start();
loadReportData();

