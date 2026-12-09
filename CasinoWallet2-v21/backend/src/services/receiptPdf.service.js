import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { receiptPaper } from "../utils/receiptPaper.js";

const pageWidth = 80 * 72 / 25.4;
const margin = 4 * 72 / 25.4;
const topMargin = 1 * 72 / 25.4;
const bottomMargin = 2 * 72 / 25.4;
const width = pageWidth - 2 * margin;
const logo = fileURLToPath(new URL("../assets/diamante.png", import.meta.url));
const logoSize = 18;

function additionalLayout(paper, rule) {
    if (!paper.additionalDetails?.length) return [];
    const align = paper.additionalAlign === "left" ? "left" : "center";
    return [
        { text: "Información adicional · texto de plantilla", font: "Helvetica-Bold", size: 7.5, align },
        ...paper.additionalDetails.map(([concept, value]) => ({ text: `${concept}: ${value}`, size: 8, align })),
        rule,
    ];
}

function depositLayout(paper) {
    const row = ([label, value]) => `${label}: ${value}`;
    const regular = (text) => ({ text, size: 9.25 });
    const rule = { gap: 4, dashed: true };
    const amountSize = 8.25;
    // Courier mide 0.6 em por carácter: todas las cantidades cortas terminan
    // en la misma columna sin invadir el margen imprimible del papel.
    const columns = Math.floor((width - 2) / (amountSize * 0.6));
    const amount = ([label, value]) => {
        const dots = columns - String(label).length - String(value).length - 2;
        return dots >= 2
            ? { text: `${label} ${".".repeat(dots)} ${value}`, font: "Courier", size: amountSize }
            : regular(row([label, value]));
    };
    const layout = [
        { text: paper.brand, font: "Helvetica-Bold", size: 11.5 },
        ...(paper.operator || []).map(text => ({ text, size: 7.5 })),
        rule,
        { text: paper.title.toUpperCase(), font: "Helvetica-Bold", size: 10.5 },
        ...paper.identity.map(row).map(regular),
        { text: "Cliente:", size: 8.5 },
        { text: paper.customer, size: 9.25, font: "Helvetica-Bold" },
    ];
    if (paper.card) {
        layout.push({ text: paper.cardLabel, size: 8.5 }, { text: paper.card, size: 9.25, font: "Helvetica-Bold" });
    }
    if (paper.series) layout.push(regular(paper.series));
    if (paper.status) layout.push({ text: paper.status.toUpperCase(), size: 9.25, font: "Helvetica-Bold" });
    layout.push(rule, ...paper.amounts.map(amount), rule, ...additionalLayout(paper, rule),
        ...paper.footer.map(text => ({ text, font: "Helvetica-Bold", size: 7.5 })));
    if (paper.notice) layout.push({ text: paper.notice, size: 7 });
    layout.push(...paper.provenance.map(text => ({ text, size: 7 })));
    return layout;
}

function standardLayout(paper) {
    const row = ([label, value]) => `${label}: ${value}`;
    const regular = (text) => ({ text });
    const rule = { gap: 6, dashed: true };
    const boldLabels = new Set(["Total pagado", "Saldo acreditado", "Importe neto acreditado", "Importe neto a pagar", "Saldo acreditado (simulado)"]);
    const layout = [
        paper.simulation
            ? { text: paper.brand, font: "Helvetica-Bold", size: 11.5 }
            : { text: paper.brand, font: "Helvetica-BoldOblique", size: 12, header: true },
    ];
    if (paper.simulationBanner) {
        layout.push({ text: paper.simulationBanner, font: "Helvetica-Bold", size: 8.5, banner: true, gapBefore: 2, gap: 2 });
    }
    if (paper.simulationSubbanner && paper.simulationSubbanner !== paper.simulationBanner) {
        layout.push({ text: paper.simulationSubbanner, font: "Helvetica-Bold", size: 7.5, gap: 2 });
    }
    if (Array.isArray(paper.operator) && paper.operator.length) {
        layout.push(...paper.operator.map((text) => ({ text, size: 7 })));
    }
    layout.push(
        rule,
        { text: paper.title.toUpperCase(), font: "Helvetica-Bold", size: 11.5, gap: 1 },
        ...paper.identity.map(row).map(regular),
    );
    if (paper.customer) {
        layout.push(
            { text: "Cliente", gapBefore: 1 },
            { text: paper.customer, font: "Helvetica-Bold" },
        );
    }
    if (paper.card) {
        layout.push(
            { text: paper.cardLabel, gapBefore: 1 },
            { text: paper.card, font: "Helvetica-Bold" },
        );
    }
    if (paper.series) layout.push(regular(paper.series));
    if (paper.status) layout.push({ text: paper.status.toUpperCase(), font: "Helvetica-Bold" });
    layout.push(
        rule,
        ...paper.amounts.map((entry) => ({
            text: row(entry),
            font: boldLabels.has(entry[0]) ? "Helvetica-Bold" : "Helvetica",
            size: 9,
        })),
        rule,
        ...additionalLayout(paper, rule),
        ...(paper.signature ? [
            { dashed: true, signature: true, gapBefore: 24, gap: 4 },
            { text: paper.signature.toUpperCase(), font: "Helvetica-Bold", size: 8.5, gap: 6 },
        ] : []),
        ...paper.footer.map((text) => ({ text, font: "Helvetica-Bold", size: 7.5 })),
    );
    if (paper.notice) layout.push({ text: paper.notice, size: 7, gapBefore: 1 });
    layout.push(...paper.provenance.map((text) => ({ text, size: 7 })));
    return layout;
}

export function writeReceiptPage(doc, receipt, audit) {
    const paper = receiptPaper(receipt, audit);
    const layout = paper.layout === "deposit" ? depositLayout(paper) : standardLayout(paper);

    const options = { width, align: "center" };
    const blocks = layout.map(({ text, dashed, signature, header, banner, font = "Helvetica", size = 9.75, gap = 0, gapBefore = 0, align = "center" }) => {
        doc.font(font).fontSize(size);
        const textOptions = { ...options, align };
        const textHeight = dashed ? 0 : doc.heightOfString(text, banner ? { width: width - 8, align: "center" } : textOptions);
        const height = header ? Math.max(logoSize, textHeight) : (banner ? textHeight + 6 : textHeight);
        return { text, dashed, signature, header, banner, textHeight, font, size, height, gap, gapBefore, textOptions };
    });
    const height = topMargin + bottomMargin + 2 + blocks.reduce((total, block) => {
        return total + block.height + block.gap + block.gapBefore;
    }, 0);
    doc.addPage({ size: [pageWidth, height], margins: { top: topMargin, bottom: bottomMargin, left: margin, right: margin } });
    doc.fillColor("#111");
    let top = topMargin;
    for (const block of blocks) {
        top += block.gapBefore;
        if (block.header) {
            doc.font(block.font).fontSize(block.size);
            const textWidth = doc.widthOfString(block.text);
            const gap = 4;
            const left = (pageWidth - textWidth - logoSize - gap) / 2;
            doc.image(logo, left, top, { fit: [logoSize, logoSize], align: "center", valign: "center" });
            doc.text(block.text, left + logoSize + gap, top + (block.height - block.textHeight) / 2, { lineBreak: false });
        } else if (block.banner) {
            doc.rect(margin, top, width, block.height).lineWidth(0.9).strokeColor("#111").stroke();
            doc.font(block.font).fontSize(block.size).fillColor("#111")
                .text(block.text, margin + 4, top + 3, { width: width - 8, align: "center" });
        } else if (block.dashed) {
            const y = top + block.gap / 2;
            const inset = block.signature ? 12 : 0;
            doc.moveTo(margin + inset, y).lineTo(pageWidth - margin - inset, y)
                .lineWidth(0.55).dash(2).strokeColor("#111").stroke().undash();
        } else {
            doc.font(block.font).fontSize(block.size).text(block.text, margin, top, block.textOptions);
        }
        top += block.height + block.gap;
    }
}

export async function streamReceiptPdf(receipt, output) {
    const doc = new PDFDocument({ autoFirstPage: false });
    writeReceiptPage(doc, receipt);
    const write = pipeline(doc, output);
    doc.end();
    await write;
}
