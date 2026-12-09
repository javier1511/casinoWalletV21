import "./PageSession.js";
import { apiFetch as fetch, sessionUser, rememberSession } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
import { userCreationRoles } from "./RoleHome.js";

renderMenu(document.querySelector(".menu-container"));

const ROLE_LABELS = {
    admin: "Administrador",
    user: "Cajero",
    moderator: "Supervisor",
    marketing: "Marketing",
    systems: "Sistemas",
    auditor: "Auditor",
    superadmin: "Superadministrador",
};

const user = sessionUser();
const roleLabel =
    user.role === "user" && user.cashier_type === "vendedor"
        ? "Vendedor"
        : ROLE_LABELS[user.role] || user.role;

document.querySelector("#account-user").textContent =
    `${user.username} · ${roleLabel} (${user.role})`;

const adminShortcut = document.querySelector("#account-admin-shortcut");
if (adminShortcut && userCreationRoles.includes(user.role)) {
    adminShortcut.hidden = false;
}

const form = document.querySelector("#password-form");
const status = document.querySelector("#account-message");

const setStatus = (message, state = "") => {
    status.textContent = message;
    if (state) {
        status.dataset.state = state;
    } else {
        delete status.dataset.state;
    }
};

for (const toggleBtn of form.querySelectorAll("[data-toggle-password]")) {
    toggleBtn.addEventListener("click", () => {
        const fieldName = toggleBtn.getAttribute("data-toggle-password");
        const inputEl = form.elements[fieldName];
        if (!inputEl) return;
        const showing = inputEl.type === "text";
        inputEl.type = showing ? "password" : "text";
        toggleBtn.textContent = showing ? "Mostrar" : "Ocultar";
    });
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentPassword = form.elements.currentPassword.value;
    const newPassword = form.elements.newPassword.value;
    const confirmation = form.elements.confirmation.value;

    if (!currentPassword) {
        setStatus("Ingresa tu contraseña actual.", "error");
        return;
    }
    if (
        newPassword.length < 12 ||
        new TextEncoder().encode(newPassword).length > 72
    ) {
        setStatus(
            "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes.",
            "error",
        );
        return;
    }
    if (newPassword !== confirmation) {
        setStatus("Las contraseñas nuevas no coinciden.", "error");
        return;
    }
    if (newPassword === currentPassword) {
        setStatus(
            "La nueva contraseña debe ser distinta a la contraseña actual.",
            "error",
        );
        return;
    }

    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    form.setAttribute("aria-busy", "true");
    setStatus("");
    try {
        const response = await fetch(`${API_URL}/auth/password`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                currentPassword,
                newPassword,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message);
        }
        rememberSession(data);
        form.reset();
        for (const toggleBtn of form.querySelectorAll("[data-toggle-password]")) {
            const fieldName = toggleBtn.getAttribute("data-toggle-password");
            if (form.elements[fieldName]) {
                form.elements[fieldName].type = "password";
            }
            toggleBtn.textContent = "Mostrar";
        }
        setStatus(data.message, "success");
    } catch (error) {
        setStatus(error.message || "No se pudo actualizar la contraseña.", "error");
    } finally {
        button.disabled = false;
        form.removeAttribute("aria-busy");
    }
});
