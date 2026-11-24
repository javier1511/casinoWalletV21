const BASE_PERCENT = 75n;
const RESERVE_PERCENT = 10n;

const percentOfCents = (cents, percent) => {
    return (cents * percent + 50n) / 100n;
};

export const calculateSaleDeposit = ({ cash, card, dollars }) => {
    const grossCents =
        BigInt(Math.round(cash * 100)) +
        BigInt(Math.round(card * 100)) +
        BigInt(Math.round(dollars * 100));

    if (grossCents > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("SALE_DEPOSIT_OUT_OF_RANGE");
    }

    // Cada renglón del comprobante se redondea al centavo antes del siguiente cálculo.
    const baseCents = percentOfCents(grossCents, BASE_PERCENT);
    const reserveCents = percentOfCents(baseCents, RESERVE_PERCENT);
    return {
        grossCents: Number(grossCents),
        baseCents: Number(baseCents),
        reserveCents: Number(reserveCents),
        custodyCents: Number(baseCents - reserveCents),
        componentCents: Number(grossCents - baseCents),
        creditedCents: Number(grossCents - reserveCents),
    };
};
