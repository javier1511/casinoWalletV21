import fs from "node:fs";
import Database from "better-sqlite3";
import { databasePath } from "../config/databasePath.js";

const snapshotPath = `${databasePath}.audit.sqlite`;
const snapshotSchema = fs.readFileSync(new URL("./auditSnapshot.sql", import.meta.url), "utf8");

export function auditError(status, code, message) {
    return Object.assign(new Error(message), { status, code });
}

export function openSnapshot(writer = false) {
    if (!writer && !fs.existsSync(snapshotPath)) {
        throw auditError(503, "AUDIT_SNAPSHOT_UNAVAILABLE", "La copia de auditoría requiere una primera sincronización.");
    }
    const database = new Database(snapshotPath, { readonly: !writer, fileMustExist: !writer });
    try {
        database.pragma("busy_timeout = 5000");
        if (writer) {
            database.pragma("journal_mode = WAL");
            database.pragma("foreign_keys = ON");
            const initialized = database.prepare(`
                SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'
                  AND name IN ('audit_staged_records', 'audit_adjustments', 'audit_report_metadata',
                    'audit_staged_report_metadata', 'audit_staged_report_rows')
            `).pluck().get() === 5;
            if (!initialized) {
                database.transaction(() => database.exec(snapshotSchema)).immediate();
            }
        }
        return database;
    } catch (error) {
        database.close();
        throw error;
    }
}

export function snapshotStatus(database) {
    const exists = database.prepare(`
        SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_metadata'
    `).get();
    if (!exists) {
        return null;
    }
    return database.prepare(`
        SELECT generation, source_instance_id AS sourceInstanceId,
            synchronized_at AS synchronizedAt, published_at AS publishedAt,
            schema_version AS schemaVersion,
            (SELECT COUNT(*) FROM audit_records) AS recordCount,
            (SELECT COUNT(*) FROM audit_records WHERE visible = 0) AS adjustedRecordCount
        FROM audit_metadata WHERE singleton = 1
    `).get() ?? null;
}

export function getAuditStatus() {
    const empty = { generation: null, synchronizedAt: null, publishedAt: null, recordCount: 0, adjustedRecordCount: 0 };
    if (!fs.existsSync(snapshotPath)) {
        return empty;
    }
    const database = openSnapshot();
    try {
        return snapshotStatus(database) ?? empty;
    } finally {
        database.close();
    }
}

function requireStatus(database) {
    const status = snapshotStatus(database);
    if (!status) {
        throw auditError(503, "AUDIT_SNAPSHOT_UNAVAILABLE", "La copia de auditoría requiere una primera sincronización.");
    }
    return status;
}

export function withAuditSnapshot(callback) {
    const database = openSnapshot();
    try {
        return database.transaction(() => callback(database, requireStatus(database)))();
    } finally {
        database.close();
    }
}

export async function withAuditSnapshotAsync(callback) {
    const database = openSnapshot();
    try {
        database.exec("BEGIN");
        const result = await callback(database, requireStatus(database));
        database.exec("COMMIT");
        return result;
    } finally {
        database.close();
    }
}
