import { apiFetch, sessionUser } from "./ApiFetch.js";
import { hasRole } from "./RoleHome.js";
import { API_URL } from "./config.js";

// Un indicador discreto en el menú, no un modal por cada heartbeat.
let stopPrevious = null;
export function attachRecoveryAlert(container, role) {
    if (stopPrevious) {
        stopPrevious();
    }
    if (!hasRole(role, ["admin", "moderator"])) {
        return;
    }
    const link = container.querySelector('a[href="./operacionesSas.html"]');
    if (!link) {
        return;
    }
    const original = link.textContent;
    const groupTitle = link
        .closest(".menu__group")
        ?.querySelector(".menu__title");
    const originalTitle = groupTitle?.textContent;
    let pending = false;
    let stopped = false;
    const poll = async () => {
        if (pending || stopped || document.hidden || !sessionUser()) {
            return;
        }
        pending = true;
        try {
            const response = await apiFetch(`${API_URL}/recovery/alerts`, {
                cache: "no-store",
            });
            if (!response.ok) {
                return;
            }
            const result = await response.json();
            if (!stopped && result.ok) {
                const count = result.data.count;
                link.textContent = count
                    ? `${original} (${count}${result.data.truncated ? "+" : ""})`
                    : original;
                if (groupTitle) {
                    groupTitle.textContent = count
                        ? `${originalTitle} · ${count} alertas`
                        : originalTitle;
                }
                link.title = count
                    ? "Hay sesiones que necesitan atención"
                    : "Sin alertas de sesiones";
            }
        } catch {
            // No borrar el último aviso por una desconexión de la API.
            link.title = "No se pudo actualizar el estado de las alertas";
        } finally {
            pending = false;
        }
    };
    const timer = setInterval(poll, 15000);
    stopPrevious = () => {
        stopped = true;
        clearInterval(timer);
    };
    window.addEventListener("pagehide", stopPrevious, {
        once: true,
    });
    void poll();
}
