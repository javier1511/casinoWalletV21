// Fechas de la API y SQLite siguen en AAAA-MM-DD.
export const MEXICO_TIME_ZONE = "America/Mexico_City";

export const isValidIsoDate = (value) => {
    const raw = String(value ?? "").trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
        return false;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return false;
    }
    const check = new Date(Date.UTC(year, month - 1, day));
    return (
        check.getUTCFullYear() === year &&
        check.getUTCMonth() + 1 === month &&
        check.getUTCDate() === day
    );
};

export const todayMexicoIso = (now = new Date()) => {
    return now.toLocaleDateString("sv-SE", { timeZone: MEXICO_TIME_ZONE });
};

export const formatDate = (value) => {
    const raw = String(value ?? "").trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/);
    if (match && isValidIsoDate(`${match[1]}-${match[2]}-${match[3]}`)) {
        return `${match[3]}/${match[2]}/${match[1]}`;
    } else {
        return raw;
    }
};

export const toIsoDate = (value) => {
    const raw = String(value ?? "").trim();
    const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/);
    if (isoMatch) {
        const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
        return isValidIsoDate(candidate) ? candidate : "";
    }
    const match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (match) {
        const candidate = `${match[3]}-${match[2]}-${match[1]}`;
        return isValidIsoDate(candidate) ? candidate : "";
    }
    return "";
};
