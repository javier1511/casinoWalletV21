import { receiptPaper, receiptText } from "../backend/src/utils/receiptPaper.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import FileDownload from "./FileDownload.js";

function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) {
        node.className = className;
    }
    return node;
}

function createDetails(rows, className) {
    const details = document.createElement("dl");
    details.className = className;
    for (const [label, value] of rows) {
        const row = document.createElement("div");
        row.append(
            element("dt", label),
            element("dd", String(value)),
        );
        details.append(row);
    }
    return details;
}

function createPaper(model) {
    const paper = document.createElement("article");
    paper.className = "receipt-paper";
    const heading = element("h2", model.title, "receipt-paper__title");
    const logo = document.createElement("img");
    logo.className = "receipt-paper__logo";
    logo.src = new URL("../backend/src/assets/diamante.png", import.meta.url).href;
    logo.alt = "";
    logo.width = 44;
    logo.height = 42;
    paper.append(
        logo,
        element("p", model.brand, "receipt-paper__brand"),
        heading,
        createDetails(model.identity, "receipt-paper__identity"),
        element("p", "Cliente", "receipt-paper__label"),
        element("p", model.customer, "receipt-paper__customer"),
    );
    if (model.card) {
        paper.append(
            element("p", model.cardLabel, "receipt-paper__label"),
            element("p", model.card, "receipt-paper__value"),
        );
    }
    if (model.series) {
        paper.append(element("p", model.series, "receipt-paper__series"));
    }
    if (model.status) {
        paper.append(element("p", model.status, "receipt-paper__status"));
    }
    paper.append(createDetails(model.amounts, "receipt-paper__amounts"));
    for (const line of model.footer) {
        paper.append(element("p", line, "receipt-paper__footer"));
    }
    if (model.notice) {
        paper.append(element("p", model.notice, "receipt-paper__notice"));
    }
    for (const line of model.provenance) {
        paper.append(element("p", line, "receipt-paper__provenance"));
    }
    return { paper, heading };
}

async function downloadTicketPdf(url, filename) {
    const response = await apiFetch(url);
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !type.startsWith("application/pdf")) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.message || "No fue posible descargar el comprobante PDF.");
    }
    new FileDownload().save(filename, await response.blob(), "application/pdf");
}

async function printTicket(paper, dialog) {
    const frame = document.createElement("iframe");
    frame.className = "ticket-print-frame";
    frame.title = "Impresión de comprobante";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    document.body.append(frame);
    const printWindow = frame.contentWindow;
    const printDocument = printWindow.document;
    const removeFrame = () => frame.remove();
    dialog.addEventListener("close", removeFrame, { once: true });

    try {
        printDocument.documentElement.lang = "es";
        printDocument.title = "Comprobante Casino Diamante";
        printDocument.body.className = "ticket-print-page";
        const printedPaper = paper.cloneNode(true);
        printDocument.body.append(printedPaper);
        const styles = printDocument.createElement("style");
        styles.textContent = [...document.styleSheets]
            .filter((sheet) => sheet.href && new URL(sheet.href).origin === location.origin)
            .flatMap((sheet) => [...sheet.cssRules])
            .filter((rule) => /\.(?:receipt-paper(?:__[\w-]+)?|ticket-print-page)\b/.test(rule.selectorText ?? ""))
            .map((rule) => rule.cssText)
            .join("\n");
        printDocument.head.append(styles);
        await printedPaper.querySelector("img").decode();
        if (!dialog.open) return;

        const pageSize = printDocument.createElement("style");
        const height = Math.ceil(printedPaper.getBoundingClientRect().height) + 2;
        pageSize.textContent = `@page { size: 80mm ${height}px; margin: 0 }`;
        printDocument.head.append(pageSize);
        printWindow.addEventListener("afterprint", () => dialog.close(), { once: true });
        printWindow.focus();
        printWindow.print();
    } catch (error) {
        dialog.removeEventListener("close", removeFrame);
        removeFrame();
        throw error;
    }
}

class Ticket {
    constructor(receipt, { audit, pdfUrl } = {}) {
        this.receipt = receipt;
        this.audit = audit;
        this.pdfUrl = pdfUrl || `${API_URL}/sales/${encodeURIComponent(receipt.saleId)}/receipt/pdf`;
    }

    text() {
        return receiptText(this.receipt, this.audit);
    }

    show() {
        const model = receiptPaper(this.receipt, this.audit);
        const dialog = document.createElement("dialog");
        dialog.className = "digital-receipt digital-receipt--paper";
        dialog.setAttribute("aria-label", model.title);
        const { paper, heading } = createPaper(model);
        const info = element("p", "", "receipt-notice");
        info.setAttribute("role", "status");
        heading.tabIndex = -1;
        dialog.append(paper, info);

        const actions = element("div", "", "digital-receipt__actions");
        const download = element("button", "Descargar PDF");
        download.type = "button";
        download.addEventListener("click", async () => {
            download.disabled = true;
            info.textContent = "";
            try {
                await downloadTicketPdf(this.pdfUrl, `comprobante-${this.receipt.saleId}.pdf`);
            } catch (error) {
                info.textContent = error.message || "No fue posible descargar el comprobante PDF.";
            } finally {
                download.disabled = false;
            }
        });
        const share = element("button", "Compartir");
        share.type = "button";
        share.hidden = !navigator.share;
        share.addEventListener("click", async () => {
            try {
                await navigator.share({
                    title: "Comprobante Casino Diamante",
                    text: this.text(),
                });
            } catch (error) {
                if (error.name !== "AbortError") {
                    info.textContent = "No fue posible compartir el comprobante.";
                }
            }
        });
        const print = element("button", "Imprimir PDF", "button-primary digital-receipt__print");
        print.type = "button";
        print.addEventListener("click", async () => {
            print.disabled = true;
            info.textContent = "";
            try {
                await printTicket(paper, dialog);
            } catch (error) {
                console.error("Error al preparar la impresión del comprobante:", error);
                info.textContent = "No fue posible abrir la impresión del comprobante.";
                print.disabled = false;
            }
        });
        const close = element("button", "Terminar");
        close.type = "button";
        close.addEventListener("click", () => dialog.close());
        actions.append(print, download, share, close);
        dialog.append(actions);
        dialog.addEventListener("close", () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
        heading.focus({ preventScroll: true });
        dialog.scrollTop = 0;
    }

    render(parent) {
        parent.append(element("pre", this.text()));
    }
}
export default Ticket;
