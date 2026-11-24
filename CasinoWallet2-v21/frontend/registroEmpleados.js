import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import Inputs from "./Inputs.js";
import Select from "./SelectInputs.js";
import Modal from "./AlertModal.js";
import renderMenu from "./menuItems.js";
import { API_URL } from "./config.js";

renderMenu(document.querySelector(".menu-container"));

const form = document.querySelector(".usuarios__formulario");
const fields = document.querySelector(".usuarios__campos");
const submitButton = document.querySelector(".usuarios__guardar");
const alertModal = new Modal();

const usernameField = new Inputs({
    type: "text",
    id: "usuario",
    labelTextContent: "Usuario",
});
const passwordField = new Inputs({
    type: "password",
    id: "password",
    labelTextContent: "Contraseña",
});
const roleField = new Select({
    id: "role",
    labelTextContent: "Rol",
    options: [
        { value: "", text: "Selecciona un rol" },
        { value: "cashier", text: "Cajero" },
        { value: "seller", text: "Vendedor" },
        { value: "moderator", text: "Supervisor" },
        { value: "admin", text: "Administrador" },
        { value: "marketing", text: "Marketing" },
        { value: "systems", text: "Sistemas" },
        { value: "auditor", text: "Auditor" },
        { value: "superadmin", text: "Superadministrador" },
    ],
});
usernameField.render(fields);
passwordField.render(fields);
roleField.render(fields);

const username = usernameField.input;
const password = passwordField.input;
const role = roleField.select;
username.required = true;
password.required = true;
password.autocomplete = "new-password";
password.setAttribute("aria-describedby", "usuarios-ayuda");
role.required = true;
role.options[0].disabled = true;

const validateUser = () => {
    if (!username.value.trim()) return "Escribe el usuario.";
    if (password.value.length < 12 || new TextEncoder().encode(password.value).length > 72) {
        return "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes.";
    }
    if (!role.value) return "Selecciona un rol.";
    return null;
};

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    const validationError = validateUser();
    if (validationError) {
        alertModal.open(validationError);
        return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Creando usuario…";
    form.setAttribute("aria-busy", "true");
    try {
        const response = await fetch(`${API_URL}/auth/signup`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: username.value.trim(),
                password: password.value,
                role: role.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message);
        form.reset();
        alertModal.open("Usuario creado. Ya puede iniciar sesión con su contraseña.");
    } catch (error) {
        alertModal.open(error.message || "No se pudo crear el usuario.");
    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Crear usuario";
        form.removeAttribute("aria-busy");
    }
});
