import { validateHistoricalAccounting } from "./historicalAccounting.js";
import db from "../database/db.js";
import {
    mergeSasTelemetry,
    observedMeterMetrics,
} from "./telemetrySnapshot.js";
import { buildMeterSourceAttribution } from "./sourceAttribution.js";
import { registerPromotionWagerProgress } from "../promotions/promotionWagerProgress.service.js";
export function readJson(value, fallback = null) {
    try {
        if (value) {
            return JSON.parse(value);
        } else {
            return fallback;
        }
    } catch {
        return fallback;
    }
}
export function latestTelemetry(machineId) {
    const row = db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_telemetry
        WHERE
            machine_id = ?
        `,
        )
        .get(machineId);
    if (row) {
        return {
            ...readJson(row.payload_json, {}),
            receivedAt: row.received_at,
        };
    } else {
        return null;
    }
}
export function saveMachineTelemetry(
    machineId,
    sas,
    { applyWagering = true } = {},
) {
    const progressChecks = [];
    const receivedAt = new Date().toISOString();
    // Algunos endpoints SAS envían únicamente medidores. Conservar LP1F y
    // LP74 verificados anteriores con su fecha real, nunca como lectura nueva.
    const previous = latestTelemetry(machineId);
    const payload = mergeSasTelemetry(previous, sas, receivedAt);
    const { accounting, credit } = payload;
    const json = JSON.stringify(payload);
    const observedAt = payload.meters?.updatedAt || sas.lastSeenAt || null;
    db.transaction(() => {
        db.prepare(
            `
        INSERT INTO
            machine_telemetry
        VALUES
            (?, ?, ?, ?)
        ON CONFLICT (machine_id) DO UPDATE
        SET
            payload_json = excluded.payload_json,
            observed_at = excluded.observed_at,
            received_at = excluded.received_at
        `,
        ).run(machineId, json, observedAt, receivedAt);
        if (observedAt && Number.isFinite(Date.parse(observedAt))) {
            db.prepare(
                `
        INSERT OR IGNORE INTO
            machine_telemetry_history (machine_id, observed_at, received_at, payload_json)
        VALUES
            (?, ?, ?, ?)
        `,
            ).run(machineId, observedAt, receivedAt, json);
            // El historial de la sesión no depende del éxito del retiro.
            // Guardar cada lectura sin tocar balances ni campos finales contables.
            // La asociación es sólo operacional; NO acredita una transferencia.
            // Si hay dos sesiones activas en la misma máquina no atribuir
            // automáticamente estos contadores a una sola persona.
            const activeSessions = db
                .prepare(
                    `
        SELECT
            id
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND status = 'active'
        ORDER BY
            id DESC
        LIMIT
            2
        `,
                )
                .all(machineId);
            const active =
                activeSessions.length === 1 ? activeSessions[0] : null;
            if (
                active &&
                sas.meters &&
                ["coinIn", "coinOut", "gamesPlayed"].every((key) => {
                    return (
                        Number.isSafeInteger(sas.meters[key]) &&
                        sas.meters[key] >= 0
                    );
                })
            ) {
                const previous = db
                    .prepare(
                        `
        SELECT
            meters_json,
            observed_at
        FROM
            machine_session_meter_observations
        WHERE
            session_id = ?
        ORDER BY
            observed_at DESC
        LIMIT
            1
        `,
                    )
                    .get(active.id);
                const lastMeters = readJson(previous?.meters_json);
                const changed =
                    !lastMeters ||
                    ["coinIn", "coinOut", "gamesPlayed"].some((key) => {
                        return lastMeters[key] !== sas.meters[key];
                    });
                const elapsed =
                    Date.parse(observedAt) - Date.parse(previous?.observed_at);
                // Evita duplicar cientos de millones de lecturas idénticas en 300 máquinas.
                // Conserva cambios y al menos una fotografía cada diez minutos.
                if (changed || !Number.isFinite(elapsed) || elapsed >= 600000) {
                    db.prepare(
                        `
        INSERT OR IGNORE INTO
            machine_session_meter_observations (
                session_id,
                machine_id,
                observed_at,
                received_at,
                meters_json,
                accounting_json,
                credit_json
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?)
        `,
                    ).run(
                        active.id,
                        machineId,
                        observedAt,
                        receivedAt,
                        JSON.stringify(sas.meters),
                        accounting ? JSON.stringify(accounting) : null,
                        credit ? JSON.stringify(credit) : null,
                    );
                }
                // Persistir también los CONTADORES e indicadores observados en
                // machine_sessions, aunque luego falle la operación de cartera.
                // Ningún campo de contabilidad definitiva se altera aquí.
                const session = db
                    .prepare(
                        `
        SELECT
            id,
            created_at,
            coin_in_start,
            coin_out_start,
            games_played_start
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
                    )
                    .get(active.id);
                const baseline = db
                    .prepare(
                        `
        SELECT
            accounting_json
        FROM
            session_operating_context
        WHERE
            session_id = ?
        `,
                    )
                    .get(active.id);
                const openingAccounting = readJson(baseline?.accounting_json);
                const accountingAge =
                    Date.parse(observedAt) - Date.parse(accounting?.updatedAt);
                const recentAccounting =
                    accounting?.verified &&
                    Number.isFinite(accountingAge) &&
                    accountingAge >= 0 &&
                    accountingAge < 90000
                        ? accounting
                        : null;
                const metrics = observedMeterMetrics({
                    session,
                    meters: sas.meters,
                    openingAccounting,
                    currentAccounting: accounting,
                    currentFresh: Boolean(recentAccounting),
                });
                const validDeltas = Object.values(metrics.deltas).every(
                    (value) => {
                        return value !== null;
                    },
                );
                if (Date.parse(observedAt) >= Date.parse(session.created_at)) {
                    db.prepare(
                        `
        UPDATE machine_sessions
        SET
            observed_coin_in_end = ?,
            observed_coin_out_end = ?,
            observed_games_played_end = ?,
            observed_coin_in_delta = ?,
            observed_coin_out_delta = ?,
            observed_games_played_delta = ?,
            observed_coin_in_amount = ?,
            observed_coin_out_amount = ?,
            observed_machine_win = ?,
            observed_accounting_value = ?,
            observed_metrics_status = ?,
            observed_at = ?
        WHERE
            id = ?
            AND status = 'active'
            AND (
                observed_at IS NULL
                OR observed_at <= ?
            )
        `,
                    ).run(
                        sas.meters.coinIn,
                        sas.meters.coinOut,
                        sas.meters.gamesPlayed,
                        validDeltas ? metrics.deltas.coinIn : null,
                        validDeltas ? metrics.deltas.coinOut : null,
                        validDeltas ? metrics.deltas.gamesPlayed : null,
                        metrics.amountWagered,
                        metrics.amountWon,
                        metrics.machineWin,
                        metrics.unit,
                        metrics.status,
                        observedAt,
                        active.id,
                        observedAt,
                    );
                    // La evidencia física se confirma primero. Una falla al calcular
                    // wagering no debe revertir medidores ni estadísticas observadas.
                    if (
                        applyWagering &&
                        metrics.status === "provisional" &&
                        metrics.amountWagered !== null
                    ) {
                        progressChecks.push({
                            sessionId: active.id,
                            meters: payload.meters,
                            unit: metrics.unit,
                        });
                    }
                }
            }
        }
    })();
    for (const check of progressChecks) {
        try {
            const session = db
                .prepare(
                    `
        SELECT
            *
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
                )
                .get(check.sessionId);
            const approved = db
                .prepare(
                    `
        SELECT
            1
        FROM
            session_resolutions
        WHERE
            session_id = ?
            AND approved_by IS NOT NULL
        `,
                )
                .get(session.id);
            if (
                !session.client_promotion_id ||
                approved ||
                session.cashout_transaction_id ||
                session.status !== "active"
            ) {
                continue;
            }
            const funding = db
                .prepare(
                    `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
        ORDER BY
            id
        `,
                )
                .all(session.id);
            if (
                !funding.length ||
                !funding.every((load) => {
                    return load.status === "completed";
                })
            ) {
                continue;
            }
            const attribution = buildMeterSourceAttribution({
                session,
                fundLoads: funding,
                coinInEnd: check.meters.coinIn,
                coinOutEnd: check.meters.coinOut,
                denomination: check.unit,
            });
            const credited = db
                .prepare(
                    `
        SELECT
            coin_in_end
        FROM
            promotion_wager_session_progress
        WHERE
            session_id = ?
            AND client_promotion_id = ?
        `,
                )
                .get(session.id, session.client_promotion_id);
            if (
                attribution?.coinInComplete &&
                attribution?.coinOutComplete &&
                attribution.endingCreditBySource &&
                (credited?.coin_in_end == null ||
                    check.meters.coinIn >= credited.coin_in_end)
            ) {
                registerPromotionWagerProgress({
                    sessionId: session.id,
                    promotionId: session.client_promotion_id,
                    attributedAmount:
                        attribution.coinInBySource.promotion +
                        (attribution.coinInBySource.promotion_locked || 0),
                    principalAmount: attribution.coinInBySource.promotion,
                    lockedAmount:
                        attribution.coinInBySource.promotion_locked || 0,
                    coinInEnd: check.meters.coinIn,
                    accountingValue: check.unit,
                    evidenceSource: "VERIFIED_METER_ATTRIBUTION",
                });
            }
        } catch (error) {
            const detail = {
                code: error.message,
                source: "promotion_wager",
                message: `Medidor ${check.meters.coinIn}; evidencia conservada`,
            };
            const last = db
                .prepare(
                    `
        SELECT
            detail_json
        FROM
            machine_session_events
        WHERE
            session_id = ?
            AND event_type = 'wager_progress_pending'
        ORDER BY
            id DESC
        LIMIT
            1
        `,
                )
                .get(check.sessionId);
            if (last?.detail_json !== JSON.stringify(detail)) {
                appendSessionEvent(
                    check.sessionId,
                    "wager_progress_pending",
                    detail,
                );
            }
        }
    }
}
export function captureSessionContext(session, refreshedAccounting = null) {
    const machine = db
        .prepare(
            `
        SELECT
            zone
        FROM
            machines
        WHERE
            id = ?
        `,
        )
        .get(session.machine_id);
    const telemetry = latestTelemetry(session.machine_id);
    const accounting = refreshedAccounting ?? telemetry?.accounting;
    const age = Date.now() - Date.parse(accounting?.updatedAt);
    // Sólo una respuesta LP1F recién obtenida y validada permite ignorar
    // diferencias de reloj entre PC y Raspberry. No actualizar fechas SAS.
    const freshlyConfirmed =
        refreshedAccounting?.refreshProof?.source === "LP1F_ENGINE_RESPONSE" &&
        accounting?.verified === true &&
        telemetry?.accounting?.rawResponseHex === accounting?.rawResponseHex;
    const fresh =
        freshlyConfirmed ||
        (accounting?.verified &&
            Number.isFinite(age) &&
            age >= 0 &&
            age < 90000);
    if (!fresh) {
        throw new Error("MACHINE_ACCOUNTING_NOT_VERIFIED");
    }
    db.prepare(
        `
        INSERT OR IGNORE INTO
            session_operating_context (session_id, session_created_at, zone, accounting_json, captured_at)
        VALUES
            (?, ?, ?, ?, ?)
        `,
    ).run(
        session.id,
        session.created_at,
        machine?.zone || null,
        fresh ? JSON.stringify(accounting) : null,
        new Date().toISOString(),
    );
}
export function appendSessionEvent(sessionId, eventType, detail = {}) {
    if (!Number.isSafeInteger(Number(sessionId)) || Number(sessionId) <= 0) {
        return;
    }
    // Lista explícita: nunca persistir contraseñas, tokens ni el body de autorización.
    const safe = Object.fromEntries(
        Object.entries(detail).filter(([key]) => {
            return [
                "code",
                "causeCode",
                "machineId",
                "transactionId",
                "phase",
                "message",
                "source",
                "accounting",
                "error",
            ].includes(key);
        }),
    );
    db.prepare(
        `
        INSERT INTO
            machine_session_events (session_id, event_type, detail_json, created_at)
        SELECT
            id,
            ?,
            ?,
            ?
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
    ).run(eventType, JSON.stringify(safe), new Date().toISOString(), sessionId);
}
export function accountingForSession(session) {
    const context = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_operating_context
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    if (context?.session_created_at !== session.created_at) {
        throw new Error("SESSION_ACCOUNTING_BASELINE_REQUIRED");
    }
    const accounting = readJson(context.accounting_json);
    if (!accounting?.verified || !(accounting.value > 0)) {
        throw new Error("SESSION_ACCOUNTING_BASELINE_REQUIRED");
    }
    const current = latestTelemetry(session.machine_id)?.accounting;
    if (!current?.verified || current.code !== accounting.code) {
        throw new Error("SESSION_ACCOUNTING_UNIT_CHANGED");
    }
    const observations = db
        .prepare(
            `
        SELECT
            payload_json
        FROM
            machine_telemetry_history
        WHERE
            machine_id = ?
            AND observed_at >= ?
        `,
        )
        .all(session.machine_id, session.created_at);
    if (
        observations.some((row) => {
            const observed = readJson(row.payload_json)?.accounting;
            return observed?.verified && observed.code !== accounting.code;
        })
    ) {
        throw new Error("SESSION_ACCOUNTING_UNIT_CHANGED");
    }
    return accounting;
}

/*
 * Únicamente para sesiones antiguas con retiro original ya confirmado.
 * No se rellena session_operating_context como si LP1F se hubiese leído
 * al abrir. El evento de regularización queda en la transacción de cierre.
 */
export function historicalAccountingForSession(session, cashout, snapshot) {
    const telemetry = latestTelemetry(session.machine_id);
    const observedAccounting = db
        .prepare(
            `
        SELECT
            payload_json
        FROM
            machine_telemetry_history
        WHERE
            machine_id = ?
            AND observed_at >= ?
        `,
        )
        .all(session.machine_id, session.created_at)
        .map((row) => {
            return readJson(row.payload_json)?.accounting;
        })
        .filter(Boolean);
    const otherSessions = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND id <> ?
            AND created_at >= ?
        `,
        )
        .get(session.machine_id, session.id, session.created_at).total;
    return validateHistoricalAccounting({
        session,
        accounting: telemetry?.accounting,
        telemetry,
        snapshot,
        cashout,
        otherSessions,
        observedAccounting,
    });
}
