import db from "../audit/auditReportContext.js";
import { dateRange, positiveId, pagination } from "./filters.js";
export function sessionFilter(query = {}) {
    const where = [],
        values = [];
    const range = dateRange(query, false);
    if (range) {
        where.push("s.business_date BETWEEN ? AND ?");
        values.push(range.start, range.end);
    }
    for (const [key, column] of [
        ["machineId", "s.machine_id"],
        ["clientId", "s.client_id"],
        ["sessionId", "s.id"],
    ]) {
        if (query[key]) {
            where.push(`${column}=?`);
            values.push(positiveId(query[key], key));
        }
    }
    if (query.status && query.status !== "all") {
        if (
            !["active", "completed", "cancelled", "incident"].includes(
                query.status,
            )
        ) {
            throw Object.assign(new Error("Estado inválido"), {
                status: 400,
            });
        }
        where.push(
            query.status === "incident"
                ? `(s.had_incident=1 OR r.status='needs_review' OR s.cashout_transaction_id IS NOT NULL AND s.status<>'completed' OR pending.total>0)`
                : "s.status=?",
        );
        if (query.status !== "incident") {
            values.push(query.status);
        }
    }
    if (query.zone) {
        where.push(
            "CASE WHEN ctx.session_id IS NOT NULL THEN COALESCE(NULLIF(ctx.zone,''),'Sin zona') ELSE COALESCE(NULLIF(m.zone,''),'Sin zona') END=?",
        );
        values.push(String(query.zone).slice(0, 100));
    }
    return {
        sql: where.length ? " WHERE " + where.join(" AND ") : "",
        values,
    };
}
export const sessionJoins = `FROM machine_sessions s
  LEFT JOIN machines m ON m.id=s.machine_id
  LEFT JOIN clients c ON c.id=s.client_id
  LEFT JOIN gateways g ON g.id=m.gateway_id
  LEFT JOIN session_operating_context ctx ON ctx.session_id=s.id
  LEFT JOIN machine_telemetry t ON t.machine_id=s.machine_id
  LEFT JOIN financial_recoveries r ON r.session_id=s.id AND r.session_created_at=s.created_at
  LEFT JOIN (SELECT machine_session_id,SUM(requested_amount) AS total FROM machine_fund_loads
    WHERE status IN ('pending','processing') GROUP BY machine_session_id) pending ON pending.machine_session_id=s.id`;
export const sessionColumns = `s.*,m.machine_code,m.name AS machine_name,
  CASE WHEN ctx.session_id IS NOT NULL THEN COALESCE(NULLIF(ctx.zone,''),'Sin zona') ELSE COALESCE(NULLIF(m.zone,''),'Sin zona') END AS zone,
  CASE WHEN ctx.session_id IS NULL THEN 'current_machine' ELSE 'session_snapshot' END AS zone_source,
  TRIM(c.nombre||' '||COALESCE(c.primer_apellido,'')||' '||COALESCE(c.segundo_apellido,'')) AS client_name,
  m.sas_online,g.connection_status,g.last_seen_at,r.status AS recovery_status,r.last_error,
  COALESCE(pending.total,0) AS pending_amount,ctx.accounting_json,
  t.payload_json AS telemetry_json,t.received_at AS telemetry_received_at`;
export function findSessionRows(query = {}, paged = true) {
    const filter = sessionFilter(query);
    const page = pagination(query);
    const rows = db
        .prepare(
            `
        SELECT
            ${sessionColumns} ${sessionJoins} ${filter.sql}
        ORDER BY
            s.id DESC ${paged ? "LIMIT ? OFFSET ?" : ""}
        `,
        )
        .all(...filter.values, ...(paged ? [page.size, page.offset] : []));
    return {
        rows,
        page,
        filter,
    };
}
export function sessionTotals(filter) {
    return db
        .prepare(
            `
        SELECT
            COUNT(*) AS total,
            SUM(
                CASE
                    WHEN s.status = 'active' THEN 1
                    ELSE 0
                END
            ) AS active,
            COUNT(
                DISTINCT CASE
                    WHEN s.status = 'active' THEN s.client_id
                END
            ) AS active_clients,
            COUNT(
                DISTINCT CASE
                    WHEN s.status = 'active' THEN s.machine_id
                END
            ) AS occupied_machines,
            SUM(
                CASE
                    WHEN r.status = 'needs_review' THEN 1
                    ELSE 0
                END
            ) AS review,
            SUM(
                CASE
                    WHEN s.cashout_transaction_id IS NOT NULL
                    AND s.status <> 'completed' THEN 1
                    ELSE 0
                END
            ) AS pending_cashouts,
            COALESCE(SUM(pending.total), 0) AS pending_amount,
            COALESCE(
                SUM(
                    s.balance_used + s.promotion_used + s.promotion_withdrawable_used + s.courtesy_used + s.promotion_locked_used
                ),
                0
            ) AS loaded,
            COALESCE(
                SUM(
                    CASE
                        WHEN s.status = 'completed' THEN s.cashout_amount
                    END
                ),
                0
            ) AS returned ${sessionJoins} ${filter.sql}
        `,
        )
        .get(...filter.values);
}
export function findSession(id) {
    return db
        .prepare(
            `
        SELECT
            ${sessionColumns} ${sessionJoins}
        WHERE
            s.id = ?
        `,
        )
        .get(positiveId(id));
}
