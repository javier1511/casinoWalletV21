/* Actualiza consultas sin solaparlas. Se pausa al editar, ocultar la página
   o abrir un popup. Los errores se comunican y nunca quedan como promesas sin manejar. */
class AutoRefresh {
    constructor(callback, checkbox, milliseconds = 30000) {
        this.callback = callback;
        this.checkbox = checkbox;
        this.milliseconds = milliseconds;
        this.busy = false;
        this.timer = null;
        window.addEventListener(
            "pagehide",
            () => {
                return this.stop();
            },
            {
                once: true,
            },
        );
    }
    start() {
        if (this.timer) {
            return;
        }
        this.timer = setInterval(() => {
            return this.refresh();
        }, this.milliseconds);
    }
    async refresh() {
        if (!this.checkbox?.checked || document.hidden || this.busy) {
            return;
        }
        if (
            document.activeElement?.matches("input,select,textarea") ||
            document.querySelector("dialog[open]")
        ) {
            return;
        }
        this.busy = true;
        try {
            await this.callback();
        } catch (error) {
            const status = document.querySelector("#page-status");
            if (status) {
                status.textContent =
                    error.message || "No se pudo actualizar el reporte.";
                status.classList.add("is-error");
            }
        } finally {
            this.busy = false;
        }
    }
    stop() {
        clearInterval(this.timer);
        this.timer = null;
    }
}
export default AutoRefresh;
