import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";
import {
    dailyReportSections, dailyReportTitles, dailyReportWalletSections,
} from "../utils/dailyReportFields.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

const margin = 36;
const gutter = 16;
const ink = "#302417";
const gold = "#805905";
const paleGold = "#f4e8ca";
const line = "#e7d9bf";
const logo = fileURLToPath(new URL("../assets/diamante.png", import.meta.url));
const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const number = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 0 });
const sections = new Map(dailyReportSections.map((section) => [section.key, section]));

function displayDate(value) {
    return value.split("-").reverse().join("/");
}

function writeHeader(doc, width, range, issued, page, count) {
    doc.image(logo, margin, 32, { fit: [38, 38] });
    doc.font("Helvetica-Bold").fontSize(10).fillColor(gold)
        .text("DIAMANTE CASINO", margin + 46, 44, { lineBreak: false });
    doc.font("Helvetica").fontSize(9).fillColor(ink)
        .text(`Página ${page} de ${count}`, margin, 44, { width, align: "right" });
    doc.font("Helvetica-Bold").fontSize(20).text("Resumen de operaciones", margin, 78, { width, align: "center" });
    doc.font("Helvetica").fontSize(10)
        .text(`Reporte diario · Del ${displayDate(range.startDate)} al ${displayDate(range.endDate)}`, margin, 108, { width, align: "center" })
        .text(`Emisión ${displayDate(issued.date)} ${issued.time.slice(0, 5)} · MXN`, margin, 124, { width, align: "center" });
    doc.moveTo(margin, 143).lineTo(margin + width, 143).strokeColor(line).stroke();
}

function writeSectionTitle(doc, title, x, y, width) {
    doc.rect(x, y, width, 20).fill(paleGold);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(gold).text(title, x + 7, y + 5, { lineBreak: false });
}

function writeColumn(doc, keys, row, x, y, width) {
    const amountWidth = 77;
    const labelWidth = width - amountWidth - 18;
    for (const key of keys) {
        const section = sections.get(key);
        writeSectionTitle(doc, section.title, x, y, width);
        y += 20;
        for (const field of section.fields) {
            const label = dailyReportTitles[field];
            doc.font("Helvetica").fontSize(8.5).fillColor(ink);
            const height = Math.max(16, doc.heightOfString(label, { width: labelWidth }) + 5);
            doc.text(label, x + 7, y + 4, { width: labelWidth });
            const value = field === "withdrawal_origin_unknown_count" ? number.format(row[field] ?? 0) : money.format(row[field] ?? 0);
            doc.font("Helvetica-Bold").text(value, x + width - amountWidth - 7, y + 4, {
                width: amountWidth, align: "right",
            });
            y += height;
            doc.moveTo(x, y).lineTo(x + width, y).strokeColor(line).lineWidth(0.5).stroke();
        }
        y += 11;
    }
    return y;
}

function writeWallets(doc, row, y, width) {
    writeSectionTitle(doc, "Juego por cartera · sesiones liquidadas", margin, y, width);
    const nameWidth = 201;
    const amountWidth = (width - nameWidth) / 3;
    const headings = ["Coin In", "Capital consumido", "Winnings · Premios"];
    y += 20;
    doc.font("Helvetica-Bold").fontSize(9).fillColor(ink).text("Cartera", margin + 7, y + 6, { lineBreak: false });
    headings.forEach((label, index) => {
        doc.text(label, margin + nameWidth + amountWidth * index, y + 6, {
            width: amountWidth - 7, align: "right",
        });
    });
    y += 23;
    for (const { title, fields } of dailyReportWalletSections) {
        doc.moveTo(margin, y).lineTo(margin + width, y).strokeColor(line).stroke();
        doc.font("Helvetica").fontSize(9).fillColor(ink)
            .text(title, margin + 7, y + 6, { width: nameWidth - 14 });
        fields.forEach((field, index) => {
            doc.font("Helvetica-Bold").text(money.format(row[field]), margin + nameWidth + amountWidth * index, y + 6, {
                width: amountWidth - 7, align: "right",
            });
        });
        y += 21;
    }
}

function writeDailyPage(doc, row, range, issued, page, count, empty) {
    doc.addPage();
    const width = doc.page.width - 2 * margin;
    const columnWidth = (width - gutter) / 2;
    writeHeader(doc, width, range, issued, page, count);
    const heading = empty ? "Periodo sin movimientos"
        : row.business_date === "TOTAL" ? "Total del periodo" : `Día operativo ${displayDate(row.business_date)}`;
    doc.font("Helvetica-Bold").fontSize(13).fillColor(ink).text(heading, margin, 157, { width });
    const cash = writeColumn(doc, ["income", "payout", "withdrawal"], row, margin, 183, columnWidth);
    const activity = writeColumn(doc, ["deposit", "benefits", "games"], row, margin + columnWidth + gutter, 183, columnWidth);
    writeWallets(doc, row, Math.max(cash, activity), width);
    doc.font("Helvetica").fontSize(8).fillColor(ink).text(
        "Coin In corresponde a apuestas. Winnings corresponde a premios generados por cada cartera.",
        margin, doc.page.height - 49, { width, align: "center" },
    );
}

export function createDailyReportPdf(range, report) {
    const doc = new PDFDocument({
        size: "A4", margin, autoFirstPage: false, info: { Title: "Resumen de operaciones · Reporte diario" },
    });
    const days = report.slice(0, -1);
    const total = report.at(-1);
    const pages = days.length > 1 ? [total, ...days] : days.length ? days : [total];
    const issued = getCurrentDateTime();
    for (const [index, row] of pages.entries()) {
        writeDailyPage(doc, row, range, issued, index + 1, pages.length, !days.length);
    }
    return new Promise((resolve, reject) => {
        const chunks = [];
        doc.on("data", (chunk) => chunks.push(chunk));
        doc.once("end", () => resolve(Buffer.concat(chunks)));
        doc.once("error", reject);
        doc.end();
    });
}
