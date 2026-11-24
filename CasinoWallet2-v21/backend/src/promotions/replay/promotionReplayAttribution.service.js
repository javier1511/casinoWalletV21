import { sessionMeterFrames } from "../../operations/meterFrames.js";
import {
    stableSourceForWager,
    recycledSourceForInterval,
    invariantSourceAcrossLoads,
    confirmedGameBoundary,
    evidenceInstant,
} from "../../operations/sourceContinuity.js";
import db from "../../database/db.js";
import { loadEvidenceForSession } from "../../operations/loadEvidence.js";
import {
    REPLAY_SOURCES,
    toCents,
    calculateReplayAttribution,
} from "./promotionReplay.logic.js";

/* =========================================================
   ATRIBUCIÓN CON CRONOLOGÍA DE LA SESIÓN

   Combina pruebas AFT, medidores y comienzos de juego. Nunca
   usa completed_at del asiento tardío como fecha física.
   No toma lecturas posteriores al inicio de otra sesión.

   Devuelve null si la evidencia no permite ordenar una carga
   y una apuesta. El cierre conserva entonces el recibo y la
   alerta para la aprobación administrativa ya existente.
========================================================= */
export const buildReplayMeterAttribution = ({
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
    try {
        if (
            session.promotion_replay_version !== 1 ||
            !Number.isFinite(denomination) ||
            denomination <= 0
        ) {
            return null;
        }
        const started = Date.parse(evidenceInstant(session.created_at));
        const next = db
            .prepare(
                `
        SELECT
            created_at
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
        const until = next?.created_at
            ? Date.parse(evidenceInstant(next.created_at))
            : Infinity;
        /* El recibo confirmado debe conservar el corte original, no
       incorporar nuevas lecturas de juego posteriores al retiro. */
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
        const closeAt = frozen
            ? Date.parse(
                  evidenceInstant(frozenMeters.updatedAt || frozen.created_at),
              )
            : Infinity;
        const evidence = fundLoads
            .flatMap((load) => {
                const sources = REPLAY_SOURCES.filter((source) => {
                    return Number(load[`${source}_amount`] || 0) > 0;
                });
                if (
                    sources.length === 0 ||
                    sources.reduce(
                        (sum, source) =>
                            sum + toCents(load[`${source}_amount`]),
                        0,
                    ) !== toCents(load.requested_amount)
                ) {
                    throw new Error("PROMOTION_REPLAY_INVALID_LOAD");
                }
                const proof = loadEvidenceForSession(session, load);
                const at = Date.parse(evidenceInstant(proof.confirmedAt));
                if (
                    !Number.isFinite(at) ||
                    at < started ||
                    at >= until ||
                    at > closeAt
                ) {
                    throw new Error("PROMOTION_REPLAY_LOAD_TIME_UNKNOWN");
                }
                return sources.map((source) => ({
                    load,
                    proof,
                    at,
                    source,
                    key: `${load.id}:${source}`,
                    amountCents: toCents(load[`${source}_amount`]),
                }));
            })
            .sort((a, b) => {
                return a.at - b.at;
            });
        const points = [
            {
                at: started,
                coinIn: session.coin_in_start,
                coinOut: session.coin_out_start,
                games: session.games_played_start,
            },
        ];
        const addPoint = (at, meters) => {
            const time = Date.parse(evidenceInstant(at));
            if (
                !Number.isFinite(time) ||
                time < started ||
                time >= until ||
                time > closeAt
            ) {
                return;
            }
            if (
                ![meters?.coinIn, meters?.coinOut, meters?.gamesPlayed].every(
                    (value) => {
                        return Number.isSafeInteger(value) && value >= 0;
                    },
                )
            ) {
                return;
            }
            points.push({
                at: time,
                coinIn: meters.coinIn,
                coinOut: meters.coinOut,
                games: meters.gamesPlayed,
            });
        };
        const observed = db
            .prepare(
                `
        SELECT
            meters_json,
            observed_at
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
        for (const row of observed) {
            addPoint(row.observed_at, JSON.parse(row.meters_json));
        }
        const rows = db
            .prepare(
                `
        SELECT
            coin_in,
            coin_out,
            games_played,
            created_at
        FROM
            machine_meters
        WHERE
            machine_id = ?
            AND created_at >= ?
        ORDER BY
            created_at,
            id
        `,
            )
            .all(session.machine_id, session.created_at);
        for (const row of rows) {
            addPoint(row.created_at, {
                coinIn: row.coin_in,
                coinOut: row.coin_out,
                gamesPlayed: row.games_played,
            });
        }
        const detailed = sessionMeterFrames(session);
        if (detailed.length) {
            points.splice(1);
            for (const meters of detailed) {
                addPoint(meters.updatedAt, meters);
            }
        }
        for (const item of evidence) {
            for (const meters of [
                item.proof.metersBefore,
                item.proof.metersAfter,
            ]) {
                if (meters) {
                    addPoint(meters.updatedAt, meters);
                }
            }
        }
        if (frozenMeters) {
            addPoint(frozenMeters.updatedAt || frozen.created_at, frozenMeters);
        }
        points.sort((a, b) => {
            return a.at - b.at;
        });

        // Conservar puntos estables de instantes distintos: prueban la
        // ausencia de apuestas entre cargas; no deduplicar por importe.
        const compact = points.filter((point, index) => {
            const prior = points[index - 1];
            return (
                !prior ||
                prior.at !== point.at ||
                prior.coinIn !== point.coinIn ||
                prior.coinOut !== point.coinOut ||
                prior.games !== point.games
            );
        });
        const endIndexes = compact
            .map((point, index) => {
                return {
                    point,
                    index,
                };
            })
            .filter(({ point }) => {
                return (
                    point.coinIn === coinInEnd && point.coinOut === coinOutEnd
                );
            });
        if (!endIndexes.length) {
            return review("SOURCE_FINAL_READING_MISSING");
        }
        const usedPoints = compact.slice(0, endIndexes.at(-1).index + 1);
        const gameStarts = db
            .prepare(
                `
        SELECT
            created_at
        FROM
            sas_events
        WHERE
            machine_id = ?
            AND created_at >= ?
            AND (
                event_name = 'GAME_START'
                OR event_code = '7E'
            )
        ORDER BY
            created_at,
            id
        `,
            )
            .all(session.machine_id, session.created_at)
            .map((row) => {
                return Date.parse(evidenceInstant(row.created_at));
            });
        const loads = [];
        const intervals = [];
        const applied = new Set();
        let lastPrizeSourceProven = false;
        for (let index = 1; index < usedPoints.length; index += 1) {
            const previous = usedPoints[index - 1];
            const current = usedPoints[index];
            const coinIn = current.coinIn - previous.coinIn;
            const coinOut = current.coinOut - previous.coinOut;
            const games = current.games - previous.games;
            if (coinIn < 0 || coinOut < 0 || games < 0) {
                return review("SOURCE_METERS_RESET");
            }
            const incoming = evidence.filter((item) => {
                return !applied.has(item.key) && item.at <= current.at;
            });
            const inside = incoming.filter((item) => {
                return item.at > previous.at;
            });
            if (inside.length && coinIn > 0) {
                // Puede haber un único muestreo después de varias cargas.
                // Sólo usar GAME_START si están todos los giros del intervalo
                // y ninguno comenzó antes de la última carga involucrada.
                const starts = gameStarts.filter((at) => {
                    return at > previous.at && at <= current.at;
                });
                const before = calculateReplayAttribution({
                    loads,
                    intervals,
                });
                const winnings = Object.fromEntries(
                    REPLAY_SOURCES.map((source) => {
                        return [
                            source,
                            before.ending[source] -
                                before.principalRemaining[source],
                        ];
                    }),
                );
                const initialPrincipal = {
                    ...before.principalRemaining,
                };
                for (const item of incoming.filter((item) => {
                    return item.at <= previous.at;
                })) {
                    initialPrincipal[item.source] += item.amountCents;
                }
                const invariant = invariantSourceAcrossLoads({
                    principal: initialPrincipal,
                    winnings,
                    wagered: toCents(coinIn * denomination),
                    loads: inside
                        .sort((a, b) => {
                            return a.at - b.at;
                        })
                        .map((item) => {
                            return {
                                source: item.source,
                                amount: item.amountCents,
                                at: item.at,
                            };
                        }),
                    replay: true,
                });
                if (
                    !invariant &&
                    !confirmedGameBoundary(
                        games,
                        starts,
                        inside.map((item) => {
                            return item.at;
                        }),
                    )
                ) {
                    return review("SOURCE_LOAD_OVERLAPS_UNOBSERVED_GAME");
                }
            }
            for (const item of incoming) {
                loads.push({
                    source: item.source,
                    amountCents: item.amountCents,
                    beforeInterval: intervals.length,
                });
                applied.add(item.key);
            }
            if (coinIn > 0) {
                // Varios giros conservan su origen cuando el volumen cabe
                // en la primera fuente o sólo queda una fuente que puede
                // reutilizar sus propios premios. El conteo nunca autoriza
                // repartir premios entre carteras diferentes.
                lastPrizeSourceProven = games === 1;
                if (!lastPrizeSourceProven) {
                    const before = calculateReplayAttribution({
                        loads,
                        intervals,
                    });
                    const winnings = Object.fromEntries(
                        REPLAY_SOURCES.map((source) => {
                            return [
                                source,
                                before.ending[source] -
                                    before.principalRemaining[source],
                            ];
                        }),
                    );
                    lastPrizeSourceProven = Boolean(
                        stableSourceForWager({
                            principal: before.principalRemaining,
                            winnings,
                            wagered: toCents(coinIn * denomination),
                            replay: true,
                        }) ||
                        recycledSourceForInterval({
                            principal: before.principalRemaining,
                            winnings,
                            wagered: toCents(coinIn * denomination),
                            won: toCents(coinOut * denomination),
                            games,
                        }),
                    );
                }
            }
            // El cálculo puro conserva la última fuente entre lecturas.
            // Un premio posterior sólo puede utilizarla si estaba probada.
            if (coinOut > 0 && !lastPrizeSourceProven) {
                return review("SOURCE_PRIZE_ORIGIN_AMBIGUOUS");
            }
            intervals.push({
                wageredCents: toCents(coinIn * denomination),
                wonCents: toCents(coinOut * denomination),
                games,
            });
        }
        // Una sesión sin juego también devuelve cargas confirmadas.
        for (const item of evidence.filter((entry) => {
            return !applied.has(entry.key);
        })) {
            if (
                coinInEnd !== session.coin_in_start ||
                coinOutEnd !== session.coin_out_start
            ) {
                return null;
            }
            loads.push({
                source: item.source,
                amountCents: item.amountCents,
                beforeInterval: intervals.length,
            });
        }
        const result = calculateReplayAttribution({
            loads,
            intervals,
        });
        const asMoney = (values) => {
            return Object.fromEntries(
                REPLAY_SOURCES.map((source) => {
                    return [source, values[source] / 100];
                }),
            );
        };
        return {
            coinInBySource: asMoney(result.wagered),
            coinOutBySource: asMoney(result.won),
            endingCreditBySource: asMoney(result.ending),
            principalRemainingBySource: asMoney(result.principalRemaining),
            coinInComplete: true,
            coinOutComplete: true,
            lockedPromotionWinnings: result.ending.promotion_locked / 100,
            replay: result,
            policyVersion: 1,
            loadEvents: loads.length,
            meterPoints: usedPoints.length,
        };
    } catch (error) {
        if (error.code === "SQLITE_ERROR") {
            throw error;
        }
        return review(error.message || "SOURCE_HISTORY_INCOMPLETE");
    }
};
