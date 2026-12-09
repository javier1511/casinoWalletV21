import "./PageSession.js";
import { apiFetch, sessionUser } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import renderMenu from "./menuItems.js";
renderMenu(document.querySelector(".menu-container"));
export const user = sessionUser();
export const money = value => new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN"
}).format(Number(value || 0) / 100);
export const pointText = value => new Intl.NumberFormat("es-MX", {
    maximumFractionDigits: 4
}).format(Number(value || 0));
export const today = () => new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Mexico_City"
});
export const node = (tag, text, attrs = {}) => {
    const element = document.createElement(tag);
    if (text != null) {
        element.textContent = text;
    }
    for (const [key, value] of Object.entries(attrs)) {
        element.setAttribute(key, value);
    }
    return element;
};
class LoyaltyField {
    constructor(label, input) {
        this.container = node("label", null, { class: "loyalty-field" });
        const title = node("span", label, { class: "loyalty-field__label" });
        if (input.type === "checkbox") {
            this.container.classList.add("loyalty-field--check");
        }
        if (input.tagName === "TEXTAREA") {
            this.container.classList.add("loyalty-field--wide");
        }
        this.container.append(title, input);
    }

    render(parent) {
        parent.appendChild(this.container);
    }
}
export const field = (label, input) => {
    const control = new LoyaltyField(label, input);
    return control.container;
};
export const input = (name, type = "text", attrs = {}) => node("input", null, {
    name,
    type,
    ...attrs
});
export const select = (name, options, attrs = {}) => {
    const el = node("select", null, {
        name,
        ...attrs
    });
    setOptions(el, options);
    return el;
};
class LoyaltyTable {
    constructor(headers, rows) {
        this.container = node("div", null, {
            class: "loyalty-table-wrap",
            tabindex: "0",
            role: "region",
            "aria-label": "Tabla de resultados desplazable",
        });
        this.table = node("table", null, {
            class: "loyalty-table",
        });
        const head = node("thead");
        const headerRow = node("tr");
        headers.forEach((header) => headerRow.append(node("th", header, { scope: "col" })));
        head.append(headerRow);
        this.table.append(head);

        const body = node("tbody");
        if (!rows.length) {
            const empty = node("tr");
            empty.append(node("td", "No hay registros para mostrar.", {
                colspan: headers.length,
                class: "loyalty-table__empty",
            }));
            body.append(empty);
        }
        for (const row of rows) {
            const tableRow = node("tr");
            for (const value of row) {
                const cell = node("td");
                if (value instanceof Node) {
                    cell.append(value);
                } else {
                    cell.textContent = value ?? "";
                }
                tableRow.append(cell);
            }
            body.append(tableRow);
        }
        this.table.append(body);
        this.container.append(this.table);
    }

    render(parent) {
        parent.appendChild(this.container);
    }
}
export function loyaltyTable(headers, rows) {
    const report = new LoyaltyTable(headers, rows);
    return report.container;
}
export async function api(path, method = "GET", data) {
    const response = await apiFetch(`${API_URL}${path}`, {
        method,
        ...(data === undefined ? {} : {
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(data)
        })
    });
    const result = await response.json();
    if (!response.ok || result.ok !== true) {
        throw new Error(result.message || "No se pudo completar la solicitud.");
    }
    return result.data;
}
export function submit(form, status, action, success = "Operación realizada correctamente.") {
    status.classList.add("loyalty-status");
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]");
        if (form.dataset.pending === "true") {
            return;
        }
        form.dataset.pending = "true";
        button.disabled = true;
        form.setAttribute("aria-busy", "true");
        delete status.dataset.state;
        status.textContent = "";
        try {
            const result = await action();
            status.dataset.state = result === false ? "neutral" : "success";
            status.textContent = result === false ? "Operación cancelada." : typeof result === "string" ? result : success;
        } catch (error) {
            status.dataset.state = "error";
            status.textContent = error.message;
        } finally {
            form.dataset.pending = "false";
            form.removeAttribute("aria-busy");
            button.disabled = false;
        }
    });
}
export function button(text, action) {
    const b = node("button", text, {
        type: "button"
    });
    b.addEventListener("click", action);
    return b;
}
export const setOptions = (el, values) => {
    el.replaceChildren(...values.map(([id, label]) => new Option(label, id)));
    if (!values.length) {
        const empty = new Option("Sin registros disponibles", "");
        empty.disabled = true;
        empty.selected = !el.multiple;
        el.appendChild(empty);
    }
};

export const statusLabel = (value) => ({
    draft: "Borrador", active: "Activa", inactive: "Inactiva",
    pending: "Pendiente", delivered: "Entregado", ready: "Listo", archived: "Archivado",
}[value] || value);

export const statusPill = (value, label = statusLabel(value)) => node("span", label, {
    class: "loyalty-state",
    "data-state": value,
});
