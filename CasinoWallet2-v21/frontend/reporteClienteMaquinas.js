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
form.elements.startDate.value = "";
form.elements.endDate.value = "";
const endpoint = "client-machines";
let current;
let page = 1;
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
        title: "Tiempo jugado",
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
];
async function loadReportData() {
    const dateError = validateReportDates(
        form.elements.startDate.value,
        form.elements.endDate.value,
    );
    if (dateError) {
        ui.setStatus(dateError, true);
        return;
    }
    current = null;
    ui.setStatus("Consultando indicadores…");
    try {
        current = await getReportData(endpoint, {
            ...Object.fromEntries(new FormData(form)),
            page,
            pageSize: 25,
        });
        /* =====================================================
    RESUMEN Y GRÁFICA
    Zonas: inventario actual y actividad histórica separada.
    Clientes: ranking de la página visible, que puede usar
    el periodo operativo seleccionado.
    ===================================================== */
        const rows = current.rows || [];
        document.querySelector("#summary").replaceChildren();
        const paresClienteMaquinaIndicator = new IndicatorCard({
            title: "Pares cliente/máquina",
            value: reportNumber.format(current.total),
            description: "En todo el filtro",
        });
        paresClienteMaquinaIndicator.render(document.querySelector("#summary"));
        const mostradosIndicator = new IndicatorCard({
            title: "Mostrados",
            value: reportNumber.format(rows.length),
            description: `Página ${current.page}`,
        });
        mostradosIndicator.render(document.querySelector("#summary"));
        const girosDeLaPaginaIndicator = new IndicatorCard({
            title: "Giros de la página",
            value: reportNumber.format(
                rows.reduce((n, r) => {
                    return n + Number(r.games || 0);
                }, 0),
            ),
            description: "Sesiones completadas",
        });
        girosDeLaPaginaIndicator.render(document.querySelector("#summary"));
        const tiempoDeJuegoIndicator = new IndicatorCard({
            title: "Tiempo de juego",
            value: duration(
                rows.reduce((n, r) => {
                    return n + Number(r.play_time_seconds || 0);
                }, 0),
            ),
            description: "De los registros mostrados",
        });
        tiempoDeJuegoIndicator.render(document.querySelector("#summary"));
        activityChart.render({
            title: "Máquinas preferidas por cliente",
            description:
                "Ranking de los registros visibles. Cambia Ordenar por para comparar giros, tiempo o apuestas; utiliza Cliente ID para conocer sus máquinas preferidas históricamente.",
            labels: rows.map((row) => {
                return `${row.client_name} · ${row.machine_name}`;
            }),
            series: [
                {
                    name: "Días de visita",
                    data: rows.map((row) => {
                        return Number(row.visits || 0);
                    }),
                },
                {
                    name: "Sesiones",
                    data: rows.map((row) => {
                        return Number(row.sessions || 0);
                    }),
                },
                {
                    name: "Giros",
                    data: rows.map((row) => {
                        return row.games;
                    }),
                },
            ],
            currency: false,
            horizontal: true,
            initialVisible: 2,
        });
        timeChart.render({
            title: "Tiempo de juego por cliente y máquina",
            description:
                "Minutos de las sesiones liquidadas de esta página. Las fechas corresponden al día operativo.",
            labels: rows.map((row) => {
                return `${row.client_name} · ${row.machine_name}`;
            }),
            series: [
                {
                    name: "Minutos",
                    data: rows.map((row) => {
                        if (row.play_time_seconds == null) {
                            return null;
                        } else {
                            return row.play_time_seconds / 60;
                        }
                    }),
                },
            ],
            currency: false,
            horizontal: true,
            unit: "min",
            decimals: 1,
        });
        /* Renderiza 20 encabezados y 20 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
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
                    text: "Tiempo jugado",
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
<div class="explicit-report__cell" data-cell="18"></div>
<div class="explicit-report__cell" data-cell="19"></div>
`;
                const detail18 = renderCell19(item);
                const detailContainer18 =
                    rowContainer.querySelector('[data-cell="18"]');
                if (detail18 instanceof Node) {
                    detailContainer18.appendChild(detail18);
                } else {
                    detailContainer18.textContent = detail18 ?? "Sin registro";
                }
                const _reportLink = document.createElement("a");
                _reportLink.textContent = "Ver expediente";
                _reportLink.className = "ops-link";
                _reportLink.href = `./machineSessions.html?clientId=${item.client_id}&machineId=${item.machine_id}`;
                const detail19 = _reportLink;
                const detailContainer19 =
                    rowContainer.querySelector('[data-cell="19"]');
                if (detail19 instanceof Node) {
                    detailContainer19.appendChild(detail19);
                } else {
                    detailContainer19.textContent = detail19 ?? "Sin registro";
                }
                container.appendChild(rowContainer);
            });
        };
        renderClientMachineRows(document.querySelector("#rows"), rows);
        document.querySelector("#report-note").textContent = current.note;
        reportPagination.render(
            document.querySelector("#pager"),
            current,
            (next) => {
                page = next;
                loadReportData();
            },
        );
        ui.setStatus(
            `Consulta ${reportDateTime.format(current.generatedAt)} · Importes liquidados excluyen sesiones pendientes`,
        );
    } catch (error) {
        ui.setStatus(error.message, true);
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
