import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import Database from "better-sqlite3";
import {
    readSchema,
    readReceiptTemplates20261203Schema,
    readAuditSchema,
    schemaRevision,
} from "../schemaDefinition.js";

/* Migración aditiva explícita (exclusivamente sobre una copia detenida de A/B).
   Agrega la columna opcional email a clients en A; B conserva su publicación
   sin exponer datos de contacto PII. */
export const CLIENT_EMAIL_REVISIONS = Object.freeze({
    from: Object.freeze({
        schemaRevision: "11c16f6a12d49b5dd7e6e6d1c912082c5dce249f5c2103f81910841d59ca4194",
        auditSchemaRevision: "1ae8c19c40fe055ce9acb1c16021357b0ba766dc089d797ee6693a43ae774c8f",
    }),
    to: Object.freeze({
        schemaRevision: "b10b210d38e29ba9b0fbe45bd89af0670bc515d32abcf0660584b94f0ba84ceb",
        auditSchemaRevision: "1ae8c19c40fe055ce9acb1c16021357b0ba766dc089d797ee6693a43ae774c8f",
    }),
});

const identifier = (name) => `"${String(name).replaceAll('"', '""')}"`;
const tableSignature = (db) => {
    const objects = db
        .prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")
        .all()
        .map((row) => ({ ...row, sql: row.sql?.replace(/\r\n/g, "\n") ?? null }));
    const tables = objects
        .filter((row) => row.type === "table")
        .map(({ name }) => ({
            name,
            columns: db.pragma(`table_xinfo(${identifier(name)})`),
            foreignKeys: db.pragma(`foreign_key_list(${identifier(name)})`),
            indexes: db
                .pragma(`index_list(${identifier(name)})`)
                .sort((a, b) => a.name.localeCompare(b.name))
                .map(({ seq, ...index }) => ({
                    ...index,
                    columns: db.pragma(`index_xinfo(${identifier(index.name)})`),
                })),
        }));
    const nonTables = objects.filter((row) => row.type !== "table");
    return { tables, nonTables };
};
const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (code) => {
    throw new Error(`CLIENT_EMAIL_MIGRATION_${code}`);
};
const structureOf = (schema) => {
    const db = new Database(":memory:");
    try {
        db.exec(schema);
        return tableSignature(db);
    } finally {
        db.close();
    }
};
const rowFingerprint = (db, tables, excludeSchemaRevision = false, excludeClientEmail = false) => {
    const hash = createHash("sha256");
    const names = tables.map((item) => item.name);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").get()) names.push("sqlite_sequence");
    for (const name of names.sort()) {
        hash.update(serialize(name));
        const where = excludeSchemaRevision && name === "security_metadata" ? " WHERE key<>'schema_revision'" : "";
        for (const row of db.prepare(`SELECT * FROM ${identifier(name)}${where} ORDER BY rowid`).safeIntegers(true).iterate()) {
            if (excludeClientEmail && name === "clients") {
                const { email: _ignored, ...rest } = row;
                hash.update(serialize(rest));
            } else {
                hash.update(serialize(row));
            }
        }
    }
    return hash.digest("hex");
};
const requireIntegrity = (db) => {
    if (db.pragma("integrity_check", { simple: true }) !== "ok" || db.pragma("foreign_key_check").length) {
        fail("INTEGRITY");
    }
};

export function migrateClientEmailRevision(database, auditDatabase) {
    if (database === auditDatabase || database.readonly || database.inTransaction || auditDatabase.inTransaction) {
        fail("SEPARATE_COPIES_REQUIRED");
    }
    const { from, to } = CLIENT_EMAIL_REVISIONS;
    const oldSchema = readReceiptTemplates20261203Schema();
    const newSchema = readSchema();
    const auditSchema = readAuditSchema();
    if (
        schemaRevision(oldSchema) !== from.schemaRevision ||
        schemaRevision(newSchema) !== to.schemaRevision ||
        schemaRevision(auditSchema) !== from.auditSchemaRevision ||
        from.auditSchemaRevision !== to.auditSchemaRevision
    ) {
        fail("TARGET_REVISION_NOT_SUPPORTED");
    }
    const prior = structureOf(oldSchema);
    const expected = structureOf(newSchema);
    const auditStatic = structureOf(auditSchema);

    return auditDatabase.transaction(() =>
        database.transaction(() => {
            requireIntegrity(database);
            requireIntegrity(auditDatabase);
            const meta = (k) => database.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(k);
            const instance = meta("instance_id");
            if (
                !instance ||
                database.pragma("user_version", { simple: true }) !== 20 ||
                meta("schema_family") !== "CasinoWallet2/v20" ||
                meta("schema_revision") !== from.schemaRevision ||
                meta("audit_schema_revision") !== from.auditSchemaRevision
            ) {
                fail("SOURCE_REVISION_NOT_SUPPORTED");
            }
            if (fingerprint(tableSignature(database)) !== fingerprint(prior)) {
                fail("SOURCE_STRUCTURE_MISMATCH");
            }
            const auditBeforeSig = tableSignature(auditDatabase);
            const staticNames = new Set(auditStatic.tables.map((t) => t.name));
            if (
                fingerprint(auditBeforeSig.tables.filter((t) => staticNames.has(t.name))) !==
                fingerprint(auditStatic.tables)
            ) {
                fail("AUDIT_STRUCTURE_MISMATCH");
            }
            const audit = auditDatabase
                .prepare("SELECT source_instance_id,schema_version FROM audit_metadata WHERE singleton=1")
                .get();
            const profile = auditDatabase
                .prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton=1")
                .pluck()
                .get();
            if (audit?.source_instance_id !== instance || audit.schema_version !== 20 || profile !== 12) {
                fail("AUDIT_PAIR_MISMATCH");
            }
            if (
                database.prepare("SELECT 1 FROM audit_publication_queue WHERE published_at IS NULL LIMIT 1").get() ||
                auditDatabase.prepare("SELECT 1 FROM audit_staged_metadata LIMIT 1").get()
            ) {
                fail("AUDIT_PUBLICATION_PENDING");
            }

            const beforeRows = rowFingerprint(database, prior.tables, true, true);
            const auditBeforeRows = rowFingerprint(auditDatabase, auditBeforeSig.tables);

            database.exec("ALTER TABLE clients ADD COLUMN email TEXT;");

            if (fingerprint(tableSignature(database)) !== fingerprint(expected)) {
                fail("TARGET_STRUCTURE_MISMATCH");
            }
            const updated = database
                .prepare("UPDATE security_metadata SET value=? WHERE key='schema_revision' AND value=?")
                .run(to.schemaRevision, from.schemaRevision);
            if (
                updated.changes !== 1 ||
                meta("instance_id") !== instance ||
                rowFingerprint(database, expected.tables, true, true) !== beforeRows
            ) {
                fail("SOURCE_ROWS_CHANGED");
            }
            if (
                fingerprint(tableSignature(auditDatabase)) !== fingerprint(auditBeforeSig) ||
                rowFingerprint(auditDatabase, auditBeforeSig.tables) !== auditBeforeRows
            ) {
                fail("AUDIT_ROWS_CHANGED");
            }
            requireIntegrity(database);
            requireIntegrity(auditDatabase);
            return {
                instanceId: instance,
                from,
                to,
                addedColumns: ["clients.email"],
                previousRowsPreserved: true,
                auditPreserved: true,
                auditProfileVersion: profile,
            };
        }).immediate(),
    )();
}
