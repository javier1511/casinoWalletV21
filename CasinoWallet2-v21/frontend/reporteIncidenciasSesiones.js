import renderMenu from "./menuItems.js";
import { validateReportDates } from "./ReportFilters.js";
import {
    readIncidents,
    renderIncidentReport,
    downloadIncidents,
} from "./IncidentDailyPanel.js";
/* Inicializa el menú y comunica resultados o errores de esta página. */
import Pagination from "./Pagination.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import "./PageSession.js";
const reportPagination = new Pagination();
const reportDateTime = new DateTimeFormatter();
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
let page = 1;
let sequence = 0;
let lastFilter = {};
async function loadReportData() {
    const dateError = validateReportDates(
        form.elements.startDate.value,
        form.elements.endDate.value,
    );
    if (dateError) {
        ui.setStatus(dateError, true);
        return;
    }
    const version = ++sequence;
    ui.setStatus("Consultando incidencias…");
    try {
        const filter = Object.fromEntries(new FormData(form));
        const result = await readIncidents({
            ...filter,
            page,
            pageSize: 50,
        });
        if (version !== sequence) {
            return;
        }
        lastFilter = filter;
        renderIncidentReport(document.querySelector("#report"), result);
        reportPagination.render(
            document.querySelector("#pager"),
            result,
            (next) => {
                page = next;
                loadReportData();
            },
        );
        ui.setStatus(
            `${result.total} sesiones · Consulta: ${reportDateTime.format(result.generatedAt)} · Día operativo`,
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
document.querySelector("#print").addEventListener("click", () => {
    return window.print();
});
document
    .querySelector("#export-all")
    .addEventListener("click", async (event) => {
        if (!lastFilter.startDate || !lastFilter.endDate) {
            ui.setStatus(
                "Consulta primero un periodo para exportar sus incidencias.",
                true,
            );
            return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const rows = [];
            let current = 1;
            let total = Infinity;
            while (rows.length < total) {
                const data = await readIncidents({
                    ...lastFilter,
                    page: current++,
                    pageSize: 250,
                });
                rows.push(...data.rows);
                total = data.total;
                if (!data.rows.length) {
                    break;
                }
            }
            downloadIncidents(rows, "incidencias-sesiones-periodo.csv");
            ui.setStatus(
                `Exportadas ${rows.length} sesiones. Consulta sin movimientos financieros.`,
            );
        } catch (error) {
            ui.setStatus(error.message, true);
        } finally {
            button.disabled = false;
        }
    });
ui.setStatus("Selecciona las fechas operativas y presiona Consultar.");
