import { authorizeAdministrator } from "./AdminAuthorization.js";
class RecoveryConfirm {
    constructor() {
        this.dialog = document.createElement("dialog");
        this.dialog.className = "recovery-confirm";
        this.dialog.innerHTML = `<form><h2></h2><p class="recovery-confirm__summary"></p><label>Motivo<select name="reason"><option value="Interrupción de comunicación o energía durante la sesión">Caída de comunicación o energía</option><option value="Cierre solicitado por el cliente desde la sala">Solicitud del cliente</option><option value="Mantenimiento autorizado de la máquina">Mantenimiento</option><option value="Cierre de sesiones autorizado por supervisor">Cierre de sala / turno</option></select></label><p>Se conserva la fecha operativa y cada cartera. Una operación incierta no se convierte en una devolución.</p><div class="recovery-actions"><button type="button" data-cancel>Cancelar</button><button type="submit">Continuar</button></div></form>`;
        document.body.append(this.dialog);
    }
    open(count, mode = "recover") {
        const form = this.dialog.querySelector("form");
        form.reset();
        this.dialog.querySelector("h2").textContent =
            mode === "reconcile"
                ? "Conciliar carga original"
                : "Recuperar y cerrar";
        this.dialog.querySelector(".recovery-confirm__summary").textContent =
            mode === "reconcile"
                ? "Consulta evidencia y contabiliza únicamente la carga confirmada. No solicita un retiro ni cierra la sesión."
                : `Se solicitará el retiro y cierre de ${count} sesión(es). Los casos sin evidencia quedan en revisión.`;
        return new Promise((resolve) => {
            const controller = new AbortController();
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                controller.abort();
                if (this.dialog.open) this.dialog.close();
                resolve(value);
            };
            this.dialog
                .querySelector("[data-cancel]")
                .addEventListener("click", () => finish(null), {
                    signal: controller.signal,
                });
            this.dialog.addEventListener(
                "cancel",
                (event) => {
                    event.preventDefault();
                    finish(null);
                },
                { signal: controller.signal },
            );
            form.addEventListener(
                "submit",
                async (event) => {
                    event.preventDefault();
                    const reason = form.elements.reason.value;
                    controller.abort();
                    if (this.dialog.open) this.dialog.close();
                    try {
                        const authorized = await authorizeAdministrator();
                        if (!settled) {
                            settled = true;
                            resolve(
                                authorized
                                    ? {
                                          reason,
                                          adminPassword: "",
                                      }
                                    : null,
                            );
                        }
                    } catch {
                        if (!settled) {
                            settled = true;
                            resolve(null);
                        }
                    }
                },
                { signal: controller.signal },
            );
            this.dialog.showModal();
        });
    }
}
export default RecoveryConfirm;
