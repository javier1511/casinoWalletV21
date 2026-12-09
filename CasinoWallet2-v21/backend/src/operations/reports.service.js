import db from "../audit/auditReportContext.js";
import { dateRange, pagination, money, positiveId } from "./filters.js";
import { sessionFilter, sessionJoins } from "./sessions.repository.js";
import { readJson } from "./telemetry.service.js";
import { machineOperationalAlert } from "./machineAlert.service.js";
import { observedMeterMetrics } from "./telemetrySnapshot.js";
const zoneName =
    "CASE WHEN ctx.session_id IS NOT NULL THEN COALESCE(NULLIF(ctx.zone,''),'Sin zona') ELSE COALESCE(NULLIF(m.zone,''),'Sin zona') END";
const loaded =
    "s.balance_used+s.promotion_used+s.promotion_withdrawable_used+s.courtesy_used+s.promotion_locked_used";
const settled = (column) => {
    return `COALESCE(SUM(CASE WHEN s.status='completed' THEN s.${column} ELSE 0 END),0)`;
};
const sessionSeconds = `(julianday(s.ended_date || ' ' || s.ended_time)
    - julianday(s.started_date || ' ' || s.started_time)) * 86400`;
const validDuration = `s.status='completed' AND (${sessionSeconds}) >= 0`;
const commonTotals = `COUNT(*) AS sessions, COUNT(DISTINCT s.client_id) AS clients,
  COUNT(DISTINCT s.machine_id) AS historical_machines,
  COUNT(DISTINCT s.business_date) AS days,
  COUNT(CASE WHEN s.status='active' THEN 1 END) AS active,
  COUNT(CASE WHEN s.status='completed' THEN 1 END) AS completed,
  COUNT(CASE WHEN s.status<>'completed' THEN 1 END) AS unsettled,
  COALESCE(SUM(${loaded}),0) AS loaded,
  ${settled("coin_in_amount")} AS wagered, ${settled("coin_out_amount")} AS won,
  ${settled("machine_win")} AS net, ${settled("cashout_amount")} AS returned,
  CASE WHEN COUNT(*)=0 THEN 0 ELSE SUM(CASE WHEN s.status='completed' THEN s.games_played_delta END) END AS games,
  COUNT(CASE WHEN s.status='completed' AND s.games_played_delta IS NOT NULL THEN 1 END) AS games_measured_sessions,
  /* Tiempo de sesión cerrada sólo cuando ambos extremos son válidos. */
  CASE WHEN COUNT(*)=0 THEN 0 ELSE ROUND(SUM(CASE WHEN ${validDuration} THEN ${sessionSeconds} END)) END AS play_time_seconds,
  COUNT(CASE WHEN ${validDuration} THEN 1 END) AS duration_measured_sessions,
  COALESCE(SUM(pending.total),0) AS pending,
  COUNT(CASE WHEN r.status='needs_review' THEN 1 END) AS review,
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
  COUNT(CASE WHEN ctx.session_id IS NULL THEN 1 END) AS legacy_sessions`;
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
function historicalTotals(filter) {
    return db.prepare(`SELECT ${commonTotals} ${sessionJoins} ${filter.sql}`).get(...filter.values);
}

function inventoryTotals(rows) {
    const totals = {
        machines: rows.length, connected: 0, occupied: 0, stale: 0,
        available: 0, operationalOccupied: 0, offline: 0, outOfService: 0,
        attention: 0, requiresAttention: 0, reviews: 0, persistentAlerts: 0,
        pendingLoadCount: 0, pendingLoadAmount: 0, pendingCashouts: 0,
        credit: null, creditVerified: 0,
    };
    const fields = { available: "available", occupied: "operationalOccupied", offline: "offline", out_of_service: "outOfService", attention: "attention" };
    for (const machine of rows) {
        totals.connected += Number(machine.connected);
        totals.stale += Number(!machine.connected);
        totals.occupied += Number(machine.occupied);
        totals[fields[machine.operationalState]]++;
        totals.requiresAttention += Number(machine.requiresAttention);
        for (const field of ["reviews", "persistentAlerts", "pendingLoadCount", "pendingLoadAmount", "pendingCashouts"]) totals[field] += machine[field];
        if (machine.creditFresh) {
            totals.credit = (totals.credit ?? 0) + machine.telemetry.credit.totalCents / 100;
            totals.creditVerified++;
        }
    }
    return {
        ...totals,
        occupancyPercent: totals.machines ? money(100 * totals.occupied / totals.machines) : null,
        pendingLoadAmount: money(totals.pendingLoadAmount),
        credit: totals.credit == null ? null : money(totals.credit),
    };
}

export function zoneReport(query) {
    const inventoryOnly = query.inventoryOnly === "1" || query.inventoryOnly === true;
    const machineId = query.machineId ? positiveId(query.machineId, "machineId") : null;
    const selectedZone = query.zone ? String(query.zone).slice(0, 100) : null;
    const now = Date.now();
    const inventory = roomHealthRows(now);
    const current = inventory.filter(machine => (!selectedZone || machine.zone === selectedZone) && (!machineId || machine.id === machineId));
    const currentZones = new Map();
    for (const machine of current) {
        if (!currentZones.has(machine.zone)) currentZones.set(machine.zone, []);
        currentZones.get(machine.zone).push(machine);
    }
    const inventoryRows = [...currentZones].map(([zone, machines]) => ({ zone, ...inventoryTotals(machines) }));
    const filter = inventoryOnly ? null : sessionFilter(query);
    const historyRows = filter ? db.prepare(`
        SELECT ${zoneName} AS zone, ${commonTotals} ${sessionJoins} ${filter.sql}
        GROUP BY ${zoneName} ORDER BY net DESC, zone
    `).all(...filter.values) : [];
    const history = filter ? historicalTotals(filter) : null;
    const range = filter ? dateRange(query, false) : null;
    const candidateRange = range ? {
        start: new Date(Date.parse(range.start) - range.days * 86400000).toISOString().slice(0, 10),
        end: new Date(Date.parse(range.start) - 86400000).toISOString().slice(0, 10),
        days: range.days,
    } : null;
    const previousRange = candidateRange && /^\d{4}-\d{2}-\d{2}$/.test(candidateRange.start) && /^\d{4}-\d{2}-\d{2}$/.test(candidateRange.end) ? candidateRange : null;
    const previous = previousRange ? historicalTotals(sessionFilter({ ...query, startDate: previousRange.start, endDate: previousRange.end })) : null;
    const emptyHistory = historicalTotals({ sql: " WHERE 1=0", values: [] });
    const result = new Map(historyRows.map(row => [row.zone, { ...row, ...inventoryTotals([]) }]));
    for (const row of inventoryRows) result.set(row.zone, { ...(result.get(row.zone) ?? emptyHistory), ...row });
    return {
        rows: [...result.values()].sort((a, b) => b.net - a.net || a.zone.localeCompare(b.zone)),
        historyRows,
        inventoryRows,
        machineRows: zoneMachineRows(current, now),
        availableZones: [...new Set([...inventory.map(row => row.zone), ...historyRows.map(row => row.zone)])].sort(),
        summary: { history, current: inventoryTotals(current), previous, previousRange },
        generatedAt: new Date(now).toISOString(),
        note: "Los resultados históricos usan la zona capturada al abrir la sesión. Sin registro histórico se muestra la zona actual como referencia. Los clientes únicos totales se cuentan una vez para todo el filtro. El inventario, ocupación y estado se refieren al momento de consulta; la ocupación es la proporción de máquinas con sesión activa sobre el inventario actual.",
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
            MIN(s.created_at) AS first_visit,
            json_group_array(DISTINCT ${zoneName}) AS zones_json,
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
    const sortMap = {
        visits: "visits DESC",
        sessions: "sessions DESC",
        games: "games DESC",
        wagered: "wagered DESC",
        play_time: "play_time_seconds DESC",
        net: "net DESC",
        returned: "returned DESC",
    };
    const orderBy =
        query.sort && Object.hasOwn(sortMap, query.sort)
            ? sortMap[query.sort]
            : "visits DESC";
    const ordered = db.prepare(`${group} ORDER BY ${orderBy},s.client_id,s.machine_id LIMIT ? OFFSET ?`);
    const formatRows = rows => rows.map(({ zones_json, ...row }) => ({
        ...row,
        zones: (readJson(zones_json, []) ?? []).sort(),
        average_session_seconds: row.duration_measured_sessions ? Math.round(row.play_time_seconds / row.duration_measured_sessions) : null,
        average_wagered: row.completed ? money(row.wagered / row.completed) : null,
    }));
    const rows = formatRows(ordered.all(...filter.values, page.size, page.offset));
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
    const ranking = page.page === 1 && page.size >= 10 ? rows.slice(0, 10) : formatRows(ordered.all(...filter.values, 10, 0));
    return {
        rows,
        ranking,
        total,
        summary: { ...historicalTotals(filter), pairs: total },
        page: page.page,
        pageSize: page.size,
        generatedAt: new Date().toISOString(),
        note: "El importe cargado y el importe apostado son conceptos distintos. Apuestas, premios y resultado corresponden a sesiones completadas. El total del filtro cuenta clientes y máquinas distintos, independientemente de la página. El tiempo y los giros incluyen sólo sesiones con datos registrados; las zonas históricas se toman de la apertura, con la zona actual como referencia cuando falta la instantánea.",
    };
}
function reportTimestamp(value) {
    // SQLite CURRENT_TIMESTAMP is UTC even when the host uses a local timezone.
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
        ? Date.parse(value.replace(" ", "T") + "Z") : Date.parse(value);
}

function ageSeconds(value, now) {
    const timestamp = reportTimestamp(value);
    return Number.isFinite(timestamp) && timestamp <= now ? Math.floor((now - timestamp) / 1000) : null;
}

/* Una lectura para todas las sesiones abiertas, sin consultas N+1 por máquina.
 * Sólo publica los indicadores explícitos del reporte: ni UID ni carteras
 * personales. La consulta también utiliza la proyección autorizada de B. */
function zoneMachineRows(inventory, now) {
    if (!inventory.length) return [];
    const sessions = db.prepare(`
        SELECT s.id, s.machine_id, s.client_id, s.created_at,
            TRIM(c.nombre || ' ' || COALESCE(c.primer_apellido,'') || ' ' || COALESCE(c.segundo_apellido,'')) AS client_name,
            ${loaded} AS loaded, s.coin_in_start, s.coin_out_start, s.games_played_start,
            ctx.accounting_json
        FROM machine_sessions s
        LEFT JOIN clients c ON c.id=s.client_id
        LEFT JOIN session_operating_context ctx ON ctx.session_id=s.id AND ctx.session_created_at=s.created_at
        WHERE s.status='active'
    `).all();
    const byMachine = new Map();
    for (const session of sessions) {
        if (byMachine.has(session.machine_id)) byMachine.set(session.machine_id, null);
        else byMachine.set(session.machine_id, session);
    }
    return inventory.map(machine => {
        // No atribuir lecturas o un cliente cuando existan sesiones ambiguas.
        const session = machine.active_sessions === 1 ? byMachine.get(machine.id) : null;
        let activeSession = null;
        if (session) {
            const meters = machine.telemetry?.meters;
            const meterAge = ageSeconds(meters?.updatedAt, now);
            const meterTimestamp = reportTimestamp(meters?.updatedAt);
            const startedTimestamp = reportTimestamp(session.created_at);
            const recent = machine.connected && meterAge !== null && meterAge < 90 &&
                Number.isFinite(startedTimestamp) && meterTimestamp >= startedTimestamp;
            const openingAccounting = readJson(session.accounting_json);
            const currentAccounting = machine.telemetry?.accounting;
            const accountingAge = ageSeconds(currentAccounting?.updatedAt, now);
            const metrics = recent ? observedMeterMetrics({
                session, meters, openingAccounting, currentAccounting,
                currentFresh: accountingAge !== null && accountingAge < 90 &&
                    reportTimestamp(currentAccounting?.updatedAt) >= startedTimestamp,
            }) : null;
            const provisionalAmounts = ["provisional", "provisional_opening_unit"].includes(metrics?.status);
            activeSession = {
                id: session.id,
                clientId: session.client_id,
                clientName: session.client_name || null,
                startedAt: Number.isFinite(startedTimestamp) ? new Date(startedTimestamp).toISOString() : null,
                durationSeconds: ageSeconds(session.created_at, now),
                loaded: session.loaded == null || !Number.isFinite(session.loaded) ? null : money(session.loaded),
                wagered: provisionalAmounts ? metrics.amountWagered : null,
                won: provisionalAmounts ? metrics.amountWon : null,
                games: metrics?.deltas.gamesPlayed ?? null,
                metricsStatus: !machine.connected ? "offline" : !recent ? "unverified" : metrics.status,
                meterObservedAt: recent ? meters.updatedAt : null,
            };
        }
        return {
            machineId: machine.id,
            machineName: machine.name,
            machineCode: machine.machine_code,
            zone: machine.zone,
            operationalState: machine.operationalState,
            connected: machine.connected,
            lastSeenAt: Number.isFinite(reportTimestamp(machine.last_seen_at)) ? new Date(reportTimestamp(machine.last_seen_at)).toISOString() : null,
            activeSessions: machine.active_sessions,
            activeSession,
            // Crédito físico observado en el equipo, nunca saldo de la cuenta.
            creditObservedAmount: machine.creditFresh ? machine.telemetry.credit.totalCents / 100 : null,
            creditObservedAt: machine.creditFresh ? machine.telemetry.credit.updatedAt : null,
            pendingLoadCount: machine.pendingLoadCount,
            pendingLoadAmount: machine.pendingLoadAmount,
            reviews: machine.reviews,
        };
    });
}

const allowedAftFields = ["success", "updatedAt", "transferToMachine", "transferFromMachine", "inHouseEnabled", "anyAftEnabled", "availableTransfers", "gameLockStatus", "hostCashoutStatus", "aftStatus"];

function roomHealthRows(now) {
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
            p.report_json AS provisioning_report,
            p.reported_at AS provisioning_reported_at,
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
                SELECT MIN(s.created_at)
                FROM machine_sessions s
                WHERE s.machine_id=m.id AND s.status='active'
            ) AS active_started_at,
            (
                SELECT COUNT(*)
                FROM machine_sessions s
                WHERE s.machine_id=m.id AND s.status<>'completed' AND s.cashout_transaction_id IS NOT NULL
            ) AS pendingCashouts,
            COALESCE(loads.total,0) AS pendingLoadAmount,
            COALESCE(loads.count,0) AS pendingLoadCount,
            (
                SELECT
                    COUNT(*)
                FROM
                    financial_recoveries r
                WHERE
                    r.machine_id = m.id
                    AND r.status = 'needs_review'
            ) AS reviews,
            (
                SELECT COUNT(*) FROM room_alerts alert
                WHERE alert.machine_id=m.id AND (alert.status='open' OR (alert.status='attended' AND alert.kind='condition'))
            ) AS persistentAlerts
        FROM
            machines m
            LEFT JOIN gateways g ON g.id = m.gateway_id
            LEFT JOIN machine_telemetry t ON t.machine_id = m.id
            LEFT JOIN gateway_provisioning p ON p.gateway_id = g.id
            LEFT JOIN (
                SELECT s.machine_id, COUNT(*) AS count, SUM(l.requested_amount) AS total
                FROM machine_fund_loads l JOIN machine_sessions s ON s.id=l.machine_session_id
                WHERE l.status IN ('pending','processing') GROUP BY s.machine_id
            ) loads ON loads.machine_id=m.id
        ORDER BY
            zone,
            m.name
        `,
        )
        .all();
    return rows.map(({ payload_json, provisioning_report, provisioning_reported_at, active_started_at, ...row }) => {
        const telemetry = readJson(payload_json);
        const lastContact = ageSeconds(row.last_seen_at, now);
        const connected = row.connection_status === "online" && row.sas_online === 1 && lastContact !== null && lastContact < 90;
        const occupied = row.active_sessions > 0;
        const creditAgeSeconds = ageSeconds(telemetry?.credit?.updatedAt, now);
        const creditFresh = connected && telemetry?.credit?.verified === true && Number.isSafeInteger(telemetry.credit.totalCents) && telemetry.credit.totalCents >= 0 && creditAgeSeconds !== null && creditAgeSeconds < 60;
        const rawAft = readJson(provisioning_report)?.aft;
        const aft = rawAft && typeof rawAft === "object" ? Object.fromEntries(allowedAftFields.filter(field => Object.hasOwn(rawAft, field)).map(field => [field, rawAft[field]])) : null;
        const aftAge = ageSeconds(aft?.updatedAt, now);
        const reportAge = now - Number(provisioning_reported_at);
        const aftFresh = connected && aft?.success === true && aftAge !== null && aftAge < 60 && Number.isFinite(reportAge) && reportAge >= 0 && reportAge <= 120000;
        const doorAgeSeconds = ageSeconds(telemetry?.doorObservedAt, now);
        const doorFresh = connected && typeof telemetry?.doorOpen === "boolean" && row.door_open === Number(telemetry.doorOpen) && doorAgeSeconds !== null && doorAgeSeconds < 60;
        const operationalAlert = connected ? machineOperationalAlert({ ...row, door_open: doorFresh ? row.door_open : null }, aftFresh ? aft : null, provisioning_reported_at, now) : null;
        const requiresAttention = Boolean(row.status === "error" || row.reviews || row.persistentAlerts || operationalAlert || row.pendingLoadCount || row.pendingCashouts);
        let operationalState = "available";
        if (["maintenance", "disabled", "not_configured"].includes(row.status)) operationalState = "out_of_service";
        else if (!connected) operationalState = "offline";
        else if (requiresAttention) operationalState = "attention";
        else if (occupied) operationalState = "occupied";
        return {
            ...row,
            telemetry,
            operationalAlert,
            connected,
            occupied,
            operationalState,
            requiresAttention,
            ageSeconds: lastContact,
            telemetryAgeSeconds: ageSeconds(row.received_at, now),
            doorFresh,
            doorAgeSeconds,
            creditAgeSeconds,
            creditFresh,
            aft,
            aftFresh,
            activeSessionSeconds: occupied ? ageSeconds(active_started_at, now) : null,
            pendingLoadAmount: money(row.pendingLoadAmount),
        };
    });
}

export function roomHealth() {
    const now = Date.now();
    const rows = roomHealthRows(now);
    return {
        rows,
        summary: inventoryTotals(rows),
        generatedAt: new Date(now).toISOString(),
        note: "Estado actual de las máquinas. Estados operativos exclusivos en orden de prioridad: fuera de servicio, sin conexión, atención, ocupada y disponible. Una sesión activa puede permanecer en una máquina sin conexión o con atención; la ocupación cuenta las máquinas con sesión activa sobre el inventario total. Los créditos y los estados de transferencia indican lecturas observadas y su antigüedad.",
    };
}
