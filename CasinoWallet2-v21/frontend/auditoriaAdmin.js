import "./PageSession.js";
import renderMenu from "./menuItems.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import {
    archiveRecordNames, auditAction, auditCheckbox, auditDate, auditDownload, auditElement,
    auditMoney, auditNumber, auditPageQuery, auditRequest, auditRequestKey, auditSortParams, auditStatus,
    bindAuditSubmit, captureAuditForm, recordName, runAuditAction,
    showAuditDetails, showAuditMetrics, showAuditPages, showAuditRecord,
    showAuditTable, showAuditWarnings, singleOrRange,
} from "./AuditPage.js";

const byId = (id) => document.getElementById(id);
renderMenu(document.querySelector(".menu-container"));

const adminStatus = byId("audit-admin-status");
const syncStatus = byId("audit-sync-status");
const lotForm = byId("audit-lot-search");
const lotStatus = byId("audit-lot-status");
const excludedForm = byId("audit-excluded-search");
const excludedStatus = byId("audit-excluded-status");
const excludedType = byId("audit-excluded-type");
let currentGeneration = null;
let lotFilters = null;
let lotPage = 1;
let excludedFilters = null;
let lotOrder;
let excludedOrder;
let lotRequest = 0;
let excludedRequest = 0;

for (const [value, label] of Object.entries(archiveRecordNames)) {
    const option = auditElement("option", label);
    option.value = value;
    excludedType.append(option);
}

const amountLabels = {
    sales: [["deposit_gross", "Depósito"], ["reposicion_tarjeta", "Reposición"], ["pago", "Pago"], ["jackpot", "Jackpot"]],
    machine_sessions: [["cashout_amount", "Retiro"], ["administrative_return_amount", "Recuperación"]],
    machine_fund_loads: [["requested_amount", "Carga solicitada"]],
    wallet_transactions: [["amount", "Movimiento"]],
    session_fund_activity: [["amount_loaded", "Cargado"], ["amount_wagered", "Apostado"], ["amount_won", "Ganado"], ["amount_returned", "Retornado"]],
    promotion_activity: [["amount_cents", "Promoción"]],
    promotion_replay_events: [["amount_cents", "Promoción"]],
    session_resolutions: [["residual_recovered_amount", "Recuperación"]],
    exceptional_compensations: [["amount_cents", "Compensación"]],
};
const archiveRecordAmount = ({ recordType, payload }) => {
    if (!payload) return null;
    const isTicket = recordType === "digital_receipts";
    const amounts = isTicket ? payload.amounts ?? {} : payload;
    const deposit = isTicket ? payload.deposit?.credited ?? payload.deposit?.custody : payload.deposit_gross;
    return (amountLabels[isTicket ? "sales" : recordType] ?? []).flatMap(([field, label]) => {
        const amount = field === "deposit_gross"
            ? deposit ?? ["efectivo", "tarjeta", "dolares"].reduce((total, key) => total + (amounts[key] ?? 0), 0)
            : amounts[field];
        return Number.isFinite(amount) && amount !== 0
            ? [`${label} ${auditMoney(field.endsWith("_cents") ? amount / 100 : amount)}`]
            : [];
    }).join(" · ") || null;
};
const archiveColumns = [
    { label: "Tipo", key: "recordType", format: recordName },
    { label: "ID de registro", key: "recordId" },
    { label: "ID de cliente", key: "clientId" },
    { label: "Cliente", key: "name" },
    { label: "Día operativo", key: "businessDate", format: auditDate },
    { label: "Importe original", value: archiveRecordAmount },
    { label: "Estado original", key: "status", format: auditStatus },
    { label: "Registrado", key: "archivedAt", format: auditDate },
    { label: "Revertido", key: "restoredAt", format: auditDate },
];
const archiveRecordButton = (row, status) => auditAction("Ver registro", status, () =>
    showAuditRecord(`${recordName(row.recordType)} ${row.recordId}`, { dependency: row.dependency, payload: row.payload }),
);

function resetExcluded() {
    excludedFilters = null;
    byId("audit-excluded-totals").replaceChildren();
    byId("audit-excluded-counts").replaceChildren();
    byId("audit-excluded-rows").replaceChildren();
    byId("audit-excluded-pages").replaceChildren();
    for (const group of ["client", "date"]) {
        byId(`audit-excluded-${group}-details`).hidden = true;
        byId(`audit-excluded-${group}-details`).open = false;
        byId(`audit-excluded-${group}-rows`).replaceChildren();
        byId(`audit-excluded-${group}-pages`).replaceChildren();
    }
    byId("audit-excluded-pdf").disabled = true;
    byId("audit-excluded-xlsx").disabled = true;
}
async function loadStatus() {
    const data = await auditRequest("/status");
    const generation = data?.generation;
    if (currentGeneration !== generation && excludedFilters) {
        resetExcluded();
        excludedStatus.textContent = "Se publicó una nueva generación. Genera el reporte de nuevo.";
    }
    currentGeneration = generation;
    adminStatus.textContent = generation
        ? `Copia de auditoría disponible · Generación ${generation}`
        : "La copia de auditoría está pendiente de su primera sincronización.";
    showAuditMetrics(byId("audit-sync-metrics"), generation ? [
        ["Generación", generation],
        ["Sincronizada", auditDate(data.synchronizedAt)],
        ["Publicada", auditDate(data.publishedAt)],
        ["Registros de la copia", auditNumber(data.recordCount)],
    ] : []);
}
const syncButton = byId("audit-sync-run");
syncButton.addEventListener("click", () => runAuditAction(syncButton, syncStatus, async () => {
    if (!await authorizeAdministrator()) return;
    syncStatus.textContent = "Creando la nueva generación de auditoría…";
    await auditRequest("/admin/sync", { method: "POST", body: {} });
    await runAuditAction(null, adminStatus, loadStatus);
    syncStatus.textContent = "Sincronización publicada.";
}));
const statusButton = byId("audit-sync-refresh");
statusButton.addEventListener("click", () => runAuditAction(statusButton, adminStatus, loadStatus));

async function openLot(lotId) {
    const path = `/admin/exclusions/${encodeURIComponent(lotId)}`;
    const content = auditElement("div", null, "audit-lot-detail");
    const detailStatus = auditElement("p", "Consultando lote…", "audit-caption");
    detailStatus.setAttribute("role", "status");
    const metrics = auditElement("div", null, "audit-metrics");
    const metadata = auditElement("p", null, "audit-caption");
    const records = auditElement("div");
    const recordsPages = auditElement("nav", null, "ops-pager");
    recordsPages.setAttribute("aria-label", "Páginas de registros archivados");
    const events = auditElement("div");
    const actions = auditElement("div", null, "audit-actions");
    const selectedText = auditElement("span");
    selectedText.setAttribute("aria-live", "polite");
    const previewPanel = auditElement("section", null, "audit-recovery-preview");
    previewPanel.hidden = true;
    const selected = new Map();
    let detailPage = 1;
    let detail;
    let recoveryPreview = null;
    let previewRevision = 0;

    const fullButton = auditAction("Previsualizar recuperación total", detailStatus, () => previewRecovery());
    const partialButton = auditAction("Previsualizar selección", detailStatus, () => previewRecovery([...selected.values()]));
    actions.append(fullButton, partialButton, selectedText);
    content.append(detailStatus, metrics, metadata, auditElement("h3", "Registros originales"), records, recordsPages, actions,
        previewPanel, auditElement("h3", "Historial de recuperaciones"), events);
    showAuditDetails(`Lote ${lotId}`, content);
    updateSelection();

    function updateSelection() {
        fullButton.disabled = !detail?.lot.activeCount;
        partialButton.disabled = !selected.size;
        selectedText.textContent = `${auditNumber(selected.size)} registros seleccionados`;
    }

    function clearPreview() {
        previewRevision++;
        recoveryPreview = null;
        previewPanel.hidden = true;
        previewPanel.replaceChildren();
        updateSelection();
    }

    async function load(page) {
        detail = await auditRequest(path, { query: auditPageQuery(page) });
        detailPage = page;
        const { lot, rows } = detail;
        detailStatus.textContent = `Lote ${lot.id} · ${auditStatus(lot.status)}`;
        showAuditMetrics(metrics, [
            ["Cliente(s)", auditNumber(lot.clientIds.length)],
            ["Registros", auditNumber(lot.recordCount)],
            ["Activos", auditNumber(lot.activeCount)],
            ["Recuperados", auditNumber(lot.restoredCount)],
        ]);
        metadata.textContent = `Registrado ${auditDate(lot.createdAt)} por ${lot.actorName || lot.actorId}. Operaciones del ${auditDate(lot.startDate)} al ${auditDate(lot.endDate)}. Motivo ${lot.reason}`;
        showAuditTable(records, "Registros originales del lote", [
            { label: "Seleccionar", value: (row) => {
                if (row.restoredAt) return "Recuperado";
                const key = JSON.stringify([row.recordType, row.recordId]);
                return auditCheckbox(
                    `Seleccionar ${recordName(row.recordType)} ${row.recordId}`,
                    selected.has(key),
                    (checked) => {
                        if (checked) selected.set(key, { recordType: row.recordType, recordId: row.recordId });
                        else selected.delete(key);
                        clearPreview();
                    },
                );
            } },
            ...archiveColumns,
            { label: "Detalle", value: (row) => archiveRecordButton(row, detailStatus) },
        ], rows);
        showAuditPages(recordsPages, detail, (next) => runAuditAction(null, detailStatus, () => load(next)));
        showAuditTable(events, "Historial del lote", [
            { label: "Fecha", key: "createdAt", format: auditDate },
            { label: "Responsable", value: (row) => row.actorName || row.actorId },
            { label: "Acción", value: (row) => ({
                excluded: "Ajuste", restored: "Recuperación", synchronized: "Sincronización",
            })[row.operation] || row.operation },
            { label: "Motivo", key: "reason" },
            { label: "Detalle", value: (row) => auditAction("Ver evento", detailStatus, () =>
                showAuditRecord("Evento del lote", row),
            ) },
        ], detail.events || [], "Todavía no hay eventos de recuperación.");
        updateSelection();
    }

    async function previewRecovery(items) {
        const input = items ? { items } : {};
        clearPreview();
        const revision = previewRevision;
        detailStatus.textContent = "Calculando el impacto de la recuperación…";
        const requestPreview = (page) => auditRequest(`${path}/recovery/preview`, {
            method: "POST", body: { ...input, ...auditPageQuery(page) },
        });
        const result = await requestPreview(1);
        if (revision !== previewRevision) return;
        recoveryPreview = { input, result, idempotencyKey: auditRequestKey() };
        const summary = auditElement("div", null, "audit-metrics");
        const warnings = auditElement("div");
        const itemTable = auditElement("div");
        const itemPages = auditElement("nav", null, "ops-pager");
        itemPages.setAttribute("aria-label", "Páginas de la previsualización de recuperación");
        showAuditMetrics(summary, [
            ["Registros solicitados", auditNumber(result.summary.requested)],
            ["Registros a recuperar", auditNumber(result.summary.records)],
            ["Dependencias incluidas", auditNumber(result.summary.expanded)],
            ["Aún ajustados", auditNumber(result.summary.stillExcluded)],
        ]);
        showAuditWarnings(warnings, result.warnings);
        function showRecoveryPage(pageResult) {
            showAuditTable(itemTable, "Registros a recuperar", archiveColumns, pageResult.records, "Sin registros para recuperar.");
            showAuditPages(itemPages, pageResult, (next) => runAuditAction(null, detailStatus, async () => {
                const newPage = await requestPreview(next);
                if (revision !== previewRevision) return;
                if (newPage.fingerprint !== result.fingerprint || newPage.generation !== result.generation) {
                    clearPreview();
                    throw new Error("El lote cambió. Vuelve a previsualizar la recuperación.");
                }
                showRecoveryPage(newPage);
            }));
        }
        showRecoveryPage(result);
        const restoreForm = auditElement("form", null, "audit-form");
        const reasonLabel = auditElement("label", "Motivo");
        const reasonInput = auditElement("input");
        reasonInput.name = "reason";
        reasonInput.maxLength = 1000;
        reasonInput.required = true;
        reasonLabel.append(reasonInput);
        const restoreButton = auditElement("button", "Confirmar recuperación");
        restoreButton.disabled = !result.canApply;
        restoreForm.append(reasonLabel, restoreButton);
        previewPanel.replaceChildren(auditElement("h3", "Previsualización de recuperación"), summary, warnings, itemTable, itemPages, restoreForm);
        previewPanel.hidden = false;
        detailStatus.textContent = result.canApply ? "Revisa los ajustes que se revertirán en el cálculo de B." : "Revisa las advertencias de recuperación.";

        bindAuditSubmit(restoreForm, detailStatus, async () => {
            const preview = recoveryPreview;
            const reason = reasonInput.value.trim();
            if (!preview?.result.canApply) return;
            if (!reason) throw new Error("Escribe un motivo para la recuperación.");
            if (!await authorizeAdministrator() || recoveryPreview !== preview) return;
            await auditRequest(`${path}/recovery`, {
                method: "POST",
                body: {
                    ...preview.input, reason, idempotencyKey: preview.idempotencyKey,
                    generation: preview.result.generation,
                    fingerprint: preview.result.fingerprint,
                },
            });
            selected.clear();
            clearPreview();
            await load(detailPage);
            if (!detail.rows.length && detailPage > 1) await load(1);
            detailStatus.textContent = "Recuperación registrada.";
            await runAuditAction(null, lotStatus, () => loadLots(lotFilters, lotPage));
            if (excludedFilters) {
                resetExcluded();
                excludedStatus.textContent = "El archivo cambió. Genera el reporte de nuevo.";
            }
        });
    }
    await runAuditAction(null, detailStatus, () => load(1));
}
async function loadLots(filters, page) {
    const request = ++lotRequest;
    lotStatus.textContent = "Consultando lotes…";
    const result = await auditRequest("/admin/exclusions", {
        query: { ...filters, ...auditSortParams(lotOrder), ...auditPageQuery(page) },
    });
    if (request !== lotRequest) return;
    lotFilters = filters;
    lotPage = page;
    lotStatus.textContent = `${auditNumber(result.total)} lotes`;
    showAuditTable(byId("audit-lot-rows"), "Lotes de ajustes", [
        { label: "Lote", key: "id" },
        { label: "Operaciones desde", key: "startDate", format: auditDate },
        { label: "Operaciones hasta", key: "endDate", format: auditDate },
        { label: "Registrado", key: "createdAt", format: auditDate },
        { label: "Responsable", key: "actorName" },
        { label: "Estado", key: "status", format: auditStatus },
        { label: "Registros", key: "recordCount", format: auditNumber },
        { label: "Activos", key: "activeCount", format: auditNumber },
        { label: "Motivo", key: "reason" },
        { label: "Acción", value: (row) => auditAction("Ver lote", lotStatus, () => openLot(row.id)) },
    ], result.rows, undefined, undefined, {
        ...lotOrder,
        onChange(order) {
            lotOrder = order;
            runAuditAction(null, lotStatus, () => loadLots(filters, 1));
        },
    });
    showAuditPages(byId("audit-lot-pages"), result, (next) =>
        runAuditAction(null, lotStatus, () => loadLots(filters, next)),
    );
}
bindAuditSubmit(lotForm, lotStatus, async () => {
    const filters = singleOrRange(captureAuditForm(lotForm), "startDate", "endDate", true);
    lotOrder = null;
    await loadLots(filters, 1);
});

async function loadExcluded(filters, page) {
    const request = ++excludedRequest;
    excludedStatus.textContent = "Consultando el historial de ajustes…";
    const result = await auditRequest("/admin/excluded", {
        query: { ...filters, ...auditSortParams(excludedOrder), ...auditPageQuery(page) },
    });
    if (request !== excludedRequest) return;
    excludedFilters = filters;
    excludedStatus.textContent = `${auditNumber(result.total)} registros del archivo`;
    showAuditMetrics(byId("audit-excluded-totals"), [
        ["Clientes", auditNumber(result.summary.clients)],
        ["Registros", auditNumber(result.summary.records)],
        ["Ventas", auditNumber(result.summary.sales)],
        ["Tickets", auditNumber(result.summary.tickets)],
        ["Sesiones", auditNumber(result.summary.sessions)],
        ["Depósitos brutos", auditMoney(result.summary.depositGross)],
        ["Depósitos en custodia", auditMoney(result.summary.depositCustody)],
        ["Reposición de tarjeta", auditMoney(result.summary.replacementFees)],
        ["Retiros", auditMoney(result.summary.withdrawals)],
    ]);
    showAuditMetrics(byId("audit-excluded-counts"), Object.entries(result.summary.counts || {}).map(([type, count]) => [
        recordName(type), auditNumber(count),
    ]));
    showAuditTable(byId("audit-excluded-rows"), "Historial de ajustes", [
        { label: "Lote", key: "lotId" },
        ...archiveColumns,
        { label: "Responsable", key: "actorName", format: (name) => name || "—" },
        { label: "Estado del ajuste", value: (row) => row.restoredAt ? "Revertido" : "Vigente" },
        { label: "Detalle", value: (row) => archiveRecordButton(row, excludedStatus) },
        { label: "Motivo y recuperación", value: (row) => auditAction("Ver ajuste", excludedStatus, () => openLot(row.lotId)) },
    ], result.rows, undefined, undefined, {
        ...excludedOrder,
        onChange(order) {
            excludedOrder = order;
            runAuditAction(null, excludedStatus, () => loadExcluded(filters, 1));
        },
    });
    showAuditPages(byId("audit-excluded-pages"), result, (next) =>
        runAuditAction(null, excludedStatus, () => loadExcluded(filters, next)),
    );
    byId("audit-excluded-pdf").disabled = !result.total;
    byId("audit-excluded-xlsx").disabled = !result.total;
    for (const group of ["client", "date"]) {
        byId(`audit-excluded-${group}-details`).hidden = !result.total;
    }
}

async function loadExcludedBreakdown(breakdown, page) {
    const filters = excludedFilters;
    const result = await auditRequest("/admin/excluded", {
        query: { ...filters, breakdown, ...auditPageQuery(page) },
    });
    if (filters !== excludedFilters) return;
    const heading = breakdown === "client"
        ? [{ label: "Cliente", key: "name" }, { label: "ID", key: "clientId" }]
        : [{ label: "Día operativo", key: "businessDate", format: auditDate }];
    showAuditTable(byId(`audit-excluded-${breakdown}-rows`), "Subtotales de movimientos ajustados", [
        ...heading,
        { label: "Registros", key: "records", format: auditNumber },
        { label: "Ventas", key: "sales", format: auditNumber },
        { label: "Tickets", key: "tickets", format: auditNumber },
        { label: "Sesiones", key: "sessions", format: auditNumber },
        { label: "Depósitos brutos", key: "depositGross", format: auditMoney },
        { label: "Depósitos en custodia", key: "depositCustody", format: auditMoney },
        { label: "Reposición de tarjeta", key: "replacementFees", format: auditMoney },
        { label: "Retiros", key: "withdrawals", format: auditMoney },
    ], result.rows);
    showAuditPages(byId(`audit-excluded-${breakdown}-pages`), result, (next) =>
        runAuditAction(null, excludedStatus, () => loadExcludedBreakdown(breakdown, next)));
}
for (const breakdown of ["client", "date"]) {
    const panel = byId(`audit-excluded-${breakdown}-details`);
    panel.addEventListener("toggle", () => {
        if (panel.open && excludedFilters) {
            runAuditAction(panel, excludedStatus, () => loadExcludedBreakdown(breakdown, 1));
        }
    });
}
bindAuditSubmit(excludedForm, excludedStatus, async () => {
    const filters = captureAuditForm(excludedForm);
    singleOrRange(filters, "startDate", "endDate", true);
    singleOrRange(filters, "excludedStartDate", "excludedEndDate", true);
    resetExcluded();
    excludedOrder = null;
    await loadExcluded(filters, 1);
});
for (const format of ["pdf", "xlsx"]) {
    const button = byId(`audit-excluded-${format}`);
    button.addEventListener("click", () => runAuditAction(button, excludedStatus, () =>
        auditDownload(`/admin/excluded/export/${format}`, `historial-ajustes.${format}`, { query: excludedFilters }),
    ));
}

runAuditAction(null, adminStatus, loadStatus);
