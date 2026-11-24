import { sessionMeterFrames } from "./meterFrames.js";
import {
    stableSourceForWager,
    invariantSourceAcrossLoads,
    evidenceInstant,
} from "./sourceContinuity.js";
import { buildReplayMeterAttribution } from "../promotions/replay/promotionReplayAttribution.service.js";
import { loadEvidenceForSession } from "./loadEvidence.js";
import db from "../database/db.js";
import machineMetersRepository from "../gateway/machineMeters.repository.js";

// Reutiliza la MISMA distribución por fuente del cierre en la sesión activa.
// Nunca asigna coin-out proporcionalmente entre carteras.
const toMoney = (value) => {
    const amount = Number(value ?? 0);
    if (!Number.isFinite(amount)) {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    return Number(amount.toFixed(2));
};
const nullableNumber = (value) => {
    if (value === null || value === undefined) {
        return null;
    }
    const number = Number(value);
    if (!Number.isFinite(number)) {
        throw new Error("INVALID_METER_VALUE");
    }
    return number;
};
export const buildMeterSourceAttribution = ({
    session,
    fundLoads,
    coinInEnd,
    coinOutEnd,
    denomination,
    onReview = () => {},
}) => {
    const review = (code) => {
        onReview({
            code,
        });
        return null;
    };
    if (Number(session.promotion_replay_version) === 1) {
        return buildReplayMeterAttribution({
            session,
            fundLoads,
            coinInEnd,
            coinOutEnd,
            denomination,
            onReview,
        });
    }
    const startKey = evidenceInstant(session.created_at);
    if (!startKey || !Array.isArray(fundLoads) || fundLoads.length === 0) {
        return review("SOURCE_HISTORY_MISSING");
    }

    /*
     * IMPORTANTE:
     *
     * Las tres cargas AFT normalmente se completan antes de que
     * el jugador empiece a apostar. Por eso NO podemos considerar
     * "la última carga completada" como la fuente activa. Eso hacía
     * que toda la sesión terminara atribuida a courtesy.
     *
     * En su lugar mantenemos un bankroll virtual por fuente:
     *
     *     balance -> promotion -> courtesy
     *
     * Cada apuesta consume la primera fuente que todavía tenga
     * crédito.
     *
     * REGLA ESPECIAL DE PROMOCIÓN:
     * los premios generados por "promotion" NO regresan al bankroll
     * jugable. Se acumulan en una bolsa virtual bloqueada y solamente
     * se liberan cuando la promoción está completed y
     * clients.promotion_balance llega a 0.
     *
     * Los premios de balance/courtesy/promotion_withdrawable sí
     * regresan a su fuente y pueden volver a apostarse.
     */

    const fundPriority = [
        "balance",
        "promotion",
        "courtesy",
        "promotion_withdrawable",
    ];
    // Una carga físicamente completada puede contabilizarse horas después
    // si la actualización de la cartera falló. El primer recibo AFT conserva
    // mejor la secuencia que completed_date; no es un segundo despacho.
    const loadEvidence = new Map(
        db
            .prepare(
                `
        SELECT
            command_id,
            first_seen_at,
            state
        FROM
            sas_fund_load_confirmation_audit
        WHERE
            machine_session_id = ?
        `,
            )
            .all(session.id)
            .map((item) => {
                return [item.command_id, item];
            }),
    );
    /* Sólo recibos de la misma sesión pueden justificar una carga. */
    const physicalEvidence = new Map();
    for (const load of fundLoads) {
        try {
            physicalEvidence.set(
                load.id,
                loadEvidenceForSession(session, load),
            );
        } catch (error) {
            return review(error.message || "SOURCE_LOAD_EVIDENCE_INVALID");
        }
    }
    const loadEvents = [];
    for (const load of fundLoads) {
        const sources = [
            "balance",
            "promotion",
            "courtesy",
            "promotion_withdrawable",
        ];
        const parts = sources.filter(
            (source) => Number(load[`${source}_amount`]) > 0,
        );
        const total = parts.reduce(
            (sum, source) =>
                sum + Math.round(Number(load[`${source}_amount`]) * 100),
            0,
        );
        const key =
            evidenceInstant(physicalEvidence.get(load.id)?.confirmedAt) ??
            evidenceInstant(
                loadEvidence.get(load.gateway_command_id)?.first_seen_at,
            );
        if (
            !parts.length ||
            total !== Math.round(Number(load.requested_amount) * 100) ||
            !key ||
            key < startKey
        ) {
            return review("SOURCE_LOAD_TIME_OR_SOURCE_MISSING");
        }
        for (const source of parts) {
            loadEvents.push({
                key,
                source,
                amount: toMoney(load[`${source}_amount`]),
            });
        }
    }
    loadEvents.sort((first, second) => first.key.localeCompare(second.key));
    const nextSession = db
        .prepare(
            `
        SELECT
            created_at AS at
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND id <> ?
            AND julianday(created_at) > julianday(?)
        ORDER BY
            julianday(created_at)
        LIMIT
            1
        `,
        )
        .get(session.machine_id, session.id, session.created_at);
    const nextKey = evidenceInstant(nextSession?.at);
    /*
     * Un retiro ya reservado fija el límite de la evidencia de cierre.
     * No incorporar apuestas o premios posteriores al mismo retiro.
     */
    const frozen = session.cashout_transaction_id
        ? db
              .prepare(
                  `
        SELECT
            session_created_at,
            meters_json,
            created_at
        FROM
            session_cashout_snapshots
        WHERE
            session_id = ?
        `,
              )
              .get(session.id)
        : null;
    if (frozen && frozen.session_created_at !== session.created_at) {
        return review("SESSION_SNAPSHOT_IDENTITY_CONFLICT");
    }
    const frozenMeters = frozen ? JSON.parse(frozen.meters_json) : null;
    if (
        frozenMeters &&
        (frozenMeters.coinIn !== coinInEnd ||
            frozenMeters.coinOut !== coinOutEnd)
    ) {
        return review("SOURCE_CASHOUT_METERS_MISMATCH");
    }
    const endBound = frozen
        ? evidenceInstant(frozenMeters.updatedAt || frozen.created_at)
        : null;
    const insideSession = (key) => {
        return (
            key &&
            key >= startKey &&
            (!nextKey || key < nextKey) &&
            (!endBound || key <= endBound)
        );
    };
    const detailed = sessionMeterFrames(session);
    let snapshots = machineMetersRepository
        .findByMachineId(session.machine_id)
        .map((row) => {
            return {
                key: evidenceInstant(row.created_at),
                coinIn: nullableNumber(row.coin_in),
                coinOut: nullableNumber(row.coin_out),
                gamesPlayed: nullableNumber(row.games_played),
                id: Number(row.id ?? 0),
            };
        })
        .filter((row) => {
            return insideSession(row.key);
        })
        .sort((a, b) => {
            const byKey = a.key.localeCompare(b.key);
            if (byKey !== 0) {
                return byKey;
            } else {
                return a.id - b.id;
            }
        });
    /*
     * machine_meters sólo conserva parte de la telemetría. El expediente
     * de sesión guarda observaciones adicionales, incluidas lecturas sin
     * cambios que demuestran que la carga precedió al juego.
     */
    const observations = db
        .prepare(
            `
        SELECT
            observed_at,
            meters_json
        FROM
            machine_session_meter_observations
        WHERE
            session_id = ?
            AND machine_id = ?
        ORDER BY
            observed_at
        `,
        )
        .all(session.id, session.machine_id);
    for (const observation of observations) {
        const observed = JSON.parse(observation.meters_json);
        const key = evidenceInstant(observation.observed_at);
        if (
            insideSession(key) &&
            [observed?.coinIn, observed?.coinOut, observed?.gamesPlayed].every(
                (value) => {
                    return Number.isSafeInteger(value) && value >= 0;
                },
            )
        ) {
            snapshots.push({
                key,
                coinIn: observed.coinIn,
                coinOut: observed.coinOut,
                gamesPlayed: observed.gamesPlayed,
                id: 0,
            });
        }
    }
    if (detailed.length) {
        snapshots = detailed
            .filter((meters) => {
                return insideSession(meters.updatedAt);
            })
            .map((meters, id) => {
                return {
                    key: meters.updatedAt,
                    coinIn: meters.coinIn,
                    coinOut: meters.coinOut,
                    gamesPlayed: meters.gamesPlayed,
                    id,
                };
            });
    }
    for (const evidence of physicalEvidence.values()) {
        for (const meters of [evidence.metersBefore, evidence.metersAfter]) {
            const key = evidenceInstant(meters?.updatedAt);
            if (
                insideSession(key) &&
                Number.isSafeInteger(meters.coinIn) &&
                Number.isSafeInteger(meters.coinOut)
            ) {
                snapshots.push({
                    key,
                    coinIn: meters.coinIn,
                    coinOut: meters.coinOut,
                    gamesPlayed: nullableNumber(meters.gamesPlayed),
                    id: 0,
                });
            }
        }
    }
    if (frozenMeters && insideSession(endBound)) {
        snapshots.push({
            key: endBound,
            coinIn: coinInEnd,
            coinOut: coinOutEnd,
            gamesPlayed: nullableNumber(frozenMeters.gamesPlayed),
            id: Number.MAX_SAFE_INTEGER,
        });
    }
    snapshots.sort((a, b) => {
        return a.key.localeCompare(b.key) || a.id - b.id;
    });
    const finalSnapshotIndex = snapshots
        .map((row, index) => {
            return {
                row,
                index,
            };
        })
        .filter(({ row }) => {
            const sameCoinIn = coinInEnd === null || row.coinIn === coinInEnd;
            const sameCoinOut =
                coinOutEnd === null || row.coinOut === coinOutEnd;
            return sameCoinIn && sameCoinOut;
        })
        .map(({ index }) => {
            return index;
        })
        .pop();
    if (finalSnapshotIndex !== undefined) {
        snapshots = snapshots.slice(0, finalSnapshotIndex + 1);
    }
    if (finalSnapshotIndex === undefined) {
        return review("SOURCE_FINAL_READING_MISSING");
    }
    const endKey = snapshots[snapshots.length - 1].key;
    const points = [
        {
            key: startKey,
            coinIn: nullableNumber(session.coin_in_start),
            coinOut: nullableNumber(session.coin_out_start),
            gamesPlayed: nullableNumber(session.games_played_start),
            isStart: true,
        },
        ...snapshots,
        {
            key: endKey,
            coinIn: nullableNumber(coinInEnd),
            coinOut: nullableNumber(coinOutEnd),
            gamesPlayed: snapshots.at(-1)?.gamesPlayed ?? null,
            isEnd: true,
        },
    ];
    const compactPoints = [];
    for (const point of points) {
        if (point.coinIn === null && point.coinOut === null) {
            continue;
        }
        const previous = compactPoints[compactPoints.length - 1];
        // Conservar lecturas estables en HORAS diferentes: prueban que no hubo
        // apuestas entre ellas y permiten separar cargas AFT intermedias.
        // Solo deduplicar lecturas idénticas del MISMO instante.
        if (
            previous &&
            previous.key === point.key &&
            previous.coinIn === point.coinIn &&
            previous.coinOut === point.coinOut &&
            previous.gamesPlayed === point.gamesPlayed
        ) {
            if (point.isEnd) {
                previous.isEnd = true;
            }
            continue;
        }
        compactPoints.push(point);
    }
    if (compactPoints.length < 2) {
        return null;
    }
    const coinInBySource = {
        balance: 0,
        promotion: 0,
        courtesy: 0,
        promotion_withdrawable: 0,
    };
    const coinOutBySource = {
        balance: 0,
        promotion: 0,
        courtesy: 0,
        promotion_withdrawable: 0,
    };

    /*
     * PRINCIPAL VS GANANCIAS RE-JUGABLES
     *
     * No mezclamos ambos saldos. Antes, una ganancia de balance volvía
     * a sourceCredit.balance y podía seguir consumiéndose antes de llegar
     * a promotion, aunque el principal original de balance ya se hubiera
     * agotado.
     *
     * Regla:
     *   1) Consumir una sola vez el principal cargado:
     *      balance -> promotion -> courtesy -> promotion_withdrawable.
     *   2) Solo después de agotar TODO el principal se reutilizan
     *      ganancias disponibles de wallets no promocionales.
     *   3) Ganancias de promotion nunca regresan al bankroll jugable;
     *      quedan locked.
     */
    const principalCredit = {
        balance: 0,
        promotion: 0,
        courtesy: 0,
        promotion_withdrawable: 0,
    };
    const replayableWinningsCredit = {
        balance: 0,
        promotion: 0,
        courtesy: 0,
        promotion_withdrawable: 0,
    };
    let lockedPromotionWinnings = 0;
    let nextLoadIndex = 0;
    let attributedCoinInUnits = 0;
    let attributedCoinOutUnits = 0;
    const applyLoadsThrough = (key) => {
        while (
            nextLoadIndex < loadEvents.length &&
            loadEvents[nextLoadIndex].key <= key
        ) {
            const load = loadEvents[nextLoadIndex];
            principalCredit[load.source] = toMoney(
                principalCredit[load.source] + load.amount,
            );
            nextLoadIndex += 1;
        }
    };
    const allocateWager = (amount) => {
        const allocation = {
            balance: 0,
            promotion: 0,
            courtesy: 0,
            promotion_withdrawable: 0,
        };
        let remaining = toMoney(amount);
        let activeSource = null;

        /* 1) Consumir principal cargado una sola vez. */
        for (const source of fundPriority) {
            if (remaining <= 0) {
                break;
            }
            const available = toMoney(principalCredit[source]);
            if (available <= 0) {
                continue;
            }
            const used = toMoney(Math.min(available, remaining));
            allocation[source] = toMoney(allocation[source] + used);
            principalCredit[source] = toMoney(principalCredit[source] - used);
            remaining = toMoney(remaining - used);
            activeSource = source;
        }

        /*
         * 2) Solo después del principal se pueden volver a apostar
         * ganancias no promocionales que sigan disponibles.
         */
        if (remaining > 0) {
            const replayPriority = [
                "balance",
                "courtesy",
                "promotion_withdrawable",
            ];
            for (const source of replayPriority) {
                if (remaining <= 0) {
                    break;
                }
                const available = toMoney(replayableWinningsCredit[source]);
                if (available <= 0) {
                    continue;
                }
                const used = toMoney(Math.min(available, remaining));
                allocation[source] = toMoney(allocation[source] + used);
                replayableWinningsCredit[source] = toMoney(
                    replayableWinningsCredit[source] - used,
                );
                remaining = toMoney(remaining - used);
                activeSource = source;
            }
        }
        return {
            allocation,
            activeSource,
            unallocated: remaining,
        };
    };
    const allocateWin = (amount, wagerAllocation, activeSource = null) => {
        const winAmount = toMoney(amount);

        /*
         * Si un intervalo cruza fuentes NO repartimos el premio
         * proporcionalmente. El premio pertenece a la fuente activa de la
         * última apuesta del intervalo. Esto evita partir premios de
         * promotion entre balance/promotion.
         */
        let source = activeSource;
        if (!source || toMoney(wagerAllocation[source]) <= 0) {
            source =
                [...fundPriority].reverse().find((candidate) => {
                    return toMoney(wagerAllocation[candidate]) > 0;
                }) ?? null;
        }
        if (!source) {
            return winAmount;
        }
        coinOutBySource[source] = toMoney(coinOutBySource[source] + winAmount);
        if (source === "promotion") {
            lockedPromotionWinnings = toMoney(
                lockedPromotionWinnings + winAmount,
            );
        } else {
            replayableWinningsCredit[source] = toMoney(
                replayableWinningsCredit[source] + winAmount,
            );
        }
        return 0;
    };
    let lastWagerAllocation = null;
    let lastPrizeSource = null;
    applyLoadsThrough(compactPoints[0].key);
    for (let index = 1; index < compactPoints.length; index += 1) {
        const previous = compactPoints[index - 1];
        const current = compactPoints[index];

        /*
         * Cargas que se completaron desde el snapshot anterior ya están
         * disponibles para las jugadas observadas en el snapshot actual.
         */
        // Si una carga cambió la fuente jugable DENTRO de un intervalo con
        // apuestas, los medidores no indican cuándo ocurrió cada apuesta.
        // No dividir un mismo intervalo entre dos carteras por conjetura.
        const loadWithinInterval = loadEvents.some((load) => {
            return load.key > previous.key && load.key <= current.key;
        });
        if (
            ![
                previous.coinIn,
                current.coinIn,
                previous.coinOut,
                current.coinOut,
            ].every((value) => {
                return Number.isSafeInteger(value) && value >= 0;
            })
        ) {
            return review("SOURCE_METERS_INCOMPLETE");
        }
        const wagerUnits = current.coinIn - previous.coinIn;
        const games =
            previous.gamesPlayed !== null && current.gamesPlayed !== null
                ? current.gamesPlayed - previous.gamesPlayed
                : null;
        if (games !== null && games < 0) {
            return review("SOURCE_GAMES_RESET");
        }
        if (
            loadWithinInterval &&
            previous.coinIn != null &&
            current.coinIn != null &&
            wagerUnits > 0
        ) {
            const insideLoads = loadEvents.filter((load) => {
                return load.key > previous.key && load.key <= current.key;
            });
            /* No comparar el reloj del evento recibido en Windows con el
         reloj de despacho de Raspberry para inventar una secuencia.
         Si todos los órdenes posibles dejan la misma fuente, basta
         la prueba de prioridad y capital sin suponer cuándo se apostó. */
            const invariant = invariantSourceAcrossLoads({
                principal: principalCredit,
                winnings: replayableWinningsCredit,
                wagered: toMoney(wagerUnits * denomination),
                loads: insideLoads,
                replay: false,
            });
            if (!invariant) {
                return review("SOURCE_LOAD_OVERLAPS_UNOBSERVED_GAME");
            }
        }
        applyLoadsThrough(current.key);
        const stableSource =
            wagerUnits > 0
                ? stableSourceForWager({
                      principal: principalCredit,
                      winnings: replayableWinningsCredit,
                      wagered: toMoney(wagerUnits * denomination),
                      replay: false,
                  })
                : null;
        let wagerAllocation = {
            balance: 0,
            promotion: 0,
            courtesy: 0,
            promotion_withdrawable: 0,
        };
        if (previous.coinIn !== null && current.coinIn !== null) {
            const delta = current.coinIn - previous.coinIn;
            if (delta < 0) {
                return null;
            }
            if (delta > 0) {
                const wagerAmount = toMoney(delta * denomination);
                const wagerResult = allocateWager(wagerAmount);
                if (wagerResult.unallocated > 0) {
                    /*
                     * Faltan snapshots para reconstruir con seguridad.
                     * Dejamos que el cierre use su fallback legacy.
                     */
                    return null;
                }
                wagerAllocation = wagerResult.allocation;
                wagerAllocation.__activeSource = wagerResult.activeSource;
                /* Un premio con varios giros no se adjudica a la última cartera
           por conveniencia. Sólo si la fuente es invariable o hay un giro. */
                lastPrizeSource =
                    stableSource ||
                    (games === 1 ? wagerResult.activeSource : null);
                lastWagerAllocation = wagerAllocation;
                for (const source of fundPriority) {
                    coinInBySource[source] = toMoney(
                        coinInBySource[source] + wagerAllocation[source],
                    );
                }
                attributedCoinInUnits += delta;
            }
        }
        if (previous.coinOut !== null && current.coinOut !== null) {
            const delta = current.coinOut - previous.coinOut;
            if (delta < 0) {
                return null;
            }
            if (delta > 0) {
                const winAmount = toMoney(delta * denomination);
                if (!lastPrizeSource || !lastWagerAllocation) {
                    return review("SOURCE_PRIZE_ORIGIN_AMBIGUOUS");
                }
                /* Coin-out puede llegar en una lectura posterior a coin-in.
           Conservar la fuente ya demostrada sin volver a sumar apuestas. */
                const unallocatedWin = allocateWin(
                    winAmount,
                    lastWagerAllocation,
                    lastPrizeSource,
                );
                if (unallocatedWin > 0) {
                    /*
                     * Hubo coin-out sin coin-in observable en el mismo
                     * intervalo. No inventamos la fuente.
                     */
                    return null;
                }
                attributedCoinOutUnits += delta;
            }
        }
    }
    /* Cargas posteriores a la última lectura no son saldo reconstruido. */
    if (nextLoadIndex !== loadEvents.length) {
        return review("SOURCE_LOAD_AFTER_LAST_READING");
    }
    const expectedCoinInUnits =
        nullableNumber(coinInEnd) !== null &&
        nullableNumber(session.coin_in_start) !== null
            ? nullableNumber(coinInEnd) - nullableNumber(session.coin_in_start)
            : null;
    const expectedCoinOutUnits =
        nullableNumber(coinOutEnd) !== null &&
        nullableNumber(session.coin_out_start) !== null
            ? nullableNumber(coinOutEnd) -
              nullableNumber(session.coin_out_start)
            : null;
    const coinInComplete =
        expectedCoinInUnits !== null &&
        attributedCoinInUnits === expectedCoinInUnits;
    const coinOutComplete =
        expectedCoinOutUnits !== null &&
        attributedCoinOutUnits === expectedCoinOutUnits;
    return {
        coinInBySource: coinInComplete ? coinInBySource : null,
        coinOutBySource: coinOutComplete ? coinOutBySource : null,
        coinInComplete,
        coinOutComplete,
        endingCreditBySource:
            coinInComplete && coinOutComplete
                ? {
                      balance: toMoney(
                          principalCredit.balance +
                              replayableWinningsCredit.balance,
                      ),
                      promotion: toMoney(principalCredit.promotion),
                      courtesy: toMoney(
                          principalCredit.courtesy +
                              replayableWinningsCredit.courtesy,
                      ),
                      promotion_withdrawable: toMoney(
                          principalCredit.promotion_withdrawable +
                              replayableWinningsCredit.promotion_withdrawable,
                      ),
                  }
                : null,
        lockedPromotionWinnings:
            coinInComplete && coinOutComplete
                ? toMoney(lockedPromotionWinnings)
                : null,
        loadEvents: loadEvents.length,
        meterPoints: compactPoints.length,
    };
};
