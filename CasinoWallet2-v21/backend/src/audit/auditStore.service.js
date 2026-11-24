import { randomUUID } from "node:crypto";
import fs from "node:fs";
import production from "../database/db.js";
import { dateRange, positiveId } from "../operations/filters.js";
import {
    auditSourceId, discardAuditStage, findAuditPublication, hasAuditArchive,
    initializeAuditArchive, queueAuditPublication, resumeAuditPublication, stageProjection,
} from "./auditDatabase.js";
import { auditError, getAuditStatus, withAuditSnapshot } from "./auditSnapshot.js";
import { auditOrder } from "./auditSort.js";
import {
    auditHash, buildExclusionPreview, classifyAuditGroups, confirmedInput, exclusionInputs,
    groupAuditRecords, publicRecord, recordKey, recordSummary, requestKey, requireReason,
} from "./auditExclusion.js";
import { extractAuditProjection } from "./auditProjection.js";
import { extractReportProjection, reportProjectionIsCurrent } from "./auditReportProjection.js";

export { getAuditStatus, withAuditSnapshot, withAuditSnapshotAsync } from "./auditSnapshot.js";

const scopeColumns = `b.id, b.actor_id AS actorId, b.actor_name AS actorName,
    b.search_start_date AS searchStartDate, b.search_end_date AS searchEndDate,
    b.start_date AS startDate, b.end_date AS endDate, b.reason, b.created_at AS createdAt,
    b.client_ids_json, b.source_instance_id,
    (SELECT COUNT(*) FROM audit_exclusion_items i WHERE i.batch_id = b.id) AS recordCount,
    (SELECT COUNT(*) FROM audit_exclusion_items i WHERE i.batch_id = b.id AND i.restored_at IS NOT NULL) AS restoredCount,
    CASE WHEN b.closed_at IS NOT NULL THEN 'restored'
        WHEN EXISTS (SELECT 1 FROM audit_exclusion_items i WHERE i.batch_id = b.id AND i.restored_at IS NOT NULL) THEN 'partially_restored'
        ELSE 'active' END AS status`;
const archiveCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Mexico_City" });
const archiveSchema = fs.readFileSync(new URL("./auditArchive.sql", import.meta.url), "utf8");

function reportPage(query, max = 500) {
    const limit = query.limit == null ? 40 : positiveId(query.limit, "límite");
    const offset = Number(query.offset ?? 0);
    if (limit > max || !Number.isSafeInteger(offset) || offset < 0) {
        throw auditError(400, "AUDIT_PAGINATION_INVALID", "La paginación de auditoría no es válida.");
    }
    return { limit, offset };
}

function nullSummary() {
    return recordSummary([]);
}

function parseLot(row) {
    const { client_ids_json, source_instance_id, ...fields } = row;
    return {
        ...fields, clientIds: JSON.parse(client_ids_json),
        activeCount: row.recordCount - row.restoredCount,
    };
}

function selectLot(id) {
    const row = hasAuditArchive() && production.prepare(`
        SELECT ${scopeColumns} FROM audit_exclusion_batches b WHERE b.id = ?
    `).get(String(id));
    if (!row) {
        throw auditError(404, "AUDIT_LOT_NOT_FOUND", "No se encontró el lote de exclusión.");
    }
    return row;
}

function validActor(actor) {
    const actorId = positiveId(actor?.id, "usuario");
    const actorName = typeof actor?.username === "string" && actor.username ? actor.username : String(actorId);
    return { actorId, actorName };
}

function archiveRecords(batchId, rows, timestamp, generation, clientNames = null) {
    const insert = production.prepare(`
        INSERT INTO audit_exclusion_items (batch_id, record_type, record_id, client_id, client_name,
            business_date, record_status, dependency_key, snapshot_json, snapshot_hash, archived_at, archived_date, source_generation)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (batch_id, record_type, record_id) DO NOTHING
    `);
    const archiveDate = archiveCalendar.format(new Date(timestamp));
    let added = 0;
    for (const row of rows) {
        added += insert.run(batchId, row.record_type, row.record_id, row.client_id,
            row.client_name ?? clientNames?.get(row.client_id) ?? String(row.client_id),
            row.business_date, row.status, row.dependency_key, row.payload_json,
            auditHash(row.payload_json), timestamp, archiveDate, generation).changes;
    }
    return added;
}

function appendEvent(batchId, operation, actor, reason, details, timestamp) {
    production.prepare(`
        INSERT INTO audit_exclusion_events (batch_id, operation, actor_id, actor_name, reason, details_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(batchId, operation, actor.actorId, actor.actorName, reason, JSON.stringify(details), timestamp);
}

function checkOrigin(status, sourceId) {
    if (status.generation && status.sourceInstanceId !== sourceId) {
        throw auditError(409, "AUDIT_SOURCE_CHANGED", "La copia publicada pertenece a otra base de producción.");
    }
}

function allowSystemSyncJobs() {
    const actorIsRequired = () => production.pragma("table_info(audit_publication_queue)")
        .some((column) => column.name === "actor_id" && column.notnull);
    if (!actorIsRequired()) return;
    production.transaction(() => {
        if (!actorIsRequired()) return;
        production.exec(`
            ALTER TABLE audit_publication_queue RENAME TO audit_legacy_publication_queue;
            DROP INDEX audit_only_one_pending_publication;
        `);
        production.exec(archiveSchema);
        production.exec(`
            INSERT INTO audit_publication_queue
                (id, operation, actor_id, request_key, request_hash, batch_id, base_generation,
                 source_instance_id, created_at, published_at)
            SELECT id, operation, actor_id, request_key, request_hash, batch_id, base_generation,
                source_instance_id, created_at, published_at
            FROM audit_legacy_publication_queue;
            DROP TABLE audit_legacy_publication_queue;
        `);
    }).immediate();
}

function projectionIsCurrent(projection, generation) {
    const clients = new Map(projection.clients.map((client) => [client.id, client.name]));
    const records = new Map(projection.records.map((record) => [recordKey(record), record]));
    return withAuditSnapshot((database, status) => {
        if (status.generation !== generation ||
            !reportProjectionIsCurrent(database, projection.report) ||
            database.prepare("SELECT COUNT(*) FROM audit_clients").pluck().get() !== clients.size ||
            database.prepare("SELECT COUNT(*) FROM audit_records").pluck().get() !== records.size) return false;

        for (const client of database.prepare("SELECT id, name FROM audit_clients").iterate()) {
            if (clients.get(client.id) !== client.name) return false;
        }
        for (const row of database.prepare(`
            SELECT record_type, record_id, client_id, business_date, status, dependency_key, payload_json
            FROM audit_records
        `).iterate()) {
            const source = records.get(recordKey(row));
            if (!source || source.client_id !== row.client_id || source.business_date !== row.business_date ||
                source.status !== row.status || source.dependency_key !== row.dependency_key ||
                source.payload_json !== row.payload_json) return false;
        }
        return true;
    });
}

export async function synchronizeAudit(actor, { automatic = false } = {}) {
    const actorId = automatic ? null : validActor(actor).actorId;
    initializeAuditArchive();
    resumeAuditPublication();
    const base = getAuditStatus();
    // La extracción completa depende de una sola lectura SQLite de A.
    const source = production.transaction(() => ({
        id: auditSourceId(), at: new Date().toISOString(), projection: {
            ...extractAuditProjection(production), report: extractReportProjection(production),
        },
    }))();
    checkOrigin(base, source.id);
    if (automatic && base.generation && projectionIsCurrent(source.projection, base.generation)) return base;
    if (automatic) allowSystemSyncJobs();
    const generation = randomUUID();
    const groups = new Map();
    for (const group of groupAuditRecords(source.projection.records)) {
        const clientId = group[0].client_id;
        if (!groups.has(clientId)) {
            groups.set(clientId, []);
        }
        groups.get(clientId).push(group);
    }
    const archiveForPublication = production.transaction(() => {
        if (getAuditStatus().generation !== base.generation) {
            throw auditError(409, "AUDIT_SYNC_CONFLICT", "La copia cambió. Vuelve a sincronizar.");
        }
        queueAuditPublication({
            id: generation, operation: "sync", actorId,
            key: generation, hash: auditHash([source.id, source.at]), generation: base.generation, sourceId: source.id,
        });
        const active = production.prepare(`
            SELECT id, client_ids_json, start_date, end_date FROM audit_exclusion_batches
            WHERE source_instance_id = ? AND closed_at IS NULL
        `).all(source.id);
        for (const lot of active) {
            const restoredGroups = new Set(production.prepare(`
                SELECT client_id || ':' || dependency_key AS group_key FROM audit_exclusion_items
                WHERE batch_id = ? AND restored_at IS NOT NULL
            `).pluck().all(lot.id));
            const related = JSON.parse(lot.client_ids_json).flatMap((id) => groups.get(id) || []);
            const { eligible } = classifyAuditGroups(related, lot.start_date, lot.end_date);
            const candidates = eligible.filter((row) => !restoredGroups.has(`${row.client_id}:${row.dependency_key}`));
            const eligibleByKey = new Map(candidates.map((row) => [recordKey(row), row]));
            const sourceByKey = new Set(related.flat().map(recordKey));
            const archived = production.prepare(`
                SELECT record_type, record_id, business_date, client_id, dependency_key
                FROM audit_exclusion_items WHERE batch_id = ? AND restored_at IS NULL
            `).all(lot.id);
            for (const item of archived) {
                const key = recordKey(item);
                const candidate = eligibleByKey.get(key);
                if (sourceByKey.has(key) && (!candidate || candidate.business_date !== item.business_date ||
                    candidate.client_id !== item.client_id || candidate.dependency_key !== item.dependency_key)) {
                    throw auditError(409, "AUDIT_EXCLUDED_DEPENDENCY_CHANGED",
                        "Cambió una dependencia de un lote excluido. Se conserva la copia anterior hasta revisar el lote.");
                }
            }
        }
    });
    stageProjection(generation, source.projection, source.at, base.generation);
    try {
        archiveForPublication.immediate();
    } catch (error) {
        try {
            discardAuditStage(generation);
        } catch {
            // Una publicación posterior limpia las candidatas que ya perdieron su base.
        }
        throw error;
    }
    resumeAuditPublication();
    return getAuditStatus();
}

export function searchAuditClients(query = {}) {
    const range = dateRange(query);
    const page = reportPage(query, 500);
    const order = auditOrder(query, {
        clientId: "clientId", name: "c.name COLLATE NOCASE", sales: "sales", sessions: "sessions",
        tickets: "tickets", operations: "operations", firstDate: "firstDate", lastDate: "lastDate",
    }, "c.name, c.id", "c.id");
    return withAuditSnapshot((database, status) => {
        const scope = `FROM audit_records r JOIN audit_clients c ON c.id = r.client_id
            WHERE r.visible = 1 AND r.business_date BETWEEN @start AND @end
                AND (@name = '' OR instr(lower(c.name), lower(@name)) > 0)`;
        const args = { start: range.start, end: range.end, name: String(query.name ?? "").trim(), ...page };
        const rows = database.prepare(`
            SELECT c.id AS clientId, c.name, COUNT(*) AS recordCount,
                SUM(r.record_type = 'sales') AS sales, SUM(r.record_type = 'machine_sessions') AS sessions,
                SUM(r.record_type = 'digital_receipts') AS tickets,
                SUM(r.record_type IN ('sales', 'machine_sessions', 'promotion_activity', 'wallet_transactions')) AS operations,
                MIN(r.business_date) AS firstDate, MAX(r.business_date) AS lastDate
            ${scope} GROUP BY c.id ORDER BY ${order} LIMIT @limit OFFSET @offset
        `).all(args);
        const total = database.prepare(`SELECT COUNT(DISTINCT c.id) ${scope}`).pluck().get(args);
        return { status, range, rows, total, ...page };
    });
}

export function previewAuditExclusion(body) {
    const scope = exclusionInputs(body);
    return withAuditSnapshot((database, status) => buildExclusionPreview(database, status, scope).preview);
}

export function listAuditExclusionPreviewDetails(body) {
    const scope = exclusionInputs(body);
    const clientId = positiveId(body.clientId, "cliente");
    const page = reportPage(body);
    if (!scope.clientIds.includes(clientId)) {
        throw auditError(400, "AUDIT_CLIENT_SELECTION_REQUIRED", "El cliente debe formar parte de la previsualización.");
    }
    return withAuditSnapshot((database, status) => {
        const { rows, preview } = buildExclusionPreview(database, status, scope);
        confirmedInput(body, preview);
        const visible = rows.filter((row) => row.client_id === clientId && row.visible === 1);
        return {
            generation: preview.generation, fingerprint: preview.fingerprint, clientId,
            rows: visible.slice(page.offset, page.offset + page.limit).map(publicRecord),
            total: visible.length, ...page,
        };
    });
}

function applyMutation(operation, body, actor, input, writer, authorize) {
    const identity = validActor(actor);
    const reason = requireReason(body.reason);
    const key = requestKey(body);
    const hash = auditHash([input, body.generation, body.fingerprint, reason]);
    initializeAuditArchive();
    if (resumeAuditPublication({ allowSync: false }) === false) {
        throw auditError(409, "AUDIT_SYNC_PUBLICATION_PENDING", "Termina la sincronización antes de aplicar otro cambio de auditoría.");
    }
    const mutation = production.transaction(() => {
        if (authorize && !authorize(identity.actorId)) {
            throw auditError(403, "AUDIT_EXCLUSION_PERMISSION_REQUIRED", "Esta cuenta requiere permiso para confirmar exclusiones.");
        }
        const known = findAuditPublication(operation, identity.actorId, key);
        if (known) {
            if (known.request_hash !== hash) {
                throw auditError(409, "AUDIT_IDEMPOTENCY_CONFLICT", "Ese identificador ya se usó para otra solicitud.");
            }
            return { id: known.batch_id, replayed: true };
        }
        return withAuditSnapshot((database, status) => {
            const sourceId = auditSourceId();
            checkOrigin(status, sourceId);
            const id = writer(database, status, identity, reason, sourceId);
            queueAuditPublication({ operation, actorId: identity.actorId, key, hash, batchId: id,
                generation: status.generation, sourceId });
            return { id, replayed: false };
        });
    }).immediate();
    resumeAuditPublication({ allowSync: false });
    return { lot: parseLot(selectLot(mutation.id)), status: getAuditStatus(), replayed: mutation.replayed };
}

export async function applyAuditExclusion(body, actor, authorize) {
    const scope = exclusionInputs(body);
    return applyMutation("exclude", body, actor, scope, (database, status, identity, reason, sourceId) => {
        const { rows, preview } = buildExclusionPreview(database, status, scope);
        confirmedInput(body, preview);
        const id = randomUUID();
        const now = new Date().toISOString();
        production.prepare(`
            INSERT INTO audit_exclusion_batches (id, source_instance_id, actor_id, actor_name,
                client_ids_json, search_start_date, search_end_date, start_date, end_date, reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, sourceId, identity.actorId, identity.actorName, JSON.stringify(scope.clientIds),
            scope.searchStartDate, scope.searchEndDate, scope.startDate, scope.endDate, reason, now);
        const added = archiveRecords(id, rows, now, status.generation);
        appendEvent(id, "excluded", identity, reason, { records: added, impact: preview.impact }, now);
        return id;
    }, authorize);
}

export function listAuditExclusions(query = {}) {
    const page = reportPage(query);
    const order = auditOrder(query, {
        id: "id", startDate: "startDate", endDate: "endDate", createdAt: "createdAt",
        actorName: "actorName COLLATE NOCASE", status: "status", recordCount: "recordCount",
        activeCount: "recordCount - restoredCount", reason: "reason COLLATE NOCASE",
    }, "createdAt DESC, id", "id");
    const range = dateRange(query, false);
    const args = { ...page, start: range?.start ?? null, end: range?.end ?? null,
        clientId: query.clientId ? positiveId(query.clientId, "cliente") : null,
        actorId: query.actorId ? positiveId(query.actorId, "usuario") : null,
        status: query.status === "all" ? null : query.status || null };
    if (!hasAuditArchive()) {
        return { rows: [], total: 0, ...page };
    }
    const filters = `FROM (SELECT ${scopeColumns} FROM audit_exclusion_batches b
        WHERE (@start IS NULL OR b.end_date >= @start AND b.start_date <= @end)
            AND (@actorId IS NULL OR b.actor_id = @actorId)
            AND (@clientId IS NULL OR @clientId IN (SELECT value FROM json_each(b.client_ids_json)))
    ) WHERE @status IS NULL OR status = @status`;
    const total = production.prepare(`SELECT COUNT(*) ${filters}`).pluck().get(args);
    const rows = production.prepare(`SELECT * ${filters} ORDER BY ${order} LIMIT @limit OFFSET @offset`).all(args).map(parseLot);
    return { rows, total, ...page };
}

export function getAuditExclusion(id, query = {}) {
    const lot = parseLot(selectLot(id));
    const page = reportPage(query);
    const rows = production.prepare(`
        SELECT * FROM audit_exclusion_items WHERE batch_id = ?
        ORDER BY business_date, client_id, record_type, record_id LIMIT ? OFFSET ?
    `).all(lot.id, page.limit, page.offset).map(publicRecord);
    const events = production.prepare(`
        SELECT id, operation, actor_id AS actorId, actor_name AS actorName, reason,
            created_at AS createdAt, details_json FROM audit_exclusion_events
        WHERE batch_id = ? ORDER BY id DESC LIMIT 250
    `).all(lot.id).map(({ details_json, ...event }) => ({ ...event, details: JSON.parse(details_json) }));
    return { lot, rows, events, total: lot.recordCount, ...page };
}

function recoveryItems(body) {
    if (body.items == null) {
        return null;
    }
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50000) {
        throw auditError(400, "AUDIT_RECOVERY_ITEMS_INVALID", "Selecciona los movimientos que deseas recuperar.");
    }
    const keys = body.items.map(({ recordType, recordId } = {}) => {
        if (!/^[a-z_]{1,48}$/.test(recordType || "") || !/^[0-9A-Za-z_:-]{1,128}$/.test(String(recordId ?? ""))) {
            throw auditError(400, "AUDIT_RECOVERY_ITEMS_INVALID", "Hay un identificador de movimiento no válido.");
        }
        return `${recordType}:${recordId}`;
    });
    return [...new Set(keys)].sort();
}

function buildRecoveryPreview(database, status, id, keys, page = { limit: 100, offset: 0 }) {
    const lotRow = selectLot(id);
    const lot = parseLot(lotRow);
    checkOrigin(status, lotRow.source_instance_id);
    const active = production.prepare(`
        SELECT * FROM audit_exclusion_items WHERE batch_id = ? AND restored_at IS NULL
        ORDER BY business_date, client_id, record_type, record_id
    `).all(lot.id);
    const wanted = keys ? new Set(keys) : null;
    const requested = wanted ? active.filter((row) => wanted.has(recordKey(row))) : active;
    if (wanted && requested.length !== wanted.size) {
        throw auditError(409, "AUDIT_RECOVERY_SELECTION_CHANGED", "Algún movimiento ya no está excluido en este lote.");
    }
    const dependency = (row) => `${row.client_id}:${row.dependency_key}`;
    const groups = new Set(requested.map(dependency));
    const rows = active.filter((row) => groups.has(dependency(row)));
    const lookup = database.prepare(`
        SELECT 1 FROM audit_records WHERE record_type = @record_type AND record_id = @record_id
            AND client_id = @client_id AND business_date = @business_date AND dependency_key = @dependency_key
    `);
    const other = production.prepare(`
        SELECT 1 FROM audit_exclusion_items i JOIN audit_exclusion_batches b ON b.id = i.batch_id
        WHERE i.batch_id <> @batch_id AND b.closed_at IS NULL AND i.restored_at IS NULL
            AND b.source_instance_id = @sourceId AND i.record_type = @record_type AND i.record_id = @record_id
            AND i.client_id = @client_id AND i.business_date = @business_date AND i.dependency_key = @dependency_key
        LIMIT 1
    `);
    const missing = rows.filter((row) => !lookup.get(row));
    const stillExcluded = rows.filter((row) => other.get({ ...row, sourceId: status.sourceInstanceId }));
    const warnings = [];
    if (rows.length > requested.length) warnings.push("La recuperación incluye los movimientos relacionados del mismo lote.");
    if (stillExcluded.length) warnings.push("Los movimientos que pertenecen a otro lote vigente seguirán excluidos.");
    if (missing.length) warnings.push("Hay movimientos que la copia actual no puede recuperar sin revisar su origen.");
    return {
        rows,
        preview: {
            lot, generation: status.generation, warnings, canApply: rows.length > 0 && !missing.length,
            fingerprint: auditHash([status.generation, lot.id, keys,
                rows.map((r) => [recordKey(r), r.snapshot_hash]), stillExcluded.map(recordKey)]),
            summary: { records: rows.length, requested: requested.length, expanded: rows.length - requested.length,
                stillExcluded: stillExcluded.length },
            records: rows.slice(page.offset, page.offset + page.limit).map(publicRecord),
            total: rows.length, ...page, shownRecords: Math.max(0, Math.min(rows.length - page.offset, page.limit)),
        },
    };
}

export function previewAuditRecovery(id, body = {}) {
    const keys = recoveryItems(body);
    const page = reportPage(body);
    return withAuditSnapshot((database, status) => buildRecoveryPreview(database, status, id, keys, page).preview);
}

export async function applyAuditRecovery(id, body, actor) {
    const keys = recoveryItems(body);
    return applyMutation("restore", body, actor, [String(id), keys], (database, status, identity, reason) => {
        const { rows, preview } = buildRecoveryPreview(database, status, id, keys);
        confirmedInput(body, preview);
        const now = new Date().toISOString();
        const update = production.prepare(`
            UPDATE audit_exclusion_items SET restored_at = @now
            WHERE batch_id = @batch_id AND record_type = @record_type AND record_id = @record_id
                AND restored_at IS NULL
        `);
        for (const row of rows) {
            update.run({ ...row, now });
        }
        production.prepare(`
            UPDATE audit_exclusion_batches SET closed_at = ? WHERE id = ? AND NOT EXISTS (
                SELECT 1 FROM audit_exclusion_items WHERE batch_id = ? AND restored_at IS NULL
            )
        `).run(now, preview.lot.id, preview.lot.id);
        appendEvent(preview.lot.id, "restored", identity, reason, {
            ...preview.summary, items: rows.map((row) => ({ recordType: row.record_type, recordId: row.record_id })),
        }, now);
        return preview.lot.id;
    });
}

export function listExcludedAuditRecords(query = {}) {
    const page = reportPage(query, 1000);
    const range = dateRange(query, false);
    const excluded = dateRange({ startDate: query.excludedStartDate ?? query.exclusionStartDate,
        endDate: query.excludedEndDate ?? query.exclusionEndDate }, false);
    const groups = {
        client: { key: "client_id", fields: "client_id AS clientId, MAX(client_name) AS name", order: "name COLLATE NOCASE, clientId" },
        date: { key: "business_date", fields: "business_date AS businessDate", order: "businessDate" },
    };
    const breakdown = query.breakdown;
    if (breakdown && !Object.hasOwn(groups, breakdown)) {
        throw auditError(400, "AUDIT_BREAKDOWN_INVALID", "Selecciona el desglose por cliente o fecha.");
    }
    if (!hasAuditArchive()) {
        return { rows: [], total: 0, ...page, summary: nullSummary(), revision: 0 };
    }
    const args = { ...page, start: range?.start ?? null, end: range?.end ?? null,
        excludedStart: excluded?.start ?? null, excludedEnd: excluded?.end ?? null,
        clientId: query.clientId ? positiveId(query.clientId, "cliente") : null,
        actorId: query.actorId ? positiveId(query.actorId, "usuario") : null,
        status: query.status || "active", lotId: query.lotId || null, recordType: query.recordType || null };
    const eligible = `WITH ranked AS (
        SELECT i.*, b.actor_id, b.actor_name, ROW_NUMBER() OVER (PARTITION BY b.source_instance_id,
            i.record_type, i.record_id, i.client_id, i.business_date ORDER BY i.restored_at IS NOT NULL, i.archived_at, b.id) AS position
        FROM audit_exclusion_items i JOIN audit_exclusion_batches b ON b.id = i.batch_id
        WHERE (@start IS NULL OR i.business_date BETWEEN @start AND @end)
            AND (@excludedStart IS NULL OR i.archived_date BETWEEN @excludedStart AND @excludedEnd)
            AND (@clientId IS NULL OR i.client_id = @clientId)
            AND (@actorId IS NULL OR b.actor_id = @actorId)
            AND (@lotId IS NULL OR b.id = @lotId)
            AND (@recordType IS NULL OR i.record_type = @recordType)
            AND (@status = 'all' OR @status = 'active' AND i.restored_at IS NULL
                OR @status = 'restored' AND i.restored_at IS NOT NULL)
    )`;
    const summaryFields = `COUNT(*) AS records, COUNT(DISTINCT client_id) AS clients,
                COALESCE(SUM(record_type = 'sales'), 0) AS sales,
                COALESCE(SUM(record_type = 'digital_receipts'), 0) AS tickets,
                COALESCE(SUM(record_type = 'machine_sessions'), 0) AS sessions,
                COALESCE(SUM(CASE WHEN record_type = 'sales' AND record_status = 'active' THEN COALESCE(
                    json_extract(snapshot_json, '$.deposit_gross_cents'),
                    ROUND(100 * (json_extract(snapshot_json, '$.efectivo') + json_extract(snapshot_json, '$.tarjeta') + json_extract(snapshot_json, '$.dolares')))
                ) END), 0) / 100.0 AS depositGross,
                COALESCE(SUM(CASE WHEN record_type = 'sales' AND record_status = 'active' THEN COALESCE(
                    json_extract(snapshot_json, '$.deposit_custody_cents'),
                    ROUND(100 * (json_extract(snapshot_json, '$.efectivo') + json_extract(snapshot_json, '$.tarjeta') + json_extract(snapshot_json, '$.dolares')))
                ) END), 0) / 100.0 AS depositCustody,
                COALESCE(SUM(CASE WHEN record_type = 'sales' AND record_status = 'active' THEN
                    ROUND(100 * COALESCE(json_extract(snapshot_json, '$.reposicion_tarjeta'), 0))
                END), 0) / 100.0 AS replacementFees,
                COALESCE(SUM(CASE WHEN record_type = 'sales' AND record_status = 'active' THEN
                    ROUND(100 * (COALESCE(json_extract(snapshot_json, '$.pago'), 0) +
                        COALESCE(json_extract(snapshot_json, '$.jackpot'), 0))) END), 0) / 100.0 AS withdrawals`;
    return production.transaction(() => {
        const revision = production.prepare(`SELECT COALESCE(MAX(id), 0) FROM audit_exclusion_events`).pluck().get();
        if (breakdown) {
            const { key, fields, order } = groups[breakdown];
            const total = production.prepare(`${eligible}
                SELECT COUNT(DISTINCT ${key}) FROM ranked WHERE position = 1
            `).pluck().get(args);
            const rows = production.prepare(`${eligible}
                SELECT ${fields}, ${summaryFields}
                FROM ranked WHERE position = 1
                GROUP BY ${key}
                ORDER BY ${order} LIMIT @limit OFFSET @offset
            `).all(args);
            return { rows, total, ...page, revision };
        }
        const order = auditOrder(query, {
            lotId: "batch_id", recordType: "record_type", recordId: "record_id",
            clientId: "client_id", name: "client_name COLLATE NOCASE", businessDate: "business_date",
            status: "record_status", archivedAt: "archived_at", restoredAt: "restored_at",
            actorName: "actor_name COLLATE NOCASE",
        }, "business_date, client_id, record_type, record_id", "business_date, client_id, record_type, record_id");
        const rows = production.prepare(`${eligible}
            SELECT * FROM ranked WHERE position = 1
            ORDER BY ${order} LIMIT @limit OFFSET @offset
        `).all(args).map(publicRecord);
        const aggregate = production.prepare(`${eligible}
            SELECT ${summaryFields} FROM ranked WHERE position = 1
        `).get(args);
        const counts = Object.fromEntries(production.prepare(`${eligible}
            SELECT record_type, COUNT(*) FROM ranked WHERE position = 1 GROUP BY record_type
        `).raw().all(args));
        return { rows, total: aggregate.records, ...page, summary: { ...aggregate, counts }, revision };
    })();
}
