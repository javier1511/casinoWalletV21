class ChangesModal {
    constructor({
        idInput,
        IdButton,
        inputPlaceholder,
        inputContainerClassName,
        inputClassName,
        inputType,
    }) {
        this.modal = document.createElement("div");
        this.modal.className = "changesModal";
        this.content = document.createElement("div");
        this.content.className = "changesModal__content";
        this.title = document.createElement("h3");
        this.title.className = "changesModal__title";
        this.title.textContent = "INFORMACIÓN";
        this.text = document.createElement("p");
        this.text.className = "changesModal__text";

        // INPUT

        this.input = document.createElement("input");
        this.input.id = idInput;
        this.input.placeholder = inputPlaceholder;
        this.input.type = inputType;
        this.input.className = inputClassName;
        this.inputContainer = document.createElement("div");
        this.inputContainer.className = inputContainerClassName;
        this.inputContainer.appendChild(this.input);

        // CONTENEDOR BOTONES

        this.buttonContainer = document.createElement("div");
        this.buttonContainer.className = "changesModal__button-container";

        // BOTÓN ACEPTAR

        this.button = document.createElement("button");
        this.button.type = "button";
        this.button.id = IdButton;
        this.button.className = "changesModal__button";
        this.button.textContent = "Aceptar";

        // BOTÓN CERRAR

        this.closeButton = document.createElement("button");
        this.closeButton.type = "button";
        this.closeButton.className =
            "changesModal__button changesModal__button--close";
        this.closeButton.textContent = "Cerrar";
        this.closeButton.addEventListener("click", () => {
            this.close();
        });

        // RENDER

        this.buttonContainer.appendChild(this.button);
        this.buttonContainer.appendChild(this.closeButton);
        this.content.appendChild(this.title);
        this.content.appendChild(this.text);
        this.content.appendChild(this.inputContainer);
        this.content.appendChild(this.buttonContainer);
        this.modal.appendChild(this.content);
        document.body.appendChild(this.modal);
    }
    open(message) {
        this.text.textContent = message;
        this.modal.classList.add("changesModal--active");
    }
    close() {
        this.modal.classList.remove("changesModal--active");
    }
}
export default ChangesModal;
