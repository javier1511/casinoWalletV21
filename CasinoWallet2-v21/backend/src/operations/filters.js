export function positiveId(value, name = "id") {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw Object.assign(new Error(`${name}: identificador inválido`), {
            status: 400,
        });
    }
    return id;
}
export function dateRange(query, required = true) {
    const start = String(query.startDate || "");
    const end = String(query.endDate || "");
    if (!required && !start && !end) {
        return null;
    }
    for (const date of [start, end]) {
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date
        ) {
            throw Object.assign(new Error("Selecciona fechas válidas"), {
                status: 400,
            });
        }
    }
    const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    if (days < 1 || days > 366) {
        throw Object.assign(
            new Error("El periodo debe contener entre 1 y 366 días"),
            {
                status: 400,
            },
        );
    }
    return {
        start,
        end,
        days,
    };
}
export function pagination(query, max = 100) {
    const page = query.page == null ? 1 : positiveId(query.page, "página");
    const size =
        query.pageSize == null ? 50 : positiveId(query.pageSize, "tamaño");
    if (size > max || page > 100000) {
        throw Object.assign(new Error("Paginación fuera de rango"), {
            status: 400,
        });
    }
    return {
        page,
        size,
        offset: (page - 1) * size,
    };
}
export const money = (value) => {
    return Math.round((Number(value) || 0) * 100) / 100;
};
