/* Puro y comprobable: el contador total avanza, nunca suma la misma apuesta dos veces. */
export function calculatePromotionWagerDelta({
    previousAttributedCents = 0,
    newAttributedCents,
    remainingCents,
    promotionStatus,
}) {
    if (
        ![previousAttributedCents, newAttributedCents, remainingCents].every(
            (value) => {
                return Number.isSafeInteger(value) && value >= 0;
            },
        )
    ) {
        throw new Error("PROMOTION_WAGER_AMOUNT_INVALID");
    }
    if (newAttributedCents < previousAttributedCents) {
        throw new Error("PROMOTION_WAGER_COUNTER_REGRESSED");
    }
    const newWagerCents = newAttributedCents - previousAttributedCents;
    return {
        newWagerCents,
        appliedCents:
            promotionStatus === "active"
                ? Math.min(newWagerCents, remainingCents)
                : 0,
    };
}
