/** Fecha del día operativo: ISO YYYY-MM-DD sin depender del huso del servidor. */
const parseBusinessDate = (date) => {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error("INVALID_BUSINESS_DATE");
    }
    const parsed = new Date(`${date}T12:00:00Z`);
    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date
    ) {
        throw new Error("INVALID_BUSINESS_DATE");
    }
    return parsed;
};
export const subtractBusinessDays = (businessDate, days) => {
    if (!Number.isSafeInteger(days) || days < 0) {
        throw new Error("INVALID_RULE_PERIOD");
    }
    const date = parseBusinessDate(businessDate);
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
};
export const daysBetweenBusinessDates = (from, to) => {
    if (!from || !to) {
        return null;
    }
    try {
        const start = parseBusinessDate(from);
        const end = parseBusinessDate(to);
        return Math.round((end - start) / 86400000);
    } catch {
        return null;
    }
};

/** En CasinoWallet2 lunes=1 y domingo=7. */
export const businessWeekday = (date) => {
    return parseBusinessDate(date).getUTCDay() || 7;
};
