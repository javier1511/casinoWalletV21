import {
    REPLAY_SOURCES,
    totalSources,
    validateReplayAllocation,
} from "../promotions/replay/promotionReplay.logic.js";
/* Contabilidad en centavos. No ejecuta SAS ni modifica SQLite. */
export const SOURCES = [
    "balance",
    "promotion",
    "courtesy",
    "promotion_withdrawable",
];
export const SOURCE_LABELS = {
    balance: "Balance",
    promotion: "Promoción",
    courtesy: "Cortesía",
    promotion_withdrawable: "Promoción retirable",
};
export const WALLET_COLUMNS = {
    balance: "balance",
    promotion: "promotion_balance",
    courtesy: "courtesy_balance",
    promotion_withdrawable: "promotion_withdrawable_balance",
};
export function cents(value) {
    if (
        value === null ||
        value === undefined ||
        value === "" ||
        typeof value === "boolean"
    ) {
        throw new Error("RESOLUTION_AMOUNT_INVALID");
    }
    const number = Number(value);
    const result = Math.round(number * 100);
    if (
        !Number.isFinite(number) ||
        !Number.isSafeInteger(result) ||
        Math.abs(number * 100 - result) > 0.00001
    ) {
        throw new Error("RESOLUTION_AMOUNT_INVALID");
    }
    return result;
}
const total = (record) => {
    return SOURCES.reduce((sum, source) => {
        return sum + record[source];
    }, 0);
};
const empty = () => {
    return Object.fromEntries(
        SOURCES.map((source) => {
            return [source, 0];
        }),
    );
};
export function sessionMoney(session, meters, unit) {
    if (!(unit > 0) || !Number.isFinite(unit)) {
        throw new Error("SESSION_ACCOUNTING_NOT_VERIFIED");
    }
    const deltas = {};
    for (const [key, field] of [
        ["coinIn", "coin_in_start"],
        ["coinOut", "coin_out_start"],
        ["gamesPlayed", "games_played_start"],
    ]) {
        if (
            !Number.isSafeInteger(meters?.[key]) ||
            !Number.isSafeInteger(session[field]) ||
            meters[key] < session[field]
        ) {
            throw new Error("SESSION_METERS_INCOMPLETE_OR_RESET");
        }
        deltas[key] = meters[key] - session[field];
    }
    const wagered = cents(deltas.coinIn * unit),
        won = cents(deltas.coinOut * unit);
    const loaded =
        total(
            Object.fromEntries(
                SOURCES.map((source) => {
                    return [source, cents(session[`${source}_used`])];
                }),
            ),
        ) + cents(session.promotion_locked_used || 0);
    const returned = loaded + won - wagered;
    if (returned < 0) {
        throw new Error("SESSION_CREDIT_CONSERVATION_FAILED");
    }
    return {
        loaded,
        wagered,
        won,
        win: wagered - won,
        returned,
        games: deltas.gamesPlayed,
        deltas,
    };
}

/* Propuesta, nunca evidencia por sí sola. La aprobación identifica su procedencia. */
export function proposeAllocation({
    session,
    money,
    automatic = null,
    overrides = null,
}) {
    if (Number(session.promotion_replay_version) === 1) {
        return proposeReplayAllocation({
            session,
            money,
            automatic,
            overrides,
        });
    }
    const loaded = Object.fromEntries(
        SOURCES.map((source) => {
            return [source, cents(session[`${source}_used`])];
        }),
    );
    let wagered = empty(),
        won = empty();
    let method = "administrative_priority";
    if (
        automatic?.coinInComplete &&
        automatic?.coinOutComplete &&
        automatic.endingCreditBySource
    ) {
        wagered = Object.fromEntries(
            SOURCES.map((source) => {
                return [source, cents(automatic.coinInBySource[source])];
            }),
        );
        won = Object.fromEntries(
            SOURCES.map((source) => {
                return [source, cents(automatic.coinOutBySource[source])];
            }),
        );
        method = "verified_timeline";
    } else {
        let pending = money.wagered;
        for (const source of SOURCES) {
            wagered[source] = Math.min(pending, loaded[source]);
            pending -= wagered[source];
        }
        const lastSource = [...SOURCES].reverse().find((source) => {
            return wagered[source] > 0;
        });
        if (lastSource) {
            won[lastSource] = money.won;
        }
        if (pending && lastSource && lastSource !== "promotion") {
            wagered[lastSource] += pending;
        } else if (pending) {
            throw new Error("SESSION_NEEDS_EXPLICIT_SOURCE_ALLOCATION");
        }
    }
    if (overrides) {
        if (
            typeof overrides !== "object" ||
            Array.isArray(overrides) ||
            Object.keys(overrides).some((key) => {
                return !SOURCES.includes(key);
            })
        ) {
            throw new Error("RESOLUTION_ALLOCATION_INVALID");
        }
        for (const source of SOURCES) {
            if (!overrides[source]) {
                throw new Error("RESOLUTION_ALLOCATION_INCOMPLETE");
            }
            wagered[source] = cents(overrides[source].wagered);
            won[source] = cents(overrides[source].won);
        }
        method = "administrative_attribution";
    }
    if (
        SOURCES.some((source) => {
            return (
                wagered[source] < 0 ||
                won[source] < 0 ||
                (loaded[source] === 0 && (wagered[source] || won[source]))
            );
        }) ||
        total(wagered) !== money.wagered ||
        total(won) !== money.won
    ) {
        throw new Error("RESOLUTION_SOURCE_TOTALS_MISMATCH");
    }
    const consumed = empty(),
        principal = empty(),
        ending = empty(),
        retainedWins = empty();
    for (const source of SOURCES) {
        consumed[source] = Math.min(loaded[source], wagered[source]);
        principal[source] = loaded[source] - consumed[source];
        ending[source] = loaded[source] + won[source] - wagered[source];
        if (
            ending[source] < 0 ||
            (source === "promotion" && wagered[source] > loaded[source])
        ) {
            throw new Error("RESOLUTION_SOURCE_CREDIT_NEGATIVE");
        }
        retainedWins[source] = ending[source] - principal[source];
    }
    const locked = retainedWins.promotion;
    if (total(ending) !== money.returned) {
        throw new Error("RESOLUTION_CREDIT_TOTAL_MISMATCH");
    }
    return {
        method,
        loaded,
        wagered,
        won,
        consumed,
        principal,
        ending,
        retainedWins,
        locked,
        attribution: {
            coinInBySource: Object.fromEntries(
                SOURCES.map((source) => {
                    return [source, wagered[source] / 100];
                }),
            ),
            coinOutBySource: Object.fromEntries(
                SOURCES.map((source) => {
                    return [source, won[source] / 100];
                }),
            ),
            coinInComplete: true,
            coinOutComplete: true,
            endingCreditBySource: Object.fromEntries(
                SOURCES.map((source) => {
                    return [
                        source,
                        (source === "promotion"
                            ? principal[source]
                            : ending[source]) / 100,
                    ];
                }),
            ),
            lockedPromotionWinnings: locked / 100,
            administrative: method !== "verified_timeline",
        },
    };
}
export function walletProposal({ client, promotion, progress, allocation }) {
    if (allocation.policyVersion === 1) {
        return replayWalletProposal({
            client,
            promotion,
            progress,
            allocation,
        });
    }
    const before = Object.fromEntries(
        SOURCES.map((source) => {
            return [source, cents(client[WALLET_COLUMNS[source]])];
        }),
    );
    const credited = {
        ...allocation.ending,
        promotion: allocation.principal.promotion,
    };
    const after = Object.fromEntries(
        SOURCES.map((source) => {
            return [source, before[source] + credited[source]];
        }),
    );
    const priorAttributed = Number(progress?.attributed_cents || 0);
    if (allocation.wagered.promotion < priorAttributed) {
        throw new Error("PROMOTION_WAGER_ALREADY_APPLIED_EXCEEDS_PROPOSAL");
    }
    const priorWagered = promotion ? cents(promotion.wagered_amount) : 0;
    const remaining = promotion ? cents(promotion.remaining_amount) : 0;
    const deltaWager =
        promotion?.status === "active"
            ? Math.min(
                  remaining,
                  allocation.wagered.promotion - priorAttributed,
              )
            : 0;
    let released = 0;
    const remainingAfter = remaining - deltaWager;
    if (
        promotion &&
        (promotion.status === "completed" || remainingAfter === 0) &&
        after.promotion === 0
    ) {
        released = cents(promotion.locked_winnings_amount) + allocation.locked;
        credited.promotion_withdrawable += released;
        after.promotion_withdrawable += released;
    }
    return {
        before,
        credited,
        after,
        lockedAdded: allocation.locked,
        released,
        wagering: {
            before: priorWagered,
            sessionAttributed: allocation.wagered.promotion,
            alreadyApplied: Number(progress?.applied_cents || 0),
            increase: deltaWager,
            after: priorWagered + deltaWager,
            remainingBefore: remaining,
            remainingAfter,
        },
    };
}

/* =========================================================
   PROPUESTA ADMINISTRATIVA CON GANANCIAS JUGABLES

   La evidencia automática mantiene prioridad. Si no permite
   reconstruir cada intervalo, una aprobación administrativa
   conserva su condición de decisión, nunca se presenta como SAS.
   No cambia promociones anteriores a la política versión 1.
========================================================= */
export function proposeReplayAllocation({
    session,
    money,
    automatic,
    overrides,
}) {
    const loaded = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, cents(session[`${source}_used`] || 0)];
        }),
    );
    const wagered = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, 0];
        }),
    );
    const won = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, 0];
        }),
    );
    let method = "administrative_priority";
    if (automatic?.coinInComplete && automatic?.coinOutComplete) {
        for (const source of REPLAY_SOURCES) {
            wagered[source] = cents(automatic.coinInBySource[source] || 0);
            won[source] = cents(automatic.coinOutBySource[source] || 0);
        }
        method = "verified_timeline";
    } else {
        let pending = money.wagered;
        for (const source of REPLAY_SOURCES) {
            wagered[source] = Math.min(pending, loaded[source]);
            pending -= wagered[source];
        }
        const last = [...REPLAY_SOURCES].reverse().find((source) => {
            return wagered[source] > 0;
        });
        if (last) {
            won[last] = money.won;
        }
        if (pending && last && last !== "promotion") {
            wagered[last] += pending;
        } else if (pending) {
            throw new Error("SESSION_NEEDS_EXPLICIT_SOURCE_ALLOCATION");
        }
    }
    if (overrides) {
        if (
            typeof overrides !== "object" ||
            Array.isArray(overrides) ||
            Object.keys(overrides).some((source) => {
                return !REPLAY_SOURCES.includes(source);
            })
        ) {
            throw new Error("RESOLUTION_ALLOCATION_INVALID");
        }
        for (const source of REPLAY_SOURCES) {
            if (!overrides[source]) {
                throw new Error("RESOLUTION_ALLOCATION_INCOMPLETE");
            }
            wagered[source] = cents(overrides[source].wagered);
            won[source] = cents(overrides[source].won);
        }
        method = "administrative_attribution";
    }
    if (
        totalSources(wagered) !== money.wagered ||
        totalSources(won) !== money.won
    ) {
        throw new Error("RESOLUTION_SOURCE_TOTALS_MISMATCH");
    }
    const result = validateReplayAllocation({
        loaded,
        wagered,
        won,
        expectedReturned: money.returned,
    });
    const asMoney = (values) => {
        return Object.fromEntries(
            REPLAY_SOURCES.map((source) => {
                return [source, values[source] / 100];
            }),
        );
    };
    return {
        method,
        policyVersion: 1,
        loaded,
        wagered,
        won,
        principal: result.principalRemaining,
        consumed: result.consumedPrincipal,
        ending: result.ending,
        locked: result.ending.promotion_locked,
        attribution: {
            coinInBySource: asMoney(wagered),
            coinOutBySource: asMoney(won),
            endingCreditBySource: asMoney(result.ending),
            coinInComplete: true,
            coinOutComplete: true,
            policyVersion: 1,
            lockedPromotionWinnings: result.ending.promotion_locked / 100,
            administrative: method !== "verified_timeline",
        },
    };
}

/* Calcula el antes/después sin escribir saldos ni liberar físicamente fondos. */
export function replayWalletProposal({
    client,
    promotion,
    progress,
    allocation,
}) {
    if (!promotion) {
        throw new Error("SESSION_PROMOTION_NOT_LINKED");
    }
    const before = Object.fromEntries(
        SOURCES.map((source) => {
            return [source, cents(client[WALLET_COLUMNS[source]])];
        }),
    );
    before.promotion_locked = cents(promotion.locked_winnings_amount);
    const credited = {
        ...allocation.ending,
    };
    const after = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, before[source] + credited[source]];
        }),
    );
    const eligible =
        allocation.wagered.promotion + allocation.wagered.promotion_locked;
    const previous = Number(progress?.attributed_cents || 0);
    if (eligible < previous) {
        throw new Error("PROMOTION_WAGER_ALREADY_APPLIED_EXCEEDS_PROPOSAL");
    }
    const remaining = cents(promotion.remaining_amount);
    const delta =
        promotion.status === "active"
            ? Math.min(remaining, eligible - previous)
            : 0;
    const remainingAfter = remaining - delta;
    // El llamador valida la CAMPAÑA con el día operativo. La función pura
    // no puede inferir vigencia de un antiguo valid_until individual.
    if (typeof promotion.campaign_expired !== "boolean") {
        throw new Error("CAMPAIGN_VALIDITY_REQUIRED_FOR_SETTLEMENT");
    }
    const expired = promotion.campaign_expired;
    let released = 0;
    if (
        !expired &&
        ["active", "completed"].includes(promotion.status) &&
        remainingAfter === 0 &&
        after.promotion === 0
    ) {
        released = after.promotion_locked;
        after.promotion_locked = 0;
        after.promotion_withdrawable += released;
        // Abono neto: una liberación puede disminuir el saldo bloqueado previo.
        credited.promotion_locked -= released;
        credited.promotion_withdrawable += released;
    }
    return {
        before,
        credited,
        after,
        released,
        lockedAdded: allocation.ending.promotion_locked,
        wagering: {
            before: cents(promotion.wagered_amount),
            sessionAttributed: eligible,
            principalAttributed: allocation.wagered.promotion,
            lockedAttributed: allocation.wagered.promotion_locked,
            alreadyApplied: Number(progress?.applied_cents || 0),
            increase: delta,
            after: cents(promotion.wagered_amount) + delta,
            remainingBefore: remaining,
            remainingAfter,
        },
    };
}
