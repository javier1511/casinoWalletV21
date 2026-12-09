class ConfirmationDialog {
    constructor(message) {
        this.dialog = document.createElement("dialog");
        this.dialog.className = "operation-confirm";
        this.dialog.setAttribute("aria-label", "Confirmar operación");
        const icon = document.createElement("div");
        icon.className = "operation-confirm__icon";
        icon.textContent = "?";
        icon.setAttribute("aria-hidden", "true");
        const title = document.createElement("h2");
        title.textContent = "Confirmar operación";
        const description = document.createElement("p");
        description.textContent = message;
        const actions = document.createElement("div");
        actions.className = "operation-confirm__actions";
        this.cancel = document.createElement("button");
        this.cancel.type = "button";
        this.cancel.className = "operation-confirm__cancel";
        this.cancel.textContent = "Cancelar";
        this.accept = document.createElement("button");
        this.accept.type = "button";
        this.accept.textContent = "Confirmar";
        actions.append(this.cancel, this.accept);
        this.dialog.append(icon, title, description, actions);
    }

    render(parent) {
        parent.appendChild(this.dialog);
    }

    open() {
        return new Promise((resolve) => {
            const finish = (accepted) => {
                this.dialog.close();
                this.dialog.remove();
                resolve(accepted);
            };
            this.cancel.addEventListener("click", () => finish(false), { once: true });
            this.accept.addEventListener("click", () => finish(true), { once: true });
            this.dialog.addEventListener("cancel", (event) => {
                event.preventDefault();
                finish(false);
            }, { once: true });
            this.dialog.showModal();
            this.cancel.focus();
        });
    }
}

export function confirmOperation(message) {
    if (document.querySelector(".operation-confirm[open]")) {
        return Promise.resolve(false);
    }
    const dialog = new ConfirmationDialog(message);
    if (typeof dialog.dialog.showModal !== "function") {
        return Promise.resolve(window.confirm(message));
    }
    dialog.render(document.body);
    return dialog.open();
}

export default ConfirmationDialog;
