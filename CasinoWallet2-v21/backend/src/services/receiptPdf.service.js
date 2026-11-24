import { pipeline } from "node:stream/promises";
import PDFDocument from "pdfkit";
import { receiptPaper } from "../utils/receiptPaper.js";

const pageWidth = 80 * 72 / 25.4;
const margin = 4 * 72 / 25.4;
const width = pageWidth - 2 * margin;

export function writeReceiptPage(doc, receipt, audit) {
    const paper = receiptPaper(receipt, audit);
    const row = ([label, value]) => `${label}: ${value}`;
    const regular = (text) => ({ text });
    const rule = { gap: 11, dashed: true };
    const layout = [
        { text: paper.brand, font: "Helvetica-BoldOblique", size: 12 },
        rule,
        { text: paper.title.toUpperCase(), font: "Helvetica-Bold", size: 12.75, gap: 3 },
        ...paper.identity.map(row).map(regular),
        { text: "Cliente", gapBefore: 3 },
        { text: paper.customer, font: "Helvetica-Bold" },
    ];
    if (paper.card) {
        layout.push(
            { text: paper.cardLabel, gapBefore: 3 },
            { text: paper.card, font: "Helvetica-Bold" },
        );
    }
    if (paper.series) layout.push(regular(paper.series));
    if (paper.status) layout.push({ text: paper.status.toUpperCase(), font: "Helvetica-Bold" });
    layout.push(
        rule,
        ...paper.amounts.map(row).map(regular),
        rule,
        ...paper.footer.map((text) => ({ text, font: "Helvetica-Bold", size: 7.5 })),
    );
    if (paper.notice) layout.push({ text: paper.notice, size: 6, gapBefore: 4 });
    layout.push(...paper.provenance.map((text) => ({ text, size: 7 })));

    const options = { width, align: "center" };
    const blocks = layout.map(({ text, dashed, font = "Helvetica", size = 9.75, gap = 0, gapBefore = 0 }) => {
        doc.font(font).fontSize(size);
        const height = dashed ? 0 : doc.heightOfString(text, options);
        return { text, dashed, font, size, height, gap, gapBefore };
    });
    const height = 2 * margin + 2 + blocks.reduce((total, block) => {
        return total + block.height + block.gap + block.gapBefore;
    }, 0);
    doc.addPage({ size: [pageWidth, height], margin });
    doc.fillColor("#111");
    let top = margin;
    for (const block of blocks) {
        top += block.gapBefore;
        if (block.dashed) {
            const y = top + block.gap / 2;
            doc.moveTo(margin, y).lineTo(pageWidth - margin, y)
                .lineWidth(0.55).dash(2).strokeColor("#111").stroke().undash();
        } else {
            doc.font(block.font).fontSize(block.size).text(block.text, margin, top, options);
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
