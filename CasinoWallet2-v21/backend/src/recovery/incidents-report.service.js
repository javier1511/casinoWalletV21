import db from "../audit/auditReportContext.js";
import { dateRange, positiveId, pagination } from "../operations/filters.js";
import { SOURCES } from "./sessionResolution.logic.js";
const money = (value) => {
    return Math.round((Number(value) || 0) * 100) / 100;
};
export function incidentLabel(session) {
    if (!session.had_incident) {
        return "Sin incidencias";
    }
    if (session.reconciliation_status === "resolved_retained") {
        return "Resuelta; máquina retenida";
    }
    if (session.reconciliation_status === "resolving") {
        return "En resolución";
    }
    if (session.reconciliation_status === "resolved") {
        return (
            {
                administrative_attribution:
                    "Resuelta con atribución administrativa",
                administrative_return: "Resuelta con devolución administrativa",
                administrative_compensation: "Resuelta con compensación",
                evidence_recovery:
                    "Resuelta automáticamente con evidencia verificada",
                sas_recovery: "Recuperada por SAS",
            }[session.resolution_kind] || "Incidencia resuelta"
        );
    }
    return "Incidencia abierta";
}

/* Cada sesión se agrega UNA vez. Los eventos no multiplican dinero en joins. */
export function incidentsReport(query = {}) {
    const range = dateRange(query, false),
        page = pagination(query, 250);
    const clauses = ["s.had_incident=1"],
        values = [];
    if (range) {
        clauses.push("s.business_date BETWEEN ? AND ?");
        values.push(range.start, range.end);
    }
    for (const [key, column] of [
        ["sessionId", "s.id"],
        ["machineId", "s.machine_id"],
        ["clientId", "s.client_id"],
        ["promotionId", "cp.promotion_id"],
    ]) {
        if (query[key]) {
            clauses.push(`${column}=?`);
            values.push(positiveId(query[key], key));
        }
    }
    if (query.zone) {
        clauses.push(
            "COALESCE(NULLIF(ctx.zone,''),NULLIF(m.zone,''),'Sin zona')=?",
        );
        values.push(String(query.zone).slice(0, 100));
    }
    const sql = `
        SELECT
            s.*,
            m.machine_code,
            m.name AS machine_name,
            COALESCE(NULLIF(ctx.zone, ''), NULLIF(m.zone, ''), 'Sin zona') AS zone,
            r.id AS resolution_id,
            r.mode,
            r.approved_by,
            r.approved_at,
            r.status AS resolution_status,
            r.reason,
            r.last_error AS resolution_error,
            r.residual_recovered_amount,
            u.username AS approved_username,
            h.status AS hold_status,
            h.created_at AS hold_started_at,
            h.released_at AS hold_released_at,
            (
                SELECT
                    COALESCE(SUM(amount_cents), 0) / 100.0
                FROM
                    exceptional_compensations ec
                WHERE
                    ec.session_id = s.id
            ) AS extra_compensation
        FROM
            machine_sessions s
            LEFT JOIN machines m ON m.id = s.machine_id
            LEFT JOIN session_operating_context ctx ON ctx.session_id = s.id
            AND ctx.session_created_at = s.created_at
            LEFT JOIN client_promotions cp ON cp.id = s.client_promotion_id
            LEFT JOIN session_resolutions r ON r.session_id = s.id
            AND r.session_created_at = s.created_at
            LEFT JOIN users u ON u.id = r.approved_by
            LEFT JOIN machine_resolution_holds h ON h.session_id = s.id
            AND h.resolution_id = r.id
        WHERE
            ${clauses.join(" AND ")}
        ORDER BY
            s.id DESC
        `;
    const all = db.prepare(sql).all(...values);
    const ids = new Set(
        all.map((row) => {
            return row.id;
        }),
    );
    const movements = db
        .prepare(
            `
        SELECT
            machine_session_id,
            wallet_type,
            transaction_type,
            reference,
            amount
        FROM
            wallet_transactions
        WHERE
            status = 'completed'
            AND machine_session_id IS NOT NULL
            AND (
                transaction_type LIKE 'return_%'
                OR reference LIKE 'ADMIN_RETURN:%'
                OR transaction_type IN (
                    'balance_winnings',
                    'promotion_winnings',
                    'courtesy_winnings',
                    'promotion_withdrawable_winnings'
                )
            )
        `,
        )
        .all();
    const credited = new Map();
    for (const movement of movements) {
        if (!ids.has(movement.machine_session_id)) {
            continue;
        }
        if (!credited.has(movement.machine_session_id)) {
            credited.set(
                movement.machine_session_id,
                Object.fromEntries(
                    SOURCES.map((source) => {
                        return [source, 0];
                    }),
                ),
            );
        }
        const record = credited.get(movement.machine_session_id);
        if (SOURCES.includes(movement.wallet_type)) {
            record[movement.wallet_type] = money(
                record[movement.wallet_type] + movement.amount,
            );
        }
    }
    const rows = all.map((row) => {
        return {
            sessionId: row.id,
            machineId: row.machine_id,
            machineName: row.machine_name || row.machine_code,
            zone: row.zone,
            clientId: row.client_id,
            businessDate: row.business_date,
            status: row.status,
            incidentHistory: incidentLabel(row),
            resolutionKind: row.resolution_kind,
            lastIncident: row.last_incident_code,
            reason: row.reason,
            approvedBy: row.approved_username || null,
            approvedAt: row.approved_at,
            incidentStartedAt: row.incident_started_at,
            resolvedAt: row.incident_resolved_at,
            loaded: money(
                SOURCES.reduce((sum, source) => {
                    return sum + Number(row[`${source}_used`]);
                }, 0),
            ),
            wagered:
                row.status === "completed"
                    ? row.coin_in_amount
                    : row.observed_coin_in_amount,
            won:
                row.status === "completed"
                    ? row.coin_out_amount
                    : row.observed_coin_out_amount,
            win:
                row.status === "completed"
                    ? row.machine_win
                    : row.observed_machine_win,
            metricsState:
                row.status === "completed"
                    ? "Liquidado"
                    : "Observado, no liquidado",
            sasCashout: row.cashout_amount,
            administrativeReturn: row.administrative_return_amount,
            compensation: row.extra_compensation,
            residualRecovered: row.residual_recovered_amount,
            returns:
                credited.get(row.id) ||
                Object.fromEntries(
                    SOURCES.map((source) => {
                        return [source, 0];
                    }),
                ),
            machineRetention:
                row.hold_status === "held"
                    ? "Retenida por el sistema"
                    : "Sin retención de esta resolución",
            physicalLockConfirmed: false,
            resolutionId: row.resolution_id,
            dossierPath: `machineSessionById.html?sessionId=${row.id}`,
        };
    });
    const summary = {
        sessions: rows.length,
        open: 0,
        resolved: 0,
        retained: 0,
        loaded: 0,
        settledWagered: 0,
        settledWon: 0,
        settledWin: 0,
        sasCashout: 0,
        administrativeReturn: 0,
        compensation: 0,
        residualRecovered: 0,
        returns: Object.fromEntries(
            SOURCES.map((source) => {
                return [source, 0];
            }),
        ),
    };
    const byDay = new Map();
    for (const row of rows) {
        summary.open += Number(row.status === "active");
        summary.resolved += Number(row.status !== "active");
        summary.retained += Number(
            row.machineRetention === "Retenida por el sistema",
        );
        for (const key of [
            "loaded",
            "sasCashout",
            "administrativeReturn",
            "compensation",
            "residualRecovered",
        ]) {
            summary[key] = money(summary[key] + (row[key] || 0));
        }
        if (row.metricsState === "Liquidado") {
            summary.settledWagered = money(
                summary.settledWagered + row.wagered,
            );
            summary.settledWon = money(summary.settledWon + row.won);
            summary.settledWin = money(summary.settledWin + row.win);
        }
        for (const source of SOURCES) {
            summary.returns[source] = money(
                summary.returns[source] + row.returns[source],
            );
        }
        const key = `${row.businessDate}:${row.machineId}`;
        if (!byDay.has(key)) {
            byDay.set(key, {
                businessDate: row.businessDate,
                machineId: row.machineId,
                machineName: row.machineName,
                incidents: 0,
                sasCashout: 0,
                administrativeReturn: 0,
                compensation: 0,
            });
        }
        const day = byDay.get(key);
        day.incidents++;
        for (const field of [
            "sasCashout",
            "administrativeReturn",
            "compensation",
        ]) {
            day[field] = money(day[field] + (row[field] || 0));
        }
    }
    return {
        rows: rows.slice(page.offset, page.offset + page.size),
        summary,
        byDay: [...byDay.values()],
        total: rows.length,
        page: page.page,
        pageSize: page.size,
        timeBasis: "business_date",
        generatedAt: new Date().toISOString(),
        notes: [
            "Día operativo de la sesión; la fecha real de aprobación se informa por separado.",
            "Los retiros SAS y devoluciones a cartera son transferencias internas, no pagos de efectivo de caja.",
            "La compensación y devolución administrativa no aumentan coin-out ni machine_win. La actividad real sí se conserva.",
            "El residual recuperado después de un abono administrativo no vuelve a acreditarse al cliente.",
        ],
    };
}
