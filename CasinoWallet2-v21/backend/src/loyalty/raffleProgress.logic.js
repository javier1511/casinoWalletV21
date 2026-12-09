// Progreso promocional, nunca saldo monetario. Todos los importes se expresan
// en centavos, independientemente de la cartera que produzca el evento.
export const raffleBases = Object.freeze({
    coin_in: "Coin In",
    machine_win: "Créditos redimibles agotados",
    total_deposits: "Depósitos recibidos",
});

const validCents = value => Number.isSafeInteger(value) && value >= 0;

export function calculateRaffleProgress({ rule, previousCents, eventCents, issuedCount = 0 }) {
    if (rule?.recurrence !== "per_threshold" || !Object.hasOwn(raffleBases, rule.threshold_parameter)) {
        throw new Error("RAFFLE_RULE_THRESHOLD_REQUIRED");
    }
    const thresholdCents = Math.round(Number(rule.threshold_amount) * 100);
    if (!validCents(thresholdCents) || !thresholdCents ||
        Math.abs(Number(rule.threshold_amount) * 100 - thresholdCents) > 0.000001 ||
        !validCents(previousCents) || !validCents(eventCents) || !validCents(issuedCount) ||
        !validCents(previousCents + eventCents) ||
        (rule.max_grants != null && (!Number.isSafeInteger(rule.max_grants) || rule.max_grants < 1))) {
        throw new Error("RAFFLE_INVALID_PROGRESS");
    }
    const availableCents = previousCents + eventCents;
    const limit = rule.max_grants == null ? Number.MAX_SAFE_INTEGER : Math.max(0, rule.max_grants - issuedCount);
    const folios = Math.min(Math.floor(availableCents / thresholdCents), limit);
    return {
        basis: rule.threshold_parameter,
        thresholdCents,
        folios,
        appliedCents: folios * thresholdCents,
        remainingCents: availableCents - folios * thresholdCents,
    };
}
