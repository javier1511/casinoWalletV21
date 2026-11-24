/* Formatea instantes de la API en la zona del casino.
   Las fechas operativas sin hora se presentan sin desplazamiento horario. */
class DateTimeFormatter {
    format(value) {
        if (!value) {
            return "Sin registro";
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            const [year, month, day] = value.split("-");
            return `${day}/${month}/${year}`;
        }
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return "Fecha inválida";
        }
        return date.toLocaleString("es-MX", {
            timeZone: "America/Mexico_City",
        });
    }
}
export default DateTimeFormatter;
