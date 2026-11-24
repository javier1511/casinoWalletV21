import db from "../audit/auditReportContext.js";
import { dateRange, pagination, money, positiveId } from "./filters.js";
import { sessionFilter, sessionJoins } from "./sessions.repository.js";
import { readJson } from "./telemetry.service.js";
const zoneName =
    "CASE WHEN ctx.session_id IS NOT NULL THEN COALESCE(NULLIF(ctx.zone,''),'Sin zona') ELSE COALESCE(NULLIF(m.zone,''),'Sin zona') END";
const loaded =
    "s.balance_used+s.promotion_used+s.promotion_withdrawable_used+s.courtesy_used+s.promotion_locked_used";
const settled = (column) => {
    return `COALESCE(SUM(CASE WHEN s.status='completed' THEN s.${column} ELSE 0 END),0)`;
};
const commonTotals = `COUNT(*) AS sessions, COUNT(DISTINCT s.client_id) AS clients,
  SUM(CASE WHEN s.status='active' THEN 1 ELSE 0 END) AS active,
  SUM(CASE WHEN s.status<>'completed' THEN 1 ELSE 0 END) AS unsettled,
  COALESCE(SUM(${loaded}),0) AS loaded,
  ${settled("coin_in_amount")} AS wagered, ${settled("coin_out_amount")} AS won,
  ${settled("machine_win")} AS net, ${settled("cashout_amount")} AS returned,
  ${settled("games_played_delta")} AS games,
  /* Tiempo jugado: sólo cierres completos con inicio y fin.
     Un registro sin ambos extremos no se interpreta como cero
     confirmado de juego en los expedientes individuales. */
  COALESCE(ROUND(SUM(
    CASE WHEN s.status='completed'
      AND s.started_date IS NOT NULL
      AND s.started_time IS NOT NULL
      AND s.ended_date IS NOT NULL
      AND s.ended_time IS NOT NULL
    THEN MAX(0,
      (julianday(s.ended_date || ' ' || s.ended_time)
       - julianday(s.started_date || ' ' || s.started_time)) * 86400)
    ELSE 0 END
  )),0) AS play_time_seconds,
  COALESCE(SUM(pending.total),0) AS pending,
  SUM(CASE WHEN r.status='needs_review' THEN 1 ELSE 0 END) AS review,
  ${["balance", "promotion", "courtesy", "promotion_withdrawable"]
      .map((source) => {
          return `
    COALESCE(SUM(s.${source}_used),0) AS ${source}_loaded,
    ${settled(source + "_coin_in_amount")} AS ${source}_wagered,
    ${settled(source + "_winnings")} AS ${source}_won,
    COALESCE(SUM(CASE WHEN s.status='completed' THEN
      (SELECT SUM(a.amount_returned) FROM session_fund_activity a
       WHERE a.machine_session_id=s.id AND a.fund_type='${source}') ELSE 0 END),0) AS ${source}_returned
  `;
      })
      .join(",")},
  COALESCE(SUM(s.promotion_locked_used), 0) AS promotion_locked_loaded,
  ${settled("promotion_locked_coin_in_amount")} AS promotion_locked_wagered,
  ${settled("promotion_locked_winnings")} AS promotion_locked_won,
  COALESCE(SUM(CASE WHEN s.status='completed' THEN
    (SELECT a.returned_cents / 100.0 FROM promotion_replay_session_activity a
     WHERE a.session_id=s.id AND a.status='settled') ELSE 0 END), 0)
      AS promotion_locked_returned,
  SUM(CASE WHEN ctx.session_id IS NULL THEN 1 ELSE 0 END) AS legacy_sessions`;
export function registrationReport(query) {
    const range = dateRange(query);
    // La cohorte siempre se filtra por fecha operativa de registro.
    const basis = "operating";
    const dateColumn = "c.registro";
    const conditions = [],
        values = [];
    if (query.category) {
        const category = positiveId(query.category, "categoría");
        if (category > 20) {
            throw Object.assign(new Error("Categoría fuera de rango"), {
                status: 400,
            });
        }
        conditions.push("c.category=?");
        values.push(category);
    }
    const extra = conditions.length ? " AND " + conditions.join(" AND ") : "";
    const rows = db
        .prepare(
            `
        SELECT
            ${dateColumn} AS day,
            COUNT(*) AS registrations
        FROM
            clients c
        WHERE
            ${dateColumn} BETWEEN ? AND ? ${extra}
        GROUP BY
            ${dateColumn}
        ORDER BY
            day
        `,
        )
        .all(range.start, range.end, ...values);
    const counts = new Map(
        rows.map((row) => {
            return [row.day, row.registrations];
        }),
    );
    const weekdays = [
        "Domingo",
        "Lunes",
        "Martes",
        "Miércoles",
        "Jueves",
        "Viernes",
        "Sábado",
    ].map((name, day) => {
        return {
            day,
            name,
            total: 0,
            occurrences: 0,
            average: 0,
        };
    });
    const daily = [];
    for (let index = 0; index < range.days; index++) {
        const date = new Date(Date.parse(range.start) + index * 86400000);
        const day = date.toISOString().slice(0, 10);
        const count = counts.get(day) || 0;
        daily.push({
            day,
            registrations: count,
        });
        weekdays[date.getUTCDay()].total += count;
        weekdays[date.getUTCDay()].occurrences++;
    }
    for (const weekday of weekdays) {
        weekday.average = weekday.occurrences
            ? money(weekday.total / weekday.occurrences)
            : null;
    }
    const previousEnd = new Date(Date.parse(range.start) - 86400000)
        .toISOString()
        .slice(0, 10);
    const previousStart = new Date(
        Date.parse(range.start) - range.days * 86400000,
    )
        .toISOString()
        .slice(0, 10);
    const previousTotal = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            clients c
        WHERE
            ${dateColumn} BETWEEN ? AND ? ${extra}
        `,
        )
        .get(previousStart, previousEnd, ...values).total;
    const total = daily.reduce((sum, item) => {
        return sum + item.registrations;
    }, 0);
    const conversions = db
        .prepare(
            `
        SELECT
            SUM(
                CASE
                    WHEN EXISTS (
                        SELECT
                            1
                        FROM
                            sales v
                        WHERE
                            v.client_id = c.id
                            AND v.status = 'active'
                            AND COALESCE(v.efectivo, 0) + COALESCE(v.tarjeta, 0) + COALESCE(v.dolares, 0) > 0
                    ) THEN 1
                    ELSE 0
                END
            ) AS deposited,
            SUM(
                CASE
                    WHEN EXISTS (
                        SELECT
                            1
                        FROM
                            machine_sessions s
                        WHERE
                            s.client_id = c.id
                    ) THEN 1
                    ELSE 0
                END
            ) AS played
        FROM
            clients c
        WHERE
            ${dateColumn} BETWEEN ? AND ? ${extra}
        `,
        )
        .get(range.start, range.end, ...values);
    const hours = db
        .prepare(
            `
        SELECT
            CAST(substr(c.created_time, 1, 2) AS INTEGER) AS hour,
            COUNT(*) AS total
        FROM
            clients c
        WHERE
            ${dateColumn} BETWEEN ? AND ?
            AND c.created_time IS NOT NULL ${extra}
        GROUP BY
            hour
        ORDER BY
            hour
        `,
        )
        .all(range.start, range.end, ...values);
    return {
        basis,
        range,
        daily,
        weekdays: weekdays.sort((a, b) => {
            return (b.average ?? -1) - (a.average ?? -1);
        }),
        hours,
        summary: {
            total,
            average: money(total / range.days),
            previousTotal,
            changePercent: previousTotal
                ? money(((total - previousTotal) * 100) / previousTotal)
                : null,
            bestDate: total
                ? [...daily].sort((a, b) => {
                      return b.registrations - a.registrations;
                  })[0]
                : null,
            deposited: conversions.deposited || 0,
            played: conversions.played || 0,
        },
        note: "Conversión acumulada hasta la consulta para la cohorte de altas. El promedio por día de semana incluye días sin altas; horas de registro reales.",
        generatedAt: new Date().toISOString(),
    };
}
export function zoneReport(query) {
    const filter = sessionFilter(query);
    const history = db
        .prepare(
            `
        SELECT
            ${zoneName} AS zone,
            ${commonTotals} ${sessionJoins} ${filter.sql}
        GROUP BY
            ${zoneName}
        `,
        )
        .all(...filter.values);
    // El inventario es actual. El rendimiento utiliza la zona capturada al abrir la sesión.
    const inventory = db
        .prepare(
            `
        SELECT
            m.id,
            m.name,
            COALESCE(NULLIF(m.zone, ''), 'Sin zona') AS zone,
            m.status,
            m.sas_online,
            g.connection_status,
            g.last_seen_at,
            t.payload_json,
            EXISTS (
                SELECT
                    1
                FROM
                    machine_sessions s
                WHERE
                    s.machine_id = m.id
                    AND s.status = 'active'
            ) AS occupied
        FROM
            machines m
            LEFT JOIN gateways g ON g.id = m.gateway_id
            LEFT JOIN machine_telemetry t ON t.machine_id = m.id
        `,
        )
        .all();
    const result = new Map(
        history.map((row) => {
            return [
                row.zone,
                {
                    ...row,
                    machines: 0,
                    connected: 0,
                    occupied: 0,
                    stale: 0,
                    credit: 0,
                    creditVerified: 0,
                },
            ];
        }),
    );
    for (const machine of inventory) {
        if (query.zone && machine.zone !== query.zone) {
            continue;
        }
        if (query.machineId && machine.id !== Number(query.machineId)) {
            continue;
        }
        if (!result.has(machine.zone)) {
            result.set(machine.zone, {
                zone: machine.zone,
                sessions: 0,
                clients: 0,
                active: 0,
                unsettled: 0,
                loaded: 0,
                wagered: 0,
                won: 0,
                net: 0,
                returned: 0,
                games: 0,
                play_time_seconds: 0,
                pending: 0,
                review: 0,
                legacy_sessions: 0,
                machines: 0,
                connected: 0,
                occupied: 0,
                stale: 0,
                credit: 0,
                creditVerified: 0,
            });
        }
        const zone = result.get(machine.zone);
        zone.machines++;
        const age = Date.now() - Date.parse(machine.last_seen_at);
        const fresh =
            machine.connection_status === "online" &&
            machine.sas_online &&
            age >= 0 &&
            age < 90000;
        zone.connected += fresh ? 1 : 0;
        zone.stale += fresh ? 0 : 1;
        zone.occupied += machine.occupied ? 1 : 0;
        const telemetry = readJson(machine.payload_json);
        const creditAge = Date.now() - Date.parse(telemetry?.credit?.updatedAt);
        if (
            fresh &&
            telemetry?.credit?.verified &&
            creditAge >= 0 &&
            creditAge < 60000
        ) {
            zone.credit += telemetry.credit.totalCents / 100;
            zone.creditVerified++;
        }
    }
    return {
        rows: [...result.values()].sort((a, b) => {
            return b.net - a.net;
        }),
        generatedAt: new Date().toISOString(),
        note: "Rendimiento: sesiones completadas del día operativo filtrado. Inventario y ocupación: situación actual. Las sesiones anteriores a esta versión conservan zona actual como referencia, no como historia probada. Clientes únicos por zona no se suman entre zonas.",
    };
}
export function clientMachineReport(query) {
    const filter = sessionFilter(query);
    const page = pagination(query);
    const group = `
        SELECT
            s.client_id,
            s.machine_id,
            m.name AS machine_name,
            TRIM(
                c.nombre || ' ' || COALESCE(c.primer_apellido, '') || ' ' || COALESCE(c.segundo_apellido, '')
            ) AS client_name,
            ${commonTotals},
            COUNT(DISTINCT s.business_date) AS visits,
            MAX(s.created_at) AS last_visit ${sessionJoins} ${filter.sql}
        GROUP BY
            s.client_id,
            s.machine_id
        `;
    /* =========================================================
     ORDENAMIENTO DE CLIENTES POR MÁQUINA
      Permite consultar historial completo sin fechas y elegir
     la métrica. Se usa lista blanca, nunca SQL de req.query.
  ========================================================= */
    const orderBy =
        {
            visits: "visits DESC",
            sessions: "sessions DESC",
            games: "games DESC",
            wagered: "wagered DESC",
            play_time: "play_time_seconds DESC",
        }[query.sort] || "visits DESC";
    const rows = db
        .prepare(
            `${group} ORDER BY ${orderBy},s.client_id,s.machine_id LIMIT ? OFFSET ?`,
        )
        .all(...filter.values, page.size, page.offset);
    const total = db
        .prepare(
            `
        SELECT
            COUNT(*) AS n
        FROM
            (${group})
        `,
        )
        .get(...filter.values).n;
    return {
        rows,
        total,
        page: page.page,
        pageSize: page.size,
        generatedAt: new Date().toISOString(),
        note: "Cargado no equivale a apostado ni a pérdida. Apuestas, premios y resultado incluyen únicamente sesiones completadas. Las sesiones abiertas y pendientes se muestran por separado. El desglose conserva las cuatro carteras.",
    };
}
export function roomHealth() {
    const rows = db
        .prepare(
            `
        SELECT
            m.id,
            m.name,
            m.machine_code,
            COALESCE(NULLIF(m.zone, ''), 'Sin zona') AS zone,
            m.sas_online,
            m.door_open,
            m.status,
            g.connection_status,
            g.last_seen_at,
            t.payload_json,
            t.received_at,
            (
                SELECT
                    COUNT(*)
                FROM
                    machine_sessions s
                WHERE
                    s.machine_id = m.id
                    AND s.status = 'active'
            ) AS active_sessions,
            (
                SELECT
                    COUNT(*)
                FROM
                    financial_recoveries r
                WHERE
                    r.machine_id = m.id
                    AND r.status = 'needs_review'
            ) AS reviews
        FROM
            machines m
            LEFT JOIN gateways g ON g.id = m.gateway_id
            LEFT JOIN machine_telemetry t ON t.machine_id = m.id
        ORDER BY
            zone,
            m.name
        `,
        )
        .all();
    return {
        rows: rows.map(({ payload_json, ...row }) => {
            return {
                ...row,
                telemetry: readJson(payload_json),
                ageSeconds: Number.isFinite(Date.parse(row.last_seen_at))
                    ? Math.max(
                          0,
                          Math.floor(
                              (Date.now() - Date.parse(row.last_seen_at)) /
                                  1000,
                          ),
                      )
                    : null,
            };
        }),
        generatedAt: new Date().toISOString(),
    };
}
