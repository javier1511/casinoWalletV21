import "./PageSession.js";
import { apiFetch, rememberSession, sessionUser } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import { confirmOperation } from "./ConfirmationDialog.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import { loyaltyTable, node, statusPill } from "./LoyaltyUi.js";

const ROLE_OPTIONS = [
    { value: "cashier", label: "Cajero" },
    { value: "seller", label: "Vendedor" },
    { value: "moderator", label: "Supervisor" },
    { value: "admin", label: "Administrador" },
    { value: "marketing", label: "Marketing" },
    { value: "systems", label: "Sistemas" },
    { value: "auditor", label: "Auditor" },
    { value: "superadmin", label: "Superadministrador" },
];

const dateTime = new DateTimeFormatter();
const currentUser = sessionUser();

const summaryEl = document.querySelector("#users-summary");
const filterForm = document.querySelector("#users-filter-form");
const searchInput = document.querySelector("#users-search");
const roleFilter = document.querySelector("#users-role-filter");
const statusFilter = document.querySelector("#users-status-filter");
const refreshBtn = document.querySelector("#users-refresh-btn");
const createBtn = document.querySelector("#users-create-btn");
const statusEl = document.querySelector("#users-status");
const tableTitleEl = document.querySelector("#users-table-title");
const tableContainer = document.querySelector("#users-table-container");

const setStatus = (message, state = "info") => {
    statusEl.textContent = message;
    if (state) {
        statusEl.dataset.state = state;
    } else {
        delete statusEl.dataset.state;
    }
};

const utf8Bytes = (value) => new TextEncoder().encode(String(value || "")).length;

const validatePasswordPair = (password, confirmation) => {
    if (!password || password.length < 12 || utf8Bytes(password) > 72) {
        return "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes.";
    }
    if (password !== confirmation) {
        return "Las contraseñas no coinciden.";
    }
    return "";
};

const generateStrongPassword = () => {
    const sets = [
        "ABCDEFGHJKLMNPQRSTUVWXYZ",
        "abcdefghijkmnopqrstuvwxyz",
        "23456789",
        "!@#$%&*-_=+",
    ];
    const all = sets.join("");
    const randomIndex = (max) => {
        const buf = new Uint32Array(1);
        crypto.getRandomValues(buf);
        return buf[0] % max;
    };
    const chars = sets.map((set) => set[randomIndex(set.length)]);
    while (chars.length < 16) {
        chars.push(all[randomIndex(all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = randomIndex(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
};

async function usersApi(path, method = "GET", body = null) {
    const response = await apiFetch(`${API_URL}${path}`, {
        method,
        ...(body === null
            ? {}
            : {
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
              }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.ok === false) {
        throw new Error(payload.message || `Error HTTP ${response.status}`);
    }
    return payload;
}

const buildPasswordControl = ({ id, name, label, autocomplete = "new-password" }) => {
    const wrapper = node("div", null, { class: "usuarios-admin__field" });
    const labelEl = node("label", label, { for: id, class: "usuarios-admin__label" });
    const row = node("div", null, { class: "usuarios-admin__password-row" });
    const inputEl = node("input", null, {
        id,
        name,
        type: "password",
        autocomplete,
        minlength: "12",
        required: "required",
    });
    const toggleBtn = node("button", "Mostrar", {
        type: "button",
        class: "usuarios-admin__toggle-btn",
    });
    toggleBtn.addEventListener("click", () => {
        const visible = inputEl.type === "text";
        inputEl.type = visible ? "password" : "text";
        toggleBtn.textContent = visible ? "Mostrar" : "Ocultar";
    });
    row.append(inputEl, toggleBtn);
    wrapper.append(labelEl, row);
    return { wrapper, inputEl };
};

const openUserDialog = ({ title, subtitle = "", buildBody }) => {
    const dialog = document.createElement("dialog");
    dialog.className = "report-details-modal usuarios-admin__dialog";
    const header = node("div", null, { class: "report-details-modal__header" });
    const headingWrap = node("div");
    headingWrap.append(node("h3", title));
    if (subtitle) {
        headingWrap.append(node("p", subtitle, { class: "usuarios-admin__dialog-subtitle" }));
    }
    const closeBtn = node("button", "Cerrar", { type: "button" });
    header.append(headingWrap, closeBtn);
    const content = node("div", null, { class: "report-details-modal__content" });
    dialog.append(header, content);

    const close = () => {
        if (dialog.open) dialog.close();
        dialog.remove();
    };
    closeBtn.addEventListener("click", close);
    dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        close();
    });

    buildBody({ content, close, dialog });
    document.body.append(dialog);
    dialog.showModal();
};

const buildRoleSelect = (id, selectedValue = "cashier") => {
    const wrapper = node("div", null, { class: "usuarios-admin__field" });
    wrapper.append(node("label", "Rol", { for: id, class: "usuarios-admin__label" }));
    const selectEl = node("select", null, { id, name: "role", required: "required" });
    for (const option of ROLE_OPTIONS) {
        const opt = new Option(option.label, option.value);
        if (option.value === selectedValue) opt.selected = true;
        selectEl.append(opt);
    }
    wrapper.append(selectEl);
    return { wrapper, selectEl };
};

function openCreateUserModal() {
    openUserDialog({
        title: "Nuevo usuario",
        subtitle: "Crea una cuenta de acceso para personal del casino.",
        buildBody: ({ content, close }) => {
            const form = node("form", null, {
                class: "usuarios-admin__modal-form",
                autocomplete: "off",
            });
            const userWrap = node("div", null, { class: "usuarios-admin__field" });
            userWrap.append(
                node("label", "Nombre de usuario", {
                    for: "create-username",
                    class: "usuarios-admin__label",
                }),
            );
            const usernameInput = node("input", null, {
                id: "create-username",
                name: "username",
                type: "text",
                required: "required",
                minlength: "2",
                maxlength: "64",
                placeholder: "Ej. caja_turno1",
            });
            userWrap.append(usernameInput);

            const roleControl = buildRoleSelect("create-role", "cashier");
            const passControl = buildPasswordControl({
                id: "create-password",
                name: "password",
                label: "Contraseña inicial",
            });
            const confirmControl = buildPasswordControl({
                id: "create-password-confirm",
                name: "confirmPassword",
                label: "Confirmar contraseña",
            });

            const helperRow = node("div", null, { class: "usuarios-admin__helper-row" });
            const hint = node(
                "p",
                "Mínimo 12 caracteres y máximo 72 bytes.",
                { class: "usuarios-admin__hint" },
            );
            const genBtn = node("button", "Generar segura", {
                type: "button",
                class: "usuarios-admin__toggle-btn",
            });
            genBtn.addEventListener("click", () => {
                const generated = generateStrongPassword();
                passControl.inputEl.value = generated;
                confirmControl.inputEl.value = generated;
                passControl.inputEl.type = "text";
                confirmControl.inputEl.type = "text";
            });
            helperRow.append(hint, genBtn);

            const errorEl = node("p", "", {
                class: "usuarios-admin__modal-error",
                role: "alert",
            });

            const actions = node("div", null, { class: "usuarios-admin__modal-actions" });
            const cancelBtn = node("button", "Cancelar", {
                type: "button",
                class: "usuarios-admin__ghost-btn",
            });
            cancelBtn.addEventListener("click", close);
            const saveBtn = node("button", "Crear usuario", { type: "submit" });
            actions.append(cancelBtn, saveBtn);

            form.append(
                userWrap,
                roleControl.wrapper,
                passControl.wrapper,
                confirmControl.wrapper,
                helperRow,
                errorEl,
                actions,
            );

            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (saveBtn.disabled) return;
                errorEl.textContent = "";
                const cleanUsername = usernameInput.value.trim();
                if (cleanUsername.length < 2) {
                    errorEl.textContent = "Escribe un nombre de usuario de al menos 2 caracteres.";
                    return;
                }
                const passError = validatePasswordPair(
                    passControl.inputEl.value,
                    confirmControl.inputEl.value,
                );
                if (passError) {
                    errorEl.textContent = passError;
                    return;
                }

                saveBtn.disabled = true;
                saveBtn.textContent = "Creando…";
                try {
                    const payload = await usersApi("/users", "POST", {
                        username: cleanUsername,
                        role: roleControl.selectEl.value,
                        password: passControl.inputEl.value,
                    });
                    close();
                    setStatus(
                        payload.message || `Usuario ${cleanUsername} creado correctamente.`,
                        "success",
                    );
                    await loadUsers();
                } catch (error) {
                    errorEl.textContent = error.message;
                } finally {
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Crear usuario";
                }
            });

            content.append(form);
            usernameInput.focus();
        },
    });
}

function openEditUserModal(item) {
    const isSelf = Number(currentUser?.id) === Number(item.id);
    openUserDialog({
        title: `Editar usuario: ${item.username}`,
        subtitle: `ID #${item.id} · Estado: ${item.active ? "Activo" : "Desactivado"}`,
        buildBody: ({ content, close }) => {
            const form = node("form", null, {
                class: "usuarios-admin__modal-form",
                autocomplete: "off",
            });
            const userWrap = node("div", null, { class: "usuarios-admin__field" });
            userWrap.append(
                node("label", "Nombre de usuario", {
                    for: "edit-username",
                    class: "usuarios-admin__label",
                }),
            );
            const usernameInput = node("input", null, {
                id: "edit-username",
                name: "username",
                type: "text",
                required: "required",
                minlength: "2",
                maxlength: "64",
                value: item.username,
            });
            userWrap.append(usernameInput);

            const roleControl = buildRoleSelect("edit-role", item.role_key);
            if (isSelf) {
                roleControl.selectEl.disabled = true;
                roleControl.wrapper.append(
                    node(
                        "p",
                        "Por seguridad no puedes cambiar tu propio rol de administrador.",
                        { class: "usuarios-admin__hint" },
                    ),
                );
            } else {
                roleControl.wrapper.append(
                    node(
                        "p",
                        "Si cambias el rol, las sesiones activas de este usuario se cerrarán automáticamente.",
                        { class: "usuarios-admin__hint" },
                    ),
                );
            }

            const errorEl = node("p", "", {
                class: "usuarios-admin__modal-error",
                role: "alert",
            });
            const actions = node("div", null, { class: "usuarios-admin__modal-actions" });
            const cancelBtn = node("button", "Cancelar", {
                type: "button",
                class: "usuarios-admin__ghost-btn",
            });
            cancelBtn.addEventListener("click", close);
            const saveBtn = node("button", "Guardar cambios", { type: "submit" });
            actions.append(cancelBtn, saveBtn);

            form.append(userWrap, roleControl.wrapper, errorEl, actions);

            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (saveBtn.disabled) return;
                errorEl.textContent = "";
                const nextUsername = usernameInput.value.trim();
                if (nextUsername.length < 2) {
                    errorEl.textContent = "Escribe un nombre de usuario válido.";
                    return;
                }
                const nextRole = isSelf ? item.role_key : roleControl.selectEl.value;
                if (nextUsername === item.username && nextRole === item.role_key) {
                    errorEl.textContent = "No hay cambios por guardar.";
                    return;
                }

                saveBtn.disabled = true;
                saveBtn.textContent = "Autorizando…";
                try {
                    if (!(await authorizeAdministrator())) {
                        return;
                    }
                    saveBtn.textContent = "Guardando…";
                    const payload = await usersApi(`/users/${item.id}`, "PUT", {
                        username: nextUsername,
                        role: nextRole,
                    });
                    if (isSelf && payload.data?.user) {
                        localStorage.setItem("username", payload.data.user.username);
                    }
                    close();
                    setStatus(payload.message || "Usuario actualizado.", "success");
                    await loadUsers();
                } catch (error) {
                    errorEl.textContent = error.message;
                } finally {
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Guardar cambios";
                }
            });

            content.append(form);
            usernameInput.focus();
        },
    });
}

function openResetPasswordModal(item) {
    const isSelf = Number(currentUser?.id) === Number(item.id);
    openUserDialog({
        title: `Cambiar contraseña: ${item.username}`,
        subtitle: isSelf
            ? "Actualizarás tu propia contraseña. Se renovará tu sesión actual y se cerrarán otras sesiones."
            : `Al asignar una nueva contraseña se cerrarán las sesiones activas de ${item.username}.`,
        buildBody: ({ content, close }) => {
            const form = node("form", null, {
                class: "usuarios-admin__modal-form",
                autocomplete: "off",
            });
            const passControl = buildPasswordControl({
                id: "reset-new-password",
                name: "newPassword",
                label: "Nueva contraseña",
            });
            const confirmControl = buildPasswordControl({
                id: "reset-confirm-password",
                name: "confirmPassword",
                label: "Confirmar nueva contraseña",
            });

            const helperRow = node("div", null, { class: "usuarios-admin__helper-row" });
            const hint = node(
                "p",
                "Usa al menos 12 caracteres y hasta 72 bytes.",
                { class: "usuarios-admin__hint" },
            );
            const genBtn = node("button", "Generar segura", {
                type: "button",
                class: "usuarios-admin__toggle-btn",
            });
            genBtn.addEventListener("click", () => {
                const generated = generateStrongPassword();
                passControl.inputEl.value = generated;
                confirmControl.inputEl.value = generated;
                passControl.inputEl.type = "text";
                confirmControl.inputEl.type = "text";
            });
            helperRow.append(hint, genBtn);

            const errorEl = node("p", "", {
                class: "usuarios-admin__modal-error",
                role: "alert",
            });
            const actions = node("div", null, { class: "usuarios-admin__modal-actions" });
            const cancelBtn = node("button", "Cancelar", {
                type: "button",
                class: "usuarios-admin__ghost-btn",
            });
            cancelBtn.addEventListener("click", close);
            const saveBtn = node("button", "Actualizar contraseña", { type: "submit" });
            actions.append(cancelBtn, saveBtn);

            form.append(
                passControl.wrapper,
                confirmControl.wrapper,
                helperRow,
                errorEl,
                actions,
            );

            form.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (saveBtn.disabled) return;
                errorEl.textContent = "";
                const passError = validatePasswordPair(
                    passControl.inputEl.value,
                    confirmControl.inputEl.value,
                );
                if (passError) {
                    errorEl.textContent = passError;
                    return;
                }

                saveBtn.disabled = true;
                try {
                    const accepted = await confirmOperation(
                        `¿Confirmas cambiar la contraseña del usuario "${item.username}"? Sus sesiones activas se cerrarán de inmediato.`,
                    );
                    if (!accepted) return;
                    if (!(await authorizeAdministrator())) return;

                    saveBtn.textContent = "Actualizando…";
                    const payload = await usersApi(`/users/${item.id}/password`, "POST", {
                        newPassword: passControl.inputEl.value,
                    });
                    if (payload.csrfToken && payload.user) {
                        rememberSession(payload);
                    }
                    close();
                    setStatus(payload.message || "Contraseña actualizada.", "success");
                    await loadUsers();
                } catch (error) {
                    errorEl.textContent = error.message;
                } finally {
                    saveBtn.disabled = false;
                    saveBtn.textContent = "Actualizar contraseña";
                }
            });

            content.append(form);
            passControl.inputEl.focus();
        },
    });
}

async function handleToggleUserStatus(item) {
    const nextActive = !item.active;
    const message = nextActive
        ? `¿Reactivar la cuenta "${item.username}" (${item.role_label}) para permitirle iniciar sesión nuevamente?`
        : `¿Desactivar la cuenta "${item.username}" (${item.role_label})? Se cerrarán sus sesiones activas y no podrá ingresar hasta reactivarla.`;
    const accepted = await confirmOperation(message);
    if (!accepted) return;
    if (!(await authorizeAdministrator())) return;
    try {
        const payload = await usersApi(`/users/${item.id}/status`, "PATCH", {
            active: nextActive,
            reason: nextActive
                ? "Reactivado desde Administración de usuarios"
                : "Desactivado desde Administración de usuarios",
        });
        setStatus(payload.message, "success");
        await loadUsers();
    } catch (error) {
        setStatus(error.message, "error");
    }
}

async function handleRevokeSessions(item) {
    const accepted = await confirmOperation(
        `¿Cerrar todas las sesiones web activas de "${item.username}"?`,
    );
    if (!accepted) return;
    if (!(await authorizeAdministrator())) return;
    try {
        const payload = await usersApi(`/users/${item.id}/revoke-sessions`, "POST", {
            reason: "Cierre de sesiones desde Administración de usuarios",
        });
        setStatus(payload.message, "success");
        await loadUsers();
    } catch (error) {
        setStatus(error.message, "error");
    }
}

function renderSummary(summary) {
    const cards = [
        { label: "Total usuarios", value: summary.total, tone: "neutral" },
        { label: "Cuentas activas", value: summary.active, tone: "active" },
        { label: "Desactivadas", value: summary.disabled, tone: "inactive" },
        { label: "Con sesión activa", value: summary.withActiveSession, tone: "info" },
    ];
    summaryEl.replaceChildren(
        ...cards.map((card) => {
            const box = node("article", null, {
                class: `usuarios-admin__kpi usuarios-admin__kpi--${card.tone}`,
            });
            box.append(
                node("span", card.label, { class: "usuarios-admin__kpi-label" }),
                node("strong", String(card.value), { class: "usuarios-admin__kpi-value" }),
            );
            return box;
        }),
    );
}

function renderUsersTable(rows) {
    tableTitleEl.textContent = `Cuentas registradas (${rows.length})`;
    const tableRows = rows.map((item) => {
        const isSelf = Number(currentUser?.id) === Number(item.id);
        const userCell = node("div", null, { class: "usuarios-admin__user-cell" });
        userCell.append(node("strong", item.username));
        if (isSelf) {
            userCell.append(
                node("span", "Tu sesión", { class: "usuarios-admin__self-badge" }),
            );
        }

        const statusCell = node("div", null, { class: "usuarios-admin__status-cell" });
        statusCell.append(
            statusPill(item.active ? "active" : "inactive", item.active ? "Activo" : "Desactivado"),
        );

        const sessionText = item.active_sessions > 0
            ? `${item.active_sessions} activa(s)${item.last_seen_at ? ` · ${dateTime.format(item.last_seen_at)}` : ""}`
            : "Sin sesión";

        const updatedText = item.updated_date
            ? `${item.updated_date} ${item.updated_time || ""}`.trim()
            : "—";

        const actions = node("div", null, { class: "usuarios-admin__row-actions" });

        const editBtn = node("button", "Editar", {
            type: "button",
            class: "usuarios-admin__action-btn",
        });
        editBtn.addEventListener("click", () => openEditUserModal(item));

        const passBtn = node("button", "Contraseña", {
            type: "button",
            class: "usuarios-admin__action-btn usuarios-admin__action-btn--accent",
        });
        passBtn.addEventListener("click", () => openResetPasswordModal(item));

        const toggleBtn = node("button", item.active ? "Desactivar" : "Activar", {
            type: "button",
            class: item.active
                ? "usuarios-admin__action-btn usuarios-admin__action-btn--danger"
                : "usuarios-admin__action-btn usuarios-admin__action-btn--success",
        });
        if (isSelf) {
            toggleBtn.disabled = true;
            toggleBtn.title = "No puedes desactivar tu propia cuenta";
        } else {
            toggleBtn.addEventListener("click", () => handleToggleUserStatus(item));
        }

        actions.append(editBtn, passBtn, toggleBtn);

        if (item.active_sessions > 0 && !isSelf) {
            const revokeBtn = node("button", "Cerrar sesión", {
                type: "button",
                class: "usuarios-admin__action-btn",
            });
            revokeBtn.addEventListener("click", () => handleRevokeSessions(item));
            actions.append(revokeBtn);
        }

        return [
            `#${item.id}`,
            userCell,
            item.role_label,
            statusCell,
            sessionText,
            updatedText,
            actions,
        ];
    });

    tableContainer.replaceChildren(
        loyaltyTable(
            ["ID", "Usuario", "Rol", "Estado", "Sesiones", "Actualizado", "Acciones"],
            tableRows,
        ),
    );
}

async function loadUsers() {
    const params = new URLSearchParams();
    if (searchInput.value.trim()) params.set("search", searchInput.value.trim());
    if (roleFilter.value && roleFilter.value !== "all") params.set("role", roleFilter.value);
    if (statusFilter.value && statusFilter.value !== "all") params.set("status", statusFilter.value);
    const query = params.toString() ? `?${params.toString()}` : "";
    try {
        const payload = await usersApi(`/users${query}`);
        renderSummary(payload.data.summary);
        renderUsersTable(payload.data.rows);
    } catch (error) {
        setStatus(error.message || "No se pudieron cargar los usuarios.", "error");
    }
}

filterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    loadUsers();
});
roleFilter.addEventListener("change", () => loadUsers());
statusFilter.addEventListener("change", () => loadUsers());
refreshBtn.addEventListener("click", () => {
    setStatus("Lista de usuarios actualizada.", "info");
    loadUsers();
});
createBtn.addEventListener("click", () => openCreateUserModal());

loadUsers();
