/* Ventana reutilizable de consulta. No realiza movimientos financieros.
   Recibe un título y un nodo de contenido creado por la página. */
class DetailsModal {
    constructor() {
        this.dialog = document.createElement("dialog");
        this.dialog.className = "report-details-modal";
        this.header = document.createElement("header");
        this.header.className = "report-details-modal__header";
        this.title = document.createElement("h2");
        this.closeButton = document.createElement("button");
        this.closeButton.type = "button";
        this.closeButton.textContent = "Cerrar";
        this.content = document.createElement("div");
        this.content.className = "report-details-modal__content";
        this.header.append(this.title, this.closeButton);
        this.dialog.append(this.header, this.content);
        this.closeButton.addEventListener("click", () => {
            return this.close();
        });
        this.dialog.addEventListener("click", (event) => {
            if (event.target === this.dialog) {
                this.close();
            }
        });
        document.body.appendChild(this.dialog);
    }
    open(title, content) {
        this.title.textContent = title;
        this.dialog.setAttribute("aria-label", title);
        this.content.replaceChildren(content);
        if (!this.dialog.open) {
            this.dialog.showModal();
        }
    }
    close() {
        this.dialog.close();
    }
}
export default DetailsModal;
