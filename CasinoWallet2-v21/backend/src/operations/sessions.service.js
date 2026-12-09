import { explainSessionIncident } from "../recovery/incidentExplanation.service.js";
import { replayHistory } from "../promotions/replay/promotionReplay.service.js";
import { incidentLabel } from "../recovery/incidents-report.service.js";
import db from "../database/db.js";
import {
    findSession,
    findSessionRows,
    sessionTotals,
} from "./sessions.repository.js";
import { money, pagination } from "./filters.js";
import { readJson } from "./telemetry.service.js";
import { observedMeterMetrics } from "./telemetrySnapshot.js";
import { sessionMeterFrames } from "./meterFrames.js";
export const walletSources = [
    "balance",
    "promotion",
    "promotion_locked",
    "courtesy",
    "promotion_withdrawable",
];
export function describeSession(row) {
    const { telemetry_json, accounting_json, ...session } = row;
    const telemetry = readJson(telemetry_json);
    const accounting = readJson(accounting_json);
    const meters = telemetry?.meters;
    const age = (time) => {
        if (Number.isFinite(Date.parse(time))) {
            return Math.max(0, Date.now() - Date.parse(time));
        } else {
            return null;
        }
    };
    const metersAgeMs = age(meters?.updatedAt);
    const connectionFresh =
        row.connection_status === "online" &&
        !!row.sas_online &&
        age(row.last_seen_at) !== null &&
        age(row.last_seen_at) < 90000;
    const liveUnit = telemetry?.accounting;
    // El baseline LP1F es específico de la sesión; una respuesta puntual
    // sólo de medidores no debe borrar la posibilidad de presentar estadísticas.
    // No implica autorización para liquidar carteras ni para emitir un cashout.
    const unitIsRecent =
        liveUnit?.verified === true &&
        age(liveUnit.updatedAt) !== null &&
        age(liveUnit.updatedAt) < 90000;
    const observedMetrics = observedMeterMetrics({
        session: row,
        meters,
        openingAccounting: accounting,
        currentAccounting: liveUnit,
        currentFresh: unitIsRecent,
    });
    const freshMeters =
        connectionFresh && metersAgeMs !== null && metersAgeMs < 90000;
    const savedObserved = row.observed_metrics_status;
    const savedValid =
        Number.isFinite(row.observed_coin_in_amount) &&
        Number.isFinite(row.observed_coin_out_amount) &&
        Number.isFinite(row.observed_machine_win) &&
        !["meters_only", "unit_changed"].includes(savedObserved);
    const live = row.status === "active";
    const liveCalculable =
        freshMeters && observedMetrics.amountWagered !== null;
    const liveStatus = freshMeters ? observedMetrics.status : "meters_stale";
    const incident = explainSessionIncident(session);
    const physicalFresh =
        live &&
        connectionFresh &&
        telemetry?.credit?.verified &&
        age(telemetry.credit.updatedAt) !== null &&
        age(telemetry.credit.updatedAt) < 60000;
    return {
        ...session,
        source_issue: incident.source_issue,
        automatic_closure_status: incident.automatic_closure_status,
        meter_delivery_status: telemetry?.meterDelivery
            ? `${telemetry.meterDelivery.pending} lecturas pendientes de acuse; una cola vacía no demuestra cobertura completa`
            : "Sin información de entrega del gateway",
        incidentHistory: incidentLabel(session),
        loaded: money(
            walletSources.reduce((sum, source) => {
                return sum + Number(row[`${source}_used`] || 0);
            }, 0),
        ),
        wagered: live
            ? liveCalculable
                ? observedMetrics.amountWagered
                : savedValid
                  ? row.observed_coin_in_amount
                  : null
            : row.status === "completed"
              ? row.coin_in_amount
              : savedValid
                ? row.observed_coin_in_amount
                : null,
        won: live
            ? liveCalculable
                ? observedMetrics.amountWon
                : savedValid
                  ? row.observed_coin_out_amount
                  : null
            : row.status === "completed"
              ? row.coin_out_amount
              : savedValid
                ? row.observed_coin_out_amount
                : null,
        net: live
            ? liveCalculable
                ? observedMetrics.machineWin
                : savedValid
                  ? row.observed_machine_win
                  : null
            : row.status === "completed"
              ? row.machine_win
              : savedValid
                ? row.observed_machine_win
                : null,
        games: live
            ? (observedMetrics.deltas.gamesPlayed ??
              row.observed_games_played_delta)
            : row.status === "completed"
              ? row.games_played_delta
              : row.observed_games_played_delta,
        metricsStatus: live
            ? liveCalculable
                ? liveStatus
                : savedValid
                  ? savedObserved
                  : "unverified"
            : row.status === "completed"
              ? "settled"
              : savedValid
                ? savedObserved
                : "unverified",
        accounting,
        accountingObserved: liveUnit?.verified ? liveUnit : null,
        metricsExplanation: !live
            ? "Cierre contabilizado o todavía sin liquidación"
            : !freshMeters
              ? "Última lectura de medidores no actual; sólo se muestra evidencia guardada"
              : liveStatus === "provisional"
                ? "Medidores provisionales con unidad contable SAS verificada"
                : liveStatus === "provisional_opening_unit"
                  ? "Medidores observados con unidad LP1F verificada al abrir; falta nueva lectura de unidad. No liquidar carteras con este cálculo"
                  : liveStatus === "observed_unattributed"
                    ? "Unidad SAS observada, sin línea base de apertura; no atribuir fondos"
                    : liveStatus === "unit_changed"
                      ? "La unidad contable SAS cambió; requiere revisión"
                      : "Faltan lecturas o unidad contable verificable",
        meterDeltas: live ? observedMetrics.deltas : null,
        physicalCredit: physicalFresh
            ? {
                  ...telemetry.credit,
                  amount: telemetry.credit.totalCents / 100,
              }
            : null,
        lastCreditObservation: telemetry?.credit || null,
        connectionFresh,
        metersAgeMs,
        durationSeconds: Math.max(
            0,
            Math.floor(
                ((live ? Date.now() : Date.parse(row.updated_at)) -
                    Date.parse(row.created_at)) /
                    1000,
            ),
        ),
        dossierPath: `machineSessionById.html?sessionId=${row.id}`,
    };
}
export function sessionList(query) {
    const { rows, page, filter } = findSessionRows(query);
    const summary = sessionTotals(filter);
    return {
        rows: rows.map(describeSession),
        summary,
        page: page.page,
        pageSize: page.size,
        total: summary.total,
        generatedAt: new Date().toISOString(),
        timeBasis: "business_date",
    };
}
export function sessionDossier(id) {
    const row = findSession(id);
    if (!row) {
        throw Object.assign(new Error("Sesión no encontrada"), {
            status: 404,
        });
    }
    const session = describeSession(row);
    const loads = db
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
        .all(row.id);
    const commands = db
        .prepare(
            `
        SELECT
            id,
            command,
            status,
            result,
            error_message,
            created_at,
            updated_at,
            payload
        FROM
            gateway_commands
        WHERE
            id IN (
                SELECT
                    gateway_command_id
                FROM
                    machine_fund_loads
                WHERE
                    machine_session_id = ?
            )
        ORDER BY
            id
        `,
        )
        .all(row.id);
    const activity = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
        ORDER BY
            id
        `,
        )
        .all(row.id);
    const movements = db
        .prepare(
            `
        SELECT
            *
        FROM
            wallet_transactions
        WHERE
            machine_session_id = ?
        ORDER BY
            id DESC
        LIMIT
            501
        `,
        )
        .all(row.id);
    const recovery =
        db
            .prepare(
                `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
            )
            .get(row.id, row.created_at) || null;
    const diagnosis = db
        .prepare(
            `
        SELECT
            diagnosis_json,
            checked_at
        FROM
            financial_session_diagnostics
        WHERE
            session_id = ?
        `,
        )
        .get(row.id);
    const promotion = row.client_promotion_id
        ? db
              .prepare(
                  `
        SELECT
            *
        FROM
            client_promotions
        WHERE
            id = ?
        `,
              )
              .get(row.client_promotion_id)
        : null;
    const promotionWagerProgress = row.client_promotion_id
        ? db
              .prepare(
                  `
        SELECT
            session_id,
            client_promotion_id,
            attributed_cents,
            applied_cents,
            principal_attributed_cents,
            locked_attributed_cents,
            replay_policy_version,
            coin_in_end,
            accounting_value,
            evidence_source,
            confirmed_at
        FROM
            promotion_wager_session_progress
        WHERE
            client_promotion_id = ?
        ORDER BY
            session_id
        `,
              )
              .all(row.client_promotion_id)
        : [];
    const walletNow = db
        .prepare(
            `
        SELECT
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(row.client_id);
    const snapshot = db
        .prepare(
            `
        SELECT
            meters_json,
            created_at
        FROM
            session_cashout_snapshots
        WHERE
            session_id = ?
        `,
        )
        .get(row.id);
    /* Exportar también las tramas LP19 que usa la atribución. Las lecturas
     resumidas del heartbeat no sustituyen este historial. El corte del
     retiro evita incluir actividad posterior en el expediente liquidado. */
    const snapshotMeters = snapshot ? readJson(snapshot.meters_json) : null;
    const meterCutoff = snapshot
        ? Date.parse(snapshotMeters?.updatedAt || snapshot.created_at)
        : Infinity;
    const meterFrames = sessionMeterFrames(row).filter((frame) => {
        return Date.parse(frame.updatedAt) <= meterCutoff;
    });
    const compensation = db
        .prepare(
            `
        SELECT
            *
        FROM
            exceptional_compensations
        WHERE
            session_id = ?
        ORDER BY
            created_at
        `,
        )
        .all(row.id);
    const cashoutAudit = db
        .prepare(
            `
        SELECT
            *
        FROM
            sas_cashout_dispatch_audit
        WHERE
            machine_session_id = ?
        ORDER BY
            created_at
        `,
        )
        .all(row.id);
    const loadConfirmationAudit = db
        .prepare(
            `
        SELECT
            *
        FROM
            sas_fund_load_confirmation_audit
        WHERE
            machine_session_id = ?
        ORDER BY
            first_seen_at
        `,
        )
        .all(row.id);
    const meterObservations = db
        .prepare(
            `
        SELECT
            observed_at,
            received_at,
            meters_json,
            accounting_json,
            credit_json
        FROM
            machine_session_meter_observations
        WHERE
            session_id = ?
        ORDER BY
            observed_at DESC
        LIMIT
            250
        `,
        )
        .all(row.id)
        .map((entry) => {
            return {
                observedAt: entry.observed_at,
                receivedAt: entry.received_at,
                meters: readJson(entry.meters_json),
                accounting: readJson(entry.accounting_json),
                credit: readJson(entry.credit_json),
            };
        });
    const exceptionalReviews = db
        .prepare(
            `
        SELECT
            *
        FROM
            exceptional_aft_reviews
        WHERE
            session_id = ?
            AND session_created_at = ?
        ORDER BY
            created_at
        `,
        )
        .all(row.id, row.created_at);
    const replay =
        Number(row.promotion_replay_version) === 1 && row.client_promotion_id
            ? replayHistory(row.client_promotion_id)
            : null;
    const replaySession = replay?.sessions.find((item) => {
        return item.session_id === row.id;
    });
    const wallets = walletSources
        .filter((source) => {
            return source !== "promotion_locked" || replay;
        })
        .map((source) => {
            const item =
                source === "promotion_locked"
                    ? replaySession
                        ? {
                              amount_wagered: replaySession.wagered_cents / 100,
                              amount_won: replaySession.won_cents / 100,
                              amount_returned:
                                  replaySession.returned_cents / 100,
                          }
                        : null
                    : activity.find((entry) => {
                          return entry.fund_type === source;
                      });
            return {
                source,
                loaded: money(row[`${source}_used`]),
                pending: money(
                    loads
                        .filter((load) => {
                            return ["pending", "processing"].includes(
                                load.status,
                            );
                        })
                        .reduce((sum, load) => {
                            return sum + Number(load[`${source}_amount`] || 0);
                        }, 0),
                ),
                wagered:
                    row.status === "completed"
                        ? (item?.amount_wagered ?? 0)
                        : null,
                won:
                    row.status === "completed" ? (item?.amount_won ?? 0) : null,
                returned:
                    row.status === "completed"
                        ? (item?.amount_returned ?? 0)
                        : null,
                status:
                    row.status === "completed"
                        ? "settled"
                        : "pending_attribution",
            };
        });
    const resolution =
        db
            .prepare(
                `
        SELECT
            id,
            status,
            mode,
            approved_by,
            approved_at,
            reason,
            last_error,
            result_json
        FROM
            session_resolutions
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
            )
            .get(row.id, row.created_at) || null;
    const resolutionEvents = db
        .prepare(
            `
        SELECT
            *
        FROM
            session_resolution_events
        WHERE
            session_id = ?
        ORDER BY
            id
        `,
        )
        .all(row.id);
    const operationalHold =
        db
            .prepare(
                `
        SELECT
            *
        FROM
            machine_resolution_holds
        WHERE
            session_id = ?
        `,
            )
            .get(row.id) || null;
    return {
        session,
        resolution,
        resolutionEvents,
        operationalHold,
        loads,
        commands,
        cashoutAudit,
        loadConfirmationAudit,
        meterObservations,
        meterFrames,
        exceptionalReviews,
        wallets,
        walletNow,
        movements: movements.slice(0, 500),
        movementsHasMore: movements.length > 500,
        recovery,
        diagnosis: diagnosis
            ? {
                  ...readJson(diagnosis.diagnosis_json),
                  checkedAt: diagnosis.checked_at,
              }
            : null,
        promotion,
        promotionWagerProgress,
        promotionReplay: replay,
        compensation,
        cashoutSnapshot: snapshot
            ? {
                  ...snapshot,
                  meters: readJson(snapshot.meters_json),
              }
            : null,
        telemetry: readJson(row.telemetry_json),
        generatedAt: new Date().toISOString(),
        note: "El expediente se consulta sin enviar SAS ni modificar saldos. Eventos de máquina y gateway están correlacionados por intervalo; no prueban por sí solos una transferencia.",
    };
}
export function sessionTimeline(id, query = {}) {
    const session = findSession(id);
    if (!session) {
        throw Object.assign(new Error("Sesión no encontrada"), {
            status: 404,
        });
    }
    const { page, size, offset } = pagination(query, 250);
    const asOf = query.asOf || new Date().toISOString();
    if (
        !/^\d{4}-\d{2}-\d{2}T/.test(asOf) ||
        !Number.isFinite(Date.parse(asOf)) ||
        Date.parse(asOf) > Date.now() + 5000
    ) {
        throw Object.assign(new Error("Fecha de corte inválida"), {
            status: 400,
        });
    }
    const end = session.status === "active" ? asOf : session.updated_at;
    const sources = {
        administrative_resolution: {
            sql: `
        SELECT
            id,
            event_type AS title,
            detail_json AS detail,
            created_at AS at
        FROM
            session_resolution_events
        WHERE
            session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        load_proofs: {
            sql: `
        SELECT
            command_id AS id,
            'Confirmación AFT de carga' AS title,
            json_object(
                'transferencia',
                transaction_id,
                'estado',
                state,
                'error',
                error_code,
                'intentos',
                attempts,
                'trama',
                raw_response_hex
            ) AS detail,
            updated_at AS at
        FROM
            sas_fund_load_confirmation_audit
        WHERE
            machine_session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        cashouts: {
            sql: `
        SELECT
            transaction_id AS id,
            'Despacho de retiro' AS title,
            json_object('estado', state, 'respuesta', response_json, 'error', error_message) AS detail,
            updated_at AS at
        FROM
            sas_cashout_dispatch_audit
        WHERE
            machine_session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        reviews: {
            sql: `
        SELECT
            id,
            'Revisión excepcional' AS title,
            json_object(
                'estado',
                status,
                'evaluacion',
                assessment,
                'evidencia',
                evidence_json,
                'nota',
                reviewer_notes
            ) AS detail,
            COALESCE(reviewed_at, created_at) AS at
        FROM
            exceptional_aft_reviews
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
            args: [session.id, session.created_at],
            relation: "session",
        },
        session: {
            sql: `
        SELECT
            id,
            event_type AS title,
            detail_json AS detail,
            created_at AS at
        FROM
            machine_session_events
        WHERE
            session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        promotion_replay: {
            sql: `
        SELECT
            id,
            event_type AS title,
            detail_json AS detail,
            created_at AS at
        FROM
            promotion_replay_events
        WHERE
            session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        promotion_progress: {
            sql: `
        SELECT
            session_id AS id,
            'Avance promocional por sesión' AS title,
            json_object(
                'clientPromotionId',
                client_promotion_id,
                'attributedCents',
                attributed_cents,
                'appliedCents',
                applied_cents,
                'coinInEnd',
                coin_in_end,
                'accountingValue',
                accounting_value,
                'source',
                evidence_source
            ) AS detail,
            confirmed_at AS at
        FROM
            promotion_wager_session_progress
        WHERE
            session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        recovery: {
            sql: `
        SELECT
            id,
            event_type AS title,
            detail_json AS detail,
            created_at AS at
        FROM
            financial_recovery_events
        WHERE
            recovery_id IN (
                SELECT
                    id
                FROM
                    financial_recoveries
                WHERE
                    session_id = ?
            )
        `,
            args: [session.id],
            relation: "session",
        },
        wallets: {
            sql: `
        SELECT
            id,
            transaction_type AS title,
            json_object(
                'cartera',
                wallet_type,
                'importe',
                amount,
                'referencia',
                reference,
                'descripcion',
                description,
                'estado',
                status
            ) AS detail,
            created_at AS at
        FROM
            wallet_transactions
        WHERE
            machine_session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        sas: {
            sql: `
        SELECT
            id,
            event_name AS title,
            json_object('codigo', event_code, 'gatewayId', gateway_id) AS detail,
            created_at AS at
        FROM
            sas_events
        WHERE
            machine_id = ?
            AND julianday(created_at) BETWEEN julianday(?) AND julianday(?)
        `,
            args: [session.machine_id, session.created_at, end],
            relation: "machine_time_window",
        },
        gateway: {
            sql: `
        SELECT
            e.id,
            e.event_type AS title,
            json_object('descripcion', e.description, 'usuario', e.user_id) AS detail,
            e.created_at AS at
        FROM
            gateway_events e
            JOIN machines m ON m.gateway_id = e.gateway_id
        WHERE
            m.id = ?
            AND julianday(e.created_at) BETWEEN julianday(?) AND julianday(?)
        `,
            args: [session.machine_id, session.created_at, end],
            relation: "gateway_time_window",
        },
        meters: {
            sql: `
        SELECT
            id,
            'Lectura de medidores' AS title,
            json_object(
                'coinIn',
                coin_in,
                'coinOut',
                coin_out,
                'gamesPlayed',
                games_played,
                'meter16',
                meter_16,
                'meter17',
                meter_17
            ) AS detail,
            created_at AS at
        FROM
            machine_meters
        WHERE
            machine_id = ?
            AND julianday(created_at) BETWEEN julianday(?) AND julianday(?)
        `,
            args: [session.machine_id, session.created_at, end],
            relation: "machine_time_window",
        },
        telemetry: {
            sql: `
        SELECT
            id,
            'Crédito y estado SAS' AS title,
            payload_json AS detail,
            observed_at AS at
        FROM
            machine_telemetry_history
        WHERE
            machine_id = ?
            AND julianday(observed_at) BETWEEN julianday(?) AND julianday(?)
        `,
            args: [session.machine_id, session.created_at, end],
            relation: "machine_time_window",
        },
        loads: {
            sql: `
        SELECT
            id,
            'Carga de fondos' AS title,
            json_object(
                'importe',
                requested_amount,
                'estado',
                status,
                'referencia',
                machine_reference,
                'error',
                error_message
            ) AS detail,
            updated_at AS at
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
        `,
            args: [session.id],
            relation: "session",
        },
        commands: {
            sql: `
        SELECT
            id,
            command AS title,
            json_object('estado', status, 'resultado', result, 'error', error_message) AS detail,
            updated_at AS at
        FROM
            gateway_commands
        WHERE
            id IN (
                SELECT
                    gateway_command_id
                FROM
                    machine_fund_loads
                WHERE
                    machine_session_id = ?
            )
        `,
            args: [session.id],
            relation: "session",
        },
    };
    if (query.source && query.source !== "all" && !Object.hasOwn(sources, query.source)) {
        throw Object.assign(new Error("Fuente inválida"), {
            status: 400,
        });
    }
    const selected = Object.entries(sources).filter(([name]) => {
        return !query.source || query.source === "all" || name === query.source;
    });
    const args = selected.flatMap(([, source]) => {
        return source.args;
    });
    const sql = selected
        .map(([name, source]) => {
            return `
        SELECT
            id,
            title,
            detail,
            at,
            '${name}' AS source,
            '${source.relation}' AS relation
        FROM
            (${source.sql})
        `;
        })
        .join(" UNION ALL ");
    const total = db
        .prepare(
            `
        SELECT
            COUNT(*) AS n
        FROM
            (${sql})
        WHERE
            julianday(at) <= julianday(?)
        `,
        )
        .get(...args, asOf).n;
    const rows = db
        .prepare(
            `
        SELECT
            *
        FROM
            (${sql})
        WHERE
            julianday(at) <= julianday(?)
        ORDER BY
            julianday(at) DESC,
            source,
            id DESC
        LIMIT
            ?
        OFFSET
            ?
        `,
        )
        .all(...args, asOf, size, offset);
    return {
        rows: rows.map((row) => {
            return {
                ...row,
                detail: readJson(row.detail, row.detail),
            };
        }),
        page,
        pageSize: size,
        total,
        asOf,
        interval: {
            start: session.created_at,
            end,
        },
        note: "Paginación completa; los filtros no eliminan el historial.",
    };
}
