import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import { reportStates } from "./ReportFields.js";
import "./PageSession.js";
const reportCurrency = new CurrencyFormatter();
const reportDateTime = new DateTimeFormatter();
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
const form = document.querySelector("#filters");
async function loadReportData() {
    try {
        const data = await getReportData(
            "promotions",
            Object.fromEntries(new FormData(form)),
        );
        /* Renderiza 8 encabezados y 8 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderPromotionStatusRows = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderPromotionStatusRows";
            const headers = [
                {
                    text: "Cliente",
                    field: "nombre / primer_apellido / client_id",
                },
                {
                    text: "Campaña",
                    field: "name",
                },
                {
                    text: "Estado",
                    field: "status",
                },
                {
                    text: "Otorgado",
                    field: "granted_amount",
                },
                {
                    text: "Requisito pendiente",
                    field: "remaining_amount",
                },
                {
                    text: "Ganancias bloqueadas",
                    field: "locked_winnings_amount",
                },
                {
                    text: "Motivo",
                    field: "activation_message",
                },
                {
                    text: "Sesión",
                    field: "active_session",
                },
            ];
            headers.forEach((header) => {
                const headerClass = new Headers(header);
                headerClass.render(headersContainer);
            });
            container.appendChild(headersContainer);
            data.forEach((item) => {
                const rowContainer = document.createElement("div");
                rowContainer.className =
                    "explicit-report__row renderPromotionStatusRows";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(`${item.nombre} ${item.primer_apellido || ""} · ${item.client_id}`)}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("name", item.name))}</p>
<div class="explicit-report__cell" data-cell="2"></div>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.granted_amount))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.remaining_amount))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.locked_winnings_amount))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("activation_message", item.activation_message))}</p>
<div class="explicit-report__cell" data-cell="7"></div>
`;
                const _statusValue = item.status;
                const _statusText = document.createElement("span");
                _statusText.textContent =
                    reportStates[_statusValue] ||
                    _statusValue ||
                    "Sin registro";
                _statusText.className = "ops-badge";
                _statusText.dataset.state = _statusValue || "unknown";
                const detail2 = _statusText;
                const detailContainer2 =
                    rowContainer.querySelector('[data-cell="2"]');
                if (detail2 instanceof Node) {
                    detailContainer2.appendChild(detail2);
                } else {
                    detailContainer2.textContent = detail2 ?? "Sin registro";
                }
                const _reportLink = document.createElement("a");
                _reportLink.textContent = `#${item.active_session}`;
                _reportLink.className = "ops-link";
                _reportLink.href = `./machineSessionById.html?sessionId=${item.active_session}`;
                const detail7 = item.active_session
                    ? _reportLink
                    : "Sin sesión activa";
                const detailContainer7 =
                    rowContainer.querySelector('[data-cell="7"]');
                if (detail7 instanceof Node) {
                    detailContainer7.appendChild(detail7);
                } else {
                    detailContainer7.textContent = detail7 ?? "Sin registro";
                }
                container.appendChild(rowContainer);
            });
        };
        renderPromotionStatusRows(document.querySelector("#rows"), data.rows);
        document.querySelector("#report-note").textContent = data.note;
        ui.setStatus(
            `Último recorrido automático: ${reportDateTime.format(data.automation.last_run_at)}${data.automation.last_error ? " · " + data.automation.last_error : ""}${data.hasMore ? " · Más de 500 registros: filtra por cliente." : ""}`,
        );
    } catch (error) {
        ui.setStatus(error.message, true);
    }
}
form.addEventListener("submit", (event) => {
    event.preventDefault();
    loadReportData();
});
loadReportData();
