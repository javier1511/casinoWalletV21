import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import ReportChart from "./ReportChart.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import AutoRefresh from "./AutoRefresh.js";
import "./PageSession.js";
const reportCurrency = new CurrencyFormatter();
const reportNumber = new NumberFormatter();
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
const availabilityChart = new ReportChart(document.querySelector("#analytics"));
async function loadReportData() {
    try {
        const data = await getReportData("health");
        const machines = data.rows;
        const online = (machine) => {
            return (
                machine.ageSeconds != null &&
                machine.ageSeconds < 90 &&
                machine.sas_online
            );
        };
        const connected = machines.filter(online);
        const occupied = machines.filter((machine) => {
            return machine.active_sessions > 0;
        });
        const incidents = machines.filter((machine) => {
            return machine.reviews > 0;
        });
        const available = machines.filter((machine) => {
            return (
                online(machine) &&
                !machine.active_sessions &&
                !machine.reviews &&
                !["disabled", "maintenance", "error"].includes(machine.status)
            );
        });
        document.querySelector("#summary").replaceChildren();
        const maquinasRegistradasIndicator = new IndicatorCard({
            title: "Máquinas registradas",
            value: reportNumber.format(machines.length),
            description: "Inventario actual",
        });
        maquinasRegistradasIndicator.render(document.querySelector("#summary"));
        const conectadasIndicator = new IndicatorCard({
            title: "Conectadas",
            value: reportNumber.format(connected.length),
            description: "Heartbeat SAS reciente",
        });
        conectadasIndicator.render(document.querySelector("#summary"));
        const ocupadasIndicator = new IndicatorCard({
            title: "Ocupadas",
            value: reportNumber.format(occupied.length),
            description: "Con sesión activa",
        });
        ocupadasIndicator.render(document.querySelector("#summary"));
        const disponiblesIndicator = new IndicatorCard({
            title: "Disponibles",
            value: reportNumber.format(available.length),
            description: "Sin sesión ni revisión, con conexión",
        });
        disponiblesIndicator.render(document.querySelector("#summary"));
        const enRevisionIndicator = new IndicatorCard({
            title: "En revisión",
            value: reportNumber.format(incidents.length),
            description: "No equivale a máquina físicamente bloqueada",
        });
        enRevisionIndicator.render(document.querySelector("#summary"));
        const zones = [
            ...new Set(
                machines.map((machine) => {
                    return machine.zone;
                }),
            ),
        ];
        availabilityChart.render({
            title: "Disponibilidad por zona",
            description:
                "Fotografía actual de conectividad, ocupación e incidencias, no una tendencia histórica. Una máquina puede aparecer en varias métricas.",
            labels: zones,
            series: [
                {
                    name: "Máquinas",
                    data: zones.map((zone) => {
                        return machines.filter((item) => {
                            return item.zone === zone;
                        }).length;
                    }),
                },
                {
                    name: "Conectadas",
                    data: zones.map((zone) => {
                        return connected.filter((item) => {
                            return item.zone === zone;
                        }).length;
                    }),
                },
                {
                    name: "Ocupadas",
                    data: zones.map((zone) => {
                        return occupied.filter((item) => {
                            return item.zone === zone;
                        }).length;
                    }),
                },
                {
                    name: "En revisión",
                    data: zones.map((zone) => {
                        return incidents.filter((item) => {
                            return item.zone === zone;
                        }).length;
                    }),
                },
            ],
            currency: false,
            initialVisible: 4,
        });
        /* Renderiza 9 encabezados y 9 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderRoomHealthRows = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderRoomHealthRows";
            const headers = [
                {
                    text: "Máquina",
                    field: "name / id",
                },
                {
                    text: "Zona",
                    field: "zone",
                },
                {
                    text: "Conexión",
                    field: "ageSeconds / sas_online",
                },
                {
                    text: "Último contacto",
                    field: "ageSeconds",
                },
                {
                    text: "Sesiones activas",
                    field: "active_sessions",
                },
                {
                    text: "En revisión",
                    field: "reviews",
                },
                {
                    text: "Unidad contable",
                    field: "telemetry",
                },
                {
                    text: "Último crédito observado",
                    field: "telemetry",
                },
                {
                    text: "Hora de crédito",
                    field: "telemetry",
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
                    "explicit-report__row renderRoomHealthRows";
                rowContainer.innerHTML = `<div class="explicit-report__cell" data-cell="0"></div>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("zone", item.zone))}</p>
<p class="explicit-report__cell">${escapeReportText(item.ageSeconds != null && item.ageSeconds < 90 && item.sas_online ? "Conectada" : "Sin comunicación reciente")}</p>
<p class="explicit-report__cell">${escapeReportText(item.ageSeconds == null ? "Nunca" : `${item.ageSeconds} s`)}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("active_sessions", item.active_sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("reviews", item.reviews))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.telemetry?.accounting?.value))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.telemetry?.credit?.totalCents == null ? null : item.telemetry.credit.totalCents / 100))}</p>
<p class="explicit-report__cell">${escapeReportText(reportDateTime.format(item.telemetry?.credit?.updatedAt))}</p>
`;
                const _reportLink = document.createElement("a");
                _reportLink.textContent = item.name;
                _reportLink.className = "ops-link";
                _reportLink.href = `./machineSessions.html?machineId=${item.id}`;
                const detail0 = _reportLink;
                const detailContainer0 =
                    rowContainer.querySelector('[data-cell="0"]');
                if (detail0 instanceof Node) {
                    detailContainer0.appendChild(detail0);
                } else {
                    detailContainer0.textContent = detail0 ?? "Sin registro";
                }
                container.appendChild(rowContainer);
            });
        };
        renderRoomHealthRows(document.querySelector("#rows"), data.rows);
        ui.setStatus(`Consulta ${reportDateTime.format(data.generatedAt)}`);
    } catch (error) {
        ui.setStatus(error.message, true);
    }
}
document.querySelector("#refresh").addEventListener("click", loadReportData);
new AutoRefresh(loadReportData, document.querySelector("#live")).start();
loadReportData();
