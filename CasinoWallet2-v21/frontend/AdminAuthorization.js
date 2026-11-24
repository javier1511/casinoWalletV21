import { apiFetch as fetch, loadSession } from "./ApiFetch.js";
import { API_URL } from "./config.js";
export async function authorizeAdministrator() {
    const session = await loadSession();
    if (session.reauthenticatedUntil > Date.now()) {
        return true;
    }
    return new Promise((resolve) => {
        const dialog = document.createElement("dialog");
        dialog.className = "quick-authorization";
        dialog.innerHTML = `<form><h2>Confirmar autorización</h2><p>La autorización será válida durante cinco minutos. No es un PIN del cliente.</p><label>Tu contraseña<input type="password" autocomplete="current-password" required></label><p role="alert"></p><div class="quick-authorization__actions"><button type="button" data-cancel>Cancelar</button><button type="submit">Autorizar</button></div></form>`;
        const form = dialog.querySelector("form");
        const input = dialog.querySelector("input");
        const status = dialog.querySelector("[role=alert]");
        let settled = false;
        function finish(value) {
            if (settled) {
                return;
            }
            settled = true;
            input.value = "";
            dialog.close();
            dialog.remove();
            resolve(value);
        }
        dialog.querySelector("[data-cancel]").addEventListener("click", () => {
            return finish(false);
        });
        dialog.oncancel = (event) => {
            event.preventDefault();
            finish(false);
        };
        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const button = form.querySelector("[type=submit]");
            button.disabled = true;
            try {
                const response = await fetch(`${API_URL}/auth/reauthenticate`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        adminPassword: input.value,
                    }),
                });
                const data = await response.json();
                if (!response.ok) {
                    throw new Error(data.message);
                }
                finish(true);
            } catch (error) {
                status.textContent = error.message;
                input.value = "";
                button.disabled = false;
                input.focus();
            }
        });
        document.body.append(dialog);
        dialog.showModal();
        input.focus();
    });
}
