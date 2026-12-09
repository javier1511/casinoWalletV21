import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { getCurrentDateTime } from "../utils/dateTime.js";

const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const fmt = (value) => money.format(Number(value || 0));

function drawSection(doc, title) {
    if (doc.y > 700) doc.addPage();
    doc.moveDown(0.5);
    const y = doc.y;
    doc.rect(36, y, doc.page.width - 72, 20).fill("#f4e8ca");
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#6b4a04")
        .text(title, 44, y + 5, { width: doc.page.width - 88 });
    doc.y = y + 25;
}

function drawKeyValueGrid(doc, pairs) {
    const colWidth = (doc.page.width - 72) / 2;
    for (let i = 0; i < pairs.length; i += 2) {
        if (doc.y > 740) doc.addPage();
        const y = doc.y;
        const left = pairs[i];
        const right = pairs[i + 1];
        doc.font("Helvetica").fontSize(8.5).fillColor("#3b3024")
            .text(left[0], 38, y, { width: colWidth - 95 });
        doc.font("Helvetica-Bold").fillColor("#142237")
            .text(String(left[1]), 38 + colWidth - 95, y, { width: 88, align: "right" });
        if (right) {
            doc.font("Helvetica").fontSize(8.5).fillColor("#3b3024")
                .text(right[0], 38 + colWidth, y, { width: colWidth - 95 });
            doc.font("Helvetica-Bold").fillColor("#142237")
                .text(String(right[1]), 38 + colWidth * 2 - 95, y, { width: 88, align: "right" });
        }
        doc.y = y + 15;
    }
}

export function createFiscalReportPdfBuffer(report) {
    const doc = new PDFDocument({
        size: "A4",
        margin: 36,
        info: {
            Title: `Reporte fiscal ${report.period.startDate} a ${report.period.endDate}`,
        },
    });
    const issued = getCurrentDateTime();
    const rec = report.reconciliation;
    const sourceLabel = report.source === "B"
        ? `Base B · Proyección de auditoría${report.audit?.generation ? ` (Generación ${report.audit.generation})` : ""}`
        : "Base A · Operación";

    doc.font("Helvetica-Bold").fontSize(15).fillColor("#142237")
        .text("CASINO WALLET 2 · REPORTE FISCAL Y CONCILIACIÓN", { align: "center" });
    doc.moveDown(0.2);
    doc.font("Helvetica").fontSize(9.5).fillColor("#46566a")
        .text(`Periodo operativo: ${report.period.startDate} al ${report.period.endDate}  ·  Moneda: MXN`, { align: "center" })
        .text(`Fuente: ${sourceLabel}  ·  Emitido: ${issued.date} ${issued.time.slice(0, 5)}`, { align: "center" })
        .text(
            `Paridad financiera y folios: ${report.parityChecks.allPassed ? "VERIFICADA" : "REQUIERE REVISIÓN"} (${report.parityChecks.fiscalAssessmentsCount} asientos fiscales)`,
            { align: "center" },
        );

    drawSection(doc, "1. Conciliación de caja, recargas, retiros e impuestos del participante");
    drawKeyValueGrid(doc, [
        ["Depósitos brutos recibidos", fmt(rec.depositsGross)],
        ["Efectivo / Tarjeta / Dólares", `${fmt(rec.efectivo)} / ${fmt(rec.tarjeta)} / ${fmt(rec.dolares)}`],
        ["Reserva comercial (separada)", fmt(rec.commercialReserve)],
        ["Impuestos retenidos en recargas", fmt(rec.depositFiscalWithheld)],
        ["Impuestos recargas asumidos operador", fmt(rec.depositFiscalAssumed)],
        ["Saldo neto acreditado a clientes", fmt(rec.depositCredited)],
        ["Retiros brutos (pagos + jackpot)", fmt(rec.withdrawalsGross)],
        ["Devolución de capital", fmt(rec.withdrawalRefund)],
        ["Premios gravables", fmt(rec.withdrawalPrize)],
        ["Retenciones sobre premios", fmt(rec.withdrawalTaxWithheld)],
        ["Impuestos premios asumidos operador", fmt(rec.withdrawalAssumedTax)],
        ["Pago neto entregado a clientes", fmt(rec.withdrawalNetPaid)],
        ["Total impuestos retenidos a clientes", fmt(rec.totalParticipantWithheld)],
        ["Total impuestos participante asumidos", fmt(rec.totalParticipantAssumedByOperator)],
        ["Importe en caja conciliado", fmt(rec.enCaja)],
        ["Anulaciones / reversiones fiscales", `${rec.cancelledSalesCount} ventas / ${rec.cancellations.reversalAssessmentsCount} reversiones`],
    ]);

    drawSection(doc, "2. Desglose de impuestos y retenciones del participante (cliente)");
    if (!report.participantTaxes.length) {
        doc.font("Helvetica").fontSize(8.5).fillColor("#46566a")
            .text("No se registraron asientos fiscales de impuestos del participante en este periodo.");
    } else {
        for (const item of report.participantTaxes) {
            if (doc.y > 740) doc.addPage();
            doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#142237")
                .text(`${item.conceptName} (${item.rateLabel}) · ${item.profileName} v${item.profileVersion}`);
            doc.font("Helvetica").fontSize(8).fillColor("#3b3024")
                .text(
                    `Base neta: ${fmt(item.netBase)} | Causado: ${fmt(item.caused)} | Retenido al cliente: ${fmt(item.withheld)} | Asumido por operador: ${fmt(item.assumedByOperator)} | Ops: ${item.originalOperations} (Rev: ${item.reversalOperations})`,
                );
            doc.moveDown(0.25);
        }
    }

    drawSection(doc, "3. Obligaciones propias del operador (separadas del saldo y tickets de clientes)");
    doc.font("Helvetica-Oblique").fontSize(8).fillColor("#5c4727")
        .text(report.operatorObligations.notice);
    doc.moveDown(0.25);
    if (!report.operatorObligations.byProfile.length) {
        doc.font("Helvetica").fontSize(8.5).fillColor("#46566a")
            .text("No hubo un perfil fiscal vigente aplicable al cálculo de obligaciones del operador en este periodo.");
    } else {
        for (const segment of report.operatorObligations.byProfile) {
            if (doc.y > 720) doc.addPage();
            doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#142237")
                .text(`${segment.profileName} v${segment.profileVersion} (${segment.entityName}) · Días: ${segment.datesCovered.join(", ")}`);
            doc.font("Helvetica").fontSize(8).fillColor("#46566a")
                .text(`Recargas brutas: ${fmt(segment.metrics.grossDeposits)} | Pagos brutos: ${fmt(segment.metrics.withdrawalsGross)} | NGR: ${fmt(segment.metrics.netGamingRevenue)} | Coin In: ${fmt(segment.metrics.coinIn)} | GGR máquina: ${fmt(segment.metrics.machineWin)}`);
            for (const item of segment.items) {
                if (doc.y > 745) doc.addPage();
                doc.font("Helvetica").fontSize(8).fillColor("#142237")
                    .text(`• ${item.conceptName} (${item.rateLabel}): Base bruta ${fmt(item.grossBase)} | Dism. base ${fmt(item.appliedBaseDeductions)} | Base ajustada ${fmt(item.adjustedBase)} | Causado ${fmt(item.grossTax)} | Acredit. ${fmt(item.appliedTaxCredits)} | Neto a declarar ${fmt(item.netTaxDue)}`);
            }
            doc.moveDown(0.3);
        }
        doc.font("Helvetica-Bold").fontSize(9).fillColor("#142237")
            .text(`Total obligaciones netas del operador en el periodo: ${fmt(report.operatorObligations.totals.netTaxDue)}`);
    }

    drawSection(doc, "4. Disminuciones fiscales documentadas y aprobadas");
    if (!report.deductions.length) {
        doc.font("Helvetica").fontSize(8.5).fillColor("#46566a")
            .text("Sin disminuciones fiscales aprobadas o revocadas en este periodo.");
    } else {
        for (const d of report.deductions) {
            if (doc.y > 740) doc.addPage();
            doc.font("Helvetica-Bold").fontSize(8).fillColor("#142237")
                .text(`#${d.id} · ${d.conceptCode} · ${d.kind} · ${fmt(d.amount)} · Estado: ${d.status}`);
            doc.font("Helvetica").fontSize(8).fillColor("#3b3024")
                .text(`Doc: ${d.documentReference} | Fundamento: ${d.legalBasis} | Periodo: ${d.periodStartDate} a ${d.periodEndDate}`);
        }
    }

    drawSection(doc, "5. Asientos fiscales y folios del periodo");
    if (!report.operations.length) {
        doc.font("Helvetica").fontSize(8.5).fillColor("#46566a")
            .text("No hay asientos fiscales registrados en el periodo consultado.");
    } else {
        for (const op of report.operations.slice(0, 120)) {
            if (doc.y > 745) doc.addPage();
            const tag = op.entryKind === "cancellation_reversal" ? "REVERSIÓN ANULACIÓN" : "ORIGINAL";
            doc.font("Helvetica").fontSize(7.8).fillColor("#142237")
                .text(`Folio venta #${op.saleId} · ${op.businessDate} · ${op.operationType.toUpperCase()} (${tag}) · ${op.profileName} v${op.profileVersion} · Bruto ${fmt(op.gross)} · Base ${fmt(op.taxableBase)} · Retenido ${fmt(op.withheldTax)} · Asumido ${fmt(op.assumedByOperator)} · Neto ${fmt(op.clientNet)} · Actor: ${op.actorName}`);
        }
        if (report.operations.length > 120) {
            doc.font("Helvetica-Oblique").fontSize(8).fillColor("#46566a")
                .text(`... y ${report.operations.length - 120} asientos adicionales (descarga Excel para el detalle completo).`);
        }
    }

    doc.moveDown(0.8);
    doc.font("Helvetica").fontSize(7.5).fillColor("#5c4727")
        .text("Este reporte refleja los importes brutos y asientos fiscales reales registrados en Base A y proyectados íntegramente en Base B. No sustituye declaraciones fiscales oficiales ni CFDI.", { align: "center" });

    return new Promise((resolve, reject) => {
        const chunks = [];
        doc.on("data", (chunk) => chunks.push(chunk));
        doc.once("end", () => resolve(Buffer.concat(chunks)));
        doc.once("error", reject);
        doc.end();
    });
}

export async function createFiscalReportWorkbookBuffer(report) {
    const workbook = new ExcelJS.Workbook();
    workbook.created = new Date();
    const currencyFmt = '"$"#,##0.00;[Red]-"$"#,##0.00';

    const summary = workbook.addWorksheet("Resumen");
    summary.columns = [
        { header: "Indicador", key: "label", width: 44 },
        { header: "Valor", key: "value", width: 32 },
    ];
    summary.getRow(1).font = { bold: true };
    const rec = report.reconciliation;
    const summaryRows = [
        ["Fuente de datos", report.source === "B" ? `Base B · Auditoría (${report.audit?.generation || ""})` : "Base A · Operación"],
        ["Periodo operativo", `${report.period.startDate} a ${report.period.endDate}`],
        ["Paridad financiera y folios", report.parityChecks.allPassed ? "VERIFICADA" : "REVISAR"],
        ["Ventas activas / canceladas", `${rec.activeSalesCount} / ${rec.cancelledSalesCount}`],
        ["Depósitos brutos recibidos", rec.depositsGross],
        ["Reserva comercial (separada de impuestos)", rec.commercialReserve],
        ["Impuestos retenidos en recargas", rec.depositFiscalWithheld],
        ["Impuestos de recargas asumidos por operador", rec.depositFiscalAssumed],
        ["Saldo neto acreditado a clientes", rec.depositCredited],
        ["Retiros brutos pagados", rec.withdrawalsGross],
        ["Devolución de capital", rec.withdrawalRefund],
        ["Premios gravables", rec.withdrawalPrize],
        ["ISR federal retenido en premios", rec.withdrawalFederalWithheld],
        ["Impuesto estatal retenido en premios", rec.withdrawalStateWithheld],
        ["Total impuestos retenidos en premios", rec.withdrawalTaxWithheld],
        ["Impuestos de premios asumidos por operador", rec.withdrawalAssumedTax],
        ["Pago neto entregado a clientes", rec.withdrawalNetPaid],
        ["Total impuestos retenidos a participantes", rec.totalParticipantWithheld],
        ["Total impuestos de participantes asumidos por operador", rec.totalParticipantAssumedByOperator],
        ["Obligaciones propias del operador (brutas)", rec.operatorObligationsGross],
        ["Disminuciones aprobadas en impuesto del operador", rec.operatorApprovedCreditsTax],
        ["Obligaciones propias del operador (netas)", rec.operatorObligationsNet],
        ["Importe conciliado en caja", rec.enCaja],
    ];
    for (const [label, value] of summaryRows) {
        const row = summary.addRow({ label, value });
        if (typeof value === "number") row.getCell("value").numFmt = currencyFmt;
    }

    const participantSheet = workbook.addWorksheet("Impuestos Participante");
    participantSheet.columns = [
        { header: "Perfil", key: "profileName", width: 28 },
        { header: "Versión", key: "profileVersion", width: 10 },
        { header: "Concepto", key: "conceptName", width: 32 },
        { header: "Evento", key: "eventType", width: 14 },
        { header: "Jurisdicción", key: "jurisdiction", width: 14 },
        { header: "Tasa", key: "rateLabel", width: 10 },
        { header: "Mecánica", key: "settlementMode", width: 22 },
        { header: "Base neta", key: "netBase", width: 16, style: { numFmt: currencyFmt } },
        { header: "Impuesto causado", key: "caused", width: 16, style: { numFmt: currencyFmt } },
        { header: "Retenido al cliente", key: "withheld", width: 18, style: { numFmt: currencyFmt } },
        { header: "Asumido operador", key: "assumedByOperator", width: 18, style: { numFmt: currencyFmt } },
    ];
    participantSheet.getRow(1).font = { bold: true };
    for (const item of report.participantTaxes) participantSheet.addRow(item);

    const operatorSheet = workbook.addWorksheet("Obligaciones Operador");
    operatorSheet.columns = [
        { header: "Perfil", key: "profileName", width: 28 },
        { header: "Versión", key: "profileVersion", width: 10 },
        { header: "Concepto", key: "conceptName", width: 36 },
        { header: "Tasa", key: "rateLabel", width: 10 },
        { header: "Base bruta", key: "grossBase", width: 16, style: { numFmt: currencyFmt } },
        { header: "Disminución base", key: "appliedBaseDeductions", width: 16, style: { numFmt: currencyFmt } },
        { header: "Base ajustada", key: "adjustedBase", width: 16, style: { numFmt: currencyFmt } },
        { header: "Impuesto causado", key: "grossTax", width: 16, style: { numFmt: currencyFmt } },
        { header: "Acreditamiento", key: "appliedTaxCredits", width: 16, style: { numFmt: currencyFmt } },
        { header: "Obligación neta", key: "netTaxDue", width: 16, style: { numFmt: currencyFmt } },
    ];
    operatorSheet.getRow(1).font = { bold: true };
    for (const segment of report.operatorObligations.byProfile) {
        for (const item of segment.items) {
            operatorSheet.addRow({
                profileName: segment.profileName,
                profileVersion: segment.profileVersion,
                ...item,
            });
        }
    }

    const dailySheet = workbook.addWorksheet("Por Fecha");
    dailySheet.columns = [
        { header: "Fecha operativa", key: "businessDate", width: 16 },
        { header: "Depósitos brutos", key: "depositsGross", width: 16, style: { numFmt: currencyFmt } },
        { header: "Reserva comercial", key: "commercialReserve", width: 16, style: { numFmt: currencyFmt } },
        { header: "Ret. recargas", key: "depositFiscalWithheld", width: 16, style: { numFmt: currencyFmt } },
        { header: "Neto acreditado", key: "depositCredited", width: 16, style: { numFmt: currencyFmt } },
        { header: "Retiros brutos", key: "withdrawalsGross", width: 16, style: { numFmt: currencyFmt } },
        { header: "Devolución", key: "withdrawalRefund", width: 16, style: { numFmt: currencyFmt } },
        { header: "Premios", key: "withdrawalPrize", width: 16, style: { numFmt: currencyFmt } },
        { header: "Ret. premios", key: "withdrawalTaxWithheld", width: 16, style: { numFmt: currencyFmt } },
        { header: "Neto pagado", key: "withdrawalNetPaid", width: 16, style: { numFmt: currencyFmt } },
        { header: "En caja", key: "enCaja", width: 16, style: { numFmt: currencyFmt } },
    ];
    dailySheet.getRow(1).font = { bold: true };
    for (const row of report.byDate) dailySheet.addRow(row);

    const opsSheet = workbook.addWorksheet("Asientos Fiscales");
    opsSheet.columns = [
        { header: "Asiento", key: "assessmentId", width: 10 },
        { header: "Folio venta", key: "saleId", width: 12 },
        { header: "Fecha", key: "businessDate", width: 14 },
        { header: "Operación", key: "operationType", width: 14 },
        { header: "Tipo asiento", key: "entryKind", width: 20 },
        { header: "Perfil", key: "profileName", width: 28 },
        { header: "Versión", key: "profileVersion", width: 10 },
        { header: "Bruto", key: "gross", width: 15, style: { numFmt: currencyFmt } },
        { header: "Base gravable", key: "taxableBase", width: 15, style: { numFmt: currencyFmt } },
        { header: "Retenido", key: "withheldTax", width: 15, style: { numFmt: currencyFmt } },
        { header: "Asumido op.", key: "assumedByOperator", width: 15, style: { numFmt: currencyFmt } },
        { header: "Neto cliente", key: "clientNet", width: 15, style: { numFmt: currencyFmt } },
        { header: "Actor", key: "actorName", width: 18 },
        { header: "Motivo", key: "reason", width: 32 },
    ];
    opsSheet.getRow(1).font = { bold: true };
    for (const row of report.operations) opsSheet.addRow(row);

    return workbook.xlsx.writeBuffer();
}
