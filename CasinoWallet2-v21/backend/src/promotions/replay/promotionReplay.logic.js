/* =========================================================
   CONTABILIDAD PURA DE GANANCIAS BLOQUEADAS REUTILIZABLES

   Calcula en centavos. No accede a SQLite ni ejecuta SAS.
   Un premio de capital promocional alimenta promotion_locked;
   un premio no aumenta wagering, una apuesta válida sí.
========================================================= */
import { recycledSourceForInterval } from "../../operations/sourceContinuity.js";
export const REPLAY_SOURCES = [
    "balance",
    "promotion",
    "promotion_locked",
    "courtesy",
    "promotion_withdrawable",
];
export const REPLAY_POLICY_VERSION = 1;

/* Convierte dinero monetario finito a centavos enteros exactos. */
export const toCents = (value) => {
    if (value === null || value === undefined || typeof value === "boolean") {
        throw new Error("PROMOTION_REPLAY_INVALID_AMOUNT");
    }
    const amount = Number(value);
    const cents = Math.round(amount * 100);
    if (
        !Number.isFinite(amount) ||
        !Number.isSafeInteger(cents) ||
        Math.abs(amount * 100 - cents) > 0.00001
    ) {
        throw new Error("PROMOTION_REPLAY_INVALID_AMOUNT");
    }
    return cents;
};

/* Construye un registro de las cinco fuentes internas con valor cero. */
export const emptySources = () => {
    return Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, 0];
        }),
    );
};

/* Suma únicamente las fuentes conocidas; no mezcla métricas con saldos. */
export const totalSources = (values) => {
    return REPLAY_SOURCES.reduce((total, source) => {
        return total + (values[source] ?? 0);
    }, 0);
};

/* =========================================================
   RECONSTRUIR INTERVALOS VERIFICADOS

   Entradas:
     loads: { source, amountCents, beforeInterval }.
   intervals: { wageredCents, wonCents, games? } en orden físico.
   games es el delta de juegos conservado en los medidores; permite
   reconocer reapuestas agregadas sólo si queda una fuente única.

   beforeInterval es el índice desde el que la carga YA estaba
   disponible. Lo calcula la capa de evidencia, no el navegador.

   Prioridad:
     principal balance -> capital promocional -> ganancias
     bloqueadas -> principal cortesía -> principal retirable.
     Después, premios reutilizables de las carteras ordinarias.

   El premio se atribuye a la fuente de la última apuesta
   observada del intervalo, igual que la política existente.
   No divide premios proporcionalmente. Una fuente explícita
   sólo se acepta por la capa que ya validó la evidencia.
========================================================= */
export const calculateReplayAttribution = ({ loads, intervals }) => {
    const principal = emptySources();
    const winnings = emptySources();
    const loaded = emptySources();
    const wagered = emptySources();
    const won = emptySources();
    const consumedPrincipal = emptySources();
    let lastWagerSource = null;
    let replayedLocked = 0;
    const assertCents = (value) => {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new Error("PROMOTION_REPLAY_INVALID_AMOUNT");
        }
    };
    for (const load of loads) {
        if (
            !REPLAY_SOURCES.includes(load.source) ||
            !Number.isInteger(load.beforeInterval) ||
            load.beforeInterval < 0 ||
            load.beforeInterval > intervals.length
        ) {
            throw new Error("PROMOTION_REPLAY_INVALID_LOAD");
        }
        assertCents(load.amountCents);
    }
    const applyLoads = (index) => {
        for (const load of loads.filter((item) => {
            return item.beforeInterval === index;
        })) {
            principal[load.source] += load.amountCents;
            loaded[load.source] += load.amountCents;
        }
    };
    const spend = (source, pending, useWinnings = false) => {
        const bag = useWinnings ? winnings : principal;
        const amount = Math.min(bag[source], pending);
        if (amount === 0) {
            return pending;
        }
        bag[source] -= amount;
        wagered[source] += amount;
        if (!useWinnings) {
            consumedPrincipal[source] += amount;
        }
        if (source === "promotion_locked") {
            replayedLocked += amount;
        }
        lastWagerSource = source;
        return pending - amount;
    };
    intervals.forEach((interval, index) => {
        applyLoads(index);
        assertCents(interval.wageredCents);
        assertCents(interval.wonCents);
        // Se demuestra con el estado ANTERIOR al consumo. Revisar después
        // de vaciar las carteras ocultaría una mezcla realmente ambigua.
        const recycledSource = recycledSourceForInterval({
            principal,
            winnings,
            wagered: interval.wageredCents,
            won: interval.wonCents,
            games: interval.games,
        });
        let pending = interval.wageredCents;
        for (const source of REPLAY_SOURCES) {
            pending = spend(source, pending);
            // Los premios promocionales pertenecen al mismo bloque
            // promocional y mantienen su restricción aunque se reapuesten.
            if (source === "promotion_locked") {
                pending = spend(source, pending, true);
            }
        }
        for (const source of [
            "balance",
            "courtesy",
            "promotion_withdrawable",
        ]) {
            pending = spend(source, pending, true);
        }
        if (pending > 0 && recycledSource) {
            // Sólo falta la parte reapostada de los premios de este tramo.
            // Registrar el premio una vez y consumir su parte reutilizada
            // conserva principal, wagering y saldo final sin inventar giros.
            won[recycledSource] += interval.wonCents;
            winnings[recycledSource] += interval.wonCents;
            pending = spend(recycledSource, pending, true);
            if (pending !== 0) {
                throw new Error(
                    "PROMOTION_REPLAY_INSUFFICIENT_OBSERVED_CREDIT",
                );
            }
            return;
        }
        if (pending !== 0) {
            throw new Error("PROMOTION_REPLAY_INSUFFICIENT_OBSERVED_CREDIT");
        }
        if (interval.wonCents > 0) {
            if (!lastWagerSource) {
                throw new Error("PROMOTION_REPLAY_PRIZE_WITHOUT_WAGER_SOURCE");
            }
            won[lastWagerSource] += interval.wonCents;
            const destination =
                lastWagerSource === "promotion"
                    ? "promotion_locked"
                    : lastWagerSource;
            winnings[destination] += interval.wonCents;
        }
    });
    applyLoads(intervals.length);
    const ending = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, principal[source] + winnings[source]];
        }),
    );
    const expected =
        totalSources(loaded) + totalSources(won) - totalSources(wagered);
    if (expected !== totalSources(ending)) {
        throw new Error("PROMOTION_REPLAY_CONSERVATION_FAILED");
    }
    return {
        loaded,
        wagered,
        won,
        principalRemaining: principal,
        consumedPrincipal,
        ending,
        lockedGenerated: won.promotion + won.promotion_locked,
        lockedReplayed: replayedLocked,
        eligibleWagered: wagered.promotion + wagered.promotion_locked,
    };
};

/* =========================================================
   VALIDAR ATRIBUCIÓN PROPUESTA O RECUPERADA

   Una aprobación no puede crear saldo, borrar apuestas ni
   transformar premios promocionales en efectivo. Comprueba
   las identidades completas, incluso sin cronología suficiente.
========================================================= */
export const validateReplayAllocation = ({
    loaded,
    wagered,
    won,
    expectedReturned,
}) => {
    for (const source of REPLAY_SOURCES) {
        for (const values of [loaded, wagered, won]) {
            if (!Number.isSafeInteger(values[source]) || values[source] < 0) {
                throw new Error("PROMOTION_REPLAY_INVALID_ALLOCATION");
            }
        }
    }
    if (!Number.isSafeInteger(expectedReturned) || expectedReturned < 0) {
        throw new Error("PROMOTION_REPLAY_INVALID_ALLOCATION");
    }
    for (const source of [
        "balance",
        "promotion",
        "courtesy",
        "promotion_withdrawable",
    ]) {
        if (
            loaded[source] === 0 &&
            (wagered[source] !== 0 || won[source] !== 0)
        ) {
            throw new Error("PROMOTION_REPLAY_UNFUNDED_SOURCE");
        }
    }
    if (
        loaded.promotion_locked + won.promotion === 0 &&
        (wagered.promotion_locked !== 0 || won.promotion_locked !== 0)
    ) {
        throw new Error("PROMOTION_REPLAY_UNFUNDED_SOURCE");
    }
    if (wagered.promotion > loaded.promotion) {
        throw new Error("PROMOTION_PRINCIPAL_WAGER_EXCEEDS_LOAD");
    }
    const ending = emptySources();
    for (const source of REPLAY_SOURCES) {
        ending[source] = loaded[source] + won[source] - wagered[source];
    }
    // Los premios del capital promocional pasan al suborigen bloqueado.
    ending.promotion -= won.promotion;
    ending.promotion_locked += won.promotion;
    if (
        REPLAY_SOURCES.some((source) => {
            return ending[source] < 0;
        }) ||
        totalSources(ending) !== expectedReturned
    ) {
        throw new Error("PROMOTION_REPLAY_CONSERVATION_FAILED");
    }
    const principalRemaining = Object.fromEntries(
        REPLAY_SOURCES.map((source) => {
            return [source, Math.max(0, loaded[source] - wagered[source])];
        }),
    );
    return {
        loaded,
        wagered,
        won,
        ending,
        principalRemaining,
        consumedPrincipal: Object.fromEntries(
            REPLAY_SOURCES.map((source) => {
                return [source, loaded[source] - principalRemaining[source]];
            }),
        ),
        lockedGenerated: won.promotion + won.promotion_locked,
        lockedReplayed: wagered.promotion_locked,
        eligibleWagered: wagered.promotion + wagered.promotion_locked,
    };
};
