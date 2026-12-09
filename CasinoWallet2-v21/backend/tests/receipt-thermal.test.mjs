import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import PDFDocument from "pdfkit";
import { writeReceiptPage } from "../src/services/receiptPdf.service.js";
import { exportSaleReceiptPdf, writeAuditTickets } from "../src/audit/auditExport.js";

const sample = {
    folio: "CW-PRUEBA", saleId: 42, businessDate: "2026-11-26",
    transactionDate: "2026-11-27", transactionTime: "00:15:00",
    cashierSessionId: 15, cashierOpeningTime: "17:00:00",
    customer: "CLIENTE FICTICIO DE PRUEBAS", cardEnding: "0000", cashier: "CAJERO DE PRUEBA",
    notice: "Comprobante interno de operación. No es un CFDI ni una orden de pago.",
};

const cases = {
    deposit: { ...sample, amounts: { efectivo: 1000 }, deposit: { gross: 1000, custody: 675, reserve: 75 } },
    depositLong: { ...sample, currentStatus: "cancelled", cardUid: "RFID-CLIENTE-DEMO-00000001",
        customer: "CLIENTE FICTICIO DE PRUEBA CON UN NOMBRE COMPLETO DE VARIAS PALABRAS",
        amounts: { tarjeta: 5500 }, deposit: { gross: 5500, custody: 3712.5, reserve: 412.5 },
        wagering: { multiplier: 0.5, base: 5500, baseKind: "gross", required: 2750 },
    },
    refund: { ...sample, amounts: { pago: 492.4, pago_balance: 492.4 }, withdrawal: {
        gross: 492.4, refund: 492.4, prize: 0, federal: 0, state: 0, unclassified: 0, net: 492.4,
        origin: { depositGross: 600, redeemableCapital: 555, deposits: [{ saleId: 10, gross: 600, redeemable: 555 }] }, balanceAfter: 0,
    } },
    prize: { ...sample, amounts: { pago: 1500, pago_balance: 1500 }, withdrawal: {
        gross: 1500, refund: 925, prize: 575, federal: 5.75, state: 34.5, unclassified: 0, net: 1459.75,
        origin: { depositGross: 1000, redeemableCapital: 925, deposits: [{ saleId: 13, gross: 1000, redeemable: 925 }] }, balanceAfter: 0,
    } },
    partial: { ...sample, amounts: { pago: 275, pago_balance: 275 }, withdrawal: {
        kind: "prize_only", gross: 275, refund: 0, prize: 275, federal: 2.75, state: 16.50, unclassified: 0, net: 255.75,
        origin: { depositGross: 1000, redeemableCapital: 925, deposits: [{ saleId: 13, gross: 1000, redeemable: 925 }] },
        balanceAfter: 925, remainingCapital: 925, priorPrizePaid: 300, priorFederal: 3, priorState: 18,
    } },
    historical: { ...sample, amounts: { pago: 500 }, status: "cancelled" },
    unresolved: { ...sample, amounts: { pago: 500 }, withdrawal: {
        gross: 500, refund: 0, prize: 0, federal: 0, state: 0, unclassified: 500, net: 500,
    } },
    long: { ...sample, customer: "CLIENTE FICTICIO DE PRUEBA CON UN NOMBRE COMPLETO DE VARIAS PALABRAS",
        cashier: "CAJERO DE PRUEBA CON IDENTIFICADOR MUY LARGO", amounts: { pago: 8000,
            pago_balance: 3000, pago_courtesy: 1000, pago_promotion_withdrawable: 4000, jackpot: 1000 }, withdrawal: {
            gross: 9000, refund: 400, prize: 8600, federal: 86, state: 516, unclassified: 0, net: 8398,
            origin: { depositGross: 500, redeemableCapital: 400, deposits: [{ saleId: 5 }, { saleId: 6 }] }, balanceAfter: 0,
        } },
};
cases.mixed = { ...cases.prize, deposit: { gross: 1000, custody: 675, reserve: 75 } };

async function pdf(receipt, audit) {
    const document = new PDFDocument({ autoFirstPage: false, compress: false });
    const chunks = [];
    const stream = new Writable({ write(chunk, encoding, done) { chunks.push(chunk); done(); } });
    document.pipe(stream);
    const finished = new Promise((resolve, reject) => {
        stream.once("finish", resolve);
        stream.once("error", reject);
        document.once("error", reject);
    });
    writeReceiptPage(document, receipt, audit);
    document.end();
    await finished;
    return Buffer.concat(chunks);
}

function extractPages(buffer) {
    return [...buffer.toString("latin1").matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)]
        .map((match) => ({ width: Number(match[1]), height: Number(match[2]) }));
}

function extractText(buffer) {
    // PDFKit escribe las cadenas de Helvetica en hexadecimal WinAnsi.
    return [...buffer.toString("latin1").matchAll(/<([0-9a-f]+)>/gi)]
        .map((match) => Buffer.from(match[1], "hex").toString("latin1")).join("");
}

test("PDF térmico de 80 mm por el contenido, en una página y con importes completos", async () => {
    const heights = {};
    for (const [name, receipt] of Object.entries(cases)) {
        const buffer = await pdf(receipt, name === "long" ? { generation: 7, reconstructed: true } : undefined);
        const pages = extractPages(buffer);
        assert.equal(pages.length, 1, name);
        assert.ok(Math.abs(pages[0].width - 80 * 72 / 25.4) < 0.01, name);
        assert.ok(pages[0].height < 165 * 72 / 25.4, name);
        heights[name] = pages[0].height;
        const text = extractText(buffer);
        assert.match(text, /DIAMANTE CASINO/, name);
        assert.match(text, /CONSERVE ESTE COMPROBANTE/, name);
        assert.match(text, /ES NECESARIO PARA CUALQUIER ACLARACIÓN/, name);
        if (name === "deposit" || name === "depositLong") {
            assert.match(text, /<== DIAMANTE CASINO ==>/);
            assert.match(text, /COMERCIALIZADORA Y ARRENDADORA/);
            assert.match(text, /RFC CAM970528IYA/);
            assert.match(text, /DEPÓSITO EN CUSTODIA/);
            assert.match(text, /Número de tarjeta digital/);
            assert.match(text, /Cliente:/);
            assert.doesNotMatch(buffer.toString("latin1"), /\/Subtype\s*\/Image/);
            const amounts = name === "deposit" ? [/Dep Custodia \(IEPS Inc\.\) \.{2,} \$675\.00/, /Reserva \.{2,} \$75\.00/]
                : [/Dep Custodia \(IEPS Inc\.\) \.{2,} \$3,712\.50/, /Reserva \.{2,} \$412\.50/];
            amounts.forEach(pattern => assert.match(text, pattern));
            if (name === "depositLong") {
                assert.match(text, /CANCELADA/);
                assert.match(text, /RFID-CLIENTE-DEMO-00000001/);
                assert.doesNotMatch(text, /Wagering de Balance|Base del depósito recibido|Apuesta requerida por abono|\$2,750\.00/);
            }
            assert.match(text, /Comprobante interno de operación/);
        }
        if (name === "mixed") {
            assert.match(text, /DEPÓSITO Y PAGO/);
            assert.match(text, /Dep Custodia: \$675\.00/);
            assert.match(text, /Total pagado: \$1,459\.75/);
            assert.doesNotMatch(text, /OPERADORA:/);
            assert.match(buffer.toString("latin1"), /\/Subtype\s*\/Image/);
        }
        if (name === "partial") {
            assert.match(text, /Retiro: Sólo premio/);
            assert.match(text, /Capital restante: \$925\.00/);
            assert.match(text, /Total retenciones: \$19\.25/);
            assert.match(text, /Retenciones anteriores: \$21\.00/);
        }
        if (name === "refund") {
            assert.match(text, /TICKET DE DEVOLUCIÓN/);
            assert.doesNotMatch(text, /Depósito de origen|Capital redimible/);
            assert.match(text, /Devolución: \$492\.40/);
            assert.match(text, /CLIENTE FICTICIO DE PRUEBA/);
        }
        if (name === "prize") {
            assert.match(text, /TICKET DE PAGO DE PREMIO/);
            assert.doesNotMatch(text, /Depósito de origen|Capital redimible/);
            assert.match(text, /Pago bruto: \$1,500\.00/);
            assert.match(text, /Devolución: \$925\.00/);
            assert.match(text, /Premio gravable: \$575\.00/);
            assert.match(text, /ISR federal \(1%\): \$5\.75/);
            assert.match(text, /Impuesto estatal \(6%\): \$34\.50/);
            assert.match(text, /Total retenciones: \$40\.25/);
            assert.match(text, /Total pagado: \$1,459\.75/);
            assert.match(text, /Saldo final: \$0\.00/);
            assert.match(text, /CLIENTE FICTICIO DE PRUEBA/);
        }
        if (name === "historical") assert.match(text, /Retiro sin desglose fiscal/);
        if (name === "unresolved") assert.match(text, /Retiro pendiente de clasificación/);
        if (name === "long") assert.match(text, /Reconstrucción histórica a partir de la venta/);
        const output = process.env.CW_RECEIPT_LAYOUT_OUTPUT;
        if (output) {
            fs.mkdirSync(output, { recursive: true });
            fs.writeFileSync(path.join(output, `backend-${name}.pdf`), buffer);
        }
    }
    assert.ok(heights.deposit < 120 * 72 / 25.4);
    assert.ok(heights.deposit < heights.depositLong);
    assert.ok(heights.prize < heights.long);
});

test("las descargas de ventas y el lote de auditoría usan el mismo formato térmico", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-thermal-export-test-"));
    try {
        const chunks = [];
        const output = new Writable({ write(chunk, encoding, done) { chunks.push(chunk); done(); } });
        await exportSaleReceiptPdf(cases.prize, output);
        const single = Buffer.concat(chunks);
        assert.deepEqual(extractPages(single), extractPages(await pdf(cases.prize)));
        assert.match(single.toString("latin1"), /\/Subtype \/Image/);
        const batchFile = path.join(directory, "audit.pdf");
        const fixtures = [cases.deposit, cases.refund, cases.prize, cases.long].map((receipt) => ({ receipt, reconstructed: true }));
        await writeAuditTickets(batchFile, fixtures, { generation: 7 });
        const batch = fs.readFileSync(batchFile);
        const expectedPages = [];
        for (const { receipt } of fixtures) {
            expectedPages.push(...extractPages(await pdf(receipt, { generation: 7, reconstructed: true })));
        }
        assert.deepEqual(extractPages(batch), expectedPages);
        const preview = process.env.CW_RECEIPT_LAYOUT_OUTPUT;
        if (preview) {
            fs.mkdirSync(preview, { recursive: true });
            fs.writeFileSync(path.join(preview, "sale-api.pdf"), single);
            fs.writeFileSync(path.join(preview, "audit-batch.pdf"), batch);
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
