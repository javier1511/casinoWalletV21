import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { pipeline } from "node:stream/promises";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { receiptPaper } from "../utils/receiptPaper.js";

const currency = new Intl.NumberFormat("es-MX", {
    style: "currency", currency: "MXN",
});
const amount = (value) => currency.format(Number(value));
export const auditWalletMetricLabels = Object.fromEntries([
    ["balance", "Balance"], ["promotion", "Promoción"],
    ["promotion_withdrawable", "Promoción retirable"], ["promotion_locked", "Ganancias bloqueadas"],
    ["courtesy", "Cortesía"],
].flatMap(([wallet, name]) => [
    [`${wallet}_coin_in_amount`, `${name} · Coin in`],
    [`${wallet}_machine_win`, `${name} · Capital consumido`],
    [`${wallet}_winnings`, `${name} · Winnings`],
]));
const headings = {
    clients: "Clientes con actividad",
    activeDates: "Días con actividad",
    operations: "Operaciones de caja y sesión",
    salesCount: "Operaciones de caja",
    confirmedSales: "Operaciones confirmadas",
    cancelledSales: "Operaciones canceladas",
    pendingSales: "Operaciones pendientes",
    failedSales: "Operaciones fallidas",
    depositCount: "Depósitos confirmados",
    withdrawalCount: "Retiros confirmados",
    totalSales: "Importe bruto de ventas",
    deposits: "Abonos totales por depósitos",
    depositBalance: "Abonos a Balance retirable",
    depositPlayOnly: "Crédito solo para juego",
    depositReserves: "Reservas registradas",
    replacementFees: "Reposición de tarjeta",
    totalIncome: "Ingresos brutos de caja",
    withdrawals: "Pagos y jackpots",
    saleAverage: "Promedio por venta",
    depositAverage: "Promedio por depósito",
    withdrawalAverage: "Promedio por retiro",
    tickets: "Comprobantes",
    sessions: "Sesiones de juego",
    openSessions: "Sesiones abiertas",
    closedSessions: "Sesiones liquidadas",
    incidentSessions: "Sesiones con incidencia",
    pendingLoads: "Cargas pendientes",
    failedLoads: "Cargas fallidas",
    loaded: "Cargas confirmadas",
    returned: "Retiros de máquina",
    coinIn: "Apuestas · Coin in",
    coinOut: "Premios · Coin out",
    machineWin: "Resultado de máquina",
    promotionActivated: "Promoción activada",
    promotionConsumed: "Capital promocional consumido",
    promotionCancelled: "Capital promocional cancelado",
    promotionExpired: "Capital promocional vencido",
    courtesyGranted: "Cortesía otorgada",
    courtesyConsumed: "Capital de cortesía consumido",
    walletMovements: "Movimientos de cartera",
    recoveries: "Recuperaciones",
    pendingRecoveries: "Recuperaciones pendientes",
    reconciliationIncidents: "Conciliaciones en revisión",
    administrativeCompensation: "Compensaciones administrativas",
    residualRecovered: "Importe residual recuperado",
    ...auditWalletMetricLabels,
};
const moneyMetrics = new Set([
    "totalSales", "deposits", "depositBalance", "depositPlayOnly", "depositReserves", "replacementFees", "totalIncome", "withdrawals",
    "saleAverage", "depositAverage", "withdrawalAverage",
    "loaded", "returned", "coinIn", "coinOut", "machineWin",
    "promotionActivated", "promotionConsumed", "promotionCancelled",
    "promotionExpired", "courtesyGranted", "courtesyConsumed",
    "administrativeCompensation", "residualRecovered",
    ...Object.keys(auditWalletMetricLabels),
]);
const archiveHeadings = {
    records: "Registros excluidos",
    clients: "Clientes",
    sales: "Operaciones de caja",
    tickets: "Comprobantes",
    sessions: "Sesiones",
    depositGross: "Depósitos brutos",
    depositCustody: "Depósitos en custodia",
    replacementFees: "Reposición de tarjeta",
    withdrawals: "Retiros",
};
const archiveMoney = new Set(["depositGross", "depositCustody", "replacementFees", "withdrawals"]);

const exportError = (status, message) => Object.assign(new Error(message), { status });

export async function createAuditExport(output, format, generate) {
    if (!["pdf", "xlsx"].includes(format)) {
        throw exportError(400, "Selecciona PDF o Excel.");
    }
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cw-audit-export-"));
    const filename = path.join(directory, `reporte.${format}`);
    try {
        // La descarga al cliente se hace tras cerrar la lectura de la base.
        await generate(filename);
        await pipeline(createReadStream(filename), output);
    } finally {
        await fs.rm(filename, { force: true });
        await fs.rmdir(directory);
    }
}

async function throttle(stream) {
    if (stream.destroyed) throw stream.errored || new Error("Exportación interrumpida");
    if (stream.writableNeedDrain) await once(stream, "drain");
}

async function createPdf(filename, draw) {
    const doc = new PDFDocument({
        size: "LETTER", margin: 38, autoFirstPage: false,
    });
    const output = createWriteStream(filename);
    const written = pipeline(doc, output);
    // La interrupción puede ocurrir mientras todavía se dibuja una página.
    written.catch(() => {});
    const pause = async () => {
        while (doc.readableLength > 262144 || output.writableNeedDrain) {
            await throttle(output);
            await setImmediate();
        }
    };
    try {
        await draw(doc, pause);
        doc.end();
        await written;
    } catch (error) {
        doc.destroy();
        output.destroy();
        await written.catch(() => {});
        throw error;
    }
}

function sectionTitle(doc, title) {
    doc.font("Helvetica-Bold").fontSize(14).fillColor("#142237").text(title);
    doc.moveDown(0.4);
}

function writeReceiptPdf(filename, receipts) {
    const paperWidth = (80 / 25.4) * 72;
    const margin = 12;
    const width = paperWidth - 2 * margin;
    const textOptions = { width, align: "center" };
    const normal = "Helvetica";
    const bold = "Helvetica-Bold";
    const rule = { gap: 12 };
    const logoPath = fileURLToPath(new URL("../assets/diamante.png", import.meta.url));
    const logo = { image: logoPath, side: 34, height: 38 };

    return createPdf(filename, async (doc, pause) => {
        for (const paper of receipts) {
            const line = (text, font = normal, size = 9) => ({ text, font, size });
            const blocks = [
                logo,
                line(paper.brand, "Helvetica-BoldOblique", 12), rule,
                line(paper.title.toUpperCase(), bold, 12),
                ...paper.identity.map(([label, value]) => line(`${label}: ${value}`)),
                line("Cliente"), line(paper.customer, bold),
                ...(paper.card ? [line(paper.cardLabel), line(paper.card, bold)] : []),
                ...(paper.series ? [line(paper.series)] : []),
                ...(paper.status ? [line(paper.status.toUpperCase(), bold)] : []),
                rule,
                ...paper.amounts.map(([label, value]) => line(`${label}: ${value}`)),
                rule,
                ...paper.footer.map((text) => line(text, bold, 8)),
                ...(paper.notice ? [line(paper.notice, normal, 7)] : []),
                ...paper.provenance.map((text) => line(text, normal, 7)),
            ];
            const measured = blocks.map((block) => ({
                ...block,
                height: block.height || block.gap
                    || doc.font(block.font).fontSize(block.size).heightOfString(block.text, textOptions),
            }));
            const height = Math.ceil(measured.reduce((sum, block) => sum + block.height, 2 * margin + 2));
            doc.addPage({ size: [paperWidth, height], margin });
            doc.fillColor("#111111").strokeColor("#111111");
            let y = margin;
            for (const block of measured) {
                if (block.image) {
                    doc.image(block.image, (paperWidth - block.side) / 2, y, {
                        fit: [block.side, block.side], align: "center", valign: "center",
                    });
                } else if (block.gap) {
                    const middle = y + block.height / 2;
                    doc.moveTo(margin, middle).lineTo(paperWidth - margin, middle).dash(2).stroke().undash();
                } else {
                    doc.font(block.font).fontSize(block.size).text(block.text, margin, y, textOptions);
                }
                y += block.height;
            }
            await pause();
        }
    });
}

export async function writeAuditTickets(filename, tickets, status) {
    function* papers() {
        for (const ticket of tickets) {
            yield receiptPaper(ticket.receipt, { ...status, reconstructed: ticket.reconstructed });
        }
    }
    return writeReceiptPdf(filename, papers());
}

export function exportSaleReceiptPdf(receipt, output) {
    return createAuditExport(output, "pdf", (file) => writeReceiptPdf(file, [receiptPaper(receipt)]));
}

function snapshotRows(report) {
    return [
        ["Alcance", "Auditoría B · importes originales, ajustes y netos conciliados"],
        ["Generación", report.generation],
        ["Sincronizada", report.synchronizedAt],
        ["Publicada", report.publishedAt],
        ["Fecha operativa inicial", report.filters.startDate],
        ["Fecha operativa final", report.filters.endDate],
        ["Clientes", report.filters.clientIds.join(", ") || "Todos los clientes con actividad"],
        ["Registros ajustados", report.adjustedRecordCount],
    ];
}

function metricRows(values, labels, types) {
    return Object.entries(labels)
        .filter(([key]) => key in values)
        .map(([key, label]) => [label, types.has(key) ? amount(values[key]) : values[key]]);
}

function drawMetrics(doc, rows) {
    const width = 175;
    doc.fontSize(8);
    for (let index = 0; index < rows.length; index += 3) {
        if (doc.y > 728) doc.addPage();
        const y = doc.y;
        rows.slice(index, index + 3).forEach(([label, value], column) => {
            const x = 38 + width * column;
            doc.font("Helvetica").fillColor("#46566a").text(label, x, y, { width });
            doc.font("Helvetica-Bold").fillColor("#142237").text(String(value), x, y + 12, { width });
        });
        doc.x = 38;
        doc.y = y + 27;
    }
    doc.moveDown(0.7);
}

function drawScope(doc, title, metadata) {
    doc.addPage();
    sectionTitle(doc, title);
    doc.font("Helvetica").fillColor("#46566a").fontSize(9);
    for (const [label, value] of metadata) {
        if (value != null) doc.text(`${label}  ${value}`);
    }
    doc.moveDown(0.7);
}

function reportColumns(values) {
    return Object.entries(headings).filter(([key]) => key in values).map(([key, header]) => ({
        key, header, width: Math.min(32, Math.max(16, header.length + 2)),
        style: moneyMetrics.has(key) ? { numFmt: '"$"#,##0.00;[Red]-"$"#,##0.00' } : {},
    }));
}

function reconciliationColumns(columns) {
    return [
        ...columns,
        { header: "Registros ajustados", key: "adjustedRecordCount", width: 18 },
        ...[ ["original", "Original"], ["adjustment", "Ajuste"] ].flatMap(([prefix, label]) =>
            columns.map((column) => ({ ...column, key: `${prefix}_${column.key}`, header: `${label} · ${column.header}` }))),
    ];
}

function flattenReconciliation(row) {
    const { originalTotals, adjustmentTotals, ...net } = row;
    return Object.assign(net, ...[["original", originalTotals], ["adjustment", adjustmentTotals]].map(([prefix, values]) =>
        Object.fromEntries(Object.entries(values).map(([key, value]) => [`${prefix}_${key}`, value]))));
}

function drawReconciliation(doc, report) {
    if (!report.adjustedRecordCount) return;
    if (doc.y > 700) doc.addPage();
    sectionTitle(doc, `Conciliación · ${report.adjustedRecordCount} registros ajustados`);
    for (const [key, delta] of Object.entries(report.adjustmentTotals)) {
        if (delta === 0 || !Object.hasOwn(headings, key)) continue;
        if (doc.y > 730) doc.addPage();
        const format = moneyMetrics.has(key) ? amount : String;
        const original = format(report.originalTotals[key]);
        const net = format(report.totals[key]);
        doc.font("Helvetica").fillColor("#142237").fontSize(9)
            .text(`${headings[key]}  ·  Original ${original}  ·  Ajuste ${format(delta)}  ·  Neto ${net}`);
    }
    doc.moveDown(0.7);
}

function tableSheet(workbook, name, columns) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = columns;
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).alignment = { wrapText: true, vertical: "middle" };
    sheet.getRow(1).height = 32;
    sheet.getRow(1).commit();
    return sheet;
}

async function createWorkbook(filename, write) {
    const stream = createWriteStream(filename);
    const closed = new Promise((resolve) => stream.once("close", resolve));
    stream.on("error", () => {});
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true });
    try {
        await write(workbook, async () => {
            await throttle(stream);
            await setImmediate();
        });
        if (stream.errored) throw stream.errored;
        await workbook.commit();
        await closed;
    } catch (error) {
        stream.destroy();
        await closed;
        throw error;
    }
}

async function writeSheetRows(sheet, rows, pause, transform = (row) => row) {
    let index = 0;
    for await (const row of rows) {
        sheet.addRow(transform(row)).commit();
        index++;
        if (index % 100 === 0) await pause();
    }
    sheet.commit();
}

function writeMetadata(workbook, rows) {
    const sheet = tableSheet(workbook, "Fuente", [
        { header: "Campo", width: 29 },
        { header: "Valor", width: 58 },
    ]);
    for (const row of rows) sheet.addRow(row).commit();
    sheet.commit();
}

export async function writeAuditReport(filename, format, report) {
    const byClient = ["all", "client"].includes(report.view);
    const byDate = ["all", "date"].includes(report.view);
    if (format === "xlsx") {
        return createWorkbook(filename, async (workbook, pause) => {
            writeMetadata(workbook, snapshotRows(report));
            const columns = reconciliationColumns(reportColumns(report.totals));
            const summary = tableSheet(workbook, "Totales", columns);
            const { totals, originalTotals, adjustmentTotals, adjustedRecordCount } = report;
            summary.addRow(flattenReconciliation({ ...totals, originalTotals, adjustmentTotals, adjustedRecordCount })).commit();
            summary.commit();
            if (byClient) await writeSheetRows(tableSheet(workbook, "Por cliente", [
                { header: "Cliente", key: "clientId", width: 14 },
                { header: "Nombre", key: "clientName", width: 35 },
                ...columns,
            ]), report.clients, pause, flattenReconciliation);
            if (byDate) await writeSheetRows(tableSheet(workbook, "Por fecha", [
                { header: "Fecha operativa", key: "businessDate", width: 17 },
                ...columns,
            ]), report.dates, pause, flattenReconciliation);
        });
    }
    return createPdf(filename, async (doc, pause) => {
        drawScope(doc, "Reporte de auditoría B", snapshotRows(report));
        sectionTitle(doc, "Totales netos del periodo");
        drawMetrics(doc, metricRows(report.totals, headings, moneyMetrics));
        drawReconciliation(doc, report);
        if (byClient) {
            doc.addPage();
            sectionTitle(doc, "Desglose por cliente");
            for (const row of report.clients) {
                if (doc.y > 370) doc.addPage();
                sectionTitle(doc, `${row.clientId} · ${row.clientName}`);
                drawMetrics(doc, metricRows(row, headings, moneyMetrics));
                drawReconciliation(doc, { ...row, totals: row });
                await pause();
            }
        }
        if (byDate) {
            doc.addPage();
            sectionTitle(doc, "Desglose por fecha operativa");
            for (const row of report.dates) {
                if (doc.y > 370) doc.addPage();
                sectionTitle(doc, row.businessDate);
                drawMetrics(doc, metricRows(row, headings, moneyMetrics));
                drawReconciliation(doc, { ...row, totals: row });
                await pause();
            }
        }
    });
}

export async function exportAuditArchive(query, format, output, listPage) {
    const limit = 100;
    const first = listPage({ ...query, limit, offset: 0 });
    const filters = [
        ["Alcance", "Archivo de exclusiones · administración"],
        ["Revisión del archivo", first.revision],
        ["Estado consultado", query.status || "excluido"],
        ["Periodo de operación", [query.startDate, query.endDate].filter(Boolean).join(" al ")],
        ["Periodo de exclusión", [
            query.excludedStartDate ?? query.exclusionStartDate,
            query.excludedEndDate ?? query.exclusionEndDate,
        ].filter(Boolean).join(" al ")],
        ["Cliente", query.clientId || "Todos"],
        ["Responsable", query.actorId || "Todos"],
        ["Tipo de registro", query.recordType || "Todos"],
        ["Lote", query.lotId || "Todos"],
    ];
    function* archivedRows() {
        yield* first.rows;
        for (let offset = first.rows.length; offset < first.total; offset += limit) {
            const page = listPage({ ...query, limit, offset });
            if (page.revision !== first.revision || page.total !== first.total || !page.rows.length) {
                throw exportError(409, "El archivo cambió durante la exportación. Vuelve a solicitarla.");
            }
            yield* page.rows;
        }
    }
    const breakdowns = [
        { key: "client", title: "Por cliente", label: "Cliente", identify: (row) => `${row.name || "Cliente"} (${row.clientId})` },
        { key: "date", title: "Por día operativo", label: "Día operativo", identify: (row) => row.businessDate },
    ];
    const subtotalKeys = Object.keys(archiveHeadings).filter((key) => key !== "clients");
    function* subtotals(breakdown) {
        let total;
        for (let offset = 0; total == null || offset < total; offset += limit) {
            const page = listPage({ ...query, breakdown, limit, offset });
            total ??= page.total;
            if (page.revision !== first.revision || page.total !== total || (offset < total && !page.rows.length)) {
                throw exportError(409, "El archivo cambió durante la exportación. Vuelve a solicitarla.");
            }
            yield* page.rows;
        }
    }
    return createAuditExport(output, format, (filename) => {
        if (format === "xlsx") {
            return createWorkbook(filename, async (workbook, pause) => {
                writeMetadata(workbook, [...filters, ...metricRows(first.summary, archiveHeadings, archiveMoney)]);
                await writeSheetRows(tableSheet(workbook, "Exclusiones", [
                    { header: "Lote", width: 23 },
                    { header: "Tipo", width: 25 },
                    { header: "Registro", width: 21 },
                    { header: "Cliente", width: 15 },
                    { header: "Nombre", width: 29 },
                    { header: "Día operativo", width: 17 },
                    { header: "Excluido el", width: 25 },
                    { header: "Responsable", width: 24 },
                    { header: "Restaurado el", width: 25 },
                    { header: "Valores originales", width: 50 },
                ]), archivedRows(), pause, (row) => [
                    row.lotId, row.recordType, row.recordId, row.clientId, row.name,
                    row.businessDate, row.archivedAt, row.actorName || row.actorId,
                    row.restoredAt, JSON.stringify(row.payload),
                ]);
                for (const group of breakdowns) {
                    const sheet = tableSheet(workbook, group.title, [
                        { header: group.label, width: 30 },
                        ...subtotalKeys.map((key) => ({ header: archiveHeadings[key], width: 22 })),
                    ]);
                    await writeSheetRows(sheet, subtotals(group.key), pause, (row) => [
                        group.identify(row), ...subtotalKeys.map((key) => row[key]),
                    ]);
                }
            });
        }
        return createPdf(filename, async (doc, pause) => {
            drawScope(doc, "Reporte administrativo de exclusiones", filters);
            sectionTitle(doc, "Resumen");
            drawMetrics(doc, metricRows(first.summary, archiveHeadings, archiveMoney));
            for (const group of breakdowns) {
                sectionTitle(doc, group.title);
                for (const row of subtotals(group.key)) {
                    if (doc.y > 660) doc.addPage();
                    sectionTitle(doc, group.identify(row));
                    drawMetrics(doc, metricRows(row, archiveHeadings, archiveMoney).filter(([label]) => label !== archiveHeadings.clients));
                    await pause();
                }
            }
            for (const row of archivedRows()) {
                if (doc.y > 690) doc.addPage();
                sectionTitle(doc, `${row.recordType} · ${row.recordId}`);
                doc.font("Helvetica").fontSize(9).fillColor("#142237")
                    .text(`Lote ${row.lotId} · Cliente ${row.clientId} · ${row.name || ""}`)
                    .text(`Operación ${row.businessDate} · Exclusión ${row.archivedAt}`)
                    .text(`Responsable ${row.actorName || row.actorId}`);
                if (row.restoredAt) doc.text(`Restaurado el ${row.restoredAt}`);
                doc.fontSize(8).text(JSON.stringify(row.payload, null, 2));
                doc.moveDown(0.75);
                await pause();
            }
        });
    });
}
