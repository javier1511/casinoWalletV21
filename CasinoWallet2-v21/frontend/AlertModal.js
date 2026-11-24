class Modal {
    constructor() {
        this.modal = document.createElement("div");
        this.modal.className = "modal";
        this.content = document.createElement("div");
        this.content.className = "modal__content";
        this.title = document.createElement("h3");
        this.title.className = "modal__title";
        this.title.textContent = "INFORMACIÓN";
        this.text = document.createElement("p");
        this.text.className = "modal__text";
        this.buttonContainer = document.createElement("div");
        this.buttonContainer.className = "modal__button-container";
        this.button = document.createElement("button");
        this.button.type = "button";
        this.button.className = "modal__button";
        this.button.textContent = "Aceptar";
        this.button.addEventListener("click", () => {
            return this.close();
        });
        this.buttonContainer.appendChild(this.button);
        this.content.appendChild(this.title);
        this.content.appendChild(this.text);
        this.content.appendChild(this.buttonContainer);
        this.modal.appendChild(this.content);
        document.body.appendChild(this.modal);
    }
    open(message) {
        this.text.textContent = message;
        this.modal.classList.add("modal--active");
    }
    close() {
        this.modal.classList.remove("modal--active");
    }
}
export default Modal;
