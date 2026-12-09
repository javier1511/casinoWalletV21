/* Prueba el Ticket real con Chromium. Intercepta window.print para no enviar papel a una impresora. */
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const origin = "http://receipt.test";
const source = new Map([
    "/frontend/Ticket.js", "/frontend/ReceiptPrintStyles.js", "/frontend/ApiFetch.js", "/frontend/config.js",
    "/frontend/FileDownload.js", "/frontend/ReportSource.js", "/backend/src/utils/receiptPaper.js", "/backend/src/utils/depositReceiptIdentity.js", "/backend/src/utils/receiptPresentation.js",
    "/frontend/styles.css", "/backend/src/assets/diamante.png",
].map((url) => [url, path.join(root, url.slice(1))]));

const sample = {
    folio: "CW-PRUEBA", saleId: 42, businessDate: "2026-11-26", transactionDate: "2026-11-27",
    transactionTime: "00:15:00", cashierSessionId: 15, cashierOpeningTime: "17:00:00",
    customer: "CLIENTE FICTICIO DE PRUEBA", cardEnding: "0000", cashier: "CAJERO FICTICIO",
    notice: "Comprobante interno de operación. No es un CFDI ni una orden de pago.",
};
const cases = {
    deposit: { ...sample, amounts: { efectivo: 1000 }, deposit: { gross: 1000, custody: 675, reserve: 75 } },
    depositCancelled: { ...sample, amounts: { efectivo: 1000 }, deposit: { gross: 1000, custody: 675, reserve: 75 }, status: "cancelled" },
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
cases.mixed = { ...cases.refund, deposit: cases.deposit.deposit, amounts: { ...cases.refund.amounts, efectivo: 1000 } };
cases.templatePrize = { ...cases.prize, receiptSource: "A", presentation: {id: 1, version: 1, target: "A", kind: "prize", layout: {align: "center", rows: [{concept: "Mensaje", value: "Gracias por tu visita"}]}} };

async function main() {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
    const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
    const output = process.env.CW_RECEIPT_LAYOUT_OUTPUT;
    if (output) fs.mkdirSync(output, { recursive: true });
    try {
        let failLogo = false;
        await context.route("**/*", async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><link rel="stylesheet" href="/frontend/styles.css"></head><body><script type="module">import Ticket from "/frontend/Ticket.js"; window.showReceipt = (data, options) => new Ticket(data, options).show();</script></body></html>` });
            if (url.pathname === "/preview") return route.fulfill({ contentType: "text/html", body: "<!DOCTYPE html><html><head></head><body></body></html>" });
            const file = source.get(url.pathname);
            if (!file) return route.abort();
            if (failLogo && url.pathname.endsWith("diamante.png")) return route.abort();
            const extension = path.extname(file);
            const mime = { ".js": "application/javascript", ".css": "text/css", ".png": "image/png" }[extension];
            return route.fulfill({ path: file, contentType: mime });
        });
        const page = await context.newPage();
        await page.addInitScript(() => {
            window.captured = null;
            new MutationObserver(() => {
                for (const frame of document.querySelectorAll("iframe.ticket-print-frame")) {
                    if (frame.dataset.printIntercepted) continue;
                    frame.dataset.printIntercepted = "true";
                    frame.contentWindow.print = () => {
                        const doc = frame.contentDocument;
                        const paper = doc.querySelector(".receipt-paper");
                        const bounds = paper.getBoundingClientRect();
                        const styles = frame.contentWindow.getComputedStyle(paper);
                        const outsideRows = [...paper.querySelectorAll(".receipt-paper__amounts dd")].filter(row => row.getBoundingClientRect().right > bounds.right).length;
                        window.captured = {
                            html: "<!DOCTYPE html>" + doc.documentElement.outerHTML,
                            width: bounds.width, height: bounds.height, paddingTop: parseFloat(styles.paddingTop),
                            paddingBottom: parseFloat(styles.paddingBottom),
                            top: bounds.top,
                            outsideRows, hasLogo: Boolean(paper.querySelector("img")), marginTop: frame.contentWindow.getComputedStyle(doc.body).marginTop,
                            depositLayout: paper.classList.contains("receipt-paper--deposit"),
                            operatorLines: paper.querySelectorAll(".receipt-paper__operator p").length,
                            brand: paper.querySelector(".receipt-paper__brand").textContent,
                            leaders: [...paper.querySelectorAll(".receipt-paper__amounts > div")].map(row => frame.contentWindow.getComputedStyle(row, "::after").borderBottomStyle),
                            pageSize: [...doc.styleSheets].flatMap(sheet => [...sheet.cssRules]).find(rule => rule.cssText.startsWith("@page"))?.cssText,
                        };
                    };
                }
            }).observe(document, { childList: true, subtree: true });
        });
        await page.goto(origin);
        await page.waitForFunction(() => typeof window.showReceipt === "function");
        const heights = {};
        for (const [name, receipt] of Object.entries({ ...cases, "deposit-audit": cases.deposit, "missing-logo": cases.prize })) {
            failLogo = name === "missing-logo";
            if (failLogo) {
                await page.reload();
                await page.waitForFunction(() => typeof window.showReceipt === "function");
            }
            await page.evaluate(({ receipt, name }) => {
                window.captured = null;
                window.showReceipt(receipt, ["long", "deposit-audit"].includes(name) ? { audit: { generation: 7, reconstructed: true } } : {});
            }, { receipt, name });
            await page.getByRole("button", { name: "Imprimir PDF" }).click();
            await page.waitForFunction(() => window.captured !== null);
            const capture = await page.evaluate(() => window.captured);
            assert.ok(Math.abs(capture.width - 80 * 96 / 25.4) < 1, name);
            assert.ok(capture.paddingTop <= 4, name);
            assert.equal(capture.marginTop, "0px", name);
            assert.equal(capture.outsideRows, 0, name);
            const pureDeposit = name.startsWith("deposit");
            assert.equal(capture.hasLogo, !failLogo && !pureDeposit, name);
            assert.equal(capture.depositLayout, pureDeposit, name);
            assert.match(capture.pageSize, /margin:\s*0(?:px)?/, name);
            assert.ok(capture.height < 165 * 96 / 25.4, name);
            if (pureDeposit) {
                assert.equal(capture.brand, "<== DIAMANTE CASINO ==>");
                assert.equal(capture.paddingTop, 0, name);
                assert.equal(capture.paddingBottom, 0, name);
                assert.equal(capture.top, 0, name);
                assert.ok(capture.operatorLines >= 10, name);
                assert.ok(capture.leaders.every(style => style === "dotted"), name);
                assert.match(capture.html, /Dep Custodia \(IEPS Inc\.\)/);
                assert.match(capture.html, /Reserva/);
                assert.match(capture.html, /Número de tarjeta digital/);
                assert.match(capture.html, /Comprobante interno de operación/);
                assert.ok(capture.height < (name === "deposit-audit" ? 125 : 110) * 96 / 25.4, name);
                if (name === "depositCancelled") assert.match(capture.html, /Cancelada/);
                if (name === "deposit-audit") assert.match(capture.html, /Copia de auditoría B/);
            }
            if (name === "refund") {
                assert.match(capture.html, /Ticket de devolución/i);
                assert.doesNotMatch(capture.html, /Depósito de origen|Capital redimible/);
                assert.match(capture.html, /receipt-paper__signature-line/);
                assert.match(capture.html, /receipt-paper__signature-name/);
            }
            if (name === "prize") {
                assert.match(capture.html, /Ticket de pago de premio/i);
                assert.doesNotMatch(capture.html, /Depósito de origen|Capital redimible/);
                assert.match(capture.html, /Total retenciones/);
                assert.match(capture.html, /Saldo final/);
                assert.match(capture.html, /receipt-paper__signature-line/);
                assert.match(capture.html, /receipt-paper__signature-name/);
            }
            if (name === "templatePrize") {
                assert.match(capture.html, /Información adicional/);
                assert.match(capture.html, /Gracias por tu visita/);
                assert.match(capture.html, /Total retenciones/);
            }
            if (name === "partial") {
                assert.match(capture.html, /Sólo premio/);
                assert.match(capture.html, /Capital restante/);
                assert.match(capture.html, /Retenciones anteriores/);
            }
            const preview = await context.newPage();
            await preview.goto(`${origin}/preview`);
            await preview.setViewportSize({ width: Math.ceil(capture.width), height: Math.ceil(capture.height) + 2 });
            await preview.setContent(capture.html);
            if (capture.hasLogo) await preview.locator("img").evaluate(img => img.decode());
            await preview.evaluate(() => document.fonts.ready);
            const pdf = await preview.pdf({ preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
            const pages = [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
            assert.equal(pages.length, 1, name);
            assert.ok(Math.abs(Number(pages[0][1]) - 80 * 72 / 25.4) < 1, name);
            assert.ok(Math.abs(Number(pages[0][2]) - capture.height * 72 / 96) < 4, name);
            heights[name] = Math.round(Number(pages[0][2]) * 25.4 / 72 * 10) / 10;
            if (output) {
                fs.writeFileSync(path.join(output, `chrome-${name}.pdf`), pdf);
                await preview.locator(".receipt-paper").screenshot({ path: path.join(output, `chrome-${name}.png`) });
            }
            await preview.close();
            await page.getByRole("button", { name: "Terminar" }).click();
            await page.locator("iframe.ticket-print-frame").waitFor({ state: "detached" });
        }
        assert.ok(heights.deposit < heights["deposit-audit"] && heights.prize < heights.long);
        console.log("Tickets Chrome, una sola página de 80 mm. Alturas en mm:", heights);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
