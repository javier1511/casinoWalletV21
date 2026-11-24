import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import Ticket from "./Ticket.js";
import { receiptStatusLabel } from "../backend/src/utils/receiptPaper.js";
renderMenu(document.querySelector(".menu-container"));
const status = document.querySelector("#receipt-status");
const currency = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
});
async function loadReportData() {
    try {
        const date = document.querySelector("#receipt-date").value;
        if (!date) {
            status.textContent = "Selecciona un día operativo antes de buscar.";
            return;
        }
        status.textContent = "Buscando comprobantes…";
        const response = await fetch(
            `${API_URL}/sales/receipts?${new URLSearchParams({
                business_date: date,
            })}`,
        );
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.message);
        }
        const list = document.querySelector("#receipt-list");
        list.replaceChildren();
        for (const sale of result.data) {
            const card = document.createElement("article");
            const title = document.createElement("h2");
            const replacementOnly = sale.reposicion_tarjeta > 0 &&
                Number(sale.efectivo) + Number(sale.tarjeta) + Number(sale.dolares) === 0 &&
                Number(sale.pago) === 0;
            title.textContent = `${replacementOnly ? "Reposición de tarjeta" : "Venta"} ${sale.id}`;
            const text = document.createElement("p");
            text.textContent = `${sale.nombre} ${sale.primer_apellido || ""} · ${sale.business_date.split("-").reverse().join("/")} · ${receiptStatusLabel(sale.status)}`;
            const button = document.createElement("button");
            button.textContent = "Ver comprobante";
            button.addEventListener("click", async () => {
                try {
                    const response = await fetch(
                        `${API_URL}/sales/${sale.id}/receipt`,
                    );
                    const data = await response.json();
                    if (!response.ok) {
                        throw new Error(data.message);
                    }
                    new Ticket(data.data).show();
                } catch (error) {
                    status.textContent = error.message;
                }
            });
            card.className = "receipt-list__item";
            card.append(title, text);
            const credited = sale.deposit_credited ?? sale.deposit_custody;
            if (credited != null) {
                const deposit = document.createElement("p");
                deposit.className = "receipt-list__amount";
                const hasPlayCredit = sale.deposit_play_only > 0;
                const label = hasPlayCredit ? "Abono total en tarjeta" : "Abono a Balance";
                deposit.textContent = `${label} ${currency.format(credited)}`;
                card.append(deposit);
                if (hasPlayCredit) {
                    const split = document.createElement("p");
                    split.textContent = `Retirable ${currency.format(credited - sale.deposit_play_only)} · Crédito para juego (no retirable) ${currency.format(sale.deposit_play_only)}`;
                    card.append(split);
                }
            }
            if (sale.reposicion_tarjeta > 0) {
                const replacement = document.createElement("p");
                replacement.className = "receipt-list__amount";
                replacement.textContent = `Reposición de tarjeta ${currency.format(sale.reposicion_tarjeta)}`;
                card.append(replacement);
            }
            if ((credited == null && !(sale.reposicion_tarjeta > 0)) || sale.pago > 0) {
                const total = document.createElement("p");
                total.className = "receipt-list__amount";
                total.textContent = `Total de pago: ${currency.format(sale.pago ?? 0)}`;
                card.append(total);
            }
            card.append(button);
            list.append(card);
        }
        status.textContent = `${result.data.length} comprobantes.`;
    } catch (error) {
        status.textContent = error.message;
    }
}
/* El GET se dispara exclusivamente con Buscar. */
document
    .querySelector("#receipt-search")
    .addEventListener("submit", (event) => {
        event.preventDefault();
        loadReportData();
    });
status.textContent =
    "Selecciona una fecha y pulsa Buscar. No se ha realizado ninguna consulta.";
