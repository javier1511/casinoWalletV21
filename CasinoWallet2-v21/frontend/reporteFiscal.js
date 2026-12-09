import "./PageSession.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import FileDownload from "./FileDownload.js";
import { todayMexicoIso } from "./DateFormat.js";
import { validateReportDates } from "./ReportFilters.js";
import { usingAuditReportSource } from "./ReportSource.js";

renderMenu(document.querySelector(".menu-container"));

const currency = new CurrencyFormatter();
const form = document.querySelector("#fiscal-report-form");
const startInput = document.querySelector("#fiscal-start-date");
const endInput = document.querySelector("#fiscal-end-date");
const searchBtn = document.querySelector("#fiscal-search-btn");
const pdfBtn = document.querySelector("#fiscal-export-pdf");
const xlsxBtn = document.querySelector("#fiscal-export-xlsx");
const statusEl = document.querySelector("#fiscal-report-status");
const outputEl = document.querySelector("#fiscal-report-output");
const sourceSubtitle = document.querySelector("#fiscal-report-source-subtitle");
if (usingAuditReportSource()) {
    sourceSubtitle.textContent = "Fuente proyectada: Base B de auditoría (lectura exclusiva de la instantánea sincronizada desde Base A).";
}

function el(tag, text = "", className = "") {
    const node = document.createElement(tag);
    if (text !== "" && text !== null && text !== undefined) node.textContent = String(text);
    if (className) node.className = className;
    return node;
}

function setStatus(message, state = "") {
    statusEl.textContent = message || "";
    statusEl.dataset.state = state;
}

function todayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function buildFiscalTable(headers, rows, emptyMessage) {
    if (!rows.length) return el("p", emptyMessage, "fiscal-empty");
    const tbl = document.createElement("table");
    tbl.className = "fiscal-table";
    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    for (const h of headers) trHead.append(el("th", h));
    thead.append(trHead);
    const tbody = document.createElement("tbody");
    for (const row of rows) {
        const tr = document.createElement("tr");
        for (const cell of row) {
            const td = document.createElement("td");
            if (cell instanceof Node) td.append(cell);
            else td.textContent = cell == null ? "—" : String(cell);
            tr.append(td);
        }
        tbody.append(tr);
    }
    tbl.append(thead, tbody);
    return tbl;
}

function renderReport(report) {
    outputEl.replaceChildren();

    // Encabezado de origen y paridad
    const metaBanner = el(
        "section",
        "",
        `fiscal-callout ${report.source === "B" ? "fiscal-callout--info" : "fiscal-callout--neutral"}`,
    );
    const sourceText = report.source === "B"
        ? `Base B de Auditoría · Generación ${report.audit?.generation ?? "—"} · Sincronizada: ${report.audit?.synchronizedAt ?? "—"}`
        : "Base A Operativa (producción)";
    const parityBadge = el(
        "span",
        report.parityChecks?.allPassed ? "Conciliación verificada (paridad OK)" : "Revisar conciliación",
        `fiscal-badge ${report.parityChecks?.allPassed ? "fiscal-badge--active" : "fiscal-badge--danger"}`,
    );
    const metaHeader = el("div", "", "fiscal-card__header");
    metaHeader.append(
        el("strong", `Periodo ${report.period.startDate} al ${report.period.endDate} · Fuente: ${sourceText}`),
        parityBadge,
    );
    metaBanner.append(metaHeader);
    if (report.profilesApplied?.length) {
        const profilesLine = report.profilesApplied
            .map((p) => `${p.name} (${p.entityCode}) v${p.version} [${p.validFromDate} → ${p.validUntilDate || "Abierta"}]`)
            .join(" | ");
        metaBanner.append(el("p", `Perfiles fiscales aplicados: ${profilesLine}`));
    } else {
        metaBanner.append(el("p", "Perfiles fiscales aplicados en el periodo: ninguno (operación con reglas base o sin ventas fiscales)."));
    }
    outputEl.append(metaBanner);

    // KPIs de conciliación
    const r = report.reconciliation;
    const kpiStrip = el("section", "", "fiscal-kpi-strip fiscal-kpi-strip--report");
    const kpis = [
        ["Recargas brutas (activas)", currency.format(r.depositsGross), `Efectivo ${currency.format(r.efectivo)} · Tarjeta ${currency.format(r.tarjeta)} · Dólares ${currency.format(r.dolares)}`],
        ["Reserva comercial", currency.format(r.commercialReserve), `Saldo acreditado: ${currency.format(r.depositCredited)}`],
        ["Impuestos retenidos (participante)", currency.format(r.totalParticipantWithheld), `En recargas ${currency.format(r.depositFiscalWithheld)} · En premios ${currency.format(r.withdrawalTaxWithheld)}`],
        ["Impuestos asumidos por operador", currency.format(r.totalParticipantAssumedByOperator), `En recargas ${currency.format(r.depositFiscalAssumed)} · En premios ${currency.format(r.withdrawalAssumedTax)}`],
        ["Pagos / retiros netos", currency.format(r.withdrawalNetPaid), `Bruto ${currency.format(r.withdrawalsGross)} · Devolución ${currency.format(r.withdrawalRefund)} · Premio ${currency.format(r.withdrawalPrize)}`],
        ["Obligaciones propias operador (neto)", currency.format(r.operatorObligationsNet), `Bruto ${currency.format(r.operatorObligationsGross)} · Acreditamientos ${currency.format(r.operatorApprovedCreditsTax)}`],
        ["Efectivo conciliado en caja", currency.format(r.enCaja), `Ventas activas: ${r.activeSalesCount} · Canceladas: ${r.cancelledSalesCount} · Reversos fiscales: ${r.cancellations.reversalAssessmentsCount}`],
    ];
    for (const [label, value, note] of kpis) {
        const card = el("article", "", "fiscal-kpi fiscal-kpi--neutral");
        card.append(
            el("span", label, "fiscal-kpi__label"),
            el("strong", value, "fiscal-kpi__value"),
            el("small", note, "fiscal-kpi__note"),
        );
        kpiStrip.append(card);
    }
    outputEl.append(kpiStrip);

    // 1. Impuestos del participante
    const secParticipant = el("section", "", "fiscal-card");
    secParticipant.append(
        el("h2", "1. Impuestos y retenciones del participante (con efectos de cancelaciones)"),
        el("p", "Muestra bases gravables originales, anulaciones compensatorias registradas por cancelaciones legítimas, base neta, impuesto retenido al cliente e impuesto asumido por el operador.", "fiscal-help"),
    );
    const participantRows = (report.participantTaxes || []).map((line) => [
        `${line.profileName} v${line.profileVersion}`,
        `${line.conceptName} (${line.rateLabel})`,
        line.eventType === "deposit" ? "Recarga" : "Premio",
        line.settlementMode === "assumed_by_operator" ? "Asumido operador" : "Retenido al cliente",
        `${line.originalOperations} / ${line.reversalOperations} rev.`,
        currency.format(line.originalBase),
        currency.format(line.reversalBase),
        currency.format(line.netBase),
        currency.format(line.withheld),
        currency.format(line.assumedByOperator),
    ]);
    const pWrap = el("div", "", "fiscal-table-wrap");
    pWrap.append(
        buildFiscalTable(
            ["Perfil", "Concepto", "Evento", "Tratamiento", "Ops / Rev.", "Base original", "Anulaciones", "Base neta", "Retenido cliente", "Asumido operador"],
            participantRows,
            "No existen asientos de impuestos del participante en este periodo.",
        ),
    );
    secParticipant.append(pWrap);
    outputEl.append(secParticipant);

    // 2. Obligaciones propias del operador
    const secOperator = el("section", "", "fiscal-card");
    secOperator.append(
        el("h2", "2. Obligaciones propias del operador (separadas de los saldos y tickets de clientes)"),
        el("p", report.operatorObligations?.notice || "", "fiscal-help"),
    );
    const opRows = [];
    for (const block of report.operatorObligations?.byProfile || []) {
        for (const item of block.items || []) {
            opRows.push([
                `${block.profileName} v${block.profileVersion}`,
                `${item.conceptName} (${item.rateLabel})`,
                `${block.datesCovered.length} día(s)`,
                currency.format(item.grossBase),
                currency.format(item.appliedBaseDeductions),
                currency.format(item.adjustedBase),
                currency.format(item.grossTax),
                currency.format(item.appliedTaxCredits),
                currency.format(item.netTaxDue),
            ]);
        }
    }
    const opWrap = el("div", "", "fiscal-table-wrap");
    opWrap.append(
        buildFiscalTable(
            ["Perfil fiscal", "Obligación del operador", "Días", "Base bruta", "Deducc. base", "Base ajustada", "Impuesto bruto", "Acreditamientos", "Impuesto neto"],
            opRows,
            "No hay obligaciones propias del operador calculadas en este periodo (requiere perfil fiscal vigente en las fechas consultadas).",
        ),
    );
    secOperator.append(opWrap);
    outputEl.append(secOperator);

    // 3. Disminuciones fiscales documentadas
    const secDeductions = el("section", "", "fiscal-card");
    secDeductions.append(el("h2", "3. Disminuciones, deducciones y acreditamientos fiscales del periodo"));
    const dedRows = (report.deductions || []).map((d) => [
        `${d.profileName} v${d.profileVersion}`,
        d.conceptCode,
        `${d.periodStartDate} → ${d.periodEndDate}`,
        d.kind,
        d.appliesTo === "tax_base" ? "Base gravable" : "Impuesto determinado",
        currency.format(d.amount),
        `${d.legalBasis} · ${d.documentReference}`,
        el("span", d.status === "approved" ? "Aprobada" : "Revocada", `fiscal-badge fiscal-badge--${d.status}`),
    ]);
    const dedWrap = el("div", "", "fiscal-table-wrap");
    dedWrap.append(
        buildFiscalTable(
            ["Perfil", "Concepto", "Periodo", "Tipo", "Aplicación", "Importe", "Sustento legal / folio", "Estado"],
            dedRows,
            "No se registraron disminuciones fiscales aprobadas ni revocadas en este periodo.",
        ),
    );
    secDeductions.append(dedWrap);
    outputEl.append(secDeductions);

    // 4. Conciliación diaria
    const secDaily = el("section", "", "fiscal-card");
    secDaily.append(el("h2", "4. Conciliación diaria por fecha operativa"));
    const dailyRows = (report.byDate || []).map((d) => [
        d.businessDate,
        d.profilesApplied.length ? d.profilesApplied.join(", ") : "Regla base",
        `${d.activeSalesCount} / ${d.cancelledSalesCount}`,
        currency.format(d.depositsGross),
        currency.format(d.commercialReserve),
        currency.format(d.depositFiscalWithheld),
        currency.format(d.depositCredited),
        currency.format(d.withdrawalsGross),
        currency.format(d.withdrawalPrize),
        currency.format(d.withdrawalTaxWithheld),
        currency.format(d.withdrawalNetPaid),
        currency.format(d.enCaja),
    ]);
    const dailyWrap = el("div", "", "fiscal-table-wrap");
    dailyWrap.append(
        buildFiscalTable(
            ["Fecha", "Perfil aplicado", "Act. / Canc.", "Recargas br.", "Res. com.", "Imp. recarga", "Acreditado", "Retiros br.", "Premio grav.", "Ret. premio", "Pagado neto", "En caja"],
            dailyRows,
            "No hay movimientos registrados en el rango consultado.",
        ),
    );
    secDaily.append(dailyWrap);
    outputEl.append(secDaily);

    // 5. Folios fiscales y anulaciones compensatorias
    const secOps = el("section", "", "fiscal-card");
    secOps.append(el("h2", "5. Detalle de folios fiscales y anulaciones compensatorias"));
    const opDetailRows = (report.operations || []).map((op) => [
        `#${op.saleId}`,
        op.businessDate,
        op.entryKind === "cancellation_reversal"
            ? el("span", `Anulación (rev #${op.reversesAssessmentId})`, "fiscal-badge fiscal-badge--revoked")
            : el("span", "Original", "fiscal-badge fiscal-badge--active"),
        op.operationType === "deposit" ? "Recarga / depósito" : "Pago / premio",
        `${op.profileName} v${op.profileVersion}`,
        op.paymentMethodSummary || "—",
        currency.format(op.gross),
        currency.format(op.taxableBase),
        currency.format(op.withheldTax),
        currency.format(op.assumedByOperator),
        currency.format(op.clientNet),
        op.actorName || "—",
    ]);
    const opsWrap = el("div", "", "fiscal-table-wrap");
    opsWrap.append(
        buildFiscalTable(
            ["Venta", "Fecha", "Asiento", "Operación", "Perfil", "Medio", "Bruto", "Base grav.", "Retenido", "Asumido op.", "Neto cliente", "Usuario"],
            opDetailRows,
            "No hay asientos fiscales individuales registrados en el periodo.",
        ),
    );
    secOps.append(opsWrap);
    outputEl.append(secOps);
}

let currentRange = null;

async function queryReport() {
    const startDate = startInput.value;
    const endDate = endInput.value;
    const validationError = validateReportDates(startDate, endDate);
    if (validationError) {
        setStatus(validationError, "error");
        return;
    }
    searchBtn.disabled = true;
    pdfBtn.disabled = true;
    xlsxBtn.disabled = true;
    setStatus("Consultando reporte fiscal...", "");
    try {
        const params = new URLSearchParams({ startDate, endDate });
        const response = await apiFetch(`${API_URL}/fiscal/report?${params.toString()}`);
        const body = await response.json().catch(() => ({}));
        if (!response.ok || body.ok === false) {
            throw new Error(body.message || "No se pudo consultar el reporte fiscal.");
        }
        currentRange = { startDate, endDate };
        renderReport(body.data);
        pdfBtn.disabled = false;
        xlsxBtn.disabled = false;
        setStatus(`Reporte fiscal generado (${body.data.source === "B" ? "Base B de auditoría" : "Base A operativa"}).`, "success");
    } catch (error) {
        setStatus(error.message, "error");
    } finally {
        searchBtn.disabled = false;
    }
}

async function exportReport(format) {
    if (!currentRange) return;
    const params = new URLSearchParams(currentRange);
    const endpoint = format === "pdf" ? "/fiscal/report/pdf" : "/fiscal/report/xlsx";
    const expectedType = format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const suffix = usingAuditReportSource() ? "base-b" : "base-a";
    const filename = `reporte-fiscal-${suffix}-${currentRange.startDate}-al-${currentRange.endDate}.${format}`;

    const button = format === "pdf" ? pdfBtn : xlsxBtn;
    button.disabled = true;
    try {
        const response = await apiFetch(`${API_URL}${endpoint}?${params.toString()}`);
        const contentType = response.headers.get("content-type") || "";
        if (!response.ok || !contentType.includes(format === "pdf" ? "pdf" : "spreadsheetml")) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.message || `No fue posible exportar el reporte en ${format.toUpperCase()}.`);
        }
        new FileDownload().save(filename, await response.blob(), expectedType);
        setStatus(`Archivo ${filename} descargado correctamente.`, "success");
    } catch (error) {
        setStatus(error.message, "error");
    } finally {
        button.disabled = false;
    }
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    queryReport();
});
pdfBtn.addEventListener("click", () => exportReport("pdf"));
xlsxBtn.addEventListener("click", () => exportReport("xlsx"));

const urlParams = new URLSearchParams(location.search);
const initialDate = todayMexicoIso();
startInput.value = urlParams.get("startDate") || initialDate;
endInput.value = urlParams.get("endDate") || startInput.value;
queryReport();
