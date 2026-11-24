import {
    withAuditSnapshot,
    withAuditSnapshotAsync,
} from "./auditSnapshot.js";
import { auditOrder } from "./auditSort.js";
import {
    auditWalletMetricLabels,
    createAuditExport,
    writeAuditReport,
    writeAuditTickets,
} from "./auditExport.js";

const reportScope = "filtered";
const ticketOperations = [
    "deposit", "withdrawal", "mixed", "replacement", "courtesy", "promotion", "other",
];
const fail = (status, message) => Object.assign(new Error(message), { status });

function readNumber(value, label, maximum = Number.MAX_SAFE_INTEGER) {
    if (!/^\d+$/.test(String(value ?? ""))) {
        throw fail(400, `${label} inválido.`);
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
        throw fail(400, `${label} fuera de rango.`);
    }
    return number;
}

function readIds(value, label) {
    if (value == null || value === "") return [];
    const ids = Array.isArray(value) ? value : String(value).split(",");
    return [...new Set(ids.map((id) => readNumber(id, label)))];
}

function readDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw fail(400, "Selecciona fechas operativas válidas.");
    }
    const date = new Date(`${value}T12:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw fail(400, "La fecha operativa seleccionada no existe.");
    }
    return value;
}

function makeFilters(query, { requiredDates = true } = {}) {
    const startDate = requiredDates || query.startDate ? readDate(query.startDate) : null;
    const endDate = requiredDates || query.endDate ? readDate(query.endDate) : null;
    if (startDate && endDate && startDate > endDate) {
        throw fail(400, "La fecha inicial debe ser anterior o igual a la final.");
    }
    return {
        startDate,
        endDate,
        clientIds: readIds(query.clientIds ?? query.clientId, "Cliente"),
    };
}

function pageFor(query, key = "page") {
    const page = readNumber(query[key] ?? 1, "Página", 1000000);
    const pageSize = readNumber(query.pageSize ?? 25, "Tamaño de página", 100);
    return { page, pageSize, offset: (page - 1) * pageSize };
}

function reportRecords(filters) {
    const conditions = ["1 = 1"];
    const values = [];
    if (filters.startDate) {
        conditions.push("r.business_date >= ?");
        values.push(filters.startDate);
    }
    if (filters.endDate) {
        conditions.push("r.business_date <= ?");
        values.push(filters.endDate);
    }
    if (filters.clientIds.length) {
        conditions.push("r.client_id IN (SELECT value FROM json_each(?))");
        values.push(JSON.stringify(filters.clientIds));
    }
    return { conditions, values };
}

function adjustmentDetails(db) {
    const published = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_adjustments'").get();
    if (!published) return "'[]'";
    return `CASE WHEN r.visible = 0 THEN (
        SELECT json_group_array(json_object('id', batch_id, 'reason', reason, 'recordedAt', recorded_at))
        FROM (
            SELECT batch_id, reason, recorded_at FROM audit_adjustments
            WHERE record_type = r.record_type AND record_id = r.record_id
            ORDER BY recorded_at, batch_id
        )
    ) ELSE '[]' END`;
}

function serializeAdjustment(row) {
    return { adjusted: row.visible === 0, adjustments: JSON.parse(row.adjustments_json) };
}

function describeSnapshot(status) {
    return {
        scope: reportScope,
        generation: status.generation,
        synchronizedAt: status.synchronizedAt,
        publishedAt: status.publishedAt,
    };
}

function requireReportGeneration(status, generation) {
    if (generation != null && generation !== status.generation) {
        throw fail(409, "La copia de auditoría se actualizó. Vuelve a consultar el reporte para usar el mismo corte.");
    }
}

const json = (field) => `json_extract(r.payload_json, '$.${field}')`;
const number = (field) => `COALESCE(${json(field)}, 0)`;
const cents = (expression) => `CAST(ROUND((${expression}) * 100) AS INTEGER)`;
const money = (value) => (value ?? 0) / 100;

const ticketGross = `COALESCE(${json("deposit.gross")},
    ${number("amounts.efectivo")} + ${number("amounts.tarjeta")} + ${number("amounts.dolares")})`;
const ticketPayment = `(${number("amounts.pago")} + ${number("amounts.jackpot")})`;
const ticketReplacement = number("amounts.reposicion_tarjeta");
const ticketOperation = `CASE
    WHEN (${ticketGross}) > 0 AND ${ticketPayment} > 0 THEN 'mixed'
    WHEN ${ticketReplacement} > 0 AND ((${ticketGross}) > 0 OR ${ticketPayment} > 0) THEN 'mixed'
    WHEN (${ticketGross}) > 0 THEN 'deposit'
    WHEN ${ticketPayment} > 0 THEN 'withdrawal'
    WHEN ${ticketReplacement} > 0 THEN 'replacement'
    WHEN ${number("amounts.cortesia")} > 0 THEN 'courtesy'
    WHEN ${number("amounts.promocion")} > 0 THEN 'promotion'
    ELSE 'other'
END`;

function ticketFilter(query) {
    const filters = makeFilters(query, { requiredDates: false });
    const { conditions, values } = reportRecords(filters);
    conditions.push("r.record_type = 'digital_receipts'");
    if (query.folio) {
        if (typeof query.folio !== "string" || query.folio.length > 100) {
            throw fail(400, "Folio inválido.");
        }
        const folio = query.folio.trim();
        conditions.push(`(r.record_id = ? OR ${json("folio")} = ? COLLATE NOCASE)`);
        values.push(folio, folio);
    }
    if (query.operation) {
        if (!ticketOperations.includes(query.operation)) {
            throw fail(400, "Selecciona un tipo de operación válido.");
        }
        conditions.push(`(${ticketOperation}) = ?`);
        values.push(query.operation);
    }
    const ids = readIds(query.ticketIds, "Comprobante");
    if (ids.length) {
        conditions.push("r.record_id IN (SELECT CAST(value AS TEXT) FROM json_each(?))");
        values.push(JSON.stringify(ids));
    }
    const order = auditOrder(query, {
        folio: "CAST(r.record_id AS INTEGER)", businessDate: "r.business_date",
        recordedAt: json("recordedAt"), clientName: "client_name COLLATE NOCASE",
        clientId: "r.client_id", operation: "operation", amount: "amount",
        replacementFee: ticketReplacement, playOnly: number("deposit.playOnly"), machineId: json("machineId"),
        machineSessionId: json("machineSessionId"), status: "r.status",
    }, "r.business_date DESC, CAST(r.record_id AS INTEGER) DESC", "CAST(r.record_id AS INTEGER) DESC");
    return { conditions, values, filters, ids, order };
}

function serializeTicket(row) {
    const receipt = JSON.parse(row.payload_json);
    return {
        ticketId: Number(row.record_id),
        folio: receipt.folio,
        businessDate: row.business_date,
        recordedAt: receipt.recordedAt,
        clientId: row.client_id,
        clientName: receipt.customer || row.client_name,
        operation: row.operation,
        amount: receipt.deposit?.credited ?? receipt.deposit?.custody ?? row.amount,
        playOnly: receipt.deposit?.playOnly ?? null,
        replacementFee: receipt.amounts?.reposicion_tarjeta ?? 0,
        machineId: receipt.machineId ?? null,
        machineSessionId: receipt.machineSessionId ?? null,
        status: receipt.currentStatus ?? row.status,
        reconstructed: Boolean(receipt.reconstructed),
        ...serializeAdjustment(row),
        receipt,
    };
}

function ticketsIn(db, selection) {
    const where = selection.conditions.join(" AND ");
    const statement = db.prepare(`
        SELECT
            r.record_id, r.client_id, r.business_date, r.status, r.payload_json, r.visible,
            ${adjustmentDetails(db)} AS adjustments_json,
            c.name AS client_name, (${ticketOperation}) AS operation,
            CASE
                WHEN (${ticketGross}) > 0 THEN COALESCE(${json("deposit.credited")}, ${json("deposit.custody")}, ${ticketGross})
                WHEN ${ticketPayment} > 0 THEN ${ticketPayment}
                WHEN ${ticketReplacement} > 0 THEN ${ticketReplacement}
                WHEN ${number("amounts.cortesia")} > 0 THEN ${number("amounts.cortesia")}
                WHEN ${number("amounts.promocion")} > 0 THEN ${number("amounts.promocion")}
                ELSE ${number("amounts.fondo")}
            END AS amount
        FROM audit_records r
        LEFT JOIN audit_clients c ON c.id = r.client_id
        WHERE ${where}
        ORDER BY ${selection.order}
        LIMIT ? OFFSET ?
    `);
    const count = db.prepare(`
        SELECT COUNT(*) AS total FROM audit_records r WHERE ${where}
    `).get(...selection.values).total;
    return { statement, count };
}

export function listAuditTickets(query) {
    const selection = ticketFilter(query);
    const { page, pageSize, offset } = pageFor(query);
    return withAuditSnapshot((db, status) => {
        const { count, statement } = ticketsIn(db, selection);
        const rows = statement.all(...selection.values, pageSize, offset).map((row) => {
            const { receipt, ...ticket } = serializeTicket(row);
            return ticket;
        });
        return { ...describeSnapshot(status), page, pageSize, total: count, rows };
    });
}

export function findAuditTicketInSnapshot(db, status, ticketId) {
    if (typeof ticketId !== "string" && typeof ticketId !== "number") {
        throw fail(400, "Comprobante inválido.");
    }
    const identifier = String(ticketId).trim();
    if (!identifier || identifier.length > 100) {
        throw fail(400, "Comprobante inválido.");
    }
    const selection = ticketFilter({});
    selection.conditions.push(`(r.record_id = ? OR ${json("folio")} = ? COLLATE NOCASE)`);
    selection.values.push(identifier, identifier);
    const { statement } = ticketsIn(db, selection);
    const row = statement.get(...selection.values, 1, 0);
    if (!row) throw fail(404, "Comprobante no encontrado en auditoría.");
    return { ...describeSnapshot(status), ...serializeTicket(row) };
}

export function getAuditTicket(ticketId) {
    return withAuditSnapshot((db, status) => findAuditTicketInSnapshot(db, status, ticketId));
}

const sale = "r.record_type = 'sales'";
const confirmedSale = `${sale} AND r.status = 'active'`;
const session = "r.record_type = 'machine_sessions'";
const closedSession = `${session} AND r.status = 'completed'`;
const load = "r.record_type = 'machine_fund_loads'";
const recovery = "r.record_type = 'financial_recoveries'";
const promotion = "r.record_type = 'promotion_activity'";
const resolution = "r.record_type = 'session_resolutions'";
const grossSale = cents(`${number("efectivo")} + ${number("tarjeta")} + ${number("dolares")}`);
const deposits = `COALESCE(${json("deposit_credited_cents")}, ${json("deposit_custody_cents")}, ${grossSale})`;
const depositPlayOnly = number("deposit_play_only_cents");
const payments = cents(`${number("pago")} + ${number("jackpot")}`);
/* Cada importe sale de su fuente canónica. Las carteras y eventos que
   respaldan una operación se muestran en el detalle sin cobrarla dos veces. */
const distinctMetrics = { clients: "r.client_id", activeDates: "r.business_date" };
const countConditions = {
    operations: `${sale} OR ${session}`,
    salesCount: sale,
    confirmedSales: confirmedSale,
    cancelledSales: `${sale} AND r.status = 'cancelled'`,
    pendingSales: `${sale} AND r.status IN ('pending', 'processing')`,
    failedSales: `${sale} AND r.status = 'failed'`,
    depositCount: `${confirmedSale} AND (${grossSale}) > 0`,
    withdrawalCount: `${confirmedSale} AND (${payments}) > 0`,
    tickets: "r.record_type = 'digital_receipts'",
    sessions: session,
    openSessions: `${session} AND r.status = 'active'`,
    closedSessions: closedSession,
    incidentSessions: `${session} AND ${number("had_incident")} > 0`,
    pendingLoads: `${load} AND r.status IN ('pending', 'processing')`,
    failedLoads: `${load} AND r.status = 'failed'`,
    walletMovements: "r.record_type = 'wallet_transactions'",
    recoveries: recovery,
    pendingRecoveries: `${recovery} AND r.status <> 'completed'`,
    reconciliationIncidents: `${session} AND ${json("reconciliation_status")} = 'needs_review'`,
};
const replacementFee = cents(number("reposicion_tarjeta"));
const moneyMetrics = {
    totalSales: [confirmedSale, grossSale],
    deposits: [confirmedSale, deposits],
    depositBalance: [confirmedSale, `(${deposits}) - ${depositPlayOnly}`],
    depositPlayOnly: [confirmedSale, depositPlayOnly],
    depositReserves: [confirmedSale, number("deposit_reserve_cents")],
    replacementFees: [confirmedSale, replacementFee],
    totalIncome: [confirmedSale, `(${grossSale}) + ${replacementFee}`],
    withdrawals: [confirmedSale, payments],
    loaded: [`${load} AND r.status = 'completed'`, cents(number("requested_amount"))],
    returned: [closedSession, cents(number("cashout_amount"))],
    coinIn: [closedSession, cents(number("coin_in_amount"))],
    coinOut: [closedSession, cents(number("coin_out_amount"))],
    machineWin: [closedSession, cents(number("machine_win"))],
    promotionActivated: [`${promotion} AND ${json("activity_type")} = 'activated'`, number("amount_cents")],
    promotionConsumed: [closedSession, cents(number("promotion_machine_win"))],
    promotionCancelled: [`${promotion} AND ${json("activity_type")} = 'cancelled'`, number("amount_cents")],
    promotionExpired: [`${promotion} AND ${json("activity_type")} = 'capital_expired'`, number("amount_cents")],
    courtesyGranted: [confirmedSale, cents(number("cortesia"))],
    courtesyConsumed: [closedSession, cents(number("courtesy_machine_win"))],
    administrativeCompensation: ["r.record_type = 'exceptional_compensations'", number("amount_cents")],
    residualRecovered: [`${resolution} AND r.status IN ('settled', 'settled_retained')`, cents(number("residual_recovered_amount"))],
    ...Object.fromEntries(Object.keys(auditWalletMetricLabels).map((key) => [key, [closedSession, cents(number(key))]])),
};
const averages = {
    saleAverage: ["totalSales", "confirmedSales"],
    depositAverage: ["deposits", "depositCount"],
    withdrawalAverage: ["withdrawals", "withdrawalCount"],
};

function metricExpressions(scope) {
    return Object.fromEntries([
        ...Object.entries(distinctMetrics).map(([key, value]) => [key, `COUNT(DISTINCT CASE WHEN ${scope} THEN ${value} END)`]),
        ...Object.entries(countConditions).map(([key, condition]) => [key, `COUNT(CASE WHEN ${scope} AND (${condition}) THEN 1 END)`]),
        ...Object.entries(moneyMetrics).map(([key, [condition, value]]) => [key, `COALESCE(SUM(CASE WHEN ${scope} AND (${condition}) THEN ${value} ELSE 0 END), 0)`]),
    ]);
}

const netExpressions = metricExpressions("r.visible = 1");
const metricKeys = Object.keys(netExpressions);
const metricSql = [
    ...Object.entries(netExpressions).map(([key, expression]) => `${expression} AS ${key}`),
    ...Object.entries(metricExpressions("1 = 1")).map(([key, expression]) => `${expression} AS original_${key}`),
    "COUNT(CASE WHEN r.visible = 0 THEN 1 END) AS adjustedRecordCount",
].join(",\n            ");

const metricOrder = Object.fromEntries(metricKeys.map(key => [key, key]));
for (const [key, [source, count]] of Object.entries(averages)) {
    metricOrder[key] = `COALESCE(ROUND(1.0 * (${netExpressions[source]}) / NULLIF((${netExpressions[count]}), 0)), 0)`;
}
function serializeMetrics(row, prefix = "") {
    const value = (key) => row[`${prefix}${key}`];
    const result = Object.fromEntries(metricKeys.map((key) => [key, Object.hasOwn(moneyMetrics, key) ? money(value(key)) : value(key)]));
    for (const [key, [source, count]] of Object.entries(averages)) {
        result[key] = money(value(count) ? Math.round(value(source) / value(count)) : 0);
    }
    return result;
}

function reconcileMetrics(row) {
    const net = serializeMetrics(row);
    const originalTotals = serializeMetrics(row, "original_");
    const adjustmentTotals = Object.fromEntries(Object.entries(net).map(([key, value]) => [
        key, Math.round((value - originalTotals[key]) * 100) / 100,
    ]));
    return { net, originalTotals, adjustmentTotals, adjustedRecordCount: row.adjustedRecordCount };
}

function serializeReportRow(row) {
    const { clientId, clientName, businessDate } = row;
    const { net, ...reconciliation } = reconcileMetrics(row);
    return { ...(clientId == null ? { businessDate } : { clientId, clientName }), ...net, ...reconciliation };
}

function reportIn(db, filters, query) {
    const { conditions, values } = reportRecords(filters);
    const where = conditions.join(" AND ");
    const clientOrder = auditOrder(query, {
        ...metricOrder, clientName: "clientName COLLATE NOCASE", clientId: "clientId",
    }, "clientName COLLATE NOCASE, clientId", "clientId", "client");
    const dateOrder = auditOrder(query, {
        ...metricOrder, businessDate: "businessDate",
    }, "businessDate", "businessDate", "date");
    const { net: totals, ...reconciliation } = reconcileMetrics(db.prepare(`
        SELECT ${metricSql} FROM audit_records r WHERE ${where}
    `).get(...values));
    const clients = db.prepare(`
        SELECT r.client_id AS clientId, COALESCE(c.name, '') AS clientName, ${metricSql}
        FROM audit_records r LEFT JOIN audit_clients c ON c.id = r.client_id
        WHERE ${where}
        GROUP BY r.client_id
        ORDER BY ${clientOrder}
        LIMIT ? OFFSET ?
    `);
    const dates = db.prepare(`
        SELECT r.business_date AS businessDate, ${metricSql}
        FROM audit_records r
        WHERE ${where}
        GROUP BY r.business_date
        ORDER BY ${dateOrder}
        LIMIT ? OFFSET ?
    `);
    return { totals, ...reconciliation, clients, dates, values };
}

export function getAuditReport(query) {
    const filters = makeFilters(query);
    const clientPage = pageFor(query, "clientPage");
    const datePage = pageFor(query, "datePage");
    return withAuditSnapshot((db, status) => {
        const { totals, originalTotals, adjustmentTotals, adjustedRecordCount, clients, dates, values } = reportIn(db, filters, query);
        const page = (pagination, statement, total) => ({
            page: pagination.page,
            pageSize: pagination.pageSize,
            total,
            rows: statement.all(...values, pagination.pageSize, pagination.offset).map(serializeReportRow),
        });
        return {
            ...describeSnapshot(status),
            filters,
            totals,
            originalTotals,
            adjustmentTotals,
            adjustedRecordCount,
            byClient: page(clientPage, clients, originalTotals.clients),
            byDate: page(datePage, dates, originalTotals.activeDates),
        };
    });
}

export function listAuditFacts(query) {
    const filters = makeFilters(query);
    const { page, pageSize, offset } = pageFor(query);
    const { conditions, values } = reportRecords(filters);
    const indicator = query.indicator;
    const average = typeof indicator === "string" && Object.hasOwn(averages, indicator) ? averages[indicator] : null;
    const amountRule = typeof indicator === "string" && Object.hasOwn(moneyMetrics, indicator) ? moneyMetrics[indicator] : null;
    const countRule = typeof indicator === "string" && Object.hasOwn(countConditions, indicator) ? countConditions[indicator] : null;
    const distinctRule = typeof indicator === "string" && Object.hasOwn(distinctMetrics, indicator) ? distinctMetrics[indicator] : null;
    if (indicator != null && !average && !amountRule && !countRule && !distinctRule) {
        throw fail(400, "Indicador de auditoría inválido.");
    }
    for (const [column, value] of Object.entries({
        record_type: query.type || query.recordType,
        status: query.status,
    })) {
        if (value == null || value === "") continue;
        if (typeof value !== "string" || !/^[a-z_]{1,50}$/.test(value)) {
            throw fail(400, "Filtro de movimientos inválido.");
        }
        conditions.push(`r.${column} = ?`);
        values.push(value);
    }
    const scope = conditions.join(" AND ");
    if (average) conditions.push(`(${countConditions[average[1]]})`);
    else if (amountRule) conditions.push(`(${amountRule[0]}) AND (${amountRule[1]}) <> 0`);
    else if (countRule) conditions.push(`(${countRule})`);
    else if (distinctRule) conditions.push(`${distinctRule} IS NOT NULL`);
    const where = conditions.join(" AND ");
    const contribution = average ? moneyMetrics[average[0]][1] : amountRule?.[1];
    const amount = contribution ? `(${contribution}) / 100.0` : countRule ? "1" : "NULL";
    const order = auditOrder(query, {
        type: "r.record_type", id: "r.record_id", clientId: "r.client_id",
        businessDate: "r.business_date", status: "r.status",
    }, "r.business_date DESC, r.record_type, r.record_id", "r.record_type, r.record_id");
    return withAuditSnapshot((db, status) => {
        requireReportGeneration(status, query.generation);
        const total = db.prepare(`
            SELECT COUNT(*) AS total FROM audit_records r WHERE ${where}
        `).get(...values).total;
        const rows = db.prepare(`
            SELECT r.record_type, r.record_id, r.client_id, r.business_date, r.status, r.payload_json, r.visible,
                ${adjustmentDetails(db)} AS adjustments_json, ${amount} AS contribution
            FROM audit_records r
            WHERE ${where}
            ORDER BY ${order}
            LIMIT ? OFFSET ?
        `).all(...values, pageSize, offset).map((row) => ({
            type: row.record_type,
            id: row.record_id,
            clientId: row.client_id,
            businessDate: row.business_date,
            status: row.status,
            ...serializeAdjustment(row),
            contribution: row.contribution,
            data: JSON.parse(row.payload_json),
        }));
        const result = { ...describeSnapshot(status), page, pageSize, total, rows };
        if (indicator != null) {
            const { net, originalTotals, adjustmentTotals } = reconcileMetrics(db.prepare(`
                SELECT ${metricSql} FROM audit_records r WHERE ${scope}
            `).get(...values));
            result.indicator = {
                key: indicator,
                original: originalTotals[indicator],
                adjustment: adjustmentTotals[indicator],
                net: net[indicator],
                ...(average ? { average: {
                    originalNumerator: originalTotals[average[0]], originalDenominator: originalTotals[average[1]],
                    netNumerator: net[average[0]], netDenominator: net[average[1]],
                } } : {}),
            };
        }
        return result;
    });
}

export async function exportAuditTickets(query, output) {
    const selection = ticketFilter(query);
    return createAuditExport(output, "pdf", (file) => {
        return withAuditSnapshotAsync(async (db, status) => {
            requireReportGeneration(status, query.generation);
            const { statement, count } = ticketsIn(db, selection);
            if (selection.ids.length && selection.ids.length !== count) {
                throw fail(404, "Alguno de los comprobantes seleccionados ya no está en la copia.");
            }
            if (!count) throw fail(404, "No hay comprobantes para exportar.");
            function* tickets() {
                for (const row of statement.iterate(...selection.values, -1, 0)) {
                    yield serializeTicket(row);
                }
            }
            await writeAuditTickets(file, tickets(), describeSnapshot(status));
        });
    });
}

export async function exportAuditReport(query, format, output) {
    const filters = makeFilters(query);
    const view = query.reportView ?? "all";
    if (!["all", "client", "consolidated", "date"].includes(view)) {
        throw fail(400, "Vista de auditoría inválida.");
    }
    return createAuditExport(output, format, (file) => {
        return withAuditSnapshotAsync(async (db, status) => {
            requireReportGeneration(status, query.generation);
            const { totals, originalTotals, adjustmentTotals, adjustedRecordCount, clients, dates, values } = reportIn(db, filters, query);
            function* rows(statement) {
                for (const row of statement.iterate(...values, -1, 0)) {
                    yield serializeReportRow(row);
                }
            }
            await writeAuditReport(file, format, {
                ...describeSnapshot(status),
                view,
                filters,
                totals,
                originalTotals,
                adjustmentTotals,
                adjustedRecordCount,
                clients: rows(clients),
                dates: rows(dates),
            });
        });
    });
}

export { exportAuditArchive } from "./auditExport.js";
