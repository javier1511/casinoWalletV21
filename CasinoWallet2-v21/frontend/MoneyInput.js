// Convierte la captura de pesos a centavos enteros antes de hacer cálculos.
// No permite separadores de miles, negativos, exponentes ni fracciones de centavo.
export const parseMoneyInput = (value) => {
    const raw = String(value ?? "").trim();
    if (raw === "") return { cents: 0, amount: 0, normalized: "" };
    if (raw.length > 20 || !/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(raw)) return null;
    const [integer, decimals = ""] = raw.replace(",", ".").split(".");
    const minor = BigInt(integer || "0") * 100n + BigInt(decimals.padEnd(2, "0"));
    if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const cents = Number(minor);
    const amount = cents / 100;
    if (Math.round(amount * 100) !== cents) return null;
    const normalized = `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;
    return { cents, amount, normalized };
};

export const moneyInputAmount = input => parseMoneyInput(input.value)?.amount ?? 0;

export const sumMoneyInputs = inputs => {
    const cents = inputs.reduce((sum,input) => {
        const parsed = parseMoneyInput(input.value);
        if (!parsed) throw new Error("Revisa el importe e ingresa hasta dos decimales.");
        return sum + BigInt(parsed.cents);
    }, 0n);
    if (cents > BigInt(Number.MAX_SAFE_INTEGER) || Math.round(Number(cents) / 100 * 100) !== Number(cents)) throw new Error("El total de los importes excede el rango permitido.");
    return Number(cents) / 100;
};

export function configureMoneyInput(input) {
    input.dataset.calculatorDecimal = "true";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.addEventListener("blur", () => {
        const parsed = parseMoneyInput(input.value);
        if (parsed) input.value = parsed.normalized;
    });
}
