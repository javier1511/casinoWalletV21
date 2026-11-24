import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import ReportChart from "./ReportChart.js";
import { validateReportDates } from "./ReportFilters.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import ExportCsv from "./ExportCsv.js";
import "./PageSession.js";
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
const registrationsChart = new ReportChart(
    document.querySelector("#registrations-chart"),
);
const form = document.querySelector("#filters");
form.elements.startDate.value = "";
form.elements.endDate.value = "";
let current;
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
    ui.setStatus("Consultando altas…");
    try {
        current = await getReportData(
            "registrations",
            Object.fromEntries(new FormData(form)),
        );
        const s = current.summary;
        document.querySelector("#summary").replaceChildren();
        const registrosIndicator = new IndicatorCard({
            title: "Registros",
            value: reportNumber.format(s.total),
            description: `${current.range.days} días`,
        });
        registrosIndicator.render(document.querySelector("#summary"));
        const promedioDiarioIndicator = new IndicatorCard({
            title: "Promedio diario",
            value: reportNumber.format(s.average),
            description: "Incluye días sin altas",
        });
        promedioDiarioIndicator.render(document.querySelector("#summary"));
        const mejorFechaIndicator = new IndicatorCard({
            title: "Mejor fecha",
            value: s.bestDate?.day || "Sin altas",
            description: s.bestDate
                ? `${s.bestDate.registrations} registros`
                : "",
        });
        mejorFechaIndicator.render(document.querySelector("#summary"));
        const periodoAnteriorIndicator = new IndicatorCard({
            title: "Periodo anterior",
            value: reportNumber.format(s.previousTotal),
            description:
                s.changePercent == null
                    ? "Sin base comparable"
                    : `${s.changePercent}% de variación`,
        });
        periodoAnteriorIndicator.render(document.querySelector("#summary"));
        const primerDepositoIndicator = new IndicatorCard({
            title: "Primer depósito",
            value: reportNumber.format(s.deposited),
            description: "Conversión acumulada de esta cohorte",
        });
        primerDepositoIndicator.render(document.querySelector("#summary"));
        const primeraSesionIndicator = new IndicatorCard({
            title: "Primera sesión",
            value: reportNumber.format(s.played),
            description: "Conversión acumulada de esta cohorte",
        });
        primeraSesionIndicator.render(document.querySelector("#summary"));
        /* =====================================================
    TENDENCIA DE ALTAS
    La consulta ya devuelve los días sin registros (cero);
    se conserva esa información para la gráfica.
    ===================================================== */
        registrationsChart.render({
            title: "Evolución de altas de clientes",
            description:
                "Registro por fecha operativa. Los días sin altas se mantienen en cero; la gráfica puede desplazarse para consultar periodos largos.",
            labels: current.daily.map((row) => {
                return row.day;
            }),
            series: [
                {
                    name: "Altas",
                    type: "bar",
                    data: current.daily.map((row) => {
                        return row.registrations;
                    }),
                },
            ],
            currency: false,
            initialVisible: 1,
        });
        /* Renderiza 2 encabezados y 2 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderRegistrationDates = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderRegistrationDates";
            const headers = [
                {
                    text: "Fecha",
                    field: "day",
                },
                {
                    text: "Registros",
                    field: "registrations",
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
                    "explicit-report__row renderRegistrationDates";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("day", item.day))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("registrations", item.registrations))}</p>
`;
                container.appendChild(rowContainer);
            });
        };
        renderRegistrationDates(document.querySelector("#rows"), current.daily);
        /* Renderiza 4 encabezados y 4 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderRegistrationWeekdays = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderRegistrationWeekdays";
            const headers = [
                {
                    text: "Día",
                    field: "name",
                },
                {
                    text: "Registros",
                    field: "total",
                },
                {
                    text: "Veces que aparece este día en el periodo",
                    field: "occurrences",
                },
                {
                    text: "Promedio por día",
                    field: "average",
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
                    "explicit-report__row renderRegistrationWeekdays";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("name", item.name))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("total", item.total))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("occurrences", item.occurrences))}</p>
<p class="explicit-report__cell">${escapeReportText(item.average == null ? "No incluido" : reportNumber.format(item.average))}</p>
`;
                container.appendChild(rowContainer);
            });
        };
        renderRegistrationWeekdays(
            document.querySelector("#weekdays"),
            current.weekdays,
        );
        /* Renderiza 2 encabezados y 2 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderRegistrationHours = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderRegistrationHours";
            const headers = [
                {
                    text: "Hora",
                    field: "hour",
                },
                {
                    text: "Registros",
                    field: "total",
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
                    "explicit-report__row renderRegistrationHours";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(String(item.hour).padStart(2, "0") + ":00")}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("total", item.total))}</p>
`;
                container.appendChild(rowContainer);
            });
        };
        renderRegistrationHours(
            document.querySelector("#hours"),
            current.hours,
        );
        document.querySelector("#report-note").textContent =
            current.note +
            " Días incluidos (occurrences): cantidad de lunes, martes, etc. dentro del periodo; no es un conteo de clientes. Un periodo de 91 días contiene 13 de cada día de la semana.";
        ui.setStatus(
            `Última consulta: ${reportDateTime.format(current.generatedAt)}`,
        );
    } catch (error) {
        ui.setStatus(error.message, true);
    }
}
form.addEventListener("submit", (event) => {
    event.preventDefault();
    loadReportData();
});
document.querySelector("#export").addEventListener("click", () => {
    if (current) {
        reportCsv.export(
            "altas-clientes.csv",
            [
                {
                    title: "Fecha",
                    key: "day",
                },
                {
                    title: "Registros",
                    key: "registrations",
                },
            ],
            current.daily,
        );
    }
});
ui.setStatus("Selecciona las fechas operativas y presiona Consultar.");
