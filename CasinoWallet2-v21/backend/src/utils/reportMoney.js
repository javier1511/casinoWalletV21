// Los importes almacenados son pesos con precisión de centavos. Los totales
// de reportes suman unidades enteras y sólo convierten a pesos al presentarlos.
export const reportCents = value => Math.round(Number(value ?? 0) * 100);
export function aggregateReportMoney(rows, total, fields, uniqueFields = [], key = "id") {
    const sums = new Map(fields.map(field => [field, 0]));
    const unique = new Set(uniqueFields);
    const seen = new Set();
    for (const row of rows) {
        const duplicate = seen.has(row[key]);
        seen.add(row[key]);
        for (const field of fields) {
            const cents = reportCents(row[field]);
            row[field] = cents / 100;
            if (!duplicate || !unique.has(field)) sums.set(field, sums.get(field) + cents);
        }
    }
    for (const field of fields) total[field] = sums.get(field) / 100;
    return total;
}
