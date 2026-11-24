import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ReportChart from "./ReportChart.js";
import SessionDetailsModal from "./SessionDetailsModal.js";
import { machineSessionFields } from "./SessionSummary.js";
import {
    fieldLabel,
    formatReportValue,
    escapeReportText,
} from "./ReportFields.js";
import { validateReportDates } from "./ReportFilters.js";
import ExportCsv from "./ExportCsv.js";
import "./PageSession.js";
const reportCsv = new ExportCsv();
renderMenu(document.querySelector(".menu-container"));
new Title({
    text: "Sesiones por máquina",
    className: "report__title",
}).render(document.querySelector(".report__text-container"));
const alertModal = new Modal();
const detailsModal = new SessionDetailsModal();
const activityChart = new ReportChart(
    document.querySelector("#activity-chart"),
);
const inputs = document.querySelector(".machineSessions__input-container");
new Inputs({
    type: "number",
    id: "machineId",
    labelTextContent: "ID de máquina",
}).render(inputs);
new Inputs({
    type: "date",
    id: "startDate",
    labelTextContent: "Fecha operativa inicial",
}).render(inputs);
new Inputs({
    type: "date",
    id: "endDate",
    labelTextContent: "Fecha operativa final",
}).render(inputs);
const searchInput = document.querySelector("#machineId");
const startDate = document.querySelector("#startDate");
const endDate = document.querySelector("#endDate");
const headerContainer = document.querySelector(
    ".machineSessions__headers-container",
);
const dataContainer = document.querySelector(
    ".machineSessions__data-container",
);
const searchButton = document.querySelector(".machineSessions__search-button");
let sessions = [];
let exportName = "sesiones.csv";
let sequence = 0;

/* El listado resume la sesión. Ver datos y CSV conservan los
   84 campos originales, incluyendo observaciones e incidentes. */
const headers = [
    {
        text: "ID de sesión",
        field: "id",
    },
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "ID de máquina",
        field: "machine_id",
    },
    {
        text: "Máquina",
        field: "machine_name",
    },
    {
        text: "ID de cliente",
        field: "client_id",
    },
    {
        text: "Cliente",
        field: "client_name",
    },
    {
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "Total apostado · Coin in",
        field: "wagered",
    },
    {
        text: "Premios · Coin out",
        field: "won",
    },
    {
        text: "Resultado neto",
        field: "net",
    },
    {
        text: "Calidad de los datos",
        field: "metricsStatus",
    },
    {
        text: "Información completa",
        field: "",
    },
];
headers.forEach((header) => {
    return new Headers(header).render(headerContainer);
});
const renderSessions = (rows) => {
    dataContainer.replaceChildren();
    rows.forEach((session) => {
        const row = document.createElement("div");
        row.className = "machineSessions__data-row";
        row.innerHTML = `
      <p>${escapeReportText(session.id)}</p>
      <p>${escapeReportText(formatReportValue("business_date", session.business_date))}</p>
      <p>${escapeReportText(session.machine_id)}</p>
      <p>${escapeReportText(session.machine_name)}</p>
      <p>${escapeReportText(session.client_id)}</p>
      <p>${escapeReportText(session.client_name)}</p>
      <p>${escapeReportText(session.card_uid)}</p>
      <p>${escapeReportText(formatReportValue("status", session.status))}</p>
      <p>${escapeReportText(formatReportValue("wagered", session.wagered))}</p>
      <p>${escapeReportText(formatReportValue("won", session.won))}</p>
      <p>${escapeReportText(formatReportValue("net", session.net))}</p>
      <p>${escapeReportText(formatReportValue("metricsStatus", session.metricsStatus))}</p>
    `;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Ver datos";
        button.addEventListener("click", () => {
            return detailsModal.open(session);
        });
        row.appendChild(button);
        dataContainer.appendChild(row);
    });
    if (!rows.length) {
        const empty = document.createElement("p");
        empty.className = "ops-empty";
        empty.textContent =
            "No hay sesiones para este periodo e identificador.";
        dataContainer.appendChild(empty);
    }
};

/* Agrupa por business_date; las sesiones pendientes no se
   incluyen como juego liquidado. Conserva todas las fechas. */
const renderActivity = (rows) => {
    const daily = new Map();
    rows.forEach((session) => {
        if (!daily.has(session.business_date)) {
            daily.set(session.business_date, {
                wagered: 0,
                won: 0,
                net: 0,
            });
        }
        if (session.status !== "completed") {
            return;
        }
        const day = daily.get(session.business_date);
        day.wagered += Number(session.coin_in_amount || 0);
        day.won += Number(session.coin_out_amount || 0);
        day.net += Number(session.machine_win || 0);
    });
    const dates = [...daily.keys()].sort();
    activityChart.render({
        title: "Juego liquidado por fecha operativa",
        description:
            "Todas las sesiones del periodo consultado. Los importes pendientes permanecen identificados en Ver datos.",
        labels: dates,
        series: [
            {
                name: "Total apostado",
                data: dates.map((date) => {
                    return daily.get(date).wagered;
                }),
            },
            {
                name: "Premios",
                data: dates.map((date) => {
                    return daily.get(date).won;
                }),
            },
            {
                name: "Resultado neto",
                data: dates.map((date) => {
                    return daily.get(date).net;
                }),
            },
        ],
    });
};
searchButton.addEventListener("click", async (event) => {
    event.preventDefault();
    const dateError = validateReportDates(startDate.value, endDate.value);
    if (dateError) {
        alertModal.open(dateError);
        return;
    }
    if (
        !Number.isInteger(Number(searchInput.value)) ||
        Number(searchInput.value) < 1
    ) {
        alertModal.open("Ingresa un ID válido.");
        return;
    }
    const requestId = ++sequence;
    searchButton.disabled = true;
    exportButton.disabled = true;
    sessions = [];
    try {
        // Lee todas las páginas del filtro, sin consultar el historial completo.
        const parameters = new URLSearchParams({
            machineId: searchInput.value,
            startDate: startDate.value,
            endDate: endDate.value,
            pageSize: "100",
        });
        const result = [];
        let page = 1;
        let total = Infinity;
        while (result.length < total) {
            parameters.set("page", page++);
            const response = await fetch(
                `${API_URL}/analytics/sessions?${parameters}`,
            );
            const data = await response.json();
            if (!response.ok || !data.ok) {
                throw new Error(
                    data.message || "No se pudieron consultar las sesiones.",
                );
            }
            total = data.data.total;
            result.push(...data.data.rows);
            if (!data.data.rows.length) {
                break;
            }
        }
        if (requestId !== sequence) {
            return;
        }
        sessions = result;
        exportName = `sesiones-machineId-${parameters.get("machineId")}-${parameters.get("startDate")}-${parameters.get("endDate")}.csv`;
        renderSessions(sessions);
        renderActivity(sessions);
        exportButton.disabled = sessions.length === 0;
    } catch (error) {
        alertModal.open(error.message);
    } finally {
        searchButton.disabled = false;
    }
});
const exportButton = document.createElement("button");
exportButton.type = "button";
exportButton.textContent = "Exportar datos completos CSV";
exportButton.disabled = true;
document
    .querySelector(".machineSessions__button-container")
    .appendChild(exportButton);
exportButton.addEventListener("click", () => {
    reportCsv.export(
        exportName,
        [
            ...machineSessionFields.map((key) => {
                return {
                    title: fieldLabel(key),
                    key,
                };
            }),
            {
                title: "Cliente",
                key: "client_name",
            },
            {
                title: "Máquina",
                key: "machine_name",
            },
            {
                title: "Zona",
                key: "zone",
            },
        ],
        sessions,
    );
});
