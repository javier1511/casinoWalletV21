/* Ayuda contextual reutilizable. Recibe un título, explicación y ejemplo.
   Se abre por clic o teclado, admite Escape y devuelve el foco al botón. */
class InputHelp {
    /* =========================================================
     CONSTRUIR LA AYUDA DE UN CAMPO
     Recibe título, explicación y ejemplo opcional. Crea el botón ? y su popup
     con textContent para mostrar texto sin interpretar HTML. Registra apertura,
     cierre y devolución del foco. La ventana se puede cerrar también con Escape.
  ========================================================= */
    constructor({ title, description, example = "" }) {
        this.button = document.createElement("button");
        this.button.type = "button";
        this.button.className = "input-help__button";
        this.button.textContent = "?";
        this.button.setAttribute("aria-label", `Ayuda: ${title}`);
        this.button.setAttribute("aria-haspopup", "dialog");
        this.dialog = document.createElement("dialog");
        this.dialog.className = "input-help__popup";
        this.dialog.setAttribute("aria-label", title);
        const heading = document.createElement("h3");
        heading.textContent = title;
        const explanation = document.createElement("p");
        explanation.textContent = description;
        const exampleText = document.createElement("p");
        exampleText.className = "input-help__example";
        exampleText.textContent = example;
        exampleText.hidden = !example;
        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "button-secondary";
        closeButton.textContent = "Entendido";
        this.dialog.append(heading, explanation, exampleText, closeButton);
        this.button.addEventListener("click", (event) => {
            event.preventDefault();
            this.dialog.showModal();
        });
        closeButton.addEventListener("click", () => {
            return this.dialog.close();
        });
        this.dialog.addEventListener("close", () => {
            return this.button.focus();
        });
        this.dialog.addEventListener("click", (event) => {
            if (event.target === this.dialog) {
                this.dialog.close();
            }
        });
    }
    /* =========================================================
     COLOCAR LA AYUDA JUNTO AL CONTROL
     Recibe el input o select ya renderizado. Lo agrupa con el botón y la ventana
     sin reemplazar el control; conserva su valor, nombre y manejadores existentes.
  ========================================================= */
    render(input) {
        const control = document.createElement("span");
        control.className = "input-help__control";
        input.insertAdjacentElement("beforebegin", control);
        control.append(input, this.button, this.dialog);
    }
}
export default InputHelp;
