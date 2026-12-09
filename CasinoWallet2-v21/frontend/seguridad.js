import "./PageSession.js";
import renderMenu from "./menuItems.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import { confirmOperation } from "./ConfirmationDialog.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import { button, field, input, loyaltyTable, node, select, statusPill } from "./LoyaltyUi.js";

const securityDateTime = new DateTimeFormatter();
const formatDateTime = (value) => securityDateTime.format(value);

renderMenu(document.querySelector(".menu-container"));

const statusEl = document.querySelector("#security-status");
const sections = document.querySelector("#security-sections");
const view = "centro";
const addSection = (id) => {
    const section = node("section", null, { id, class: "loyalty-card" });
    sections.append(section);
    return section;
};
const policySection = addSection("security-policy");
const sessionsSection = addSection("security-sessions");
const operationsSection = addSection("security-operations");
const terminalsSection = null;
const incidentsSection = null;

let incidentFilter = "all";

async function securityApi(path, method = "GET", body = null) {
    const response = await apiFetch(`${API_URL}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(payload.message || `Error HTTP ${response.status}`);
    }
    return payload.data;
}

const setStatus = (message, state = "info") => {
    statusEl.textContent = message;
    statusEl.dataset.state = state;
};

async function runAuthorizedAction(confirmTitle, confirmMessage, fn) {
    const accepted = await confirmOperation(`${confirmTitle}. ${confirmMessage}`);
    if (!accepted) return;
    if (!await authorizeAdministrator()) return;
    await fn();
    await loadOverview();
}

function renderPolicy(policy) {
    policySection.replaceChildren(
        node("h2", "Política vigente (VPN + sesión única + terminales)"),
        node(
            "p",
            `Perímetro VPN: ${policy.vpn_required_perimeter ? "Requerido" : "Opcional"} · 2FA: Deshabilitado por decisión del propietario · Sesión web única: ${policy.single_web_session_mode === "block_until_transfer" ? "Estricto (rechaza segundo acceso hasta traslado autorizado)" : "Transición (reemplaza sesión previa y audita)"} · Terminales: ${policy.terminal_authorization_mode === "enforce" ? "Obligatorio" : "Auditoría"} · Ventana RFID simultánea: ${policy.simultaneous_rfid_window_ms} ms.`,
        ),
    );
}

function renderSessions(webSessions) {
    sessionsSection.replaceChildren(
        node("h2", `Sesiones web activas de empleados (${webSessions.length})`),
        node(
            "p",
            "Revocar una sesión web cierra el acceso del empleado sin liquidar ni alterar sesiones de máquina o recuperaciones financieras pendientes.",
        ),
    );
    if (!webSessions.length) {
        sessionsSection.append(node("p", "Sin sesiones web activas."));
        return;
    }
    sessionsSection.append(
        loyaltyTable(
            ["Sesión", "Usuario", "Rol", "Terminal", "IP (referencia)", "Última actividad", "Acción"],
            webSessions.map((item) => [
                item.sessionId,
                item.username,
                item.role,
                item.terminalLabel || item.terminalId || "Sin registrar",
                item.ip || "—",
                formatDateTime(item.lastSeenAt),
                button("Revocar", () => {
                    runAuthorizedAction(
                        "Revocar sesión web",
                        `Se cerrará la sesión ${item.sessionId} de ${item.username}. Las operaciones financieras pendientes permanecerán intactas.`,
                        async () => {
                            await securityApi(`/security/sessions/${item.sessionId}/revoke`, "POST", {
                                reason: "Revocación desde Centro de Seguridad",
                            });
                            setStatus(`Sesión ${item.sessionId} revocada.`, "success");
                        },
                    ).catch((error) => setStatus(error.message, "error"));
                }),
            ]),
        ),
    );
}

function renderOperations(cashierSessions, machineSessions, unresolvedRecoveries) {
    operationsSection.replaceChildren(
        node("h2", "Turnos de caja y sesiones activas de clientes"),
        node("h3", `Turnos de caja abiertos (${cashierSessions.length})`),
    );
    if (cashierSessions.length) {
        operationsSection.append(
            loyaltyTable(
                ["Turno", "Cajero", "Tipo", "Día operativo", "Apertura"],
                cashierSessions.map((cs) => [
                    `#${cs.id}`,
                    cs.username,
                    cs.cashier_type || cs.role,
                    cs.business_date || cs.created_date,
                    cs.opening_time || cs.created_time,
                ]),
            ),
        );
    } else {
        operationsSection.append(node("p", "No hay turnos de caja abiertos."));
    }

    operationsSection.append(
        node("h3", `Sesiones de juego activas (${machineSessions.length})`),
    );
    if (machineSessions.length) {
        operationsSection.append(
            loyaltyTable(
                ["Sesión", "Máquina", "Cliente", "Inicio", "Conciliación", "Bloqueos"],
                machineSessions.map((ms) => [
                    `#${ms.id}`,
                    ms.machine_code,
                    `${ms.nombre} ${ms.primer_apellido || ""} (#${ms.client_id})`,
                    `${ms.started_date} ${ms.started_time}`,
                    ms.reconciliation_status || "normal",
                    ms.open_recoveries || ms.pending_commands
                        ? `${ms.open_recoveries} recup. / ${ms.pending_commands} cmd`
                        : "Sin pendientes",
                ]),
            ),
        );
    } else {
        operationsSection.append(node("p", "No hay clientes con sesión activa en máquinas."));
    }

    if (unresolvedRecoveries.length) {
        operationsSection.append(
            node("h3", `Recuperaciones pendientes de resolución (${unresolvedRecoveries.length})`),
            loyaltyTable(
                ["Recuperación", "Sesión", "Cliente", "Estado", "Detalle"],
                unresolvedRecoveries.map((rec) => [
                    `#${rec.id}`,
                    rec.session_id ? `#${rec.session_id}` : "—",
                    `#${rec.client_id}`,
                    rec.status,
                    rec.last_error || "Requiere revisión en Operaciones SAS",
                ]),
            ),
        );
    }
}

function renderTerminals(terminals) {
    const form = node("form", null, { class: "loyalty-form" });
    const labelInput = input("label", "text", {
        required: "",
        maxlength: 80,
        placeholder: "Ej. Caja Principal 1",
    });
    const typeSelect = select("type", [
        ["caja", "Caja"],
        ["admin", "Administración"],
        ["sala", "Sala / Atención"],
        ["auditoria", "Auditoría"],
    ]);
    form.append(
        field("Nombre de la terminal", labelInput),
        field("Tipo", typeSelect),
        node("button", "Autorizar este equipo", { type: "submit" }),
    );
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        runAuthorizedAction(
            "Autorizar terminal",
            `Se registrará "${labelInput.value.trim()}" (${typeSelect.value}) y se vinculará mediante cookie HttpOnly a este navegador.`,
            async () => {
                const created = await securityApi("/security/terminals", "POST", {
                    label: labelInput.value.trim(),
                    type: typeSelect.value,
                    bindCurrentBrowser: true,
                });
                setStatus(`Terminal ${created.terminal.id} autorizada correctamente.`, "success");
            },
        ).catch((error) => setStatus(error.message, "error"));
    });

    terminalsSection.replaceChildren(
        node("h2", `Terminales y cajas autorizadas (${terminals.length})`),
        form,
    );
    if (!terminals.length) {
        terminalsSection.append(node("p", "Aún no hay terminales registradas."));
        return;
    }
    terminalsSection.append(
        loyaltyTable(
            ["ID", "Nombre", "Tipo", "Estado", "Último uso", "IP ref.", "Acción"],
            terminals.map((term) => [
                term.id,
                term.label,
                term.type,
                statusPill(term.status === "authorized" ? "active" : "warning", term.status === "authorized" ? "Autorizada" : "Revocada"),
                term.last_seen_at ? formatDateTime(term.last_seen_at) : "Sin uso",
                term.last_ip || "—",
                term.status === "authorized"
                    ? button("Revocar", () => {
                          runAuthorizedAction(
                              "Revocar terminal",
                              `Se revocará la terminal ${term.id} (${term.label}).`,
                              async () => {
                                  await securityApi(`/security/terminals/${term.id}/revoke`, "POST", {
                                      reason: "Revocación desde Centro de Seguridad",
                                  });
                                  setStatus(`Terminal ${term.id} revocada.`, "success");
                              },
                          ).catch((error) => setStatus(error.message, "error"));
                      })
                    : "Revocada",
            ]),
        ),
    );
}

function renderIncidents(incidents) {
    const types = ["all", ...new Set(incidents.map((item) => item.eventType))];
    const filterSelect = select(
        "incidentFilter",
        types.map((type) => [type, type === "all" ? "Todos los eventos" : type]),
    );
    filterSelect.value = types.includes(incidentFilter) ? incidentFilter : "all";
    filterSelect.addEventListener("change", () => {
        incidentFilter = filterSelect.value;
        renderIncidents(incidents);
    });
    const visible =
        incidentFilter === "all"
            ? incidents
            : incidents.filter((item) => item.eventType === incidentFilter);

    incidentsSection.replaceChildren(
        node("h2", `Incidentes e historial de seguridad (${visible.length})`),
        field("Filtrar por tipo de evento", filterSelect),
    );
    if (!visible.length) {
        incidentsSection.append(node("p", "Sin eventos de seguridad registrados."));
        return;
    }
    incidentsSection.append(
        loyaltyTable(
            ["Fecha", "Evento", "Actor", "Cliente", "Máquina", "Detalle"],
            visible.map((ev) => [
                formatDateTime(ev.createdAt),
                ev.eventType,
                ev.actorUsername || (ev.actorId ? `#${ev.actorId}` : "Sistema"),
                ev.clientId ? `#${ev.clientId}` : "—",
                ev.machineCode || (ev.machineId ? `#${ev.machineId}` : "—"),
                JSON.stringify(ev.detail),
            ]),
        ),
    );
}

async function loadOverview() {
    try {
        const data = await securityApi("/security/overview");
        if (view === "centro") {
            renderPolicy(data.policy);
            renderSessions(data.webSessions);
            renderOperations(data.cashierSessions, data.machineSessions, data.unresolvedRecoveries);
        } else if (view === "terminales") {
            renderTerminals(data.terminals);
        } else {
            renderIncidents(data.incidents);
        }
    } catch (error) {
        setStatus(error.message, "error");
    }
}

loadOverview();
