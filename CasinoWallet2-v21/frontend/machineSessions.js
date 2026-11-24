import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { usingAuditReportSource } from "./ReportSource.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Headers from "./Headers.js";
import SessionDetailsModal from "./SessionDetailsModal.js";
import { fieldLabel, escapeReportText } from "./ReportFields.js";
import { validateReportDates } from "./ReportFilters.js";
import { machineSessionFields } from "./SessionSummary.js";
import Pagination from "./Pagination.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import ExportCsv from "./ExportCsv.js";
import { reportStates } from "./ReportFields.js";
import AutoRefresh from "./AutoRefresh.js";
import "./PageSession.js";
const reportPagination = new Pagination();
const reportCurrency = new CurrencyFormatter();
const reportNumber = new NumberFormatter();
const reportDateTime = new DateTimeFormatter();
const reportCsv = new ExportCsv();
/* Consulta de lectura: envía filtros al reporte y valida la respuesta. */
const getReportData = async (reportPath, filters = {}) => {
    const parameters = new URLSearchParams();
    Object.entries(filters).forEach(([field, value]) => {
        if (value !== null && value !== undefined && value !== "") {
            parameters.set(field, value);
        }
    });
    const response = await apiFetch(
        `${API_URL}/analytics/${reportPath}?${parameters}`,
        {
            method: "GET",
        },
    );
    const result = await response.json();
    if (!response.ok || result.ok !== true) {
        throw new Error(result.message || "No se pudo consultar el reporte.");
    }
    return result.data;
};
/* Inicializa el menú y comunica resultados o errores de esta página. */
const initializeReportPage = () => {
    renderMenu(document.querySelector(".menu-container"));
    const status = document.querySelector("#page-status");
    return {
        status,
        setStatus(message, isError = false) {
            status.textContent = message;
            status.classList.toggle("is-error", isError);
            if (isError) {
                status.setAttribute("role", "alert");
            } else {
                status.setAttribute("role", "status");
            }
        },
    };
};
const ui = initializeReportPage();
const sessionDetailsModal = new SessionDetailsModal();
const form = document.querySelector("#filters");
const initial = new URLSearchParams(location.search);
for (const key of ["status", "clientId", "machineId"]) {
    if (initial.has(key)) {
        form.elements[key].value = initial.get(key);
    }
}
let current = null;
let page = 1;
let requestId = 0;
async function loadReportData() {
    const dateError = validateReportDates(
        form.elements.startDate.value,
        form.elements.endDate.value,
    );
    if (dateError) {
        ui.setStatus(dateError, true);
        return;
    }
    const id = ++requestId;
    current = null;
    ui.setStatus("Consultando sesiones…");
    try {
        const data = await getReportData("sessions", {
            ...Object.fromEntries(new FormData(form)),
            page,
            pageSize: 25,
        });
        if (id !== requestId) {
            return;
        }
        current = data;
        document.querySelector("#summary").replaceChildren();
        const sesionesActivasIndicator = new IndicatorCard({
            title: "Sesiones activas",
            value: reportNumber.format(data.summary.active),
            description: `${reportNumber.format(data.summary.active_clients)} clientes únicos`,
        });
        sesionesActivasIndicator.render(document.querySelector("#summary"));
        const maquinasOcupadasIndicator = new IndicatorCard({
            title: "Máquinas ocupadas",
            value: reportNumber.format(data.summary.occupied_machines),
            description: "Dentro del filtro",
        });
        maquinasOcupadasIndicator.render(document.querySelector("#summary"));
        const cargasPendientesIndicator = new IndicatorCard({
            title: "Cargas pendientes",
            value: reportCurrency.format(data.summary.pending_amount),
            description: "No contabilizadas",
        });
        cargasPendientesIndicator.render(document.querySelector("#summary"));
        const retirosPendientesIndicator = new IndicatorCard({
            title: "Retiros pendientes",
            value: reportNumber.format(data.summary.pending_cashouts),
            description: "Consultar operación original",
        });
        retirosPendientesIndicator.render(document.querySelector("#summary"));
        const enRevisionIndicator = new IndicatorCard({
            title: "En revisión",
            value: reportNumber.format(data.summary.review),
            description: "Expediente disponible",
        });
        enRevisionIndicator.render(document.querySelector("#summary"));
        /* Renderiza 14 encabezados y 14 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderSessionRows = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderSessionRows";
            const headers = [
                {
                    text: "Historial de incidencia",
                    field: "incidentHistory",
                },
                {
                    text: "Sesión",
                    field: "id / dossierPath",
                },
                {
                    text: "Cliente",
                    field: "client_name / client_id",
                },
                {
                    text: "Máquina / zona",
                    field: "machine_name / machine_id / zone",
                },
                {
                    text: "Estado",
                    field: "recovery_status / status",
                },
                {
                    text: "Cargado",
                    field: "loaded",
                },
                {
                    text: "Apostado",
                    field: "wagered",
                },
                {
                    text: "Premios",
                    field: "won",
                },
                {
                    text: "Pendiente",
                    field: "pending_amount",
                },
                {
                    text: "Crédito físico",
                    field: "physicalCredit",
                },
                {
                    text: "Calidad",
                    field: "metricsStatus",
                },
                {
                    text: "Duración",
                    field: "durationSeconds",
                },
                {
                    text: "Datos de sesión",
                    field: "",
                },
                {
                    text: "Expediente",
                    field: "dossierPath",
                },
            ];
            headers.forEach((header) => {
                const headerClass = new Headers(header);
                headerClass.render(headersContainer);
            });
            container.appendChild(headersContainer);
            const renderCell13 = (item) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "button-secondary";
                button.textContent = "Ver datos";
                button.addEventListener("click", () => {
                    return sessionDetailsModal.open(item);
                });
                return button;
            };
            data.forEach((item) => {
                const rowContainer = document.createElement("div");
                rowContainer.className =
                    "explicit-report__row renderSessionRows";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(item.incidentHistory || "Sin incidencias")}</p>
<div class="explicit-report__cell" data-cell="1"></div>
<p class="explicit-report__cell">${escapeReportText(`${item.client_name || "Cliente"} · ${item.client_id}`)}</p>
<p class="explicit-report__cell">${escapeReportText(`${item.machine_name || item.machine_id} · ${item.zone}`)}</p>
<div class="explicit-report__cell" data-cell="4"></div>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.pending_amount))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.physicalCredit?.amount))}</p>
<div class="explicit-report__cell" data-cell="10"></div>
<p class="explicit-report__cell">${escapeReportText(`${Math.floor(item.durationSeconds / 60)} min`)}</p>
<div class="explicit-report__cell" data-cell="12"></div>
<div class="explicit-report__cell" data-cell="13"></div>
`;
                const detailContainer1 =
                    rowContainer.querySelector('[data-cell="1"]');
                const sessionId = `#${item.id}`;
                if (usingAuditReportSource()) {
                    detailContainer1.textContent = sessionId;
                } else {
                    const sessionLink = document.createElement("a");
                    sessionLink.textContent = sessionId;
                    sessionLink.className = "ops-link";
                    sessionLink.href = item.dossierPath;
                    detailContainer1.appendChild(sessionLink);
                }
                const _statusValue =
                    item.recovery_status === "needs_review"
                        ? "needs_review"
                        : item.status;
                const _statusText = document.createElement("span");
                _statusText.textContent =
                    reportStates[_statusValue] ||
                    _statusValue ||
                    "Sin registro";
                _statusText.className = "ops-badge";
                _statusText.dataset.state = _statusValue || "unknown";
                const detail4 = _statusText;
                const detailContainer4 =
                    rowContainer.querySelector('[data-cell="4"]');
                if (detail4 instanceof Node) {
                    detailContainer4.appendChild(detail4);
                } else {
                    detailContainer4.textContent = detail4 ?? "Sin registro";
                }
                const _statusValue2 = item.metricsStatus;
                const _statusText2 = document.createElement("span");
                _statusText2.textContent =
                    reportStates[_statusValue2] ||
                    _statusValue2 ||
                    "Sin registro";
                _statusText2.className = "ops-badge";
                _statusText2.dataset.state = _statusValue2 || "unknown";
                const detail10 = _statusText2;
                const detailContainer10 =
                    rowContainer.querySelector('[data-cell="10"]');
                if (detail10 instanceof Node) {
                    detailContainer10.appendChild(detail10);
                } else {
                    detailContainer10.textContent = detail10 ?? "Sin registro";
                }
                const detail12 = renderCell13(item);
                const detailContainer12 =
                    rowContainer.querySelector('[data-cell="12"]');
                if (detail12 instanceof Node) {
                    detailContainer12.appendChild(detail12);
                } else {
                    detailContainer12.textContent = detail12 ?? "Sin registro";
                }
                const detailContainer13 =
                    rowContainer.querySelector('[data-cell="13"]');
                if (usingAuditReportSource()) {
                    detailContainer13.textContent = "—";
                } else {
                    const dossierLink = document.createElement("a");
                    dossierLink.textContent = "Ver actividad";
                    dossierLink.className = "ops-link";
                    dossierLink.href = item.dossierPath;
                    detailContainer13.appendChild(dossierLink);
                }
                container.appendChild(rowContainer);
            });
        };
        renderSessionRows(document.querySelector("#rows"), data.rows);
        reportPagination.render(
            document.querySelector("#pager"),
            data,
            (next) => {
                page = next;
                loadReportData();
            },
        );
        ui.setStatus(
            `${reportNumber.format(data.total)} sesiones · Última consulta: ${reportDateTime.format(data.generatedAt)}`,
        );
    } catch (error) {
        if (id === requestId) {
            ui.setStatus(error.message, true);
        }
    }
}
form.addEventListener("submit", (event) => {
    event.preventDefault();
    page = 1;
    loadReportData();
});
document.querySelector("#export").addEventListener("click", () => {
    if (!current) {
        return;
    }
    reportCsv.export(
        "sesiones-pagina.csv",
        [
            ...machineSessionFields.map((key) => {
                return {
                    title: fieldLabel(key),
                    key,
                };
            }),
            {
                title: "Nombre del cliente",
                key: "client_name",
            },
            {
                title: "Nombre de máquina",
                key: "machine_name",
            },
            {
                title: "Zona",
                key: "zone",
            },
        ],
        current.rows,
    );
});
new AutoRefresh(() => {
    if (current) {
        return loadReportData();
    } else {
        return undefined;
    }
}, document.querySelector("#live")).start();
ui.setStatus("Selecciona las fechas operativas y presiona Consultar.");
