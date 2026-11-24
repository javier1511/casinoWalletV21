import "./PageSession.js";
import { apiFetch as fetch, sessionUser, rememberSession } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
renderMenu(document.querySelector(".menu-container"));
const user = sessionUser();
document.querySelector("#account-user").textContent =
    `${user.username} · ${user.role}`;
const form = document.querySelector("#password-form");
const status = document.querySelector("#account-message");
form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.elements.newPassword.value !== form.elements.confirmation.value) {
        status.textContent = "Las contraseñas nuevas no coinciden";
        return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    try {
        const response = await fetch(`${API_URL}/auth/password`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                currentPassword: form.elements.currentPassword.value,
                newPassword: form.elements.newPassword.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message);
        }
        rememberSession(data);
        form.reset();
        status.textContent = data.message;
    } catch (error) {
        status.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});
