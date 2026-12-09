import "./PageSession.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import { confirmOperation } from "./ConfirmationDialog.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import { node } from "./LoyaltyUi.js";

const dateTime = new DateTimeFormatter();

const statusEl = document.querySelector("#permisos-status");
const roleTabsEl = document.querySelector("#permisos-role-tabs");
const roleMetaEl = document.querySelector("#permisos-role-meta");
const groupsEl = document.querySelector("#permisos-groups");
const lockedListEl = document.querySelector("#permisos-locked-list");
const selectAllBtn = document.querySelector("#permisos-select-all");
const clearAllBtn = document.querySelector("#permisos-clear-all");
const resetRoleBtn = document.querySelector("#permisos-reset-role");
const resetAllBtn = document.querySelector("#permisos-reset-all-btn");
const saveBtn = document.querySelector("#permisos-save-btn");
const dirtyBadge = document.querySelector("#permisos-dirty-badge");

let configData = null;
let selectedRole = "user";
let draftSet = new Set();

const setStatus = (message, state = "info") => {
    statusEl.textContent = message;
    if (state) {
        statusEl.dataset.state = state;
    } else {
        delete statusEl.dataset.state;
    }
};

async function permissionsApi(path, method = "GET", body = null) {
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

const currentSavedSet = () =>
    new Set((configData?.matrix?.[selectedRole] || []).map(String));

const isDirty = () => {
    const saved = currentSavedSet();
    if (saved.size !== draftSet.size) return true;
    for (const key of draftSet) {
        if (!saved.has(key)) return true;
    }
    return false;
};

const syncActionState = () => {
    const dirty = isDirty();
    saveBtn.disabled = !dirty;
    dirtyBadge.hidden = !dirty;
};

const renderTabs = () => {
    roleTabsEl.replaceChildren(
        ...configData.roles.map((item) => {
            const count =
                item.role === selectedRole
                    ? draftSet.size
                    : (configData.matrix[item.role] || []).length;
            const total = configData.catalog.length;
            const tab = node("button", null, {
                type: "button",
                role: "tab",
                "aria-selected": String(item.role === selectedRole),
                "data-role": item.role,
                class: `permisos-panel__tab ${
                    item.role === selectedRole ? "permisos-panel__tab--active" : ""
                }`.trim(),
            });
            tab.append(
                node("span", item.label, { class: "permisos-panel__tab-label" }),
                node("span", `${count}/${total}`, {
                    class: "permisos-panel__tab-count",
                }),
            );
            tab.addEventListener("click", async () => {
                if (item.role === selectedRole) return;
                if (isDirty()) {
                    const discard = await confirmOperation(
                        "Tienes cambios sin guardar en el rol actual. ¿Deseas descartarlos y cambiar de rol?",
                    );
                    if (!discard) return;
                }
                selectedRole = item.role;
                draftSet = new Set(configData.matrix[selectedRole] || []);
                renderAll();
            });
            return tab;
        }),
    );
};

const renderRoleMeta = () => {
    const meta = configData.roles.find((r) => r.role === selectedRole);
    const updatedText = configData.updatedAt
        ? `Última actualización: ${dateTime.format(configData.updatedAt)}`
        : "Usando configuración predeterminada";
    roleMetaEl.replaceChildren(
        node("div", null, { class: "permisos-panel__role-heading" }),
    );
    const heading = roleMetaEl.firstElementChild;
    heading.append(
        node("strong", `${meta?.label || selectedRole} (${selectedRole})`),
        node("span", updatedText, { class: "permisos-panel__updated" }),
    );
    roleMetaEl.append(
        node("p", meta?.description || "", { class: "permisos-panel__role-desc" }),
    );
};

const renderGroups = () => {
    const grouped = new Map();
    for (const perm of configData.catalog) {
        if (!grouped.has(perm.group)) grouped.set(perm.group, []);
        grouped.get(perm.group).push(perm);
    }

    const sections = [];
    for (const [groupName, items] of grouped.entries()) {
        const card = node("section", null, { class: "loyalty-card permisos-panel__group" });
        const enabledInGroup = items.filter((p) => draftSet.has(p.key)).length;
        const header = node("div", null, { class: "permisos-panel__group-header" });
        header.append(
            node("h2", groupName),
            node("span", `${enabledInGroup} de ${items.length} activos`, {
                class: "permisos-panel__group-count",
            }),
        );

        const list = node("div", null, { class: "permisos-panel__list" });
        for (const perm of items) {
            const checked = draftSet.has(perm.key);
            const row = node("label", null, {
                class: `permisos-panel__item ${checked ? "permisos-panel__item--on" : ""}`.trim(),
                "data-permission": perm.key,
            });
            const checkbox = node("input", null, {
                type: "checkbox",
                name: "permission",
                value: perm.key,
            });
            checkbox.checked = checked;
            checkbox.addEventListener("change", () => {
                if (checkbox.checked) {
                    draftSet.add(perm.key);
                } else {
                    draftSet.delete(perm.key);
                }
                renderTabs();
                renderGroups();
                syncActionState();
            });

            const body = node("div", null, { class: "permisos-panel__item-body" });
            const titleLine = node("div", null, { class: "permisos-panel__item-title" });
            titleLine.append(node("strong", perm.label));
            const isDefault = (configData.defaults?.[selectedRole] || []).includes(perm.key);
            if (isDefault) {
                titleLine.append(
                    node("span", "Predeterminado", {
                        class: "permisos-panel__default-tag",
                    }),
                );
            }
            body.append(
                titleLine,
                node("p", perm.description, { class: "permisos-panel__item-desc" }),
            );
            if (Array.isArray(perm.pages) && perm.pages.length) {
                const chips = node("div", null, { class: "permisos-panel__chips" });
                for (const pageName of perm.pages) {
                    chips.append(
                        node("span", pageName, { class: "permisos-panel__chip" }),
                    );
                }
                body.append(chips);
            }

            row.append(checkbox, body);
            list.append(row);
        }

        card.append(header, list);
        sections.push(card);
    }

    groupsEl.replaceChildren(...sections);
};

const renderLockedRoles = () => {
    lockedListEl.replaceChildren(
        ...configData.lockedRoles.map((item) => {
            const box = node("article", null, { class: "permisos-panel__locked-card" });
            box.append(
                node("strong", `${item.label} (${item.role})`),
                node("p", item.reason),
            );
            return box;
        }),
    );
};

const renderAll = () => {
    renderTabs();
    renderRoleMeta();
    renderGroups();
    renderLockedRoles();
    syncActionState();
};

async function loadPermissions() {
    try {
        const payload = await permissionsApi("/permissions");
        configData = payload.data;
        if (!configData.roles.some((r) => r.role === selectedRole)) {
            selectedRole = configData.roles[0]?.role || "user";
        }
        draftSet = new Set(configData.matrix[selectedRole] || []);
        renderAll();
    } catch (error) {
        setStatus(error.message || "No se pudieron cargar los permisos.", "error");
    }
}

selectAllBtn.addEventListener("click", () => {
    if (!configData) return;
    draftSet = new Set(configData.catalog.map((item) => item.key));
    renderAll();
});

clearAllBtn.addEventListener("click", () => {
    if (!configData) return;
    draftSet = new Set();
    renderAll();
});

resetRoleBtn.addEventListener("click", async () => {
    if (!configData) return;
    const meta = configData.roles.find((r) => r.role === selectedRole);
    const accepted = await confirmOperation(
        `¿Restaurar los permisos predeterminados del rol "${meta?.label || selectedRole}"?`,
    );
    if (!accepted) return;
    if (!(await authorizeAdministrator())) return;
    try {
        const payload = await permissionsApi("/permissions/reset", "POST", {
            role: selectedRole,
        });
        configData = payload.data;
        draftSet = new Set(configData.matrix[selectedRole] || []);
        renderAll();
        setStatus(payload.message, "success");
    } catch (error) {
        setStatus(error.message, "error");
    }
});

resetAllBtn.addEventListener("click", async () => {
    if (!configData) return;
    const accepted = await confirmOperation(
        "¿Restaurar los permisos predeterminados para TODOS los roles configurables (Cajero/Vendedor, Supervisor, Marketing y Sistemas)?",
    );
    if (!accepted) return;
    if (!(await authorizeAdministrator())) return;
    try {
        const payload = await permissionsApi("/permissions/reset", "POST", {});
        configData = payload.data;
        draftSet = new Set(configData.matrix[selectedRole] || []);
        renderAll();
        setStatus(payload.message, "success");
    } catch (error) {
        setStatus(error.message, "error");
    }
});

saveBtn.addEventListener("click", async () => {
    if (!configData || saveBtn.disabled) return;
    const meta = configData.roles.find((r) => r.role === selectedRole);
    const accepted = await confirmOperation(
        `¿Guardar los permisos del rol "${meta?.label || selectedRole}" (${draftSet.size} módulo(s) activos)? Los cambios aplicarán inmediatamente en el menú y en las rutas de la API.`,
    );
    if (!accepted) return;
    if (!(await authorizeAdministrator())) return;

    saveBtn.disabled = true;
    saveBtn.textContent = "Guardando…";
    try {
        const payload = await permissionsApi(`/permissions/${selectedRole}`, "PUT", {
            permissions: Array.from(draftSet),
        });
        configData = payload.data;
        draftSet = new Set(configData.matrix[selectedRole] || []);
        renderAll();
        setStatus(payload.message || "Permisos guardados correctamente.", "success");
    } catch (error) {
        setStatus(error.message, "error");
        syncActionState();
    } finally {
        saveBtn.textContent = "Guardar permisos";
    }
});

loadPermissions();
