import "./PageSession.js";
import renderMenu from "./menuItems.js";
import Ticket from "./Ticket.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import { dailyReportWalletSections } from "../backend/src/utils/dailyReportFields.js";
import {
    auditAction, auditCheckbox, auditClientIds, auditDate,
    auditDownload, auditElement, auditMoney, auditNumber, auditPageQuery, auditPageSize,
    auditRequest, auditRequestKey, auditSortParams, auditStatus, bindAuditSubmit, captureAuditForm, recordName,
    runAuditAction, showAuditDetails, showAuditMetrics, showAuditPages,
    showAuditRecord, showAuditTable, showAuditWarnings, singleOrRange,
} from "./AuditPage.js";

const byId = (id) => document.getElementById(id);
renderMenu(document.querySelector(".menu-container"));
const titles = {
    tickets: "Tickets y reimpresión",
    client: "Indicadores por cliente",
    consolidated: "Consolidado del periodo",
    date: "Reporte por fecha",
    adjustments: "Administración de ajustes",
};
const requestedView = new URLSearchParams(location.search).get("view") || {
    "#audit-reports": "consolidated",
    "#audit-exclusions": "adjustments",
}[location.hash];
const view = Object.hasOwn(titles, requestedView) ? requestedView : "tickets";
const reportView = ["client", "consolidated", "date"].includes(view);
byId("audit-tickets").hidden = view !== "tickets";
byId("audit-reports").hidden = !reportView;
if (reportView) byId("audit-reports-title").textContent = titles[view];
byId("audit-report-client-section").hidden = view === "date";
byId("audit-report-date-section").hidden = view !== "date";
document.querySelector(`.audit-sections a[href="?view=${view}"]`)?.setAttribute("aria-current", "page");

const ticketForm = byId("audit-ticket-search");
const ticketStatus = byId("audit-ticket-status");
const ticketRows = byId("audit-ticket-rows");
const ticketPages = byId("audit-ticket-pages");
const ticketSelectPage = byId("audit-ticket-select-page");
const selectedPdf = byId("audit-ticket-selected-pdf");
const allPdf = byId("audit-ticket-all-pdf");
const reportForm = byId("audit-report-search");
const reportStatus = byId("audit-report-status");
const reportResults = byId("audit-report-results");
const clientForm = byId("audit-client-search");
const clientStatus = byId("audit-client-status");
const exclusionForm = byId("audit-exclusion-preview");
const exclusionStatus = byId("audit-exclusion-status");
const exclusionApply = byId("audit-exclusion-apply");
const exclusionResult = byId("audit-exclusion-result");
const previewButton = byId("audit-preview-button");
const applyButton = byId("audit-apply-button");

const tickets = { filters: null, generation: null, rows: [], selected: new Set(), request: 0 };
const reports = { filters: null, clientPage: 1, datePage: 1, request: 0 };
const clients = { filters: null, generation: null, result: null, selected: new Set(), request: 0 };
const clientSelectionPageSize = 500;
let canExclude = false;
let exclusionPreview = null;
let exclusionRevision = 0;

const operationLabel = (type) => ({
    deposit: "Depósito",
    withdrawal: "Retiro",
    mixed: "Operación mixta",
    replacement: "Reposición de tarjeta",
    courtesy: "Cortesía",
    promotion: "Promoción",
    other: "Otra operación",
})[type] || recordName(type);

async function refreshStatus() {
    const status = await auditRequest("/status");
    byId("audit-status").textContent = status?.generation
        ? `Copia de auditoría · Generación ${status.generation} · Actualizada ${auditDate(status.synchronizedAt)}`
        : "La copia de auditoría está pendiente de su primera sincronización.";
    canExclude = status?.canAdjust === true;
    byId("audit-exclusion-link").hidden = !canExclude;
    if (view === "adjustments") {
        byId("audit-exclusions").hidden = !canExclude;
        if (!canExclude) byId("audit-status").textContent = "Esta opción está reservada al superadmin.";
    }
    byId("audit-exclusion-permission").textContent = canExclude
        ? "Revisa los registros y el efecto del ajuste antes de confirmarlo. El original queda disponible para consulta."
        : "";
}

function updateTickets() {
    const selectedHere = tickets.rows.filter((row) => tickets.selected.has(row.ticketId)).length;
    ticketSelectPage.disabled = !tickets.rows.length;
    ticketSelectPage.checked = Boolean(selectedHere && selectedHere === tickets.rows.length);
    ticketSelectPage.indeterminate = Boolean(selectedHere && selectedHere < tickets.rows.length);
    selectedPdf.disabled = !tickets.selected.size;
    allPdf.disabled = !tickets.rows.length;
    selectedPdf.textContent = tickets.selected.size
        ? `PDF seleccionados (${auditNumber(tickets.selected.size)})`
        : "PDF seleccionados";
}

function resetTickets() {
    tickets.request++;
    tickets.filters = null;
    tickets.generation = null;
    tickets.rows = [];
    tickets.selected.clear();
    ticketRows.replaceChildren();
    ticketPages.replaceChildren();
    updateTickets();
}

function downloadTickets(filters, ticketIds) {
    return auditDownload("/tickets/pdf", "tickets-auditoria.pdf", {
        method: "POST",
        body: { ...filters, generation: tickets.generation, ...(ticketIds ? { ticketIds } : {}) },
    });
}

function showTickets(rows) {
    showAuditTable(ticketRows, "Tickets de la copia", [
        { label: "Seleccionar", value: (row) => auditCheckbox(
            `Seleccionar ticket ${row.ticketId}`,
            tickets.selected.has(row.ticketId),
            (checked) => {
                if (checked) tickets.selected.add(row.ticketId);
                else tickets.selected.delete(row.ticketId);
                updateTickets();
            },
        ) },
        { label: "Folio", key: "folio", value: (row) => row.ticketId },
        { label: "Día operativo", key: "businessDate", format: auditDate },
        { label: "Registro", key: "recordedAt", format: auditDate },
        { label: "Cliente", key: "clientName" },
        { label: "ID de cliente", key: "clientId" },
        { label: "Operación", key: "operation", format: operationLabel },
        { label: "Importe", key: "amount", value: (row) => row.operation === "replacement" ? "—" : auditMoney(row.amount) },
        { label: "Crédito solo para juego", key: "playOnly", value: (row) => row.playOnly == null ? "—" : auditMoney(row.playOnly) },
        { label: "Reposición de tarjeta", key: "replacementFee", format: auditMoney },
        { label: "Máquina", key: "machineId" },
        { label: "Sesión", key: "machineSessionId" },
        { label: "Estado", key: "status", format: auditStatus },
        { label: "Conciliación", value: (row) => row.adjusted ? "Con ajuste" : "Original" },
        { label: "Acciones", value: (row) => {
            const actions = auditElement("div", null, "audit-row-actions");
            actions.append(
                auditAction("Ver ticket", ticketStatus, async () => {
                    const data = await auditRequest(`/tickets/${row.ticketId}`);
                    if (!data.receipt) throw new Error("El ticket no tiene un comprobante disponible.");
                    new Ticket(data.receipt, {
                        audit: { generation: data.generation, reconstructed: data.reconstructed },
                        pdfUrl: `${API_URL}/audit/tickets/${encodeURIComponent(row.ticketId)}/pdf`,
                    }).show();
                }),
                auditAction("PDF", ticketStatus, () => downloadTickets(tickets.filters, [row.ticketId])),
            );
            if (row.adjustments?.length) {
                actions.append(auditAction("Ver ajustes", ticketStatus, () =>
                    showAuditRecord(`Ajustes del folio ${row.ticketId}`, { ajustes: row.adjustments }),
                ));
            }
            return actions;
        } },
    ], rows, "Sin tickets para estos filtros.", undefined, {
        ...tickets.order,
        onChange(order) {
            tickets.order = order;
            runAuditAction(null, ticketStatus, () => loadTickets(tickets.filters, 1));
        },
    });
    updateTickets();
}

async function loadTickets(filters, page) {
    const request = ++tickets.request;
    ticketStatus.textContent = "Buscando tickets…";
    const result = await auditRequest("/tickets", {
        query: { ...filters, ...auditSortParams(tickets.order), page, pageSize: auditPageSize },
    });
    if (request !== tickets.request) return;
    if (tickets.generation && tickets.generation !== result.generation) tickets.selected.clear();
    tickets.filters = filters;
    tickets.generation = result.generation;
    tickets.rows = result.rows;
    ticketStatus.textContent = `${auditNumber(result.total)} tickets originales`;
    showTickets(result.rows);
    showAuditPages(ticketPages, result, (next) => runAuditAction(null, ticketStatus, () => loadTickets(filters, next)));
}

bindAuditSubmit(ticketForm, ticketStatus, async () => {
    const filters = singleOrRange(captureAuditForm(ticketForm), "startDate", "endDate", true);
    filters.clientIds = auditClientIds(filters.clientIds);
    resetTickets();
    tickets.order = null;
    await loadTickets(filters, 1);
});
ticketSelectPage.addEventListener("change", () => {
    for (const ticket of tickets.rows) {
        if (ticketSelectPage.checked) tickets.selected.add(ticket.ticketId);
        else tickets.selected.delete(ticket.ticketId);
    }
    showTickets(tickets.rows);
});
selectedPdf.addEventListener("click", async () => {
    await runAuditAction(selectedPdf, ticketStatus, () => downloadTickets(tickets.filters, [...tickets.selected]));
    updateTickets();
});
allPdf.addEventListener("click", async () => {
    await runAuditAction(allPdf, ticketStatus, () => downloadTickets(tickets.filters));
    updateTickets();
});

const kpiColumns = [
    ["operations", "Operaciones", auditNumber],
    ["salesCount", "Ventas", auditNumber],
    ["confirmedSales", "Ventas confirmadas", auditNumber],
    ["cancelledSales", "Ventas canceladas", auditNumber],
    ["pendingSales", "Ventas pendientes", auditNumber],
    ["failedSales", "Ventas fallidas", auditNumber],
    ["depositCount", "Depósitos confirmados", auditNumber],
    ["withdrawalCount", "Retiros confirmados", auditNumber],
    ["totalSales", "Importe de ventas", auditMoney],
    ["replacementFees", "Reposición de tarjeta", auditMoney],
    ["totalIncome", "Ingresos brutos de caja", auditMoney],
    ["deposits", "Abonos totales por depósitos", auditMoney],
    ["depositBalance", "Abonos a Balance retirable", auditMoney],
    ["depositPlayOnly", "Crédito solo para juego", auditMoney],
    ["withdrawals", "Retiros", auditMoney],
    ["saleAverage", "Venta promedio", auditMoney],
    ["depositAverage", "Depósito promedio", auditMoney],
    ["withdrawalAverage", "Retiro promedio", auditMoney],
    ["tickets", "Tickets", auditNumber],
    ["sessions", "Sesiones", auditNumber],
    ["openSessions", "Sesiones abiertas", auditNumber],
    ["closedSessions", "Sesiones cerradas", auditNumber],
    ["incidentSessions", "Sesiones con incidencia", auditNumber],
    ["pendingLoads", "Cargas pendientes", auditNumber],
    ["failedLoads", "Cargas fallidas", auditNumber],
    ["loaded", "Cargado a máquina", auditMoney],
    ["returned", "Devuelto de máquina", auditMoney],
    ["coinIn", "Coin in", auditMoney],
    ["coinOut", "Coin out", auditMoney],
    ["machineWin", "Resultado de máquina", auditMoney],
    ["promotionActivated", "Promoción activada", auditMoney],
    ["promotionConsumed", "Promoción consumida", auditMoney],
    ["courtesyGranted", "Cortesía otorgada", auditMoney],
    ["courtesyConsumed", "Cortesía consumida", auditMoney],
    ["walletMovements", "Movimientos de cartera", auditNumber],
    ["recoveries", "Recuperaciones", auditNumber],
    ["pendingRecoveries", "Recuperaciones pendientes", auditNumber],
    ["reconciliationIncidents", "Incidencias de conciliación", auditNumber],
    ["residualRecovered", "Importe recuperado", auditMoney],
    ["administrativeCompensation", "Compensaciones", auditMoney],
    ...dailyReportWalletSections.flatMap(({ title, fields }) => fields.map((key, index) => [
        key, `${title} · ${["Coin In", "Capital consumido", "Winnings"][index]}`, auditMoney,
    ])),
].map(([key, label, format]) => ({ key, label, format }));

async function openFacts(filters, title, indicator) {
    const content = auditElement("div");
    const summary = auditElement("div", null, "audit-metrics");
    const status = auditElement("p", "Consultando movimientos…", "audit-caption");
    const table = auditElement("div");
    const pager = auditElement("nav", null, "ops-pager");
    pager.setAttribute("aria-label", "Páginas de movimientos");
    const selected = new Map();
    const adjustment = auditAction("Previsualizar ajuste", status, () =>
        previewRecordAdjustment(filters, [...selected.values()]),
    );
    adjustment.hidden = !canExclude;
    adjustment.disabled = true;
    content.append(summary, status, table, pager);
    if (canExclude) content.append(adjustment);
    showAuditDetails(title, content);
    const showIndicator = ({ original, adjustment, net, average } = indicator) => {
        const { format } = indicator;
        showAuditMetrics(summary, [
            ["Original", format(original)], ["Efecto de ajustes", format(adjustment)], ["Conciliado", format(net)],
            ...(average ? [
                ["Cálculo original", `${auditMoney(average.originalNumerator)} ÷ ${auditNumber(average.originalDenominator)} operaciones`],
                ["Cálculo conciliado", `${auditMoney(average.netNumerator)} ÷ ${auditNumber(average.netDenominator)} operaciones`],
            ] : []),
        ]);
    };
    if (indicator) showIndicator();

    let sortOrder;
    async function load(page) {
        const result = await auditRequest("/reports/facts", {
            query: { ...filters, generation: indicator?.generation ?? filters.generation, ...auditSortParams(sortOrder), page, pageSize: auditPageSize },
        });
        if (indicator?.generation && indicator.generation !== result.generation) {
            throw new Error("La copia se actualizó. Genera el reporte de nuevo para ver el detalle de la misma generación.");
        }
        if (indicator && result.indicator) showIndicator(result.indicator);
        status.textContent = `${auditNumber(result.total)} movimientos originales`;
        showAuditTable(table, "Movimientos de auditoría", [
            ...(canExclude ? [{ label: "Ajustar", value: (row) => {
                if (row.adjusted || !row.clientId || !row.businessDate) return "—";
                const key = `${row.type}:${row.id}`;
                return auditCheckbox(`Seleccionar ${recordName(row.type)} ${row.id}`, selected.has(key), (checked) => {
                    if (checked) selected.set(key, row);
                    else selected.delete(key);
                    adjustment.disabled = !selected.size;
                });
            } }] : []),
            { label: "Tipo", key: "type", format: recordName },
            { label: "ID", key: "id" },
            { label: "Cliente", key: "clientId" },
            { label: "Día operativo", key: "businessDate", format: auditDate },
            { label: "Estado", key: "status", format: auditStatus },
            ...(indicator ? [{ label: "Aporte original", value: (row) => row.contribution == null ? "—" : indicator.format(row.contribution) }] : []),
            { label: "Conciliación", value: (row) => row.adjusted ? "Con ajuste" : "Original" },
            { label: "Detalle", value: (row) => auditAction("Ver origen", status, () =>
                showAuditRecord(`${recordName(row.type)} ${row.id}`, {
                    payload: row.data, ...(row.adjustments?.length ? { ajustes: row.adjustments } : {}),
                }),
            ) },
        ], result.rows, undefined, undefined, {
            ...sortOrder,
            onChange(order) {
                sortOrder = order;
                runAuditAction(null, status, () => load(1));
            },
        });
        showAuditPages(pager, result, (next) => runAuditAction(null, status, () => load(next)));
    }
    await runAuditAction(null, status, () => load(1));
}

async function previewRecordAdjustment(filters, rows) {
    if (!canExclude || !rows.length) return;
    const scope = {
        clientIds: [...new Set(rows.map(({ clientId }) => Number(clientId)))],
        recordKeys: rows.map(({ type, id }) => `${type}:${id}`),
        startDate: filters.startDate,
        endDate: filters.endDate,
        searchStartDate: filters.startDate,
        searchEndDate: filters.endDate,
    };
    const preview = await auditRequest("/exclusions/preview", { method: "POST", body: scope });
    const content = auditElement("div");
    const summary = auditElement("div", null, "audit-metrics");
    const affected = auditElement("div");
    const form = auditElement("form", null, "audit-form");
    const reason = auditElement("input");
    reason.required = true;
    reason.maxLength = 1000;
    const label = auditElement("label", "Motivo del ajuste");
    label.append(reason);
    const apply = auditElement("button", "Confirmar ajuste");
    apply.disabled = !preview.canApply;
    form.append(label, apply);
    const status = auditElement("p", "", "audit-caption");
    status.setAttribute("role", "status");
    content.append(summary, affected, form, status);
    showAuditMetrics(summary, [
        ["Registros originales afectados", auditNumber(preview.summary.records)],
        ["Periodo", `${auditDate(scope.startDate)} al ${auditDate(scope.endDate)}`],
        ...impactMetrics(preview.impact).map(([name, value]) => [`Original · ${name}`, value]),
    ]);
    showAuditTable(affected, "Registros e importes del ajuste", [
        { label: "Cliente", key: "name" },
        { label: "ID de cliente", key: "clientId" },
        { label: "Registros que dejan de contar", key: "recordCount", format: auditNumber },
        { label: "Resultado esperado", value: () => "Se conservan los originales y se resta su efecto del conciliado." },
        { label: "Detalle", value: (row) => auditAction("Ver registros afectados", status, () =>
            showClientPreview(row, scope, preview, () => showAuditDetails("Previsualización del ajuste", content)),
        ) },
    ], preview.clients);
    const idempotencyKey = auditRequestKey();
    bindAuditSubmit(form, status, async () => {
        if (!preview.canApply || !await authorizeAdministrator()) return;
        const value = reason.value.trim();
        if (!value) throw new Error("Escribe el motivo del ajuste.");
        await auditRequest("/exclusions", {
            method: "POST",
            body: { ...scope, generation: preview.generation, fingerprint: preview.fingerprint, reason: value, idempotencyKey },
        });
        preview.canApply = false;
        status.textContent = "Ajuste registrado. Consulta el historial para revisar o revertir su efecto.";
        reason.disabled = true;
        reportResults.hidden = true;
        reports.filters = null;
    });
    showAuditDetails("Previsualización del ajuste", content);
}

function indicatorAction(column, filters, metrics, generation) {
    const { key, label, format } = column;
    const net = metrics[key];
    if (net == null) return "—";
    const original = metrics.originalTotals?.[key] ?? net;
    const adjustment = metrics.adjustmentTotals?.[key] ?? 0;
    const button = auditAction(format(net), reportStatus, () =>
        openFacts({ ...filters, indicator: key }, label, { format, generation, original, adjustment, net }),
    );
    button.setAttribute("aria-label", `${label}, ${format(net)}. Ver movimientos`);
    if (!adjustment) return button;
    const values = auditElement("div");
    values.append(button, auditElement("p", `Original ${format(original)} · Ajuste ${format(adjustment)}`, "audit-caption"));
    return values;
}

async function loadReport(filters, clientPage, datePage) {
    const request = ++reports.request;
    reportStatus.textContent = "Generando reporte…";
    const result = await auditRequest("/reports", {
        query: {
            ...filters,
            ...auditSortParams(reports.clientOrder, "client"),
            ...auditSortParams(reports.dateOrder, "date"),
            clientPage,
            datePage,
        },
    });
    if (request !== reports.request) return;
    reports.filters = filters;
    reports.generation = result.generation;
    reports.clientPage = clientPage;
    reports.datePage = datePage;
    const totals = { ...result.totals, originalTotals: result.originalTotals, adjustmentTotals: result.adjustmentTotals };
    reportStatus.textContent = `Totales conciliados · Generación ${result.generation} · Del ${auditDate(filters.startDate)} al ${auditDate(filters.endDate)} · ${auditNumber(totals.clients)} clientes con actividad`;
    const summaryColumns = [
        { key: "clients", label: "Clientes únicos con actividad", format: auditNumber },
        ...kpiColumns.filter(({ key }) => ["totalSales", "replacementFees", "totalIncome", "deposits", "withdrawals", "tickets", "sessions", "loaded", "residualRecovered", "coinIn", "coinOut", "promotionConsumed", "courtesyConsumed", "reconciliationIncidents"].includes(key)),
    ];
    const totalsContainer = byId("audit-report-totals");
    showAuditMetrics(totalsContainer, summaryColumns.map((column) => [column.label, ""]));
    Array.from(totalsContainer.children).forEach((tile, index) => {
        tile.lastElementChild.replaceWith(indicatorAction(summaryColumns[index], filters, totals, result.generation));
    });
    const clientFilters = (row) => ({ ...filters, clientIds: String(row.clientId) });
    const dateFilters = (row) => ({ ...filters, startDate: row.businessDate, endDate: row.businessDate });
    const columnsFor = (rowFilters) => kpiColumns.map((column) => ({
        ...column,
        value: (row) => indicatorAction(column, rowFilters(row), row, result.generation),
        total: () => indicatorAction(column, filters, totals, result.generation),
    }));
    showAuditTable(byId("audit-report-clients"), "Indicadores por cliente", [
        { label: "Cliente", key: "clientName" },
        { label: "ID de cliente", key: "clientId" },
        { label: "Detalle", value: (row) => auditAction("Ver movimientos", reportStatus, () =>
            openFacts({ ...filters, generation: result.generation, clientIds: String(row.clientId) }, `Movimientos de ${row.clientName || row.clientId}`),
        ) },
        ...columnsFor(clientFilters),
    ], result.byClient.rows, undefined, result.totals, {
        ...reports.clientOrder,
        onChange(order) {
            reports.clientOrder = order;
            runAuditAction(null, reportStatus, () => loadReport(filters, 1, reports.datePage));
        },
    });
    showAuditTable(byId("audit-report-dates"), "Indicadores por día operativo", [
        { label: "Día operativo", key: "businessDate", format: auditDate },
        { label: "Clientes", key: "clients", format: auditNumber },
        { label: "Detalle", value: (row) => auditAction("Ver movimientos", reportStatus, () =>
            openFacts({ ...filters, generation: result.generation, startDate: row.businessDate, endDate: row.businessDate }, `Movimientos del ${auditDate(row.businessDate)}`),
        ) },
        ...columnsFor(dateFilters),
    ], result.byDate.rows, undefined, result.totals, {
        ...reports.dateOrder,
        onChange(order) {
            reports.dateOrder = order;
            runAuditAction(null, reportStatus, () => loadReport(filters, reports.clientPage, 1));
        },
    });
    showAuditPages(byId("audit-report-client-pages"), result.byClient, (next) =>
        runAuditAction(null, reportStatus, () => loadReport(filters, next, reports.datePage)),
    );
    showAuditPages(byId("audit-report-date-pages"), result.byDate, (next) =>
        runAuditAction(null, reportStatus, () => loadReport(filters, reports.clientPage, next)),
    );
    reportResults.hidden = false;
}

bindAuditSubmit(reportForm, reportStatus, async () => {
    const filters = captureAuditForm(reportForm);
    singleOrRange(filters);
    filters.clientIds = auditClientIds(filters.clientIds);
    filters.reportView = view;
    reportResults.hidden = true;
    reports.clientOrder = null;
    reports.dateOrder = null;
    await loadReport(filters, 1, 1);
});
for (const format of ["pdf", "xlsx"]) {
    const button = byId(`audit-report-${format}`);
    button.addEventListener("click", () => runAuditAction(button, reportStatus, () =>
        auditDownload(`/reports/export/${format}`, `reporte-auditoria.${format}`, { query: { ...reports.filters, generation: reports.generation } }),
    ));
}
const factsButton = byId("audit-report-facts");
factsButton.addEventListener("click", () => runAuditAction(factsButton, reportStatus, () =>
    openFacts({ ...reports.filters, generation: reports.generation }, "Movimientos del periodo"),
));

function updateSelection() {
    const selected = clients.selected.size;
    byId("audit-client-selected").textContent = `${auditNumber(selected)} clientes seleccionados`;
    byId("audit-client-clear").disabled = !selected;
    byId("audit-client-select-all").disabled = !clients.result?.total;
    previewButton.disabled = !selected;
}
function clearPreview() {
    exclusionRevision++;
    exclusionPreview = null;
    exclusionResult.hidden = true;
    applyButton.disabled = true;
    exclusionStatus.textContent = "";
    updateSelection();
}
function showClients(result) {
    showAuditTable(byId("audit-client-rows"), "Clientes encontrados", [
        { label: "Seleccionar", value: (row) => auditCheckbox(
            `Seleccionar cliente ${row.name || row.clientId}`,
            clients.selected.has(row.clientId),
            (checked) => {
                if (checked) clients.selected.add(row.clientId);
                else clients.selected.delete(row.clientId);
                clearPreview();
            },
        ) },
        { label: "Cliente", key: "name" },
        { label: "ID de cliente", key: "clientId" },
        { label: "Ventas", key: "sales", format: auditNumber },
        { label: "Sesiones", key: "sessions", format: auditNumber },
        { label: "Tickets", key: "tickets", format: auditNumber },
        { label: "Operaciones", key: "operations", format: auditNumber },
        { label: "Primera actividad", key: "firstDate", format: auditDate },
        { label: "Última actividad", key: "lastDate", format: auditDate },
        { label: "Detalle", value: (row) => auditAction("Ver movimientos", clientStatus, () =>
            openFacts({ ...clients.filters, clientIds: String(row.clientId) }, `Movimientos de ${row.name || row.clientId}`),
        ) },
    ], result.rows, undefined, undefined, {
        ...clients.order,
        onChange(order) {
            clients.order = order;
            runAuditAction(null, clientStatus, () => loadClients(clients.filters, 1));
        },
    });
    updateSelection();
}
async function queryClients(filters, page) {
    return auditRequest("/clients", { query: { ...filters, ...auditSortParams(clients.order), ...auditPageQuery(page) } });
}
async function loadClients(filters, page) {
    const request = ++clients.request;
    clientStatus.textContent = "Buscando clientes con actividad…";
    const result = await queryClients(filters, page);
    if (request !== clients.request) return;
    if (clients.generation && clients.generation !== result.status?.generation) {
        clients.selected.clear();
        clearPreview();
    }
    clients.filters = filters;
    clients.generation = result.status?.generation;
    clients.result = result;
    clientStatus.textContent = `${auditNumber(result.total)} clientes encontrados del ${auditDate(filters.startDate)} al ${auditDate(filters.endDate)}`;
    showClients(result);
    showAuditPages(byId("audit-client-pages"), result, (next) => runAuditAction(null, clientStatus, () => loadClients(filters, next)));
}
bindAuditSubmit(clientForm, clientStatus, async () => {
    const filters = singleOrRange(captureAuditForm(clientForm));
    clients.selected.clear();
    clients.filters = null;
    clients.result = null;
    clients.order = null;
    byId("audit-client-rows").replaceChildren();
    byId("audit-client-pages").replaceChildren();
    clearPreview();
    await loadClients(filters, 1);
});
byId("audit-client-clear").addEventListener("click", () => {
    clients.selected.clear();
    clearPreview();
    if (clients.result) showClients(clients.result);
});
const selectClients = byId("audit-client-select-all");
selectClients.addEventListener("click", () => runAuditAction(selectClients, clientStatus, async () => {
    const { filters, generation, result } = clients;
    clientStatus.textContent = "Cargando los clientes de todas las páginas…";
    const selection = new Set();
    for (let offset = 0; offset < result.total; offset += clientSelectionPageSize) {
        const page = await auditRequest("/clients", {
            query: { ...filters, limit: clientSelectionPageSize, offset },
        });
        if (clients.filters !== filters) return;
        if (page.status?.generation !== generation || page.total !== result.total) {
            throw new Error("Los resultados cambiaron. Ejecuta la búsqueda de nuevo para seleccionar todos.");
        }
        for (const row of page.rows) selection.add(row.clientId);
    }
    if (selection.size !== result.total) {
        throw new Error("Los resultados cambiaron. Ejecuta la búsqueda de nuevo para seleccionar todos.");
    }
    clients.selected = selection;
    clearPreview();
    showClients(clients.result);
    clientStatus.textContent = `${auditNumber(selection.size)} clientes seleccionados de toda la búsqueda`;
}));

function exclusionParams() {
    const { startDate, endDate } = singleOrRange(captureAuditForm(exclusionForm));
    if (!clients.filters || !clients.selected.size) throw new Error("Selecciona al menos un cliente de la búsqueda.");
    return {
        clientIds: [...clients.selected].sort((a, b) => a - b),
        searchStartDate: clients.filters.startDate,
        searchEndDate: clients.filters.endDate,
        startDate,
        endDate,
    };
}
exclusionForm.addEventListener("input", clearPreview);

function countsText(counts = {}) {
    return Object.entries(counts).map(([key, value]) => `${recordName(key)} ${auditNumber(value)}`).join(" · ");
}
function impactMetrics(impact = {}) {
    return [
        ["Depósitos brutos", auditMoney(impact.depositGross)],
        ["Depósitos en custodia", auditMoney(impact.depositCustody)],
        ["Reposición de tarjeta", auditMoney(impact.replacementFees)],
        ["Retiros", auditMoney(impact.withdrawals)],
    ];
}
async function showClientPreview(client, request, result, back) {
    const content = auditElement("div");
    const status = auditElement("p", null, "audit-caption");
    const totals = auditElement("div", null, "audit-metrics");
    const warnings = auditElement("div");
    const records = auditElement("div");
    const pager = auditElement("nav", null, "ops-pager");
    pager.setAttribute("aria-label", "Páginas de la previsualización");
    content.append(
        auditElement("p", `Exclusión del ${auditDate(request.startDate)} al ${auditDate(request.endDate)}`, "audit-caption"),
        auditElement("p", `${auditNumber(client.recordCount)} registros · ${countsText(client.counts)}`, "audit-caption"),
        totals, warnings, status, records, pager,
    );
    if (back) content.append(auditAction("Volver al ajuste", status, back));
    showAuditMetrics(totals, impactMetrics(client.impact));
    showAuditWarnings(warnings, client.warnings);
    showAuditDetails(`Previsualización de ${client.name || client.clientId}`, content);

    function showRows(rows) {
        showAuditTable(records, "Registros afectados", [
            { label: "Tipo", key: "recordType", format: recordName },
            { label: "ID", key: "recordId" },
            { label: "Día operativo", key: "businessDate", format: auditDate },
            { label: "Estado", key: "status", format: auditStatus },
            { label: "Detalle", value: (row) => auditAction("Ver registro", status, () =>
                showAuditRecord("Registro de la previsualización", { dependency: row.dependency, payload: row.payload }),
            ) },
        ], rows);
    }
    async function load(page) {
        status.textContent = "Consultando registros afectados…";
        const detail = await auditRequest("/exclusions/preview/details", {
            method: "POST",
            body: {
                ...request, clientId: client.clientId, ...auditPageQuery(page),
                generation: result.generation, fingerprint: result.fingerprint,
            },
        });
        status.textContent = "";
        showRows(detail.rows);
        showAuditPages(pager, detail, (next) => runAuditAction(null, status, () => load(next)));
    }
    if (client.recordCount > (client.records?.length ?? 0)) {
        await runAuditAction(null, status, () => load(1));
    } else {
        showRows(client.records || []);
    }
}

function showExclusionPreview(result, request) {
    showAuditMetrics(byId("audit-exclusion-summary"), [
        ["Clientes", auditNumber(result.summary.clients)],
        ["Registros", auditNumber(result.summary.records)],
        ["Periodo de exclusión", `${auditDate(request.startDate)} al ${auditDate(request.endDate)}`],
        ...impactMetrics(result.impact || result.summary),
    ]);
    showAuditWarnings(byId("audit-exclusion-warnings"), result.warnings);
    showAuditTable(byId("audit-exclusion-rows"), "Resumen de exclusión por cliente", [
        { label: "Cliente", key: "name" },
        { label: "ID de cliente", key: "clientId" },
        { label: "Periodo de exclusión", value: () => `${auditDate(request.startDate)} al ${auditDate(request.endDate)}` },
        { label: "Ventas", value: (row) => auditNumber(row.counts?.sales ?? 0) },
        { label: "Sesiones", value: (row) => auditNumber(row.counts?.machine_sessions ?? 0) },
        { label: "Movimientos de cartera", value: (row) => auditNumber(row.counts?.wallet_transactions ?? 0) },
        { label: "Registros", key: "recordCount", format: auditNumber },
        { label: "Desglose", value: (row) => countsText(row.counts) },
        { label: "Acción", value: (row) => auditAction("Ver detalles", exclusionStatus, () => showClientPreview(row, request, result)) },
    ], result.clients);
    exclusionResult.hidden = false;
    applyButton.disabled = !canExclude || !result.canApply;
}

bindAuditSubmit(exclusionForm, exclusionStatus, async () => {
    const input = exclusionParams();
    clearPreview();
    const revision = exclusionRevision;
    exclusionStatus.textContent = "Calculando la previsualización…";
    const result = await auditRequest("/exclusions/preview", { method: "POST", body: input });
    if (revision !== exclusionRevision) return;
    exclusionPreview = { result, input, idempotencyKey: auditRequestKey() };
    showExclusionPreview(result, input);
    exclusionStatus.textContent = result.canApply ? "Revisa el alcance antes de confirmar." : "La previsualización requiere revisar las advertencias.";
});

bindAuditSubmit(exclusionApply, exclusionStatus, async () => {
    const preview = exclusionPreview;
    if (!canExclude || !preview?.result.canApply) return;
    const { reason } = captureAuditForm(exclusionApply);
    if (!reason) throw new Error("Escribe un motivo para la exclusión.");
    if (!await authorizeAdministrator() || exclusionPreview !== preview) return;
    const result = await auditRequest("/exclusions", {
        method: "POST",
        body: {
            ...preview.input, reason, idempotencyKey: preview.idempotencyKey,
            generation: preview.result.generation,
            fingerprint: preview.result.fingerprint,
        },
    });
    const filters = clients.filters;
    clients.selected.clear();
    exclusionApply.reset();
    clearPreview();
    resetTickets();
    reports.request++;
    reportResults.hidden = true;
    reports.filters = null;
    exclusionStatus.textContent = `Ajuste registrado. Lote ${result.lot?.id || "registrado"}.`;
    await runAuditAction(null, clientStatus, () => loadClients(filters, 1));
    await runAuditAction(null, byId("audit-status"), refreshStatus);
});

runAuditAction(null, byId("audit-status"), refreshStatus);
