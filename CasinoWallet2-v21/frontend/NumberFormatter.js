/* Presenta cantidades sin convertir una lectura ausente en cero. */
class NumberFormatter {
    constructor() {
        this.formatter = new Intl.NumberFormat("es-MX", {
            maximumFractionDigits: 6,
        });
    }
    format(value) {
        if (value === null || value === undefined || value === "") {
            return "Sin verificar";
        }
        const amount = Number(value);
        if (!Number.isFinite(amount)) {
            return "Sin verificar";
        }
        return this.formatter.format(amount);
    }
}
export default NumberFormatter;
