import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import Database from "better-sqlite3";
import { readFiscal20261202Schema, readAuditSchema, schemaObjects } from "../schemaDefinition.js";
import {
    expectedFiscalConfigurationAdditions,
    priorSaleDepositBreakdownSql,
    priorSaleWithdrawalBreakdownSql,
} from "./fiscalConfigurationRevision.js";

/* Migración explícita y excepcional entre las dos revisiones consecutivas.
 * El llamador debe abrir COPIAS independientes de una pareja detenida. Nunca
 * se invoca durante el arranque ni se cambia el selector de bases aquí.
 * B conserva íntegra la publicación anterior: el perfil 11 se publicará a
 * través de la sincronización normal, no mediante este cambio de estructura. */
export const RECOVERY_ROOM_RISK_REVISIONS = Object.freeze({
    from: Object.freeze({
        schemaRevision: "c60ff1692e0194379b374253acbdc291b7c050c7d0c638b23365762fd2a19888",
        auditSchemaRevision: "efaf39d16691044743cecb764dff485ebbc282651d32672904bb0f069e3d9581",
    }),
    to: Object.freeze({
        schemaRevision: "95776e9cd015b0a575f75732ad2bf4a63371dce67608469a657320851e6cc6b1",
        auditSchemaRevision: "2d1a04a2004530acae44d3270dd97592088727d3141923e8680d9929aeee4f1f",
    }),
});

export const expectedRecoveryRoomRiskAdditions = Object.freeze([
    "table:room_alerts", "table:room_alert_events", "table:room_alert_scan_state",
    "index:room_alerts_active_condition", "index:room_alerts_status_date",
    "index:room_alerts_machine_status", "index:room_alerts_kind_status",
    "index:room_alert_security_events_created", "index:room_alert_events_by_alert",
    "trigger:room_alert_events_no_update", "trigger:room_alert_events_no_delete",
]);

// Huella de sqlite_master de B publicado con el perfil 10 (no contiene filas).
const predecessorAuditStructure = "1e17c87472612f9972dab291c11b0388aca1f98536efdbddda57d68293578e79";
const additions = new Set(expectedRecoveryRoomRiskAdditions);
const laterAdditions = new Set(expectedFiscalConfigurationAdditions);
const objectKey = ({ type, name }) => `${type}:${name}`;
const objects = db => db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`).all().map(row => ({
    ...row, sql: row.sql?.replace(/\r\n/g, "\n") ?? null,
}));
const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const objectDefinitions = db => objects(db).map(objectKey);
const identifier = name => `"${name.replaceAll('"', '""')}"`;
const failure = code => { throw new Error(`RECOVERY_ROOM_RISK_${code}`); };
const integrity = db => {
    if (db.pragma("integrity_check", { simple: true }) !== "ok" || db.pragma("foreign_key_check").length) {
        failure("INTEGRITY");
    }
};

// Se recalculan todas las filas anteriores, incluidas secuencias AUTOINCREMENT,
// excluyendo exclusivamente las dos huellas que la migración debe actualizar.
function priorRowsFingerprint(db, priorObjects) {
    const hash = createHash("sha256");
    const tables = priorObjects.filter(row => row.type === "table").map(row => row.name);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
        tables.push("sqlite_sequence");
    }
    for (const name of tables) {
        hash.update(serialize(name));
        const filter = name === "security_metadata" ? " WHERE key NOT IN ('schema_revision','audit_schema_revision')" : "";
        for (const row of db.prepare(`SELECT * FROM ${identifier(name)}${filter} ORDER BY rowid`).safeIntegers(true).iterate()) {
            hash.update(serialize(row));
        }
    }
    return hash.digest("hex");
}

function expectedStructure(schema) {
    const memory = new Database(":memory:");
    try {
        memory.exec(schema);
        return objects(memory);
    } finally {
        memory.close();
    }
}

export function migrateRecoveryRoomRiskRevision(database, auditDatabase) {
    if (database === auditDatabase || database.inTransaction || auditDatabase.inTransaction || database.readonly) {
        failure("SEPARATE_COPIES_REQUIRED");
    }
    const schema = readFiscal20261202Schema();
    const auditSchema = readAuditSchema();
    const { from, to } = RECOVERY_ROOM_RISK_REVISIONS;
    const target = expectedStructure(schema)
        .filter((row) => !laterAdditions.has(objectKey(row)))
        .map((row) => {
            if (row.type === "table" && row.name === "sale_deposit_breakdown") {
                return { ...row, sql: priorSaleDepositBreakdownSql };
            }
            if (row.type === "table" && row.name === "sale_withdrawal_breakdown") {
                return { ...row, sql: priorSaleWithdrawalBreakdownSql };
            }
            return row;
        });
    const expectedPrior = target.filter(row => !additions.has(objectKey(row)));
    const statements = schemaObjects(schema).filter(row => additions.has(objectKey(row)));
    if (target.length - expectedPrior.length !== additions.size || statements.length !== additions.size) {
        failure("TARGET_OBJECTS_NOT_SUPPORTED");
    }
    const auditStatic = expectedStructure(auditSchema);
    const staticKeys = new Set(auditStatic.map(objectKey));

    return auditDatabase.transaction(() => database.transaction(() => {
        integrity(database);
        integrity(auditDatabase);
        const metadata = key => database.prepare("SELECT value FROM security_metadata WHERE key = ?").pluck().get(key);
        const instanceId = metadata("instance_id");
        if (database.pragma("user_version", { simple: true }) !== 20 || metadata("schema_family") !== "CasinoWallet2/v20"
            || typeof instanceId !== "string" || !instanceId
            || metadata("schema_revision") !== from.schemaRevision || metadata("audit_schema_revision") !== from.auditSchemaRevision) {
            failure("SOURCE_REVISION_NOT_SUPPORTED");
        }
        const source = objects(database);
        if (fingerprint(source) !== fingerprint(expectedPrior)) failure("SOURCE_STRUCTURE_MISMATCH");

        const auditSource = objects(auditDatabase);
        if (auditDatabase.pragma("user_version", { simple: true }) !== 0
            || fingerprint(auditSource) !== predecessorAuditStructure
            || fingerprint(auditSource.filter(row => staticKeys.has(objectKey(row)))) !== fingerprint(auditStatic)) {
            failure("AUDIT_STRUCTURE_MISMATCH");
        }
        const audit = auditDatabase.prepare("SELECT source_instance_id,schema_version FROM audit_metadata WHERE singleton = 1").get();
        const profile = auditDatabase.prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton = 1").pluck().get();
        if (audit?.source_instance_id !== instanceId || audit.schema_version !== 20 || profile !== 10) failure("AUDIT_PAIR_MISMATCH");
        if (database.prepare("SELECT 1 FROM audit_publication_queue WHERE published_at IS NULL LIMIT 1").get()
            || auditDatabase.prepare("SELECT 1 FROM audit_staged_metadata LIMIT 1").get()) failure("AUDIT_PUBLICATION_PENDING");

        const priorRows = priorRowsFingerprint(database, source);
        // Los únicos DDL que se ejecutan son los 11 objetos aditivos de A,
        // utilizando las declaraciones del esquema definitivo en su orden original.
        for (const { sql } of statements) database.exec(sql);
        if (fingerprint(objects(database)) !== fingerprint(target)) failure("TARGET_STRUCTURE_MISMATCH");
        const revision = database.prepare("UPDATE security_metadata SET value = ? WHERE key = ? AND value = ?");
        if (revision.run(to.schemaRevision, "schema_revision", from.schemaRevision).changes !== 1
            || revision.run(to.auditSchemaRevision, "audit_schema_revision", from.auditSchemaRevision).changes !== 1) failure("METADATA_UPDATE_FAILED");
        if (metadata("instance_id") !== instanceId || priorRowsFingerprint(database, source) !== priorRows) failure("SOURCE_ROWS_CHANGED");
        // No crear tablas dinámicas ni cambiar la generación o filas de B.
        if (fingerprint(objects(auditDatabase)) !== predecessorAuditStructure) failure("AUDIT_STRUCTURE_CHANGED");
        integrity(database);
        integrity(auditDatabase);
        return {
            instanceId, from, to,
            addedObjects: objectDefinitions(database).filter(key => additions.has(key)),
            auditProfileVersion: profile,
            auditReportPublicationRequired: true,
        };
    }).immediate())();
}
