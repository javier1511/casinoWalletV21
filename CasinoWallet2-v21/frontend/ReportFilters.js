/* CONSULTAS POR DÍA OPERATIVO: valida las fechas de consulta.
   No cambia el día abierto ni ejecuta movimientos financieros. */
export const validateReportDates = (startDate, endDate) => {
    if (!startDate || !endDate) {
        return "Selecciona la fecha operativa inicial y final.";
    }
    for (const value of [startDate, endDate]) {
        const date = new Date(`${value}T12:00:00Z`);
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(date.getTime()) ||
            date.toISOString().slice(0, 10) !== value
        ) {
            return "Las fechas operativas no son válidas.";
        }
    }
    if (startDate > endDate) {
        return "La fecha operativa inicial no puede ser mayor que la final.";
    }
    return "";
};
export const duration = (seconds) => {
    if (seconds == null || !Number.isFinite(Number(seconds))) {
        return "Sin verificar";
    }
    const total = Math.max(0, Math.round(Number(seconds)));
    return `${Math.floor(total / 3600)} h ${String(Math.floor((total % 3600) / 60)).padStart(2, "0")} min`;
};
