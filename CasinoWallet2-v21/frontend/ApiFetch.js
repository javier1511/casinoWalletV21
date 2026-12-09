import { API_URL } from "./config.js";
import { reportRequestUrl } from "./ReportSource.js";
let csrfToken = null;
let sessionRequest = null;
let currentUser = null;
let currentPermissions = [];
export function rememberSession(data) {
    csrfToken = data.csrfToken || null;
    currentUser = data.user || null;
    if (Array.isArray(data.permissions)) {
        currentPermissions = data.permissions;
        localStorage.setItem("permissions", JSON.stringify(currentPermissions));
    } else if (!currentUser) {
        currentPermissions = [];
        localStorage.removeItem("permissions");
    }
    localStorage.removeItem("token");
    for (const [key, value] of Object.entries({
        role: currentUser?.role,
        userId: currentUser?.id,
        username: currentUser?.username,
    })) {
        if (value == null) {
            localStorage.removeItem(key);
        } else {
            localStorage.setItem(key, String(value));
        }
    }
    return data;
}
export function sessionUser() {
    return currentUser;
}
export function sessionPermissions() {
    if (currentPermissions.length) {
        return currentPermissions;
    }
    try {
        const stored = JSON.parse(localStorage.getItem("permissions") || "[]");
        return Array.isArray(stored) ? stored : [];
    } catch {
        return [];
    }
}
export function hasPermission(...keys) {
    const role = currentUser?.role || localStorage.getItem("role") || "";
    if (role === "admin") {
        return true;
    }
    if (role === "auditor" || role === "superadmin") {
        return false;
    }
    const granted = sessionPermissions();
    return keys.some((key) => granted.includes(key));
}
export async function loadSession() {
    if (!sessionRequest) {
        sessionRequest = globalThis
            .fetch(`${API_URL}/auth/session`, {
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
            })
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok) {
                    rememberSession({});
                    throw new Error("SESSION_EXPIRED");
                }
                return rememberSession(data);
            })
            .finally(() => {
                sessionRequest = null;
            });
    }
    return sessionRequest;
}
export async function apiFetch(url, options = {}) {
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin) {
        throw new Error("API_ORIGIN_NOT_ALLOWED");
    }
    const headers = new Headers(options.headers || {});
    // Las páginas antiguas pueden enviar un token obsoleto; no se utiliza.
    headers.delete("x-access-token");
    headers.delete("authorization");
    const method = (options.method || "GET").toUpperCase();
    const requestUrl = reportRequestUrl(target, method);
    const mutates = !["GET", "HEAD", "OPTIONS"].includes(method);
    const isLogin = target.pathname.endsWith("/auth/signin");
    if (mutates && !isLogin) {
        if (!csrfToken) {
            await loadSession();
        }
        headers.set("X-CSRF-Token", csrfToken);
    }
    const response = await globalThis.fetch(requestUrl, {
        ...options,
        method,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
    });
    // No reintenta automáticamente operaciones financieras tras un 401 o un fallo de red.
    if (response.status === 401 && !isLogin) {
        rememberSession({});
        if (
            !location.pathname.endsWith("index.html") &&
            location.pathname !== "/"
        ) {
            location.assign("./index.html");
        }
    }
    return response;
}
