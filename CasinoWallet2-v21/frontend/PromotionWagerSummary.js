import CurrencyFormatter from "./CurrencyFormatter.js";

/* =========================================================
   RESUMEN DE LA ASIGNACIÓN PROMOCIONAL
   Recibe importes en pesos del servidor. remaining_amount es el
   requisito pendiente, no el crédito físico de una máquina.
   Sólo presenta información: nunca acredita ni libera fondos.
========================================================= */
class PromotionWagerSummary {
    constructor(promotion) {
        this.promotion = promotion;
        this.currency = new CurrencyFormatter();
    }

    /* Agrega una etiqueta y su importe; los valores ausentes se
       conservan como "Sin verificar", sin convertirlos en cero. */
    addAmount(container, label, field) {
        const item = document.createElement("div");
        const title = document.createElement("dt");
        const value = document.createElement("dd");
        title.textContent = label;
        value.textContent = this.currency.format(this.promotion[field]);
        item.dataset.field = field;
        item.append(title, value);
        container.appendChild(item);
    }

    /* Presenta requisito original, avance confirmado y ganancias.
       El porcentaje usa wagered_amount / granted_amount; vencer o
       cancelar una asignación no implica haber cumplido su wagering. */
    render(parent) {
        const container = document.createElement("section");
        container.className = "promotion-wager-summary";
        const amounts = document.createElement("dl");
        amounts.className = "promotion-wager-summary__amounts";
        this.addAmount(
            amounts,
            "Requisito original de apuesta",
            "granted_amount",
        );
        this.addAmount(amounts, "Wagering confirmado", "wagered_amount");
        this.addAmount(
            amounts,
            "Requisito pendiente registrado",
            "remaining_amount",
        );
        this.addAmount(
            amounts,
            "Ganancias bloqueadas fuera de máquina",
            "locked_winnings_amount",
        );
        this.addAmount(
            amounts,
            "Ganancias promocionales acumuladas",
            "gross_winnings_amount",
        );
        this.addAmount(
            amounts,
            "Ganancias liberadas acumuladas",
            "released_winnings_amount",
        );
        container.appendChild(amounts);
        const required = Number(this.promotion.granted_amount);
        const completed = Number(this.promotion.wagered_amount);
        const hasProgress =
            this.promotion.wagered_amount != null &&
            this.promotion.wagered_amount !== "" &&
            Number.isFinite(completed) &&
            completed >= 0 &&
            Number.isFinite(required) &&
            required > 0;
        const label = document.createElement("p");
        if (hasProgress) {
            const percent = Math.min(100, (completed / required) * 100);
            const progress = document.createElement("progress");
            progress.max = required;
            progress.value = Math.min(required, completed);
            progress.setAttribute(
                "aria-label",
                "Avance del requisito de apuesta",
            );
            label.textContent = `Wagering: ${percent.toLocaleString("es-MX", { maximumFractionDigits: 2 })}% confirmado`;
            container.appendChild(progress);
        } else {
            label.textContent = "Avance de wagering sin verificar";
        }
        const note = document.createElement("p");
        note.className = "promotion-wager-summary__note";
        note.textContent =
            "Las apuestas elegibles con promoción y ganancias bloqueadas aportan al requisito. Las ganancias bloqueadas permiten jugar según vigencia, pero no cobrar. Un saldo fuera de máquina en cero no significa que no haya fondos cargados.";
        container.append(label, note);
        parent.appendChild(container);
    }
}
export default PromotionWagerSummary;
