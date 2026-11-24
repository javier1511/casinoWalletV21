/* Validación común de reportes. No escribe ni completa fechas automáticamente. */
export const invalidReport = (message) => {
    return Object.assign(new Error(message), {
        status: 400,
    });
};
export const reportDates = (query, maximumDays = 31) => {
    const { startDate, endDate } = query;
    for (const value of [startDate, endDate]) {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            throw invalidReport(
                "Selecciona fecha inicial y final en formato AAAA-MM-DD.",
            );
        }
        const date = new Date(`${value}T12:00:00Z`);
        if (
            !Number.isFinite(date.getTime()) ||
            date.toISOString().slice(0, 10) !== value
        ) {
            throw invalidReport("La fecha seleccionada no existe.");
        }
    }
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000 + 1;
    if (days < 1 || days > maximumDays) {
        throw invalidReport(
            `Selecciona un rango ordenado de hasta ${maximumDays} días operativos.`,
        );
    }
    return {
        startDate,
        endDate,
    };
};
export const reportInteger = (
    value,
    fallback,
    maximum = Number.MAX_SAFE_INTEGER,
) => {
    if (value === undefined || value === "") {
        return fallback;
    }
    if (
        !/^[1-9]\d*$/.test(String(value)) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) > maximum
    ) {
        throw invalidReport("El identificador o la paginación no son válidos.");
    }
    return Number(value);
};
