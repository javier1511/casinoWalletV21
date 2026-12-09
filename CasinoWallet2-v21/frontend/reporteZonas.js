import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import DetailsModal from "./DetailsModal.js";
import ReportChart from "./ReportChart.js";
import { duration, validateReportDates } from "./ReportFilters.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import ExportCsv from "./ExportCsv.js";
import AutoRefresh from "./AutoRefresh.js";
import { walletNames } from "./WalletNames.js";
import { usingAuditReportSource } from "./ReportSource.js";
import "./PageSession.js";
const reportCurrency = new CurrencyFormatter();
const reportNumber = new NumberFormatter();
const reportDateTime = new DateTimeFormatter();
const reportCsv = new ExportCsv();
/* =====================================================
   ELEMENTOS DE LA PÁGINA
   Se conservan los identificadores del HTML existente.
===================================================== */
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
    return {
        ...result.data,
        auditCutoff: response.headers?.get?.("X-Audit-Cutoff") ?? null,
    };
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
const reportUi = initializeReportPage();
const walletDetailsModal = new DetailsModal();
const reportForm = document.querySelector("#filters");
const reportStartDate = reportForm.elements.startDate;
const reportEndDate = reportForm.elements.endDate;
const reportSummaryContainer = document.querySelector("#summary");
const reportChartContainer = document.querySelector("#analytics");
const reportDataContainer = document.querySelector("#rows");
const reportNote = document.querySelector("#report-note");
const reportExportButton = document.querySelector("#export");
const inventorySummaryContainer = document.querySelector("#inventory-summary");
const inventoryDataContainer = document.querySelector("#inventory-rows");
const inventoryStatus = document.querySelector("#inventory-status");
const zoneOptions = document.querySelector("#zone-options");
const machineRowsContainer = document.querySelector("#machine-rows");
const machineFilter = document.querySelector("#machine-filter");
const machineSearch = document.querySelector("#machine-search");
const machineViewCount = document.querySelector("#machine-view-count");
const machinePrevious = document.querySelector("#machine-previous");
const machineNext = document.querySelector("#machine-next");
const machinePage = document.querySelector("#machine-page");
const machinePageSize = 25;
let machineInventory = null;
let machinePageNumber = 1;
const reportChart = new ReportChart(reportChartContainer);
const knownZones = new Set();
let inventoryRequest = 0;
let historyRequest = 0;
let reportData = null;

/* =====================================================
   ESTADO INICIAL
   Las fechas permanecen vacías hasta que el usuario
   seleccione el periodo que desea consultar.
===================================================== */

reportStartDate.value = "";
reportEndDate.value = "";
reportExportButton.disabled = true;
reportUi.setStatus("Selecciona las fechas operativas y presiona Consultar.");

/* =====================================================
   ENCABEZADOS DEL REPORTE
   Cada columna identifica el campo recibido del backend.
===================================================== */

const numberColumn = (title, key) => ({
    title, key, render: item => reportNumber.format(item[key]),
});
const moneyColumn = (title, key) => ({
    title, key, render: item => reportCurrency.format(item[key]),
});
const percentage = value => value == null ? "Sin verificar" : `${reportNumber.format(value)} %`;

const inventoryColumns = [
    { title: "Zona actual", key: "zone" },
    numberColumn("Máquinas actuales", "machines"),
    numberColumn("Disponibles", "available"),
    numberColumn("Ocupadas sin alertas", "operationalOccupied"),
    numberColumn("Sin conexión", "offline"),
    numberColumn("Fuera de servicio", "outOfService"),
    numberColumn("En atención", "attention"),
    numberColumn("Con sesión activa", "occupied"),
    { title: "Ocupación actual", key: "occupancyPercent", render: item => percentage(item.occupancyPercent) },
    numberColumn("Conectadas", "connected"),
    numberColumn("Cargas pendientes", "pendingLoadCount"),
    moneyColumn("Importe pendiente actual", "pendingLoadAmount"),
    numberColumn("Recuperaciones en revisión", "reviews"),
    moneyColumn("Crédito reciente verificado", "credit"),
    numberColumn("Máquinas con crédito verificado", "creditVerified"),
];
const historyColumns = [
    { title: "Zona de apertura / referencia", key: "zone" },
    numberColumn("Máquinas con sesiones", "historical_machines"),
    numberColumn("Clientes únicos de la zona", "clients"),
    numberColumn("Sesiones", "sessions"),
    numberColumn("Sesiones completadas", "completed"),
    numberColumn("Sesiones sin liquidar", "unsettled"),
    numberColumn("Giros registrados", "games"),
    { title: "Tiempo de sesiones cerradas", key: "play_time_seconds", render: item => duration(item.play_time_seconds) },
    moneyColumn("Importe cargado", "loaded"),
    moneyColumn("Total apostado confirmado", "wagered"),
    moneyColumn("Premios confirmados", "won"),
    moneyColumn("Resultado del casino", "net"),
    moneyColumn("Importe devuelto", "returned"),
    moneyColumn("Cargas pendientes de estas sesiones", "pending"),
    numberColumn("Sesiones sin zona histórica", "legacy_sessions"),
];
const reportColumns = [
    ...inventoryColumns,
    ...historyColumns.filter(column => column.key !== "zone"),
    numberColumn("Sesiones con giros verificados", "games_measured_sessions"),
    numberColumn("Sesiones con tiempo verificable", "duration_measured_sessions"),
];

/* =====================================================
   VALIDACIÓN DE FECHAS
   Devuelve los errores que impiden consultar el reporte.
===================================================== */

const reportDatesValidator = () => {
    const errors = [];
    if (reportStartDate.value === "") {
        errors.push("Selecciona la fecha operativa inicial.");
    }
    if (reportEndDate.value === "") {
        errors.push("Selecciona la fecha operativa final.");
    }
    if (errors.length > 0) {
        return errors;
    }
    const dateError = validateReportDates(
        reportStartDate.value,
        reportEndDate.value,
    );
    if (dateError) {
        errors.push(dateError);
    }
    return errors;
};

/* =====================================================
   DETALLE POR CARTERA
   Muestra los importes recibidos para cada origen.
   No realiza movimientos ni modifica saldos.
===================================================== */

const renderWalletDetails = (item) => {
    const detailsContainer = document.createElement("button");
    detailsContainer.type = "button";
    detailsContainer.className = "button-secondary";
    detailsContainer.textContent = "Ver importes por cartera";
    const _reportElement = document.createElement("div");
    const detailsTableContainer = _reportElement;
    const walletData = [];
    Object.entries(walletNames).forEach(([source, name]) => {
        walletData.push({
            name,
            source,
            loaded: item[`${source}_loaded`],
            wagered: item[`${source}_wagered`],
            won: item[`${source}_won`],
            returned: item[`${source}_returned`],
        });
    });
    /* Renderiza 6 encabezados y 6 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
    const renderZoneWalletData = (container, data) => {
        container.replaceChildren();
        container.classList.add("explicit-report");
        if (data.length === 0) {
            container.textContent = "No hay registros para estos filtros.";
            return;
        }
        const headersContainer = document.createElement("div");
        headersContainer.className =
            "explicit-report__headers renderZoneWalletData";
        const headers = [
            {
                text: "Cartera",
                field: "name",
            },
            {
                text: "Origen",
                field: "source",
            },
            {
                text: "Importe cargado",
                field: "loaded",
            },
            {
                text: "Total apostado",
                field: "wagered",
            },
            {
                text: "Premios",
                field: "won",
            },
            {
                text: "Importe devuelto",
                field: "returned",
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
                "explicit-report__row renderZoneWalletData";
            rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("name", item.name))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("source", item.source))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
`;
            container.appendChild(rowContainer);
        });
    };
    renderZoneWalletData(detailsTableContainer, walletData);
    detailsContainer.addEventListener("click", () => {
        walletDetailsModal.open(
            `Carteras de la zona ${item.zone}`,
            detailsTableContainer,
        );
    });
    return detailsContainer;
};

/* =====================================================
   TABLA PRINCIPAL
   Conserva el mismo orden entre encabezados y campos.
===================================================== */

const renderZoneTable = (container, rows, columns, showWallets = false) => {
    container.replaceChildren();
    container.classList.add("explicit-report");
    if (rows.length === 0) {
        container.textContent = "No hay registros para estos filtros.";
        return;
    }
    const headers = document.createElement("div");
    headers.className = "explicit-report__headers renderZoneRows";
    for (const column of columns) new Headers({ text: column.title, field: column.key }).render(headers);
    if (showWallets) new Headers({ text: "Detalle por cartera", field: "" }).render(headers);
    container.appendChild(headers);
    for (const item of rows) {
        const row = document.createElement("div");
        row.className = "explicit-report__row renderZoneRows";
        for (const column of columns) {
            const cell = document.createElement("p");
            cell.className = "explicit-report__cell";
            cell.textContent = column.render ? column.render(item) : formatReportValue(column.key, item[column.key]);
            row.appendChild(cell);
        }
        if (showWallets) {
            const detail = document.createElement("div");
            detail.className = "explicit-report__cell";
            detail.appendChild(renderWalletDetails(item));
            row.appendChild(detail);
        }
        container.appendChild(row);
    }
};

const renderIndicators = (container, cards) => {
    container.replaceChildren();
    for (const [title, value, description] of cards) new IndicatorCard({ title, value, description }).render(container);
};

const renderReportSummary = (summary) => {
    const totals = summary?.history ?? {};
    const cards = [
        ["Clientes únicos", reportNumber.format(totals.clients), "En todo el periodo y filtros, sin duplicar entre zonas"],
        ["Máquinas con sesiones", reportNumber.format(totals.historical_machines), "Actividad del periodo operativo"],
        ["Sesiones completadas", reportNumber.format(totals.completed), "En todo el filtro"],
        ["Sesiones sin liquidar", reportNumber.format(totals.unsettled), "En todo el filtro"],
        ["Giros registrados", reportNumber.format(totals.games), `${reportNumber.format(totals.games_measured_sessions)} sesiones con giros registrados`],
        ["Tiempo de sesiones cerradas", duration(totals.play_time_seconds), `${reportNumber.format(totals.duration_measured_sessions)} sesiones con tiempo verificable`],
        ["Importe apostado", reportCurrency.format(totals.wagered), "Sesiones completadas"],
        ["Resultado del casino", reportCurrency.format(totals.net), "Sesiones completadas"],
    ];
    const previous = summary?.previous, period = summary?.previousRange;
    if (previous && period) {
        const comparison = previous.wagered > 0 ? 100 * (totals.wagered - previous.wagered) / previous.wagered : null;
        cards.push(["Apostado en periodo anterior", reportCurrency.format(previous.wagered), `${period.start} al ${period.end}`]);
        cards.push(["Variación de apuestas", comparison === null ? "Sin base de comparación" : percentage(Math.round(comparison * 100) / 100), "Mismo número de días operativos anteriores y mismos filtros"]);
    }
    renderIndicators(reportSummaryContainer, cards);
};

const updateZoneOptions = zones => {
    for (const zone of zones ?? []) knownZones.add(zone);
    zoneOptions.replaceChildren();
    for (const zone of [...knownZones].sort()) {
        const option = document.createElement("option");
        option.value = zone;
        zoneOptions.appendChild(option);
    }
};

/* Detalle actual: paginación local sobre las máquinas registradas, sin
   mezclar la selección de fechas históricas ni inventar actividad. */
const machineStateLabels = {
    available: "Disponible",
    occupied: "Ocupada",
    offline: "Sin conexión",
    out_of_service: "Fuera de servicio",
    attention: "En atención",
};
const meterStatusLabels = {
    offline: "Sin conexión",
    unverified: "Sin lectura reciente de esta sesión",
    provisional: "Medidores provisionales",
    provisional_opening_unit: "Provisional · unidad de apertura",
    meters_only: "Lecturas incompletas / sin unidad",
    observed_unattributed: "Sin unidad verificada al abrir",
    unit_changed: "Cambio de unidad · revisar",
};
const newStatusBadge = (text, state) => {
    const badge = document.createElement("span");
    badge.className = "ops-badge";
    badge.dataset.state = state;
    badge.textContent = text;
    return badge;
};
const newSecondaryText = text => {
    const line = document.createElement("div");
    line.textContent = text;
    return line;
};
const noSessionMetric = (item, value, format) => item.activeSession
    ? format(value)
    : item.activeSessions > 0 ? "Sin verificar" : "No aplica";
const machineColumns = [
    { title: "Zona", key: "zone", render: item => item.zone },
    { title: "Máquina", key: "machineName", render: (item, cell) => {
        const name = document.createElement("strong");
        name.textContent = item.machineName || item.machineCode || `Máquina #${item.machineId}`;
        cell.appendChild(name);
        if (item.machineCode && item.machineCode !== name.textContent) cell.appendChild(newSecondaryText(item.machineCode));
    } },
    { title: "Estado actual", key: "operationalState", render: (item, cell) => {
        cell.appendChild(newStatusBadge(
            machineStateLabels[item.operationalState] || "Sin verificar",
            ({ available: "active", occupied: "active", attention: "needs_review", offline: "unverified" })[item.operationalState] || item.operationalState,
        ));
        if (item.lastSeenAt) cell.appendChild(newSecondaryText(`Último contacto: ${reportDateTime.format(item.lastSeenAt)}`));
    } },
    { title: "Cliente / sesión", key: "clientName", render: (item, cell) => {
        const session = item.activeSession;
        if (!session) {
            cell.textContent = item.activeSessions > 1 ? "Varias sesiones · revisar" :
                item.activeSessions > 0 ? "Sesión abierta · cliente sin verificar" : "Sin sesión activa";
            return;
        }
        const name = document.createElement("strong");
        name.textContent = session.clientName || `Cliente #${session.clientId}`;
        cell.append(name, newSecondaryText(`Cliente #${session.clientId} · Sesión #${session.id}`));
        cell.appendChild(newStatusBadge(
            !item.connected ? "Sesión abierta · sin conexión" : "Sesión abierta",
            item.connected ? "active" : "unverified",
        ));
    } },
    { title: "Desde apertura", key: "durationSeconds", render: (item, cell) => {
        cell.textContent = noSessionMetric(item, item.activeSession?.durationSeconds, duration);
        if (item.activeSession?.startedAt) cell.appendChild(newSecondaryText(reportDateTime.format(item.activeSession.startedAt)));
    } },
    { title: "Carga registrada", key: "loaded", render: item => noSessionMetric(item, item.activeSession?.loaded, v => reportCurrency.format(v)) },
    { title: "Coin in provisional", key: "wagered", render: item => noSessionMetric(item, item.activeSession?.wagered, v => reportCurrency.format(v)) },
    { title: "Coin out provisional", key: "won", render: item => noSessionMetric(item, item.activeSession?.won, v => reportCurrency.format(v)) },
    { title: "Giros observados", key: "games", render: item => noSessionMetric(item, item.activeSession?.games, v => reportNumber.format(v)) },
    { title: "Crédito físico verificado", key: "creditObservedAmount", render: (item, cell) => {
        cell.textContent = reportCurrency.format(item.creditObservedAmount);
        if (item.creditObservedAt) cell.title = `Lectura de la máquina: ${reportDateTime.format(item.creditObservedAt)}`;
    } },
    { title: "Cargas pendientes", key: "pendingLoadAmount", render: (item, cell) => {
        cell.textContent = reportCurrency.format(item.pendingLoadAmount);
        cell.appendChild(newSecondaryText(`${reportNumber.format(item.pendingLoadCount)} solicitudes`));
    } },
    { title: "Recuperaciones en revisión", key: "reviews", render: item => reportNumber.format(item.reviews) },
    { title: "Calidad de medidores", key: "metricsStatus", render: (item, cell) => {
        const session = item.activeSession;
        if (!session) return item.activeSessions > 0 ? "Sin verificar" : "No aplica";
        cell.textContent = meterStatusLabels[session.metricsStatus] || "Sin verificar";
        if (session.meterObservedAt) cell.appendChild(newSecondaryText(reportDateTime.format(session.meterObservedAt)));
    } },
];
const normalizeMachineSearch = value => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-MX").trim();
const renderMachineInventory = () => {
    machineRowsContainer.replaceChildren();
    const search = normalizeMachineSearch(machineSearch.value);
    const stateFilter = machineFilter.value;
    const all = machineInventory ?? [];
    const rows = all.filter(item =>
        (stateFilter === "all" || (stateFilter === "active" ? item.activeSessions > 0 : item.operationalState === stateFilter)) &&
        (!search || [item.zone, item.machineName, item.machineCode, item.machineId, item.activeSession?.clientName, item.activeSession?.clientId, item.activeSession?.id]
            .some(value => normalizeMachineSearch(value).includes(search))),
    );
    const pages = Math.max(1, Math.ceil(rows.length / machinePageSize));
    machinePageNumber = Math.min(machinePageNumber, pages);
    const offset = (machinePageNumber - 1) * machinePageSize;
    machinePrevious.disabled = machinePageNumber <= 1;
    machineNext.disabled = machinePageNumber >= pages;
    machinePage.textContent = `Página ${machinePageNumber} de ${pages}`;
    machineViewCount.textContent = `${reportNumber.format(rows.length)} de ${reportNumber.format(all.length)} máquinas · ${reportNumber.format(rows.filter(item => item.activeSessions > 0).length)} con sesión abierta`;
    if (!rows.length) {
        const message = document.createElement("p");
        message.className = "ops-empty";
        message.textContent = machineInventory == null ? "Detalle por máquina no disponible en esta respuesta." :
            !all.length ? "No hay máquinas registradas para esta zona." : "No hay máquinas que coincidan con esta búsqueda.";
        machineRowsContainer.appendChild(message);
        return;
    }
    const table = document.createElement("table");
    table.className = "ops-table";
    const head = table.createTHead().insertRow();
    for (const column of machineColumns) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = column.title;
        head.appendChild(th);
    }
    const body = table.createTBody();
    for (const item of rows.slice(offset, offset + machinePageSize)) {
        const row = body.insertRow();
        row.dataset.machineId = item.machineId;
        for (const column of machineColumns) {
            const cell = row.insertCell();
            cell.dataset.field = column.key;
            cell.dataset.label = column.title;
            const value = document.createElement("div");
            value.className = "zone-machine-value";
            const text = column.render(item, value);
            if (text != null) value.textContent = text;
            cell.appendChild(value);
        }
    }
    machineRowsContainer.appendChild(table);
};

const renderInventory = response => {
    const rows = response.inventoryRows ?? [];
    const totals = response.summary?.current ?? {};
    renderIndicators(inventorySummaryContainer, [
        ["Máquinas actuales", reportNumber.format(totals.machines), "Inventario de las zonas consultadas"],
        ["Disponibles", reportNumber.format(totals.available), "Estado operativo"],
        ["Ocupadas sin alertas", reportNumber.format(totals.operationalOccupied), "Estado operativo"],
        ["Sin conexión", reportNumber.format(totals.offline), "Estado operativo"],
        ["Fuera de servicio", reportNumber.format(totals.outOfService), "Estado operativo"],
        ["En atención", reportNumber.format(totals.attention), "Estado operativo"],
        ["Ocupación actual", percentage(totals.occupancyPercent), `${reportNumber.format(totals.occupied)} máquinas con sesión activa / inventario actual`],
    ]);
    renderZoneTable(inventoryDataContainer, rows, inventoryColumns);
    machineInventory = Array.isArray(response.machineRows) ? response.machineRows : null;
    renderMachineInventory();
    updateZoneOptions(response.availableZones);
    const source = usingAuditReportSource()
        ? `Instantánea de auditoría (Base B)${response.auditCutoff ? ` al ${reportDateTime.format(response.auditCutoff)}` : ""}; no es una lectura directa en vivo.`
        : `Actualizado ${reportDateTime.format(response.generatedAt)}.`;
    inventoryStatus.textContent = `${source} Los estados operativos son exclusivos. La ocupación incluye todas las máquinas con sesión activa, aun sin conexión o en atención.`;
    inventoryStatus.classList.remove("is-error");
};

const loadInventory = async () => {
    const request = ++inventoryRequest;
    try {
        const response = await getReportData("zones", { inventoryOnly: 1, zone: reportForm.elements.zone.value });
        if (request !== inventoryRequest) return;
        renderInventory(response);
    } catch (error) {
        if (request !== inventoryRequest) return;
        inventoryStatus.textContent = `No se pudo actualizar el inventario: ${error.message} Los datos anteriores, si se muestran, no están actualizados.`;
        inventoryStatus.classList.add("is-error");
    }
};

/* =====================================================
   GRÁFICA POR ZONA
   Separa la configuración de la gráfica del resto
   del renderizado y conserva todas las filas recibidas.
===================================================== */

const renderReportChart = (data) => {
    const zoneNames = [];
    const wageredAmounts = [];
    const wonAmounts = [];
    const netAmounts = [];
    data.forEach((item) => {
        zoneNames.push(item.zone);
        wageredAmounts.push(Number(item.wagered ?? 0));
        wonAmounts.push(Number(item.won ?? 0));
        netAmounts.push(Number(item.net ?? 0));
    });
    reportChart.render({
        title: "Apuestas, premios y resultado por zona",
        description:
            "Importes de sesiones completadas en el periodo consultado. " +
            "El inventario y la ocupación corresponden al momento de consulta.",
        labels: zoneNames,
        series: [
            {
                name: "Total apostado",
                data: wageredAmounts,
            },
            {
                name: "Premios",
                data: wonAmounts,
            },
            {
                name: "Resultado del casino",
                data: netAmounts,
                type: "line",
            },
        ],
        initialVisible: 3,
    });
};

/* =====================================================
   CONSULTA DEL REPORTE
   Envía las fechas seleccionadas al endpoint existente.
   La atribución al día operativo corresponde al backend.
===================================================== */

const loadReport = async () => {
    const errors = reportDatesValidator();
    if (errors.length > 0) {
        reportUi.setStatus(errors[0], true);
        return;
    }
    reportData = null;
    const request = ++historyRequest;
    const inventorySequence = ++inventoryRequest;
    reportExportButton.disabled = true;
    reportUi.setStatus("Consultando indicadores por zona…");
    try {
        const filters = Object.fromEntries(new FormData(reportForm));

        // Se conserva la paginación del contrato original.
        filters.page = 1;
        filters.pageSize = 25;
        const response = await getReportData("zones", filters);
        if (!response || !Array.isArray(response.rows)) {
            throw new Error(
                "El servidor no devolvió una lista válida de zonas.",
            );
        }
        if (request !== historyRequest) return;
        const history = response.historyRows ?? response.rows;
        renderZoneTable(reportDataContainer, history, historyColumns, true);
        renderReportSummary(response.summary);
        renderReportChart(history);
        updateZoneOptions(response.availableZones);
        if (inventorySequence === inventoryRequest) renderInventory(response);
        reportNote.textContent = response.note ?? "";
        reportData = response;
        reportExportButton.disabled = response.rows.length === 0;
        if (history.length === 0) {
            reportUi.setStatus(
                "No se encontraron sesiones para el periodo seleccionado. El inventario actual sigue disponible.",
            );
            return;
        }
        reportUi.setStatus(
            `Consulta ${reportDateTime.format(response.generatedAt)}. ` +
                "Los importes liquidados excluyen las sesiones pendientes.",
        );
    } catch (error) {
        if (request === historyRequest) reportUi.setStatus(error.message, true);
    }
};

/* =====================================================
   COLUMNAS PARA EXPORTACIÓN
   Usa los campos originales, sin formato monetario,
   e incluye el desglose de cada cartera.
===================================================== */

const getExportColumns = () => {
    const exportColumns = [];
    reportColumns.forEach((column) => {
        exportColumns.push({
            title: column.key === "zone" ? "Zona" : column.title,
            key: column.key,
        });
    });
    exportColumns.push({ title: "Inventario al momento de consulta", key: "generatedAt", value: () => reportData.generatedAt });
    Object.entries(walletNames).forEach(([source, name]) => {
        exportColumns.push(
            {
                title: `${name}: cargado · ${source}_loaded`,
                key: `${source}_loaded`,
            },
            {
                title: `${name}: apostado · ${source}_wagered`,
                key: `${source}_wagered`,
            },
            {
                title: `${name}: premios · ${source}_won`,
                key: `${source}_won`,
            },
            {
                title: `${name}: devuelto · ${source}_returned`,
                key: `${source}_returned`,
            },
        );
    });
    return exportColumns;
};

/* =====================================================
   EVENTOS
   Consultar y exportar requieren una acción del usuario.
===================================================== */

reportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await loadReport();
});
reportForm.elements.zone.addEventListener("change", () => {
    machinePageNumber = 1;
    void loadInventory();
});
const resetMachinePage = () => {
    machinePageNumber = 1;
    renderMachineInventory();
};
machineFilter.addEventListener("change", resetMachinePage);
machineSearch.addEventListener("input", resetMachinePage);
document.querySelector("#machine-refresh").addEventListener("click", loadInventory);
machinePrevious.addEventListener("click", () => {
    machinePageNumber = Math.max(1, machinePageNumber - 1);
    renderMachineInventory();
});
machineNext.addEventListener("click", () => {
    machinePageNumber++;
    renderMachineInventory();
});
new AutoRefresh(loadInventory, document.querySelector("#live")).start();
void loadInventory();
reportExportButton.addEventListener("click", (event) => {
    event.preventDefault();
    if (!reportData || reportData.rows.length === 0) {
        reportUi.setStatus(
            "Primero consulta un periodo con datos para exportar.",
            true,
        );
        return;
    }
    try {
        const exportColumns = getExportColumns();
        reportCsv.export("zonas.csv", exportColumns, reportData.rows);
    } catch (error) {
        reportUi.setStatus(error.message, true);
    }
});
