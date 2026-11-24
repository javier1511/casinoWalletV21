import DetailsModal from "./DetailsModal.js";
import {
    loadPromotionReplay,
    renderPromotionReplayPanel,
} from "./PromotionReplayPanel.js";

/* Popup reutilizable en caja e historial. Consulta la asignación
   identificada en el botón; nunca toma el cliente de una variable global. */
class PromotionDetails {
    constructor(promotion) {
        this.promotion = promotion;
        this.modal = null;
    }

    render(parent) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button-secondary promotion-details-button";
        button.textContent = "Ver ganancias bloqueadas y wagering";
        button.addEventListener("click", async () => {
            if (!this.modal) this.modal = new DetailsModal();
            const content = document.createElement("section");
            content.textContent = "Consultando ganancias y avance de apuestas…";
            this.modal.open(
                `Promoción ${this.promotion.id} · Ganancias y wagering`,
                content,
            );
            button.disabled = true;
            try {
                const data = await loadPromotionReplay(
                    this.promotion.client_id,
                    this.promotion.id,
                );
                renderPromotionReplayPanel(content, data, data.promotion);
            } catch (error) {
                content.textContent = error.message;
            } finally {
                button.disabled = false;
            }
        });
        parent.appendChild(button);
    }
}
export default PromotionDetails;
