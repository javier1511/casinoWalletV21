import { receiptPaper, receiptText } from "../backend/src/utils/receiptPaper.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import FileDownload from "./FileDownload.js";
import { receiptPrintStyles, receiptPageSize } from "./ReceiptPrintStyles.js";

function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) {
        node.className = className;
    }
    return node;
}

const BOLD_AMOUNT_LABELS = new Set([
    "Total pagado",
    "Saldo acreditado",
    "Saldo acreditado (simulado)",
    "Importe neto acreditado",
    "Importe neto a pagar",
]);

function createDetails(rows, className) {
    const details = document.createElement("dl");
    details.className = className;
    for (const [label, value] of rows) {
        const row = document.createElement("div");
        if (BOLD_AMOUNT_LABELS.has(label)) row.className = "receipt-paper__total";
        row.append(
            element("dt", label),
            element("dd", String(value)),
        );
        details.append(row);
    }
    return details;
}

function createPaper(model) {
    const deposit = model.layout === "deposit";
    const paper = document.createElement("article");
    const classes = ["receipt-paper"];
    if (deposit) classes.push("receipt-paper--deposit");
    if (model.simulation) classes.push("receipt-paper--simulation");
    paper.className = classes.join(" ");
    const heading = element("h2", model.title, "receipt-paper__title");
    if (model.simulationBanner) {
        paper.append(element("p", model.simulationBanner, "receipt-paper__simulation-banner"));
    }
    if (model.simulationSubbanner && model.simulationSubbanner !== model.simulationBanner) {
        paper.append(element("p", model.simulationSubbanner, "receipt-paper__simulation-subbanner"));
    }
    if (!deposit && !model.simulation) {
        const logo = document.createElement("img");
        logo.className = "receipt-paper__logo";
        logo.src = new URL("../backend/src/assets/diamante.png", import.meta.url).href;
        logo.alt = "";
        logo.width = 44;
        logo.height = 42;
        paper.append(logo);
    }
    paper.append(element("p", model.brand, "receipt-paper__brand"));
    if (Array.isArray(model.operator) && model.operator.length) {
        const operator = element("div", "", "receipt-paper__operator");
        for (const line of model.operator) operator.append(element("p", line));
        paper.append(operator);
    }
    paper.append(
        heading,
        createDetails(model.identity, "receipt-paper__identity"),
    );
    if (model.customer) {
        paper.append(
            element("p", model.customerLabel ?? "Cliente", "receipt-paper__label"),
            element("p", model.customer, "receipt-paper__customer"),
        );
    }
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
    if (model.additionalDetails?.length) {
        const additional = element("section", "", "receipt-paper__additional");
        additional.dataset.align = model.additionalAlign;
        additional.append(
            element("p", "Información adicional · texto de plantilla", "receipt-paper__additional-title"),
            createDetails(model.additionalDetails, "receipt-paper__additional-details"),
        );
        paper.append(additional);
    }
    if (model.signature) {
        const signature = element("div", "", "receipt-paper__signature");
        signature.append(
            element("div", "", "receipt-paper__signature-line"),
            element("p", model.signature, "receipt-paper__signature-name"),
        );
        paper.append(signature);
    }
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

export function createReceiptPaperElement(receipt, audit) {
    const model = receiptPaper(receipt, audit);
    return createPaper(model).paper;
}

async function downloadTicketPdf(url, filename, pdfRequest = null) {
    const response = pdfRequest
        ? await apiFetch(pdfRequest.url, {
            method: pdfRequest.method || "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(pdfRequest.body ?? {}),
        })
        : await apiFetch(url);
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
        styles.textContent = receiptPrintStyles;
        printDocument.head.append(styles);
        const logo = printedPaper.querySelector(".receipt-paper__logo");
        if (logo) await logo.decode().catch(() => logo.remove());
        await printDocument.fonts.ready;
        if (!dialog.open) return;

        const pageSize = printDocument.createElement("style");
        const height = printedPaper.getBoundingClientRect().height;
        pageSize.textContent = receiptPageSize(height);
        printDocument.head.append(pageSize);
        frame.style.height = `${Math.ceil(height) + 2}px`;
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
    constructor(receipt, { audit, pdfUrl, pdfRequest, filename } = {}) {
        this.receipt = receipt;
        this.audit = audit;
        this.pdfUrl = pdfUrl || `${API_URL}/sales/${encodeURIComponent(receipt.saleId)}/receipt/pdf`;
        this.pdfRequest = pdfRequest || null;
        this.filename = filename || `comprobante-${receipt.saleId}.pdf`;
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
                await downloadTicketPdf(this.pdfUrl, this.filename, this.pdfRequest);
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
