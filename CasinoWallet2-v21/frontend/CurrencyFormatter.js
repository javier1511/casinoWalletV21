/* Formatea importes en pesos. Un valor ausente o inválido conserva su
   condición de no verificado; sólo un cero confirmado se presenta como $0.00. */
class CurrencyFormatter {
    constructor({ currency = "$" } = {}) {
        this.currency = currency;
    }
    format(value) {
        if (value === null || value === undefined || value === "") {
            return "Sin verificar";
        }
        const number = Number(value);
        if (!Number.isFinite(number)) {
            return "Sin verificar";
        }
        return `${this.currency}${number.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })}`;
    }
}
export default CurrencyFormatter;
