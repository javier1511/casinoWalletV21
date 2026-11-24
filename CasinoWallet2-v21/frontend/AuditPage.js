import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import DetailsModal from "./DetailsModal.js";
import FileDownload from "./FileDownload.js";
import Pagination from "./Pagination.js";
import { validateReportDates } from "./ReportFilters.js";

const download = new FileDownload();
const currency = new CurrencyFormatter();
const dateTime = new DateTimeFormatter();
const pagination = new Pagination();
const number = new Intl.NumberFormat("es-MX");
const requestsInFlight = new WeakSet();
const statusLabels = {
    active: "Activo",
    closed: "Cerrado",
    completed: "Completado",
    cancelled: "Cancelado",
    canceled: "Cancelado",
    pending: "Pendiente",
    failed: "Fallido",
    partially_restored: "Recuperado parcialmente",
    restored: "Recuperado",
};
export const auditRequestKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) =>
    byte.toString(16).padStart(2, "0"),
).join("");
export const archiveRecordNames = {
    sales: "Ventas",
    digital_receipts: "Tickets",
    machine_sessions: "Sesiones de máquina",
    machine_fund_loads: "Cargas de máquina",
    wallet_transactions: "Movimientos de cartera",
    session_fund_activity: "Actividad de fondos",
    promotion_activity: "Actividad promocional",
    promotion_replay_session_activity: "Actividad promocional por sesión",
    promotion_replay_events: "Eventos de reutilización promocional",
    machine_session_events: "Eventos de sesión",
    financial_recoveries: "Recuperaciones",
    session_resolutions: "Resoluciones de sesión",
    exceptional_compensations: "Compensaciones",
};
const recordNames = {
    ...archiveRecordNames,
    sale: "Venta",
    ticket: "Ticket",
    session: "Sesión",
    machine_session: "Sesión",
    load: "Carga de máquina",
    fund_load: "Carga de máquina",
    wallet: "Movimiento de cartera",
    wallet_transaction: "Movimiento de cartera",
    session_fund_activity: "Actividad de fondos",
    fund_activity: "Actividad de fondos",
    promotion: "Promoción",
    promotion_activity: "Actividad promocional",
    promotion_replay: "Reutilización promocional",
    recovery: "Recuperación",
    recovery_event: "Evento de recuperación",
    resolution: "Resolución",
    compensation: "Compensación",
};

export const auditElement = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value != null) element.textContent = String(value);
    if (className) element.className = className;
    return element;
};
export const auditDate = (value) => value ? dateTime.format(value) : "—";
export const auditMoney = (value) => value == null ? "—" : currency.format(value);
export const auditNumber = (value) => value == null ? "—" : number.format(value);
export const auditStatus = (value) => statusLabels[value] || value || "—";
export const recordName = (value) => recordNames[value] || value || "—";
export const auditPageSize = 25;
export const auditPageQuery = (page) => ({
    limit: auditPageSize,
    offset: (page - 1) * auditPageSize,
});
export const captureAuditForm = (form) => Object.fromEntries(
    [...new FormData(form)].map(([key, value]) => [key, String(value).trim()]),
);
export function singleOrRange(filters, startKey = "startDate", endKey = "endDate", optional = false) {
    if (filters[startKey] && !filters[endKey]) filters[endKey] = filters[startKey];
    if (filters[endKey] && !filters[startKey]) filters[startKey] = filters[endKey];
    if (!optional || filters[startKey] || filters[endKey]) {
        const error = validateReportDates(filters[startKey], filters[endKey]);
        if (error) throw new Error(error);
    }
    return filters;
}
export function auditClientIds(value) {
    if (!value) return "";
    const ids = value.split(",").map((id) => id.trim());
    if (ids.some((id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
        throw new Error("Escribe ID de cliente válidos separados por coma.");
    }
    return [...new Set(ids)].join(",");
}

function auditUrl(path, query = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value !== "" && value != null) params.set(key, value);
    }
    return `${API_URL}/audit${path}${params.size ? "?" + params : ""}`;
}
function auditOptions(method, body) {
    return body == null ? { method } : {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    };
}
export async function auditRequest(path, { query, method = "GET", body } = {}) {
    const response = await apiFetch(auditUrl(path, query), auditOptions(method, body));
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
        throw new Error(result?.message || "No se pudo completar la consulta de auditoría.");
    }
    return result.data;
}
export async function auditDownload(path, fileName, { query, method = "GET", body } = {}) {
    const response = await apiFetch(auditUrl(path, query), auditOptions(method, body));
    if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.message || "No se pudo descargar el archivo.");
    }
    const blob = await response.blob();
    download.save(fileName, blob, blob.type);
}
export function bindAuditSubmit(form, status, handler) {
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const button = event.submitter || form.querySelector("button");
        if (button.disabled) return;
        return runAuditAction(button, status, handler);
    });
}
export async function runAuditAction(button, status, handler) {
    if (button?.disabled || (button && requestsInFlight.has(button))) return;
    if (button) {
        requestsInFlight.add(button);
        button.disabled = true;
    }
    try {
        await handler();
    } catch (error) {
        status.textContent = error.message;
    } finally {
        if (button) {
            requestsInFlight.delete(button);
            button.disabled = false;
        }
    }
}
export function auditAction(text, status, handler) {
    const button = auditElement("button", text, "button-secondary");
    button.type = "button";
    button.addEventListener("click", () => runAuditAction(button, status, handler));
    return button;
}
export function auditCheckbox(label, checked, onChange) {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = checked;
    checkbox.setAttribute("aria-label", label);
    checkbox.addEventListener("change", () => onChange(checkbox.checked));
    return checkbox;
}

export function showAuditPages(container, result, changePage) {
    if (!result || result.total <= auditPageSize) {
        container.replaceChildren();
        return;
    }
    const pageSize = result.pageSize ?? result.limit ?? auditPageSize;
    pagination.render(container, {
        page: result.page ?? Math.floor((result.offset ?? 0) / pageSize) + 1,
        pageSize,
        total: result.total,
    }, changePage);
}

export function auditSortParams(order, prefix = "") {
    if (!order?.key) return {};
    return {
        [prefix ? `${prefix}Sort` : "sort"]: order.key,
        [prefix ? `${prefix}Direction` : "direction"]: order.direction,
    };
}

export function showAuditTable(container, label, columns, rows, empty = "Sin resultados para estos filtros.", totals, sorting) {
    if (!Array.isArray(rows)) throw new Error(`La consulta «${label}» no devolvió una lista de registros.`);
    if (!rows.length) {
        container.replaceChildren(auditElement("p", empty, "audit-caption"));
        return;
    }
    const region = auditElement("div", null, "audit-table-wrap");
    region.setAttribute("role", "region");
    region.setAttribute("aria-label", label);
    region.tabIndex = 0;
    const table = auditElement("table", null, "audit-table");
    table.setAttribute("aria-label", label);
    const header = table.createTHead().insertRow();
    const body = table.createTBody();
    let sortKey;
    let direction = 1;

    function renderCell(tr, value, format) {
        const cell = tr.insertCell();
        if (value instanceof Node) {
            cell.append(value);
        } else {
            cell.textContent = (format ? format(value) : value) ?? "—";
        }
    }

    function renderRows() {
        const sorted = sortKey ? [...rows].sort((a, b) => {
            const left = a[sortKey];
            const right = b[sortKey];
            if (typeof left === "number" && typeof right === "number") return direction * (left - right);
            return direction * String(left ?? "").localeCompare(String(right ?? ""), "es-MX", { numeric: true });
        }) : rows;
        body.replaceChildren();
        for (const row of sorted) {
            const tr = body.insertRow();
            for (const column of columns) {
                const value = column.value ? column.value(row) : row[column.key];
                renderCell(tr, value, column.format);
            }
        }
    }
    for (const column of columns) {
        const heading = auditElement("th");
        heading.scope = "col";
        if (sorting?.key === column.key && column.key) {
            heading.setAttribute("aria-sort", sorting.direction === "desc" ? "descending" : "ascending");
        }
        if (column.key && (!column.value || sorting) && column.sortable !== false) {
            const button = auditElement("button", column.label, "audit-sort");
            button.type = "button";
            button.title = sorting ? "Ordenar todos los resultados" : "Ordenar esta página";
            button.addEventListener("click", () => {
                if (sorting) {
                    const next = sorting.key === column.key && sorting.direction === "asc" ? "desc" : "asc";
                    sorting.onChange({ key: column.key, direction: next });
                    return;
                }
                direction = sortKey === column.key ? -direction : 1;
                sortKey = column.key;
                for (const th of header.children) th.removeAttribute("aria-sort");
                heading.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
                renderRows();
            });
            heading.append(button);
        } else {
            heading.textContent = column.label;
        }
        header.append(heading);
    }
    renderRows();
    if (totals) {
        const row = table.createTFoot().insertRow();
        columns.forEach((column, index) => {
            if (index === 0) {
                const heading = auditElement("th", "Totales del periodo");
                heading.scope = "row";
                row.append(heading);
            } else {
                const value = column.total ? column.total(totals) : totals[column.key];
                renderCell(row, value, column.format);
            }
        });
    }
    region.append(table);
    container.replaceChildren(region);
}

export function showAuditMetrics(container, entries) {
    const tiles = entries.map(([label, value]) => {
        const tile = auditElement("div", null, "audit-metric");
        tile.append(auditElement("span", label), auditElement("strong", value));
        return tile;
    });
    container.replaceChildren(...tiles);
}
export function showAuditWarnings(container, warnings = []) {
    const messages = warnings.map((warning) => {
        const text = typeof warning === "string"
            ? warning
            : warning.message || warning.reason || warning.code || JSON.stringify(warning);
        return auditElement("li", text);
    });
    const list = auditElement("ul", null, "audit-warnings");
    list.append(...messages);
    container.replaceChildren(...(messages.length ? [list] : []));
}
let detailsModal;
export function showAuditDetails(title, content) {
    detailsModal ??= new DetailsModal();
    detailsModal.open(title, content);
    return detailsModal;
}
const auditFieldLabels = {
    id: "Identificador", client_id: "Cliente", business_date: "Día operativo",
    created_at: "Registrado", updated_at: "Actualizado", status: "Estado",
    machine_id: "Máquina", machine_session_id: "Sesión de máquina",
    sale_id: "Venta", saleId: "Venta", reference: "Referencia",
    dependency: "Grupo de operaciones relacionadas", payload: "Valores del registro",
    deposit: "Depósito", amounts: "Importes", gross: "Recibido", base: "Base",
    reserve: "Reserva", custody: "En custodia", reposicion_tarjeta: "Reposición de tarjeta",
};
const auditMoneyFields = new Set([
    "gross", "base", "reserve", "custody", "reposicion_tarjeta", "amount",
    "cashout_amount", "balance", "efectivo", "tarjeta", "dolares", "pago", "jackpot",
]);
function auditRecordData(data) {
    const fields = auditElement("dl", null, "audit-record-fields");
    for (const [key, value] of Object.entries(data || {})) {
        if (value == null) continue;
        const label = auditFieldLabels[key] || key.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2");
        const detail = auditElement("dd");
        if (typeof value === "object") {
            detail.append(auditRecordData(value));
        } else {
            detail.textContent = key === "status" ? auditStatus(value)
                : auditMoneyFields.has(key) && typeof value === "number" ? auditMoney(value)
                : String(value);
        }
        fields.append(auditElement("dt", label), detail);
    }
    return fields;
}
export function showAuditRecord(title, data) {
    const dialog = auditElement("dialog", null, "audit-record-dialog");
    dialog.setAttribute("aria-label", title);
    const close = auditElement("button", "Cerrar", "button-secondary");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    dialog.append(auditElement("h2", title), auditRecordData(data), close);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
}
