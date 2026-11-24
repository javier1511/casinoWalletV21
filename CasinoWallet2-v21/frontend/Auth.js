import { apiFetch, rememberSession, sessionUser } from "./ApiFetch.js";
import { API_URL } from "./config.js";
class Auth {
    protectPage() {
        if (!sessionUser()) {
            location.replace("./index.html");
        }
    }
    async logout() {
        try {
            await apiFetch(`${API_URL}/auth/signout`, {
                method: "POST",
            });
        } finally {
            rememberSession({});
            // Se conserva pendingSale para recuperar la operación incierta al volver a entrar.
            location.replace("./index.html");
        }
    }
}
export default Auth;
