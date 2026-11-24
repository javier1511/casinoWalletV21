import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import Inputs from "./Inputs.js";
import Select from "./SelectInputs.js";
import Title from "./Title.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import InputHelp from "./InputHelp.js";
import ExportExcel from "./ExportExcel.js";
import RuleDetailsModal, {
    analysisScopeNames,
    recurrenceNames,
} from "./RuleDetailsModal.js";
renderMenu(document.querySelector(".menu-container"));
new Title({
    text: "Reporte de reglas creadas",
    className: "report__title",
}).render(document.querySelector(".report__text-container"));
const inputsContainer = document.querySelector("#createdRulesInputs");
new Inputs({
    type: "date",
    id: "ruleCreatedStart",
    labelTextContent: "Creación desde",
}).render(inputsContainer);
new Inputs({
    type: "date",
    id: "ruleCreatedEnd",
    labelTextContent: "Creación hasta",
}).render(inputsContainer);
new Inputs({
    type: "text",
    id: "ruleReportSearch",
    labelTextContent: "Nombre o ID de regla",
}).render(inputsContainer);
new Inputs({
    type: "number",
    id: "ruleReportCampaign",
    labelTextContent: "ID de campaña",
}).render(inputsContainer);
new Select({
    id: "ruleReportEvent",
    labelTextContent: "Evento",
    options: [
        {
            text: "Todos",
            value: "",
        },
    ],
}).render(inputsContainer);
new Select({
    id: "ruleReportStatusFilter",
    labelTextContent: "Estado",
    options: [
        {
            text: "Todos",
            value: "",
        },
        {
            text: "Activa",
            value: "active",
        },
        {
            text: "Inactiva",
            value: "inactive",
        },
        {
            text: "Archivada",
            value: "archived",
        },
    ],
}).render(inputsContainer);
new InputHelp({
    title: "Fechas de creación",
    description:
        "Busca reglas creadas durante esas jornadas operativas, hasta 366 días. En el popup puedes consultar sus ejecuciones con otro rango independiente.",
    example:
        "Una regla creada hoy puede analizar todo el día operativo, los últimos 30 días o desde su creación, según el periodo configurado.",
}).render(document.querySelector("#ruleCreatedStart"));
new InputHelp({
    title: "ID de campaña",
    description:
        "Filtra las reglas que tienen una acción de asignación para esa campaña. Dos campañas con el mismo nombre conservan IDs diferentes.",
}).render(document.querySelector("#ruleReportCampaign"));
const headers = [
    {
        text: "ID de regla",
        field: "id",
        type: "number",
    },
    {
        text: "Nombre",
        field: "name",
    },
    {
        text: "Evento",
        field: "event",
    },
    {
        text: "Periodo de análisis",
        field: "analysis_scope",
    },
    {
        text: "Repetición",
        field: "recurrence",
    },
    {
        text: "Prioridad",
        field: "priority",
        type: "number",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "Creación · día operativo",
        field: "created_business_date",
    },
    {
        text: "Creada por",
        field: "creator_name",
    },
    {
        text: "Detalles",
        field: "details",
    },
];
for (const header of headers) {
    new Headers(header).render(document.querySelector("#rulesReportHeaders"));
}
const alert = new Modal();
const status = document.querySelector("#rulesReportStatus");
const container = document.querySelector("#rulesReportData");
const previous = document.querySelector("#rulesReportPrevious");
const next = document.querySelector("#rulesReportNext");
const searchButton = document.querySelector("#searchRulesReport");
let catalog = null;
let detailsModal = null;
let page = 1;
let queryFilters = null;
let loading = false;
const exportExcel = new ExportExcel({
    id: "exportCreatedRules",
    text: "Exportar página a Excel",
    className: "export__button",
    fileName: "Reglas_creadas.xlsx",
});
exportExcel.render(document.querySelector(".export__button-container"));
exportExcel.button.disabled = true;
exportExcel.button.addEventListener("click", () => {
    return exportExcel.export("#rulesReportHeaders", "#rulesReportData");
});

/* Cada fila conserva exactamente el mismo orden que los encabezados. */
const renderRules = (rows) => {
    container.replaceChildren();
    for (const rule of rows) {
        const row = document.createElement("div");
        row.className = "rule-report__row";
        const values = [
            rule.id,
            rule.name,
            catalog.events.find((event) => {
                return event.key === rule.event;
            })?.label || rule.event,
            `${analysisScopeNames[rule.analysis_scope]}${rule.analysis_days ? " · " + rule.analysis_days + " días" : ""}`,
            recurrenceNames[rule.recurrence] || rule.recurrence,
            rule.priority,
            rule.deleted_at
                ? "Archivada"
                : rule.status === "active"
                  ? "Activa"
                  : "Inactiva",
            rule.created_business_date,
            rule.creator_name || "Sin usuario registrado",
        ];
        for (const value of values) {
            const cell = document.createElement("p");
            cell.textContent = value ?? "Sin registro";
            row.appendChild(cell);
        }
        const detailCell = document.createElement("p");
        detailCell.dataset.exportValue = `Regla #${rule.id}`;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button-secondary";
        button.textContent = "Ver detalles";
        button.addEventListener("click", async () => {
            button.disabled = true;
            try {
                const response = await fetch(
                    `${API_URL}/rules/created-report/${rule.id}`,
                );
                const data = await response.json();
                if (!response.ok) {
                    throw new Error(data.message);
                }
                detailsModal.open(data);
            } catch (error) {
                alert.open(error.message);
            } finally {
                button.disabled = false;
            }
        });
        detailCell.appendChild(button);
        row.appendChild(detailCell);
        container.appendChild(row);
    }
};
const loadCatalog = async () => {
    if (!catalog) {
        const response = await fetch(`${API_URL}/rules/catalog`);
        catalog = await response.json();
        if (!response.ok) {
            catalog = null;
            throw new Error("No se pudo cargar el catálogo de reglas.");
        }
        detailsModal = new RuleDetailsModal(catalog);
        const events = document.querySelector("#ruleReportEvent");
        for (const event of catalog.events) {
            const option = document.createElement("option");
            option.value = event.key;
            option.textContent = event.label;
            events.appendChild(option);
        }
    }
};
const catalogReady = loadCatalog().catch((error) => {
    status.textContent = error.message;
});
const loadRules = async () => {
    if (loading) {
        return;
    }
    loading = true;
    searchButton.disabled =
        previous.disabled =
        next.disabled =
        exportExcel.button.disabled =
            true;
    container.replaceChildren();
    status.textContent = "Consultando reglas…";
    try {
        await catalogReady;
        if (!catalog) {
            await loadCatalog();
        }
        const query = new URLSearchParams({
            ...queryFilters,
            page,
            pageSize: 25,
        });
        const response = await fetch(
            `${API_URL}/rules/created-report?${query}`,
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message);
        }
        renderRules(data.rows);
        container.dataset.reportDates = JSON.stringify([
            queryFilters.startDate,
            queryFilters.endDate,
        ]);
        status.textContent = data.total
            ? `${data.total} reglas encontradas.`
            : "No hay reglas creadas en ese periodo con esos filtros.";
        document.querySelector("#rulesReportPage").textContent =
            `Página ${data.page} de ${Math.max(1, Math.ceil(data.total / data.pageSize))}`;
        previous.disabled = page <= 1;
        next.disabled = page * data.pageSize >= data.total;
        exportExcel.button.disabled = !data.rows.length;
    } catch (error) {
        status.textContent = error.message;
        alert.open(error.message);
    } finally {
        loading = false;
        searchButton.disabled = false;
    }
};
document
    .querySelector("#createdRulesFilters")
    .addEventListener("submit", (event) => {
        event.preventDefault();
        if (loading) {
            return;
        }
        page = 1;
        queryFilters = {
            startDate: document.querySelector("#ruleCreatedStart").value,
            endDate: document.querySelector("#ruleCreatedEnd").value,
            search: document.querySelector("#ruleReportSearch").value.trim(),
            campaignId: document.querySelector("#ruleReportCampaign").value,
            event: document.querySelector("#ruleReportEvent").value,
            status: document.querySelector("#ruleReportStatusFilter").value,
        };
        loadRules();
    });
previous.addEventListener("click", () => {
    page -= 1;
    loadRules();
});
next.addEventListener("click", () => {
    page += 1;
    loadRules();
});
