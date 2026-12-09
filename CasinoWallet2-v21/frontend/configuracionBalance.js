import "./PageSession.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
renderMenu(document.querySelector(".menu-container"));
const form = document.querySelector("#balance-wagering");
const message = document.querySelector("#balance-message");
const button = form.querySelector("button");
const url = `${API_URL}/settings/balance-wagering`;
async function request(options) {
    const response = await apiFetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message);
    form.elements.enabled.checked = data.enabled;
    form.elements.multiplier.value = data.multiplier;
}
try {
    await request();
    button.disabled = false;
} catch (error) {
    message.dataset.state = "error";
    message.textContent = error.message;
}
form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
        await request({
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                enabled: form.elements.enabled.checked,
                multiplier: Number(form.elements.multiplier.value)
            })
        });
        message.dataset.state = "success";
        message.textContent = "Configuración guardada.";
        document.dispatchEvent(new Event("operation-configuration-changed"));
    } catch (error) {
        message.dataset.state = "error";
        message.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});
