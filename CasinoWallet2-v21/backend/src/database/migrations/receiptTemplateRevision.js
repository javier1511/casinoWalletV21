import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import Database from "better-sqlite3";
import { readReceiptTemplates20261203Schema, readFiscal20261202Schema, readAuditSchema, schemaObjects, schemaRevision } from "../schemaDefinition.js";

/* Migración explícita, exclusivamente sobre una copia de la pareja detenida.
   Las plantillas son configuración de A; B conserva su publicación y las
   nuevas plantillas de B viajan sólo como snapshot de cada comprobante. */
export const RECEIPT_TEMPLATE_REVISIONS = Object.freeze({
    from: Object.freeze({ schemaRevision: "49bf62a80f983de1f38bfa303cfe128cec26e136b28cc9b2f6ddd6c914705d23", auditSchemaRevision: "1ae8c19c40fe055ce9acb1c16021357b0ba766dc089d797ee6693a43ae774c8f" }),
    to: Object.freeze({ schemaRevision: "11c16f6a12d49b5dd7e6e6d1c912082c5dce249f5c2103f81910841d59ca4194", auditSchemaRevision: "1ae8c19c40fe055ce9acb1c16021357b0ba766dc089d797ee6693a43ae774c8f" }),
});
export const expectedReceiptTemplateAdditions = Object.freeze([
    "table:receipt_template_versions", "table:receipt_template_audit", "index:ux_receipt_template_active", "index:ix_receipt_template_audit_target_kind",
    "trigger:receipt_template_identity_immutable", "trigger:receipt_template_draft_transition_only", "trigger:receipt_template_freeze_non_draft", "trigger:receipt_template_delete_only_draft", "trigger:receipt_template_audit_no_update", "trigger:receipt_template_audit_no_delete",
]);
const additions = new Set(expectedReceiptTemplateAdditions);
const key = ({type,name}) => `${type}:${name}`;
const objects = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all().map(row => ({...row, sql:row.sql?.replace(/\r\n/g,"\n") ?? null}));
const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = code => { throw new Error(`RECEIPT_TEMPLATE_MIGRATION_${code}`); };
function structure(schema) {
    const db = new Database(":memory:");
    try { db.exec(schema); return objects(db); } finally { db.close(); }
}
const quoted = name => `"${name.replaceAll('"','""')}"`;
function rowFingerprint(db, tableObjects, excludeSchemaRevision = false) {
    const hash = createHash("sha256");
    const names = tableObjects.filter(item => item.type === "table").map(item => item.name);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").get()) names.push("sqlite_sequence");
    for (const name of names.sort()) {
        hash.update(serialize(name));
        const where = excludeSchemaRevision && name === "security_metadata" ? " WHERE key<>'schema_revision'" : "";
        for (const row of db.prepare(`SELECT * FROM ${quoted(name)}${where} ORDER BY rowid`).safeIntegers(true).iterate()) hash.update(serialize(row));
    }
    return hash.digest("hex");
}
function requireIntegrity(db) {
    if (db.pragma("integrity_check",{simple:true}) !== "ok" || db.pragma("foreign_key_check").length) fail("INTEGRITY");
}
export function migrateReceiptTemplateRevision(database, auditDatabase) {
    if (database === auditDatabase || database.readonly || database.inTransaction || auditDatabase.inTransaction) fail("SEPARATE_COPIES_REQUIRED");
    const {from,to} = RECEIPT_TEMPLATE_REVISIONS;
    const oldSchema=readFiscal20261202Schema(), newSchema=readReceiptTemplates20261203Schema(), auditSchema=readAuditSchema();
    if (schemaRevision(oldSchema)!==from.schemaRevision || schemaRevision(newSchema)!==to.schemaRevision || schemaRevision(auditSchema)!==from.auditSchemaRevision || from.auditSchemaRevision!==to.auditSchemaRevision) fail("TARGET_REVISION_NOT_SUPPORTED");
    const prior=structure(oldSchema), expected=structure(newSchema), auditStatic=structure(auditSchema);
    const statements=schemaObjects(newSchema).filter(item=>additions.has(key(item)));
    if (statements.length!==additions.size || expected.length!==prior.length+additions.size || fingerprint(expected.filter(item=>!additions.has(key(item))))!==fingerprint(prior)) fail("TARGET_STRUCTURE_MISMATCH");
    const staticKeys=new Set(auditStatic.map(key));
    return auditDatabase.transaction(()=>database.transaction(()=>{
        requireIntegrity(database); requireIntegrity(auditDatabase);
        const meta=name=>database.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(name);
        const instance=meta("instance_id");
        if (!instance || database.pragma("user_version",{simple:true})!==20 || meta("schema_family")!=="CasinoWallet2/v20" || meta("schema_revision")!==from.schemaRevision || meta("audit_schema_revision")!==from.auditSchemaRevision) fail("SOURCE_REVISION_NOT_SUPPORTED");
        if (fingerprint(objects(database))!==fingerprint(prior)) fail("SOURCE_STRUCTURE_MISMATCH");
        const auditObjects=objects(auditDatabase);
        if (fingerprint(auditObjects.filter(item=>staticKeys.has(key(item))))!==fingerprint(auditStatic)) fail("AUDIT_STRUCTURE_MISMATCH");
        const audit=auditDatabase.prepare("SELECT source_instance_id,schema_version FROM audit_metadata WHERE singleton=1").get();
        const profile=auditDatabase.prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton=1").pluck().get();
        if (audit?.source_instance_id!==instance || audit.schema_version!==20 || profile!==12) fail("AUDIT_PAIR_MISMATCH");
        if (database.prepare("SELECT 1 FROM audit_publication_queue WHERE published_at IS NULL LIMIT 1").get() || auditDatabase.prepare("SELECT 1 FROM audit_staged_metadata LIMIT 1").get()) fail("AUDIT_PUBLICATION_PENDING");
        const before=rowFingerprint(database,prior,true), auditBefore=rowFingerprint(auditDatabase,auditObjects);
        for (const {sql} of statements) database.exec(sql);
        if (fingerprint(objects(database))!==fingerprint(expected)) fail("TARGET_STRUCTURE_MISMATCH");
        const result=database.prepare("UPDATE security_metadata SET value=? WHERE key='schema_revision' AND value=?").run(to.schemaRevision,from.schemaRevision);
        if (result.changes!==1 || meta("instance_id")!==instance || rowFingerprint(database,prior,true)!==before) fail("SOURCE_ROWS_CHANGED");
        if (fingerprint(objects(auditDatabase))!==fingerprint(auditObjects) || rowFingerprint(auditDatabase,auditObjects)!==auditBefore) fail("AUDIT_ROWS_CHANGED");
        requireIntegrity(database); requireIntegrity(auditDatabase);
        return {instanceId:instance,from,to,addedObjects:expectedReceiptTemplateAdditions,previousRowsPreserved:true,auditPreserved:true,auditProfileVersion:profile};
    }).immediate())();
}
