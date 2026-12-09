import { createHash } from "node:crypto";
import { serialize } from "node:v8";
import Database from "better-sqlite3";
import { readFiscal20261202Schema, readAuditSchema, schemaObjects, schemaRevision } from "../schemaDefinition.js";

/* Migración explícita de versión para incorporar el módulo de Configuración
 * fiscal y Política comercial de acreditación (revisión anterior → perfil 12).
 * El llamador debe abrir COPIAS independientes de una pareja detenida. Nunca
 * se invoca durante el arranque ni modifica la selección activa de bases.
 * B conserva íntegra la publicación anterior (perfil 11): el perfil 12 se
 * publicará mediante la sincronización ordinaria después de migrar A. */
export const FISCAL_CONFIGURATION_REVISIONS = Object.freeze({
    from: Object.freeze({
        schemaRevision: "95776e9cd015b0a575f75732ad2bf4a63371dce67608469a657320851e6cc6b1",
        auditSchemaRevision: "2d1a04a2004530acae44d3270dd97592088727d3141923e8680d9929aeee4f1f",
    }),
    to: Object.freeze({
        schemaRevision: "49bf62a80f983de1f38bfa303cfe128cec26e136b28cc9b2f6ddd6c914705d23",
        auditSchemaRevision: "1ae8c19c40fe055ce9acb1c16021357b0ba766dc089d797ee6693a43ae774c8f",
    }),
});

export const expectedFiscalConfigurationAdditions = Object.freeze([
    "table:fiscal_profiles",
    "table:fiscal_tax_concepts",
    "table:fiscal_deductions",
    "table:commercial_deposit_policies",
    "table:fiscal_configuration_audit",
    "table:sale_fiscal_assessments",
    "table:sale_fiscal_tax_lines",
    "index:idx_fiscal_profiles_entity_status",
    "index:idx_fiscal_profiles_status_dates",
    "index:idx_fiscal_tax_concepts_profile",
    "index:idx_fiscal_deductions_period",
    "index:idx_commercial_deposit_policies_status_dates",
    "index:idx_fiscal_config_audit_entity",
    "index:idx_sale_fiscal_assessments_date",
    "index:idx_sale_fiscal_assessments_profile",
    "index:idx_sale_fiscal_assessments_sale",
    "index:idx_sale_fiscal_tax_lines_assessment",
    "index:idx_sale_fiscal_tax_lines_sale",
    "trigger:fiscal_profiles_no_overlap_active_insert",
    "trigger:fiscal_profiles_no_overlap_active_update",
    "trigger:fiscal_profiles_freeze_non_draft_update",
    "trigger:fiscal_profiles_delete_only_unused_draft",
    "trigger:fiscal_tax_concepts_freeze_non_draft_insert",
    "trigger:fiscal_tax_concepts_freeze_non_draft_update",
    "trigger:fiscal_tax_concepts_freeze_non_draft_delete",
    "trigger:fiscal_deductions_freeze_non_draft_update",
    "trigger:fiscal_deductions_delete_only_draft",
    "trigger:fiscal_configuration_audit_no_update",
    "trigger:fiscal_configuration_audit_no_delete",
    "trigger:sale_fiscal_assessments_no_update",
    "trigger:sale_fiscal_assessments_no_delete",
    "trigger:sale_fiscal_tax_lines_no_update",
    "trigger:sale_fiscal_tax_lines_no_delete",
    "trigger:commercial_deposit_policies_no_overlap_active_insert",
    "trigger:commercial_deposit_policies_no_overlap_active_update",
    "trigger:commercial_deposit_policies_freeze_non_draft_update",
    "trigger:commercial_deposit_policies_delete_only_unused_draft",
]);

export const priorSaleDepositBreakdownSql = `CREATE TABLE sale_deposit_breakdown (
    sale_id INTEGER PRIMARY KEY REFERENCES sales (id) ON DELETE RESTRICT,
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    base_cents INTEGER NOT NULL CHECK (base_cents BETWEEN 0 AND gross_cents),
    reserve_cents INTEGER NOT NULL CHECK (reserve_cents BETWEEN 0 AND base_cents),
    custody_cents INTEGER NOT NULL CHECK (custody_cents = base_cents - reserve_cents),
    credited_cents INTEGER CHECK (credited_cents = gross_cents - reserve_cents),
    play_only_cents INTEGER CHECK ( play_only_cents IS NULL OR ( credited_cents IS NOT NULL AND play_only_cents = gross_cents - base_cents ) )
) STRICT`;

export const priorSaleWithdrawalBreakdownSql = `CREATE TABLE sale_withdrawal_breakdown (
    sale_id INTEGER PRIMARY KEY REFERENCES sales(id),
    full_withdrawal INTEGER NOT NULL CHECK (full_withdrawal IN (0, 1)),
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0),
    prize_cents INTEGER NOT NULL CHECK (prize_cents >= 0),
    federal_cents INTEGER NOT NULL CHECK (federal_cents >= 0),
    state_cents INTEGER NOT NULL CHECK (state_cents >= 0),
    unclassified_cents INTEGER NOT NULL CHECK (unclassified_cents >= 0),
    origin_gross_cents INTEGER CHECK (origin_gross_cents IS NULL OR origin_gross_cents >= 0),
    origin_redeemable_cents INTEGER CHECK (origin_redeemable_cents IS NULL OR origin_redeemable_cents >= 0),
    origin_deposits_json TEXT CHECK (origin_deposits_json IS NULL OR json_valid(origin_deposits_json)),
    cycle_after_sale_id INTEGER REFERENCES sales(id),
    balance_after_cents INTEGER CHECK (balance_after_cents IS NULL OR balance_after_cents >= 0),
    withdrawal_kind TEXT CHECK (withdrawal_kind IS NULL OR withdrawal_kind IN ('full','prize_only')),
    cycle_after_session_id INTEGER REFERENCES machine_sessions(id),
    available_prize_cents INTEGER CHECK (available_prize_cents IS NULL OR available_prize_cents >= 0),
    remaining_capital_cents INTEGER CHECK (remaining_capital_cents IS NULL OR remaining_capital_cents >= 0),
    prior_refund_cents INTEGER CHECK (prior_refund_cents IS NULL OR prior_refund_cents >= 0),
    prior_prize_cents INTEGER CHECK (prior_prize_cents IS NULL OR prior_prize_cents >= 0),
    prior_federal_cents INTEGER CHECK (prior_federal_cents IS NULL OR prior_federal_cents >= 0),
    prior_state_cents INTEGER CHECK (prior_state_cents IS NULL OR prior_state_cents >= 0),
    prior_net_paid_cents INTEGER CHECK (prior_net_paid_cents IS NULL OR prior_net_paid_cents >= 0),
    origin_reference_gross_cents INTEGER CHECK (origin_reference_gross_cents IS NULL OR origin_reference_gross_cents >= 0),
    origin_reference_redeemable_cents INTEGER CHECK (origin_reference_redeemable_cents IS NULL OR origin_reference_redeemable_cents >= 0),
    CHECK (refund_cents + prize_cents + unclassified_cents = gross_cents),
    CHECK (federal_cents + state_cents <= prize_cents)
) STRICT`;

// Huella de sqlite_master de B publicado con el perfil 11 (sin filas).
const predecessorAuditStructure = "f8986f5ca3229f7518e62a9fb275aa9b3a887177de822cacdc2161a6b8f636e6";
const additions = new Set(expectedFiscalConfigurationAdditions);
const objectKey = ({ type, name }) => `${type}:${name}`;
const objects = (db) => db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_master
    WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`).all().map((row) => ({
    ...row,
    sql: row.sql?.replace(/\r\n/g, "\n") ?? null,
}));
const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const objectDefinitions = (db) => objects(db).map(objectKey);
const identifier = (name) => `"${name.replaceAll('"', '""')}"`;
const failure = (code) => { throw new Error(`FISCAL_CONFIGURATION_${code}`); };
const integrity = (db) => {
    if (db.pragma("integrity_check", { simple: true }) !== "ok" || db.pragma("foreign_key_check").length) {
        failure("INTEGRITY");
    }
};

function priorRowsFingerprint(db, priorObjects) {
    const hash = createHash("sha256");
    const tables = priorObjects
        .filter((row) => row.type === "table")
        .map((row) => row.name);
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
        tables.push("sqlite_sequence");
    }
    const depositColumns = "sale_id, gross_cents, base_cents, reserve_cents, custody_cents, credited_cents, play_only_cents";
    const withdrawalColumns = `sale_id, full_withdrawal, gross_cents, refund_cents, prize_cents, federal_cents, state_cents,
        unclassified_cents, origin_gross_cents, origin_redeemable_cents, origin_deposits_json, cycle_after_sale_id,
        balance_after_cents, withdrawal_kind, cycle_after_session_id, available_prize_cents, remaining_capital_cents,
        prior_refund_cents, prior_prize_cents, prior_federal_cents, prior_state_cents, prior_net_paid_cents,
        origin_reference_gross_cents, origin_reference_redeemable_cents`;
    for (const name of tables) {
        hash.update(serialize(name));
        const projection = name === "sale_deposit_breakdown"
            ? depositColumns
            : name === "sale_withdrawal_breakdown"
                ? withdrawalColumns
                : "*";
        const filter = name === "security_metadata"
            ? " WHERE key NOT IN ('schema_revision','audit_schema_revision')"
            : "";
        for (const row of db.prepare(`SELECT ${projection} FROM ${identifier(name)}${filter} ORDER BY rowid`).safeIntegers(true).iterate()) {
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

function expectedPriorStructure(schema) {
    return expectedStructure(schema)
        .filter((row) => !additions.has(objectKey(row)))
        .map((row) => {
            if (row.type === "table" && row.name === "sale_deposit_breakdown") {
                return { ...row, sql: priorSaleDepositBreakdownSql };
            }
            if (row.type === "table" && row.name === "sale_withdrawal_breakdown") {
                return { ...row, sql: priorSaleWithdrawalBreakdownSql };
            }
            return row;
        });
}

function rebuildTable(database, tableName, newSql, copyColumns, copyValues = copyColumns) {
    const temp = `__migrate_${tableName}_prev`;
    database.exec(`ALTER TABLE ${identifier(tableName)} RENAME TO ${identifier(temp)}`);
    database.exec(newSql);
    database.exec(`INSERT INTO ${identifier(tableName)} (${copyColumns}) SELECT ${copyValues} FROM ${identifier(temp)}`);
    database.exec(`DROP TABLE ${identifier(temp)}`);
}

export function migrateFiscalConfigurationRevision(database, auditDatabase) {
    if (database === auditDatabase || database.inTransaction || auditDatabase.inTransaction || database.readonly) {
        failure("SEPARATE_COPIES_REQUIRED");
    }
    const schema = readFiscal20261202Schema();
    const auditSchema = readAuditSchema();
    const { from, to } = FISCAL_CONFIGURATION_REVISIONS;
    if (schemaRevision(schema) !== to.schemaRevision || schemaRevision(auditSchema) !== to.auditSchemaRevision) {
        failure("TARGET_REVISION_NOT_SUPPORTED");
    }
    const target = expectedStructure(schema);
    const expectedPrior = expectedPriorStructure(schema);
    const parsed = schemaObjects(schema);
    const statements = parsed.filter((row) => additions.has(objectKey(row)));
    const newDepositSql = parsed.find((row) => row.type === "table" && row.name === "sale_deposit_breakdown")?.sql;
    const newWithdrawalSql = parsed.find((row) => row.type === "table" && row.name === "sale_withdrawal_breakdown")?.sql;
    if (target.length - expectedPrior.length !== additions.size || statements.length !== additions.size || !newDepositSql || !newWithdrawalSql) {
        failure("TARGET_OBJECTS_NOT_SUPPORTED");
    }
    const auditStatic = expectedStructure(auditSchema);
    const staticKeys = new Set(auditStatic.map(objectKey));

    const priorForeignKeys = database.pragma("foreign_keys", { simple: true });
    database.pragma("foreign_keys = OFF");
    try {
        return auditDatabase.transaction(() => database.transaction(() => {
            integrity(database);
            integrity(auditDatabase);
            const metadata = (key) => database.prepare("SELECT value FROM security_metadata WHERE key = ?").pluck().get(key);
            const instanceId = metadata("instance_id");
            if (database.pragma("user_version", { simple: true }) !== 20
                || metadata("schema_family") !== "CasinoWallet2/v20"
                || typeof instanceId !== "string" || !instanceId
                || metadata("schema_revision") !== from.schemaRevision
                || metadata("audit_schema_revision") !== from.auditSchemaRevision) {
                failure("SOURCE_REVISION_NOT_SUPPORTED");
            }
            const source = objects(database);
            if (fingerprint(source) !== fingerprint(expectedPrior)) failure("SOURCE_STRUCTURE_MISMATCH");

            const auditSource = objects(auditDatabase);
            if (auditDatabase.pragma("user_version", { simple: true }) !== 0
                || fingerprint(auditSource) !== predecessorAuditStructure
                || fingerprint(auditSource.filter((row) => staticKeys.has(objectKey(row)))) !== fingerprint(auditStatic)) {
                failure("AUDIT_STRUCTURE_MISMATCH");
            }
            const audit = auditDatabase.prepare("SELECT source_instance_id,schema_version FROM audit_metadata WHERE singleton = 1").get();
            const profile = auditDatabase.prepare("SELECT profile_version FROM audit_report_metadata WHERE singleton = 1").pluck().get();
            if (audit?.source_instance_id !== instanceId || audit.schema_version !== 20 || profile !== 11) {
                failure("AUDIT_PAIR_MISMATCH");
            }
            if (database.prepare("SELECT 1 FROM audit_publication_queue WHERE published_at IS NULL LIMIT 1").get()
                || auditDatabase.prepare("SELECT 1 FROM audit_staged_metadata LIMIT 1").get()) {
                failure("AUDIT_PUBLICATION_PENDING");
            }

            const priorRows = priorRowsFingerprint(database, source);

            // 1. Crear tablas nuevas antes de reconstruir las tablas con FKs hacia fiscal_profiles / commercial_deposit_policies.
            for (const { sql } of statements.filter((item) => item.type === "table")) {
                database.exec(sql);
            }
            // 2. Reconstruir sale_deposit_breakdown y sale_withdrawal_breakdown conservando 100% de los datos históricos.
            rebuildTable(
                database,
                "sale_deposit_breakdown",
                newDepositSql,
                "sale_id, gross_cents, base_cents, reserve_cents, custody_cents, credited_cents, play_only_cents",
            );
            rebuildTable(
                database,
                "sale_withdrawal_breakdown",
                newWithdrawalSql,
                `sale_id, full_withdrawal, gross_cents, refund_cents, prize_cents, federal_cents, state_cents,
                unclassified_cents, origin_gross_cents, origin_redeemable_cents, origin_deposits_json, cycle_after_sale_id,
                balance_after_cents, withdrawal_kind, cycle_after_session_id, available_prize_cents, remaining_capital_cents,
                prior_refund_cents, prior_prize_cents, prior_federal_cents, prior_state_cents, prior_net_paid_cents,
                origin_reference_gross_cents, origin_reference_redeemable_cents`,
            );
            // 3. Crear índices y triggers del módulo fiscal en el orden canónico.
            for (const { sql } of statements.filter((item) => item.type !== "table")) {
                database.exec(sql);
            }

            if (fingerprint(objects(database)) !== fingerprint(target)) failure("TARGET_STRUCTURE_MISMATCH");
            const revision = database.prepare("UPDATE security_metadata SET value = ? WHERE key = ? AND value = ?");
            if (revision.run(to.schemaRevision, "schema_revision", from.schemaRevision).changes !== 1
                || revision.run(to.auditSchemaRevision, "audit_schema_revision", from.auditSchemaRevision).changes !== 1) {
                failure("METADATA_UPDATE_FAILED");
            }
            if (metadata("instance_id") !== instanceId || priorRowsFingerprint(database, source) !== priorRows) {
                failure("SOURCE_ROWS_CHANGED");
            }
            if (fingerprint(objects(auditDatabase)) !== predecessorAuditStructure) {
                failure("AUDIT_STRUCTURE_CHANGED");
            }
            integrity(database);
            integrity(auditDatabase);
            return {
                instanceId,
                from,
                to,
                addedObjects: objectDefinitions(database).filter((key) => additions.has(key)),
                rebuiltTables: ["sale_deposit_breakdown", "sale_withdrawal_breakdown"],
                auditProfileVersion: profile,
                auditReportPublicationRequired: true,
            };
        }).immediate())();
    } finally {
        database.pragma(`foreign_keys = ${priorForeignKeys ? "ON" : "OFF"}`);
    }
}
