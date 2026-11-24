import { renderMachineSessionSummary } from "./SessionSummary.js";

/* Ventana de consulta: recibe la sesión obtenida por la API.
   No cierra sesiones ni ejecuta operaciones sobre fondos. */
class SessionDetailsModal {
    constructor() {
        this.dialog = document.createElement("dialog");
        this.dialog.className = "session-details-modal";
        const header = document.createElement("header");
        header.className = "session-details-modal__header";
        this.title = document.createElement("h2");
        this.title.id = "session-details-title";
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "Cerrar";
        close.addEventListener("click", () => {
            return this.dialog.close();
        });
        header.append(this.title, close);
        this.content = document.createElement("div");
        this.content.className = "session-details-modal__content";
        this.dialog.setAttribute("aria-labelledby", this.title.id);
        this.dialog.append(header, this.content);
        this.dialog.addEventListener("click", (event) => {
            if (event.target === this.dialog) {
                this.dialog.close();
            }
        });
        document.body.appendChild(this.dialog);
    }
    open(session) {
        this.title.textContent = `Sesión ${session.id} · ${session.client_name || "Cliente " + session.client_id}`;
        renderMachineSessionSummary(this.content, session);
        if (!this.dialog.open) {
            this.dialog.showModal();
        }
    }
}
export default SessionDetailsModal;
