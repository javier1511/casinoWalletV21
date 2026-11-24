import { auditError } from "./auditSnapshot.js";

export function auditOrder(query, columns, fallback, tie, prefix = "") {
    const key = query[prefix ? `${prefix}Sort` : "sort"];
    const direction = query[prefix ? `${prefix}Direction` : "direction"] ?? "asc";
    if (!key) {
        return fallback;
    }
    if (typeof key !== "string" || !Object.hasOwn(columns, key) || !["asc", "desc"].includes(direction)) {
        throw auditError(400, "AUDIT_SORT_INVALID", "Selecciona una columna y un orden válidos.");
    }
    return `${columns[key]} ${direction.toUpperCase()}, ${tie}`;
}
