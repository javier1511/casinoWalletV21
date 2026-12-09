import { API_URL } from "./config.js";

// No afecta la sesión, ni sustituye la comprobación transaccional del backend.
// El aviso se consulta sólo en las entradas operativas y de configuración.
const targets = {
    "cashiersSessions.html": ".cajeros",
    "ventas.html": ".ventas",
    "dias.html": ".dias",
    "configuracionBalance.html": ".page-content",
    "cuenta.html": ".page-content",
    "auditoriaAdmin.html": ".page-content",
};
const configPages = new Set(["configuracionBalance.html"]);
const makeNode = (tag, text) => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
};

export function mountOperationReadiness(role, page) {
    if (!["admin", "superadmin", "user", "moderator"].includes(role) || !targets[page]) return;
    const parent = document.querySelector(targets[page]);
    if (!parent || parent.querySelector(".operation-readiness")) return;
    const banner = document.createElement("section");
    banner.className = "operation-readiness";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.hidden = true;
    parent.prepend(banner);
    let sequence = 0;
    const refresh = async () => {
        const request = ++sequence;
        try {
            // La disponibilidad de operación pertenece a A. No se deriva de
            // una instantánea B y no incluye detalles de impuestos ni ventas.
            const response = await globalThis.fetch(`${API_URL}/fiscal/operation-readiness`, {
                credentials: "same-origin", cache: "no-store", redirect: "error",
            });
            if (!response.ok) throw new Error("No disponible");
            const result = await response.json();
            if (result.ok !== true || typeof result.data?.ready !== "boolean") throw new Error("Respuesta no válida");
            if (request !== sequence) return;
            const data = result.data;
            const ready = Boolean(data.ready);
            banner.hidden = ready && !configPages.has(page);
            banner.dataset.state = ready ? "ready" : "pending";
            banner.replaceChildren(makeNode("strong", ready
                ? "Wagering de Balance configurado"
                : "Configura Wagering de Balance"));
            const detail = makeNode("p", ready
                ? "La política de wagering está guardada."
                : "Las nuevas operaciones requieren una política de Wagering de Balance guardada. Las consultas, cierres, conciliación y recuperaciones siguen disponibles.");
            banner.appendChild(detail);
            if (!ready || !data.wageringConfigured) {
                const action = makeNode("p", "Guarda explícitamente la política de wagering (activa o desactivada).");
                if (role === "superadmin" && !configPages.has(page)) {
                    const link = makeNode("a", "Configurar wagering");
                    link.href = "./configuracionBalance.html";
                    action.append(" · ", link);
                } else if (role !== "superadmin") {
                    action.append(" Solicita a Superadministración que guarde la política.");
                }
                banner.appendChild(action);
            }
        } catch {
            if (request !== sequence) return;
            banner.hidden = false;
            banner.dataset.state = "unknown";
            banner.replaceChildren(makeNode("strong", "No se pudo comprobar la configuración operativa"),
                makeNode("p", "La comprobación de nuevas operaciones sigue a cargo del servidor."));
        }
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("operation-configuration-changed", refresh);
}
