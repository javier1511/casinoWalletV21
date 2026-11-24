// Fechas de la API y SQLite siguen en AAAA-MM-DD.
export const formatDate = (value) => {
    const raw = String(value ?? "").trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/);
    if (match) {
        return `${match[3]}/${match[2]}/${match[1]}`;
    } else {
        return raw;
    }
};
export const toIsoDate = (value) => {
    const raw = String(value ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return raw;
    }
    const match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (match) {
        return `${match[3]}-${match[2]}-${match[1]}`;
    } else {
        return "";
    }
};
