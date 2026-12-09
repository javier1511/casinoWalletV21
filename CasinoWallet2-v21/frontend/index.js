import { apiFetch as fetch, rememberSession } from "./ApiFetch.js";
import Title from "./Title.js";
import TextContent from "./Text.js";
import Inputs from "./Inputs.js";
import Modal from "./AlertModal.js";
import { API_URL } from "./config.js";
import { homeForRole } from "./RoleHome.js";
const loginLogo = document.createElement("img");
loginLogo.className = "login__logo";
loginLogo.src = new URL("../backend/src/assets/diamante.png", import.meta.url).href;
loginLogo.alt = "Diamante Casino";
loginLogo.width = 88;
loginLogo.height = 84;
document.querySelector(".login__text-container").prepend(loginLogo);
const titleContainer = document.querySelector(".login__menu-title-container");
const loginTitle = new Title({
    text: "Diamante casino caja",
    className: "login__menu-title",
});
loginTitle.render(titleContainer);
const loginSubtitleContainer = document.querySelector(
    ".login__menu-subtitle-container",
);
const loginSubtitle = new Title({
    text: "Bienvenido de nuevo",
    className: "login__menu-subtitle",
});
loginSubtitle.render(loginSubtitleContainer);
const loginMenuTextContainer = document.querySelector(
    ".login__menu-text-container",
);
const loginMenuText = new TextContent({
    parraf: "Inicia sesión para continuar",
    className: "login__menu-text",
});
loginMenuText.render(loginMenuTextContainer);
const loginForm = document.querySelector(".login__form-input-container");
const loginUser = new Inputs({
    type: "text",
    placeholder: "Usuario",
    id: "usuario",
    labelTextContent: "Usuario",
});
loginUser.render(loginForm);
const loginPasswordClass = new Inputs({
    type: "password",
    placeholder: "Contraseña",
    id: "password",
    labelTextContent: "Contraseña",
});
loginPasswordClass.render(loginForm);
document.querySelector("#password").autocomplete = "current-password";
document.querySelector("#usuario").autocomplete = "username";
const loginTextContainer = document.querySelector(
    ".login__text-title-container",
);
const loginFormText = new Title({
    text: "Iniciar sesión",
    className: "login__text-title",
});
loginFormText.render(loginTextContainer);
const loginFormSubtitleContainer = document.querySelector(
    ".login__text-subtitle-container",
);
const loginFormSubtitle = new TextContent({
    parraf: "Ingresa tus credenciales para acceder",
    className: "login__text-subtitle",
});
loginFormSubtitle.render(loginFormSubtitleContainer);
const username = document.querySelector("#usuario");
const password = document.querySelector("#password");
const validateLoginForm = () => {
    const errors = [];
    if (username.value === "") {
        errors.push("El usuario no puede ir vacio");
    }
    if (password.value === "") {
        errors.push("La contraseña no puede ir vacia");
    }
    return errors;
};
const loginButton = document.querySelector(".login__form-button");
const loginAlertModal = new Modal();
loginButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = validateLoginForm();
    if (errors.length > 0) {
        loginAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(`${API_URL}/auth/signin`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                username: username.value,
                password: password.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            loginAlertModal.open(data.message);
            return;
        }
        loginAlertModal.open("Inicio de sesion exitoso");
        rememberSession(data);
        localStorage.setItem("role", data.user.role);
        localStorage.setItem("userId", data.user.id);
        localStorage.setItem("username", data.user.username);
        window.location.href = homeForRole(data.user.role, data.permissions);
    } catch (error) {
        console.error(error);
        loginAlertModal.open(error.message);
    }
});
