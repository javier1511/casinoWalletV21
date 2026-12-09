import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import DetailsModal from "./DetailsModal.js";
import ReportChart from "./ReportChart.js";
import { duration, validateReportDates } from "./ReportFilters.js";
import Pagination from "./Pagination.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import ExportCsv from "./ExportCsv.js";
import { walletNames } from "./WalletNames.js";
import { clientMachineKpiGroups } from "./ClientMachineIndicators.js";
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
const walletDetailsModal = new DetailsModal();
const timeChart = new ReportChart(document.querySelector("#time-chart"));
const activityChart = new ReportChart(document.querySelector("#analytics"));
const form = document.querySelector("#filters");
const exportButton = document.querySelector("#export");
exportButton.disabled = true;
form.elements.startDate.value = "";
form.elements.endDate.value = "";
const endpoint = "client-machines";
let current;
let page = 1;
let requestId = 0;
const metrics = [
    {
        title: "Sesiones",
        key: "sessions",
    },
    {
        title: "Sin liquidar",
        key: "unsettled",
    },
    {
        title: "Cargado",
        key: "loaded",
    },
    {
        title: "Apostado confirmado",
        key: "wagered",
    },
    {
        title: "Premios confirmados",
        key: "won",
    },
    {
        title: "Resultado casino",
        key: "net",
    },
    {
        title: "Retirado",
        key: "returned",
    },
    {
        title: "Carga pendiente",
        key: "pending",
    },
];
const columns = [
    {
        title: "Cliente",
        key: "client_name",
    },
    {
        title: "Máquina",
        key: "machine_name",
    },
    {
        title: "Días de visita",
        key: "visits",
    },
    {
        title: "Última sesión",
        key: "last_visit",
        value: (row) => {
            return row.last_visit;
        },
        render: (row) => {
            return reportDateTime.format(row.last_visit);
        },
    },
    {
        title: "Giros",
        key: "games",
        render: (row) => {
            return reportNumber.format(row.games);
        },
    },
    {
        title: "Tiempo de sesiones cerradas",
        key: "play_time_seconds",
        render: (row) => {
            return duration(row.play_time_seconds);
        },
    },
    ...metrics,
    {
        title: "Balance cargado",
        key: "balance_loaded",
    },
    {
        title: "Promoción cargada",
        key: "promotion_loaded",
    },
    {
        title: "Cortesía cargada",
        key: "courtesy_loaded",
    },
    {
        title: "Promoción retirable cargada",
        key: "promotion_withdrawable_loaded",
    },
    { title: "Zonas de apertura / referencia", key: "zones", value: row => row.zones?.join(" · ") ?? "" },
    { title: "Sesiones sin zona histórica", key: "legacy_sessions" },
    { title: "Sesiones completadas", key: "completed" },
    { title: "Sesiones con giros registrados", key: "games_measured_sessions" },
    { title: "Sesiones con tiempo verificable", key: "duration_measured_sessions" },
    { title: "Duración promedio de sesión", key: "average_session_seconds" },
    { title: "Apostado promedio por cierre", key: "average_wagered" },
    { title: "Primera sesión del filtro", key: "first_visit" },
];
async function loadReportData(filters = Object.fromEntries(new FormData(form))) {
    const startValue = filters.startDate;
    const endValue = filters.endDate;
    if (startValue || endValue) {
        const dateError = validateReportDates(startValue, endValue);
        if (dateError) {
            ui.setStatus(dateError, true);
            return;
        }
    }
    current = null;
    exportButton.disabled = true;
    const id = ++requestId;
    ui.setStatus("Consultando indicadores…");
    try {
        const response = await getReportData(endpoint, {
            ...filters,
            page,
            pageSize: 25,
        });
        if (id !== requestId) return;
        current = response;
        const rows = current.rows ?? [];
        const ranking = current.ranking ?? [];
        const summaryContainer = document.querySelector("#summary");
        summaryContainer.replaceChildren();
        for (const group of clientMachineKpiGroups(current)) {
            const section = document.createElement("section");
            const heading = document.createElement("h2");
            heading.textContent = group.title;
            const cards = document.createElement("div");
            cards.className = "ops-kpis";
            for (const [title, value, description] of group.cards) {
                new IndicatorCard({ title, value, description }).render(cards);
            }
            section.append(heading, cards);
            summaryContainer.appendChild(section);
        }
        document.querySelector("#page-summary").textContent =
            `Página ${current.page} · ${reportNumber.format(rows.length)} pares mostrados de ${reportNumber.format(current.total)}. Los indicadores de arriba corresponden a todo el filtro.`;
        const sortMetrics = {
            visits: { key: "visits", label: "Días de visita" },
            sessions: { key: "sessions", label: "Sesiones" },
            games: { key: "games", label: "Giros registrados" },
            wagered: { key: "wagered", label: "Apostado confirmado", currency: true },
            play_time: { key: "play_time_seconds", label: "Tiempo de sesiones cerradas", unit: "min" },
            net: { key: "net", label: "Resultado del casino", currency: true },
            returned: { key: "returned", label: "Importe devuelto", currency: true },
        };
        const rankingMetric = sortMetrics[filters.sort] ?? sortMetrics.visits;
        const labels = ranking.map(row => `${row.client_name ?? row.client_id} · ${row.machine_name ?? row.machine_id}`);
        activityChart.render({
            title: "Primeros 10 pares del filtro",
            description: `Ordenados por ${rankingMetric.label.toLowerCase()}. El ranking considera todo el filtro, independientemente de la página.`,
            labels,
            series: [{
                name: rankingMetric.label,
                data: ranking.map(row => row[rankingMetric.key] == null ? null : rankingMetric.unit === "min" ? row[rankingMetric.key] / 60 : row[rankingMetric.key]),
            }],
            currency: rankingMetric.currency === true,
            horizontal: true,
            unit: rankingMetric.unit,
            decimals: rankingMetric.unit ? 1 : 0,
        });
        timeChart.render({
            title: "Duración de sesiones del ranking",
            description: "Minutos de las sesiones cerradas con inicio y fin verificables de los 10 primeros pares.",
            labels,
            series: [{
                name: "Minutos",
                data: ranking.map(row => row.play_time_seconds == null ? null : row.play_time_seconds / 60),
            }],
            currency: false,
            horizontal: true,
            unit: "min",
            decimals: 1,
        });
        /* Los encabezados conservan el orden de las celdas explícitas. */
        const renderClientMachineRows = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderClientMachineRows";
            const headers = [
                {
                    text: "Cliente",
                    field: "client_name",
                },
                {
                    text: "Máquina",
                    field: "machine_name",
                },
                {
                    text: "Días de visita",
                    field: "visits",
                },
                {
                    text: "Última sesión",
                    field: "last_visit",
                },
                {
                    text: "Giros",
                    field: "games",
                },
                {
                    text: "Tiempo de sesiones cerradas",
                    field: "play_time_seconds",
                },
                {
                    text: "Sesiones",
                    field: "sessions",
                },
                {
                    text: "Sin liquidar",
                    field: "unsettled",
                },
                {
                    text: "Cargado",
                    field: "loaded",
                },
                {
                    text: "Apostado confirmado",
                    field: "wagered",
                },
                {
                    text: "Premios confirmados",
                    field: "won",
                },
                {
                    text: "Resultado casino",
                    field: "net",
                },
                {
                    text: "Retirado",
                    field: "returned",
                },
                {
                    text: "Carga pendiente",
                    field: "pending",
                },
                {
                    text: "Balance cargado",
                    field: "balance_loaded",
                },
                {
                    text: "Promoción cargada",
                    field: "promotion_loaded",
                },
                {
                    text: "Cortesía cargada",
                    field: "courtesy_loaded",
                },
                {
                    text: "Promoción retirable cargada",
                    field: "promotion_withdrawable_loaded",
                },
                { text: "Zonas de apertura / referencia", field: "zones" },
                { text: "Sesiones sin zona histórica", field: "legacy_sessions" },
                { text: "Sesiones completadas", field: "completed" },
                { text: "Sesiones con giros registrados", field: "games_measured_sessions" },
                { text: "Sesiones con tiempo verificable", field: "duration_measured_sessions" },
                { text: "Duración promedio de sesión", field: "average_session_seconds" },
                { text: "Apostado promedio por cierre", field: "average_wagered" },
                { text: "Primera sesión del filtro", field: "first_visit" },
                {
                    text: "Carteras",
                    field: "",
                },
                {
                    text: "Sesiones",
                    field: "client_id / machine_id",
                },
            ];
            headers.forEach((header) => {
                const headerClass = new Headers(header);
                headerClass.render(headersContainer);
            });
            container.appendChild(headersContainer);
            const renderCell19 = (item) => {
                const detail = document.createElement("button");
                detail.type = "button";
                detail.textContent = "Ver importes por cartera";
                const _reportElement = document.createElement("div");
                const content = _reportElement;
                /* Renderiza 5 encabezados y 5 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
                const renderClientWalletData = (container, data) => {
                    container.replaceChildren();
                    container.classList.add("explicit-report");
                    if (data.length === 0) {
                        container.textContent =
                            "No hay registros para estos filtros.";
                        return;
                    }
                    const headersContainer = document.createElement("div");
                    headersContainer.className =
                        "explicit-report__headers renderClientWalletData";
                    const headers = [
                        {
                            text: "Cartera",
                            field: "name",
                        },
                        {
                            text: "Cargado",
                            field: "",
                        },
                        {
                            text: "Apostado",
                            field: "",
                        },
                        {
                            text: "Premios",
                            field: "",
                        },
                        {
                            text: "Devuelto",
                            field: "",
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
                            "explicit-report__row renderClientWalletData";
                        rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("name", item.name))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
`;
                        container.appendChild(rowContainer);
                    });
                };
                renderClientWalletData(
                    content,
                    Object.entries(walletNames).map(([source, name]) => {
                        return {
                            name,
                            loaded: item[source + "_loaded"],
                            wagered: item[source + "_wagered"],
                            won: item[source + "_won"],
                            returned: item[source + "_returned"],
                        };
                    }),
                );
                detail.addEventListener("click", () => {
                    walletDetailsModal.open(
                        `Carteras · ${item.client_name} · ${item.machine_name}`,
                        content,
                    );
                });
                return detail;
            };
            data.forEach((item) => {
                const rowContainer = document.createElement("div");
                rowContainer.className =
                    "explicit-report__row renderClientMachineRows";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("client_name", item.client_name))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("machine_name", item.machine_name))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("visits", item.visits))}</p>
<p class="explicit-report__cell">${escapeReportText(reportDateTime.format(item.last_visit))}</p>
<p class="explicit-report__cell">${escapeReportText(reportNumber.format(item.games))}</p>
<p class="explicit-report__cell">${escapeReportText(duration(item.play_time_seconds))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("sessions", item.sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("unsettled", item.unsettled))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.net))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.pending))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.balance_loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.promotion_loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.courtesy_loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.promotion_withdrawable_loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(item.zones?.join(" · ") || "Sin registrar")}</p>
<p class="explicit-report__cell">${escapeReportText(reportNumber.format(item.legacy_sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(reportNumber.format(item.completed))}</p>
<p class="explicit-report__cell">${escapeReportText(reportNumber.format(item.games_measured_sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(reportNumber.format(item.duration_measured_sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(duration(item.average_session_seconds))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.average_wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportDateTime.format(item.first_visit))}</p>
<div class="explicit-report__cell" data-cell="wallets"></div>
<div class="explicit-report__cell" data-cell="sessions"></div>
`;
                rowContainer.querySelector('[data-cell="wallets"]').appendChild(renderCell19(item));
                const _reportLink = document.createElement("a");
                _reportLink.textContent = "Ver expediente";
                _reportLink.className = "ops-link";
                const sessionFilters = new URLSearchParams({ clientId: item.client_id, machineId: item.machine_id });
                if (filters.status && filters.status !== "all") sessionFilters.set("status", filters.status);
                _reportLink.href = `./machineSessions.html?${sessionFilters}`;
                rowContainer.querySelector('[data-cell="sessions"]').appendChild(_reportLink);
                container.appendChild(rowContainer);
            });
        };
        renderClientMachineRows(document.querySelector("#rows"), rows);
        exportButton.disabled = rows.length === 0;
        document.querySelector("#report-note").textContent = current.note;
        reportPagination.render(
            document.querySelector("#pager"),
            current,
            (next) => {
                page = next;
                loadReportData(filters);
            },
        );
        ui.setStatus(
            `Consulta ${reportDateTime.format(current.generatedAt)} · Importes liquidados excluyen sesiones pendientes`,
        );
    } catch (error) {
        if (id === requestId) ui.setStatus(error.message, true);
    }
}
form.addEventListener("submit", (event) => {
    event.preventDefault();
    page = 1;
    loadReportData();
});
exportButton.addEventListener("click", () => {
    if (!current) {
        return;
    }
    const exportColumns = [...columns];
    const metricNames = {
        loaded: "Cargado",
        wagered: "Apostado",
        won: "Premios",
        returned: "Devuelto",
    };
    Object.entries(walletNames).forEach(([source, name]) => {
        Object.entries(metricNames).forEach(([metric, label]) => {
            const key = `${source}_${metric}`;
            if (
                !exportColumns.some((column) => {
                    return column.key === key;
                })
            ) {
                exportColumns.push({
                    title: `${name} · ${label}`,
                    key,
                });
            }
        });
    });
    reportCsv.export(
        "cliente-maquinas-pagina.csv",
        exportColumns,
        current.rows,
    );
});
ui.setStatus("Selecciona las fechas operativas y presiona Consultar.");
