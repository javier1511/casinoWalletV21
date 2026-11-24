import { createHash } from "node:crypto";
import { dateRange, positiveId } from "../operations/filters.js";
import { auditError } from "./auditSnapshot.js";

export function auditHash(value) {
    return createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
}

export function exclusionInputs(body) {
    if (!Array.isArray(body.clientIds) || !body.clientIds.length) {
        throw auditError(400, "AUDIT_CLIENTS_REQUIRED", "Selecciona al menos un cliente.");
    }
    const clientIds = [...new Set(body.clientIds.map((value) => positiveId(value, "cliente")))].sort((a, b) => a - b);
    const search = dateRange({ startDate: body.searchStartDate, endDate: body.searchEndDate });
    const range = dateRange(body);
    const scope = { clientIds, searchStartDate: search.start, searchEndDate: search.end, startDate: range.start, endDate: range.end };
    if (body.recordKeys !== undefined) {
        if (!Array.isArray(body.recordKeys) || !body.recordKeys.length || body.recordKeys.length > 500 ||
            body.recordKeys.some((key) => typeof key !== "string" || !/^[a-z_]{1,50}:[^\s\x00-\x1f]{1,128}$/.test(key))) {
            throw auditError(400, "AUDIT_RECORD_SELECTION_INVALID", "Selecciona de 1 a 500 registros válidos.");
        }
        scope.recordKeys = [...new Set(body.recordKeys)].sort();
    }
    return scope;
}

export function confirmedInput(body, preview) {
    if (body.generation !== preview.generation || body.fingerprint !== preview.fingerprint) {
        throw auditError(409, "AUDIT_PREVIEW_CHANGED", "La previsualización cambió. Revísala antes de confirmar.");
    }
    if (!preview.canApply) {
        throw auditError(409, "AUDIT_PREVIEW_INELIGIBLE", "La previsualización no contiene operaciones que se puedan aplicar.");
    }
}

export function requireReason(value) {
    const reason = typeof value === "string" ? value.trim() : "";
    if (!reason || reason.length > 1000) {
        throw auditError(400, "AUDIT_REASON_REQUIRED", "Escribe un motivo de hasta 1000 caracteres.");
    }
    return reason;
}

export function requestKey(body) {
    const key = body.idempotencyKey ?? body.fingerprint;
    if (typeof key !== "string" || !/^[0-9A-Za-z_-]{8,128}$/.test(key)) {
        throw auditError(400, "AUDIT_REQUEST_KEY_REQUIRED", "Identificador de operación inválido. Previsualiza otra vez.");
    }
    return key;
}

export const recordKey = ({ record_type, record_id }) => `${record_type}:${record_id}`;

export function groupAuditRecords(records) {
    const grouped = new Map();
    for (const record of records) {
        const key = `${record.client_id}:${record.dependency_key}`;
        if (!grouped.has(key)) {
            grouped.set(key, []);
        }
        grouped.get(key).push(record);
    }
    return [...grouped.values()];
}

function isUnsettled(record) {
    switch (record.record_type) {
        case "machine_sessions":
            return record.status === "active" || ["pending", "incident", "needs_review"].includes(JSON.parse(record.payload_json).reconciliation_status);
        case "financial_recoveries":
            return record.status !== "completed";
        case "session_resolutions":
            return !["settled", "settled_retained"].includes(record.status);
        case "machine_fund_loads":
        case "wallet_transactions":
            return ["pending", "processing"].includes(record.status);
        case "promotion_replay_session_activity":
            return record.status === "open";
        default:
            return false;
    }
}

export function classifyAuditGroups(groups, start, end) {
    const eligible = [];
    const warnings = new Map();
    for (const group of groups) {
        if (!group.some((record) => record.business_date >= start && record.business_date <= end)) {
            continue;
        }
        const incomplete = group.some((record) => !record.business_date || record.business_date < start || record.business_date > end);
        const pending = group.some(isUnsettled);
        if (incomplete || pending) {
            if (!group.some((row) => row.visible !== 0 && row.business_date >= start && row.business_date <= end)) {
                continue;
            }
            const clientId = group[0].client_id;
            if (!warnings.has(clientId)) {
                warnings.set(clientId, new Set());
            }
            if (incomplete) {
                warnings.get(clientId).add("Hay una operación con dependencias en otra fecha operativa. Se conserva visible.");
            }
            if (pending) {
                warnings.get(clientId).add("Hay una sesión abierta o un movimiento pendiente de conciliación. Se conserva visible.");
            }
            continue;
        }
        eligible.push(...group);
    }
    return { eligible, warnings };
}

export function recordSummary(records) {
    const counts = {};
    const clients = new Set();
    let depositGross = 0;
    let depositCustody = 0;
    let replacementFees = 0;
    let withdrawals = 0;
    for (const record of records) {
        clients.add(record.client_id);
        counts[record.record_type] = (counts[record.record_type] || 0) + 1;
        if (record.record_type === "sales" && record.status === "active") {
            const sale = JSON.parse(record.payload_json);
            const gross = Math.round((sale.efectivo + sale.tarjeta + sale.dolares) * 100);
            depositGross += sale.deposit_gross_cents ?? gross;
            depositCustody += sale.deposit_custody_cents ?? gross;
            replacementFees += Math.round((sale.reposicion_tarjeta ?? 0) * 100);
            withdrawals += Math.round(((sale.pago || 0) + (sale.jackpot || 0)) * 100);
        }
    }
    return {
        records: records.length, clients: clients.size, counts,
        sales: counts.sales || 0, sessions: counts.machine_sessions || 0,
        tickets: counts.digital_receipts || 0,
        depositGross: depositGross / 100, depositCustody: depositCustody / 100,
        replacementFees: replacementFees / 100,
        withdrawals: withdrawals / 100,
    };
}

export function publicRecord(row) {
    return {
        recordType: row.record_type, recordId: row.record_id, clientId: row.client_id,
        name: row.client_name, businessDate: row.business_date, status: row.record_status ?? row.status,
        dependency: row.dependency_key,
        payload: JSON.parse(row.snapshot_json ?? row.payload_json),
        ...(row.batch_id ? {
            lotId: row.batch_id, restoredAt: row.restored_at, archivedAt: row.archived_at,
            snapshotHash: row.snapshot_hash,
        } : {}),
        ...(row.actor_id ? { actorId: row.actor_id, actorName: row.actor_name } : {}),
    };
}

export function buildExclusionPreview(database, status, scope) {
    const selection = JSON.stringify(scope.clientIds);
    const selectedRecords = scope.recordKeys ? JSON.stringify(scope.recordKeys) : null;
    const clients = database.prepare(`
        SELECT c.id, c.name FROM audit_clients c
        WHERE c.id IN (SELECT value FROM json_each(@selection))
            AND EXISTS (SELECT 1 FROM audit_records r WHERE r.client_id = c.id
                AND r.visible = 1 AND r.business_date BETWEEN @start AND @end)
        ORDER BY c.id
    `).all({ selection, start: scope.searchStartDate, end: scope.searchEndDate });
    if (clients.length !== scope.clientIds.length) {
        throw auditError(409, "AUDIT_CLIENT_SELECTION_CHANGED", "Algún cliente ya no tiene actividad visible en el periodo de búsqueda.");
    }
    // Recupera el grupo completo para detectar dependencias fuera del rango,
    // sin exponer sus datos ni los datos ya excluidos a quien prepara el lote.
    const rows = database.prepare(`
        SELECT r.*, c.name AS client_name
        FROM audit_records r JOIN audit_clients c ON c.id = r.client_id
        WHERE r.client_id IN (SELECT value FROM json_each(@selection)) AND EXISTS (
            SELECT 1 FROM audit_records in_scope WHERE in_scope.client_id = r.client_id
                AND in_scope.dependency_key = r.dependency_key
                AND in_scope.business_date BETWEEN @start AND @end
                AND (@selectedRecords IS NULL OR in_scope.record_type || ':' || in_scope.record_id
                    IN (SELECT value FROM json_each(@selectedRecords)))
        )
        ORDER BY r.client_id, r.record_type, r.record_id
        LIMIT 50001
    `).all({ selection, selectedRecords, start: scope.startDate, end: scope.endDate });
    if (rows.length > 50000) {
        throw auditError(422, "AUDIT_PREVIEW_TOO_LARGE", "Reduce el periodo o la cantidad de clientes de la exclusión.");
    }
    const { eligible, warnings } = classifyAuditGroups(groupAuditRecords(rows), scope.startDate, scope.endDate);
    const publicRows = eligible.filter((record) => record.visible === 1);
    if (scope.recordKeys && !scope.recordKeys.every((key) => publicRows.some((record) => recordKey(record) === key))) {
        throw auditError(409, "AUDIT_RECORD_SELECTION_CHANGED", "Algún registro seleccionado ya tiene ajuste, cambió de alcance o sigue pendiente de conciliación.");
    }
    const rowsByClient = new Map();
    for (const record of publicRows) {
        if (!rowsByClient.has(record.client_id)) {
            rowsByClient.set(record.client_id, []);
        }
        rowsByClient.get(record.client_id).push(record);
    }
    const fingerprint = auditHash([status.generation, scope, eligible.map((r) => [recordKey(r), r.payload_json, r.visible])]);
    const summary = recordSummary(publicRows);
    return {
        rows: eligible,
        preview: {
            generation: status.generation, fingerprint, scope, summary, impact: summary,
            warnings: [...new Set([...warnings.values()].flatMap((set) => [...set]))],
            canApply: publicRows.length > 0,
            clients: clients.map(({ id, name }) => {
                const records = rowsByClient.get(id) ?? [];
                const impact = recordSummary(records);
                return {
                    clientId: id, name, recordCount: records.length, counts: impact.counts, impact,
                    records: records.slice(0, 100).map(publicRecord),
                    shownRecords: Math.min(records.length, 100),
                    warnings: [...(warnings.get(id) || [])],
                };
            }),
        },
    };
}
