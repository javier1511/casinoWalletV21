import { randomUUID } from "node:crypto";
import production from "../database/db.js";
import { SCHEMA_VERSION } from "../database/initializeDatabase.js";
import { auditError, openSnapshot, snapshotStatus } from "./auditSnapshot.js";
import { publishReportProjection, stageReportProjection } from "./auditReportProjection.js";

export function hasAuditArchive() {
    return production.prepare(`
        SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN (
            'audit_exclusion_batches','audit_exclusion_items','audit_exclusion_events','audit_publication_queue'
        )
    `).pluck().get() === 4;
}

export function assertAuditArchive() {
    if (!hasAuditArchive()) {
        throw auditError(503, "AUDIT_ARCHIVE_SCHEMA_UNAVAILABLE", "La base A no tiene el esquema de auditoría requerido.");
    }
}

export function auditSourceId() {
    return production.prepare(`SELECT value FROM security_metadata WHERE key = 'instance_id'`).pluck().get();
}

export function stageProjection(id, projection, capturedAt, baseGeneration) {
    const database = openSnapshot(true);
    try {
        database.transaction(() => {
            const active = database.prepare(`SELECT generation FROM audit_metadata WHERE singleton = 1`).pluck().get();
            if ((active ?? null) !== baseGeneration) {
                throw auditError(409, "AUDIT_SYNC_CONFLICT", "La copia cambió. Vuelve a sincronizar.");
            }
            database.prepare(`
                INSERT INTO audit_staged_metadata (generation, base_generation, synchronized_at, schema_version)
                VALUES (?, ?, ?, ?)
            `).run(id, baseGeneration, capturedAt, SCHEMA_VERSION);
            const putClient = database.prepare(`
                INSERT INTO audit_staged_clients (generation, id, name) VALUES (@generation, @id, @name)
            `);
            for (const client of projection.clients) {
                putClient.run({ ...client, generation: id });
            }
            const put = database.prepare(`
                INSERT INTO audit_staged_records
                    (generation, record_type, record_id, client_id, business_date, status, dependency_key, payload_json)
                VALUES (@generation, @record_type, @record_id, @client_id, @business_date, @status, @dependency_key, @payload_json)
            `);
            for (const record of projection.records) {
                put.run({ ...record, generation: id });
            }
            stageReportProjection(database, id, projection.report);
            const result = database.pragma("quick_check", { simple: true });
            if (result !== "ok") {
                throw auditError(503, "AUDIT_SNAPSHOT_INTEGRITY", "La copia no pasó la validación de integridad.");
            }
        }).immediate();
    } finally {
        database.close();
    }
}

export function discardAuditStage(id) {
    const database = openSnapshot(true);
    try {
        database.prepare(`DELETE FROM audit_staged_metadata WHERE generation = ?`).run(id);
    } finally {
        database.close();
    }
}

function replaceSnapshot(database, job) {
    const staged = database.prepare(`
        SELECT * FROM audit_staged_metadata WHERE generation = ? AND base_generation IS ?
    `).get(job.id, job.base_generation);
    if (!staged) {
        throw auditError(503, "AUDIT_STAGED_SNAPSHOT_MISSING", "La generación pendiente no está disponible.");
    }
    database.exec(`
        DELETE FROM audit_records;
        DELETE FROM audit_clients;
    `);
    database.prepare(`
        INSERT INTO audit_clients (id, name) SELECT id, name FROM audit_staged_clients WHERE generation = ?
    `).run(job.id);
    database.prepare(`
        INSERT INTO audit_records
            (record_type, record_id, client_id, business_date, status, dependency_key, payload_json)
        SELECT record_type, record_id, client_id, business_date, status, dependency_key, payload_json
        FROM audit_staged_records WHERE generation = ?
    `).run(job.id);
    publishReportProjection(database, job.id);
    return staged;
}

function publishSnapshot(job, exclusions) {
    const database = openSnapshot(true);
    try {
        return database.transaction(() => {
            const current = snapshotStatus(database);
            if (current?.generation === job.id) {
                return current.publishedAt;
            }
            if ((current?.generation ?? null) !== job.base_generation ||
                (current && current.sourceInstanceId !== job.source_instance_id)) {
                throw auditError(409, "AUDIT_PUBLICATION_CONFLICT", "La copia cambió desde que se preparó esta publicación.");
            }
            const staged = job.operation === "sync" ? replaceSnapshot(database, job) : null;
            if (!current && !staged) {
                throw auditError(503, "AUDIT_SNAPSHOT_UNAVAILABLE", "La copia de auditoría requiere una primera sincronización.");
            }
            database.prepare(`UPDATE audit_records SET visible = 1 WHERE visible = 0`).run();
            database.prepare(`DELETE FROM audit_adjustments`).run();
            const hide = database.prepare(`
                UPDATE audit_records SET visible = 0
                WHERE record_type = @record_type AND record_id = @record_id
                    AND client_id = @client_id AND business_date = @business_date
                    AND dependency_key = @dependency_key
            `);
            const recordAdjustment = database.prepare(`
                INSERT INTO audit_adjustments (batch_id, record_type, record_id, reason, recorded_at)
                VALUES (@batch_id, @record_type, @record_id, @reason, @recorded_at)
            `);
            for (const record of exclusions) {
                if (hide.run(record).changes === 1) recordAdjustment.run(record);
            }
            const publishedAt = new Date().toISOString();
            database.prepare(`
                INSERT INTO audit_metadata (singleton, generation, source_instance_id, synchronized_at, published_at, schema_version)
                VALUES (1, ?, ?, ?, ?, ?)
                ON CONFLICT (singleton) DO UPDATE SET generation = excluded.generation,
                    source_instance_id = excluded.source_instance_id, synchronized_at = excluded.synchronized_at,
                    published_at = excluded.published_at, schema_version = excluded.schema_version
            `).run(job.id, job.source_instance_id, staged?.synchronized_at ?? current.synchronizedAt,
                publishedAt, staged?.schema_version ?? current.schemaVersion);
            // Las candidatas de una versión anterior ya no se pueden confirmar.
            database.prepare(`DELETE FROM audit_staged_metadata WHERE base_generation IS NOT ?`).run(job.id);
            return publishedAt;
        }).immediate();
    } finally {
        database.close();
    }
}

// El archivo de A ya se confirmó. Si A no logra marcar el trabajo después de
// publicar B, repetirlo reconoce la generación publicada y conserva los folios.
export function resumeAuditPublication({ allowSync = true } = {}) {
    const state = production.transaction(() => {
        const job = production.prepare(`SELECT * FROM audit_publication_queue WHERE published_at IS NULL`).get();
        if (!job) {
            return;
        }
        if (!allowSync && job.operation === "sync") {
            return { job };
        }
        const exclusions = production.prepare(`
            SELECT i.record_type, i.record_id, i.client_id, i.business_date, i.dependency_key,
                i.batch_id, b.reason, i.archived_at AS recorded_at
            FROM audit_exclusion_items i JOIN audit_exclusion_batches b ON b.id = i.batch_id
            WHERE i.restored_at IS NULL AND b.closed_at IS NULL AND b.source_instance_id = ?
        `).all(job.source_instance_id);
        return { job, exclusions };
    })();
    if (!state) {
        return;
    }
    const { job, exclusions } = state;
    if (!allowSync && job.operation === "sync") {
        return false;
    }
    let publishedAt;
    try {
        // A tiene un solo trabajo pendiente. B serializa intentos concurrentes
        // con su propia transacción y reconoce una publicación ya confirmada.
        publishedAt = publishSnapshot(job, exclusions);
    } catch (error) {
        const alreadyPublished = production.prepare(`
            SELECT published_at FROM audit_publication_queue WHERE id = ?
        `).pluck().get(job.id);
        if (!alreadyPublished) {
            throw error;
        }
        return;
    }
    production.prepare(`
        UPDATE audit_publication_queue SET published_at = ? WHERE id = ? AND published_at IS NULL
    `).run(publishedAt, job.id);
}

export function findAuditPublication(operation, actorId, key) {
    return production.prepare(`
        SELECT * FROM audit_publication_queue WHERE operation = ? AND actor_id = ? AND request_key = ?
    `).get(operation, actorId, key);
}

export function queueAuditPublication({
    id = randomUUID(), operation, actorId, key, hash, batchId = null, generation, sourceId,
}) {
    if (production.prepare(`SELECT 1 FROM audit_publication_queue WHERE published_at IS NULL`).get()) {
        throw auditError(409, "AUDIT_PUBLICATION_PENDING", "Hay una publicación de auditoría pendiente. Reintenta.");
    }
    production.prepare(`
        INSERT INTO audit_publication_queue
            (id, operation, actor_id, request_key, request_hash, batch_id, base_generation, source_instance_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, operation, actorId, key, hash, batchId, generation, sourceId, new Date().toISOString());
}
