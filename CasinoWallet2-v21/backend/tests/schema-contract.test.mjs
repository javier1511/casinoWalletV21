import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { initializeDatabase, SCHEMA_VERSION } from "../src/database/initializeDatabase.js";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-schema-contract-"));
process.env.CASINO_DB_PATH = path.join(directory, "contract.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";

const schemaA = fs.readFileSync(new URL("../src/database/schema.sql", import.meta.url), "utf8");
const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const identifier = name => `"${String(name).replaceAll('"', '""')}"`;
const normalized = sql => sql?.replace(/\s+/g, " ").trim() ?? null;
const ddlPattern = /\b(?:CREATE\s+(?:(?:TEMP|TEMPORARY|UNIQUE)\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\b|ALTER\s+TABLE\b|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW)\b)/i;
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\r\n]*/g, "").replace(/\/\/[^\r\n]*/g, "");

/* Compara estructura, no datos: incluye restricciones del SQL original,
   columnas y tipos, FKs y detalles de índices (también los automáticos). */
function schemaSignature(database) {
    const objects = database.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_master
        WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name`).all().map(row => ({ ...row, sql: normalized(row.sql) }));
    const tables = objects.filter(row => row.type === "table").map(({ name }) => ({
        name,
        columns: database.pragma(`table_xinfo(${identifier(name)})`),
        foreignKeys: database.pragma(`foreign_key_list(${identifier(name)})`),
        indexes: database.pragma(`index_list(${identifier(name)})`).sort((a, b) => a.name.localeCompare(b.name)).map(({ seq, ...index }) => ({
            ...index,
            columns: database.pragma(`index_xinfo(${identifier(index.name)})`),
        })),
    }));
    return { objects, tables };
}

function observeSql(database) {
    const statements = [];
    const connection = new Proxy(database, {
        get(target, name) {
            const value = Reflect.get(target, name, target);
            if (typeof value !== "function") return value;
            if (["exec", "prepare", "pragma"].includes(name)) {
                return (sql, ...args) => {
                    statements.push(String(sql));
                    return value.call(target, sql, ...args);
                };
            }
            return value.bind(target);
        },
    });
    return { connection, statements, ddl: () => statements.filter(sql => ddlPattern.test(stripComments(sql))) };
}

const finalTables = [
    "sale_deposit_breakdown", "balance_wagering_rules", "sale_balance_wagering", "sale_withdrawal_breakdown", "cashier_fund_movements",
    "marketing_campaigns", "crm_segments", "crm_segment_members", "marketing_campaign_segments", "marketing_campaign_rules", "marketing_campaign_promotions",
    "campaign_raffles", "campaign_raffle_draws", "campaign_raffle_events", "campaign_raffle_tickets", "campaign_raffle_folios",
    "marketing_messages", "marketing_activities", "marketing_activity_participants", "loyalty_settings", "loyalty_accrual_rules", "loyalty_events",
    "loyalty_movements", "loyalty_rewards", "loyalty_redemptions", "loyalty_redemption_allocations", "loyalty_player_access",
    "gateway_credentials", "gateway_provisioning", "gateway_provisioning_transfers", "promotion_activity", "promotion_management_audit",
    "audit_exclusion_batches", "audit_exclusion_items", "audit_exclusion_events", "audit_publication_queue", "audit_exclusion_permissions", "audit_permission_events",
    "sas_cashout_dispatch_audit", "rule_event_outbox", "rule_evaluation_snapshots",
    "room_alerts", "room_alert_events", "room_alert_scan_state",
    "fiscal_profiles", "fiscal_tax_concepts", "fiscal_deductions", "commercial_deposit_policies",
    "fiscal_configuration_audit", "sale_fiscal_assessments", "sale_fiscal_tax_lines", "receipt_template_versions", "receipt_template_audit",
];
const finalColumns = {
    clients: ["email"],
    sales: ["reposicion_tarjeta"],
    sale_deposit_breakdown: ["gross_cents", "base_cents", "reserve_cents", "custody_cents", "credited_cents", "play_only_cents",
        "fiscal_withheld_cents", "fiscal_profile_id", "commercial_policy_id", "commercial_policy_version"],
    balance_wagering_rules: ["sales_cutoff_id", "session_event_cutoff_id"],
    sale_balance_wagering: ["required_cents", "reset_cycle", "basis_cents"],
    sale_withdrawal_breakdown: ["origin_gross_cents", "origin_redeemable_cents", "origin_deposits_json", "cycle_after_sale_id", "balance_after_cents",
        "withdrawal_kind", "cycle_after_session_id", "available_prize_cents", "remaining_capital_cents", "prior_refund_cents", "prior_prize_cents",
        "prior_federal_cents", "prior_state_cents", "prior_net_paid_cents", "origin_reference_gross_cents", "origin_reference_redeemable_cents",
        "other_tax_cents", "assumed_tax_cents", "fiscal_profile_id"],
    loyalty_events: ["attempts", "next_attempt_ms", "deposit_gross_cents"],
    marketing_campaigns: ["starts_time", "ends_time", "promotion_delivery_mode", "promotion_auto_activate", "promotion_forfeit_winnings"],
    campaign_raffles: ["configured_at"],
    campaign_raffle_tickets: ["snapshot_json"],
    marketing_messages: ["rule_id"],
    rules: ["campaign_managed"],
    gateway_provisioning: ["diagnostic_requested_at", "recalibration_requested_at"],
    room_alerts: ["condition_key", "kind", "status", "first_detected_at", "last_detected_at", "details_json", "attended_by_user_id", "attended_at", "note", "resolved_at"],
    room_alert_events: ["alert_id", "event_type", "actor_user_id", "created_at", "details_json", "note"],
    room_alert_scan_state: ["scanned_at"],
    fiscal_profiles: ["code", "name", "entity_code", "entity_name", "version", "status", "valid_from_date", "valid_until_date", "withdrawal_rule_mode", "fiscal_validated", "approved_by", "approved_at", "approval_reason"],
    fiscal_tax_concepts: ["fiscal_profile_id", "code", "name", "jurisdiction", "taxpayer_role", "event_type", "taxable_base_type", "rate_bps", "settlement_mode", "causation_moment", "enabled"],
    fiscal_deductions: ["fiscal_profile_id", "concept_code", "kind", "business_date", "period_start_date", "period_end_date", "amount_cents", "applies_to", "legal_basis", "document_reference", "status"],
    commercial_deposit_policies: ["code", "name", "version", "status", "valid_from_date", "valid_until_date", "base_percent_bps", "reserve_percent_bps", "approved_by", "approved_at"],
    fiscal_configuration_audit: ["entity_type", "entity_id", "action", "actor_id", "actor_name", "reason", "previous_status", "new_status", "before_json", "after_json", "created_at"],
    sale_fiscal_assessments: ["sale_id", "entry_kind", "reverses_assessment_id", "operation_type", "business_date", "fiscal_profile_id", "fiscal_profile_version", "gross_cents", "taxable_base_cents", "caused_tax_cents", "withheld_tax_cents", "assumed_by_operator_cents", "client_net_cents"],
    sale_fiscal_tax_lines: ["assessment_id", "sale_id", "entry_kind", "concept_code", "concept_name", "jurisdiction", "taxpayer_role", "event_type", "settlement_mode", "rate_bps", "taxable_base_cents", "caused_cents", "withheld_cents", "assumed_by_operator_cents"],
    receipt_template_versions: ["target", "kind", "version", "status", "layout_json", "created_by", "created_at", "updated_by", "updated_at", "activated_by", "activated_at", "archived_by", "archived_at"],
    receipt_template_audit: ["template_id", "target", "kind", "version", "action", "actor_id", "actor_username", "reason", "before_json", "after_json", "created_at"],
};
const finalTriggers = ["rule_event_deposit_created", "loyalty_event_deposit", "loyalty_event_session", "loyalty_event_registration",
    "machines_unique_identity_insert", "machines_unique_identity_update", "promotion_activity_reserved", "promotion_activity_assigned", "promotion_activity_activated",
    "promotion_activity_wagered", "promotion_activity_replayed", "promotion_activity_won", "promotion_activity_released", "promotion_activity_capital_expired",
    "promotion_activity_withdrawable_expired", "promotion_activity_winnings_forfeited", "promotion_activity_cancelled",
    "room_alert_events_no_update", "room_alert_events_no_delete",
    "fiscal_profiles_no_overlap_active_insert", "fiscal_profiles_no_overlap_active_update", "fiscal_profiles_freeze_non_draft_update", "fiscal_profiles_delete_only_unused_draft",
    "fiscal_tax_concepts_freeze_non_draft_insert", "fiscal_tax_concepts_freeze_non_draft_update", "fiscal_tax_concepts_freeze_non_draft_delete",
    "fiscal_deductions_freeze_non_draft_update", "fiscal_deductions_delete_only_draft",
    "fiscal_configuration_audit_no_update", "fiscal_configuration_audit_no_delete",
    "sale_fiscal_assessments_no_update", "sale_fiscal_assessments_no_delete",
    "sale_fiscal_tax_lines_no_update", "sale_fiscal_tax_lines_no_delete",
    "commercial_deposit_policies_no_overlap_active_insert", "commercial_deposit_policies_no_overlap_active_update",
    "commercial_deposit_policies_freeze_non_draft_update", "commercial_deposit_policies_delete_only_unused_draft",
    "receipt_template_identity_immutable", "receipt_template_draft_transition_only", "receipt_template_freeze_non_draft", "receipt_template_delete_only_draft", "receipt_template_audit_no_update", "receipt_template_audit_no_delete"];
const finalIndexes = ["cashier_fund_movements_business_user", "cashier_fund_movements_session", "loyalty_movements_client", "loyalty_event_status",
    "idx_promotion_activity_day", "idx_promotion_activity_assignment", "audit_exclusion_items_scope", "audit_only_one_pending_publication",
    "room_alerts_active_condition", "room_alerts_status_date", "room_alerts_machine_status", "room_alerts_kind_status", "room_alert_security_events_created", "room_alert_events_by_alert",
    "idx_fiscal_profiles_entity_status", "idx_fiscal_profiles_status_dates", "idx_fiscal_tax_concepts_profile", "idx_fiscal_deductions_period",
    "idx_commercial_deposit_policies_status_dates", "idx_fiscal_config_audit_entity", "idx_sale_fiscal_assessments_date",
    "idx_sale_fiscal_assessments_profile", "idx_sale_fiscal_assessments_sale", "idx_sale_fiscal_tax_lines_assessment", "idx_sale_fiscal_tax_lines_sale", "ux_receipt_template_active", "ix_receipt_template_audit_target_kind"];

after(() => { fs.rmSync(directory, { recursive: true, force: true }); });

test("A nace completa desde el SQL canónico: tablas, columnas, claves, índices y triggers", () => {
    const direct = new Database(":memory:");
    const initialized = new Database(":memory:");
    try {
        direct.exec(schemaA);
        const observed = observeSql(initialized);
        initializeDatabase(observed.connection);
        const signature = schemaSignature(direct);
        assert.deepEqual(schemaSignature(initialized), signature);
        const names = new Map(signature.objects.map(row => [row.name, row.type]));
        for (const [type, expected] of [["table", finalTables], ["trigger", finalTriggers], ["index", finalIndexes]]) {
            for (const name of expected) assert.equal(names.get(name), type, `${name} debe existir en schema.sql`);
        }
        for (const [table, columns] of Object.entries(finalColumns)) {
            const actual = signature.tables.find(row => row.name === table)?.columns.map(row => row.name) || [];
            for (const column of columns) assert.ok(actual.includes(column), `${table}.${column} debe nacer en el esquema canónico`);
        }
        assert.equal(initialized.pragma("user_version", { simple: true }), SCHEMA_VERSION);
        assert.deepEqual(initialized.pragma("foreign_key_check"), []);
        for (const table of ["clients", "users", "sales", "client_promotions", "machine_sessions", "loyalty_movements", "cashier_fund_movements", "gateway_credentials", "room_alerts", "room_alert_events", "room_alert_scan_state",
            "fiscal_profiles", "fiscal_tax_concepts", "fiscal_deductions", "commercial_deposit_policies", "fiscal_configuration_audit", "sale_fiscal_assessments", "sale_fiscal_tax_lines"]) {
            assert.equal(initialized.prepare(`SELECT COUNT(*) FROM ${identifier(table)}`).pluck().get(), 0, `${table} no debe importar registros`);
        }
        // Una instalación genuinamente nueva sólo ejecuta el SQL final; los
        // metadatos de identidad sí se escriben por separado mediante INSERT.
        assert.deepEqual(observed.ddl().map(normalized), [normalized(schemaA)]);
        assert.doesNotMatch(stripComments(schemaA), /\b(?:ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|TRIGGER|VIEW))\b/i);
        const identity = initialized.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get();
        assert.ok(identity);
        observed.statements.length = 0;
        initializeDatabase(observed.connection);
        assert.deepEqual(observed.ddl(), [], "Una A vigente no necesita DDL al volver a abrirse");
        assert.equal(initialized.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get(), identity);
        assert.deepEqual(schemaSignature(initialized), signature);
    } finally {
        direct.close();
        initialized.close();
    }
});

test("B nace desde su SQL estático y el perfil vigente puede publicarse íntegro desde una A limpia", async () => {
    const { initializeAuditSnapshot } = await import("../src/audit/auditSnapshot.js");
    const { extractReportProjection, stageReportProjection, publishReportProjection, reportProjectionIsCurrent, installReportViews } = await import("../src/audit/auditReportProjection.js");
    const schemaB = fs.readFileSync(new URL("../src/database/schemaAudit.sql", import.meta.url), "utf8");
    const production = new Database(":memory:");
    const direct = new Database(":memory:");
    const snapshot = new Database(":memory:");
    try {
        initializeDatabase(production);
        direct.exec(schemaB);
        snapshot.pragma("foreign_keys = ON");
        const observed = observeSql(snapshot);
        initializeAuditSnapshot(observed.connection);
        assert.deepEqual(schemaSignature(snapshot), schemaSignature(direct));
        assert.deepEqual(observed.ddl().map(normalized), [normalized(schemaB)]);
        observed.statements.length = 0;
        initializeAuditSnapshot(observed.connection);
        assert.deepEqual(observed.ddl(), [], "Una B estática vigente no necesita DDL al reabrirse");

        const projection = extractReportProjection(production);
        assert.ok(projection.tables.length > 20);
        const publish = generation => {
            snapshot.prepare(`INSERT INTO audit_staged_metadata(generation,base_generation,synchronized_at,schema_version) VALUES(?,NULL,?,?)`).run(generation, "2026-11-26T18:00:00Z", SCHEMA_VERSION);
            stageReportProjection(snapshot, generation, projection);
            publishReportProjection(observed.connection, generation);
        };
        publish("schema-contract-1");
        assert.ok(reportProjectionIsCurrent(snapshot, projection));
        installReportViews(snapshot);
        for (const { table, rows } of projection.tables) {
            assert.deepEqual(rows, [], `${table} no debe publicar registros en una A vacía`);
            const sourceColumns = new Set(production.pragma(`table_xinfo(${identifier(table)})`).map(column => column.name));
            const published = snapshot.pragma(`main.table_xinfo(${identifier(`audit_report_${table}`)})`).map(column => column.name);
            const views = snapshot.prepare(`SELECT * FROM ${identifier(table)} LIMIT 0`).columns().map(column => column.name);
            assert.ok(published.length > 0, `${table} debe publicar columnas`);
            assert.deepEqual(views, published, `${table} vista de reportes coincide con su tabla publicada`);
            for (const column of published) assert.ok(sourceColumns.has(column) || (table === "clients" && column === "card_uid_hash"), `${table}.${column} debe provenir de A o ser una transformación expresamente admitida`);
            assert.equal(snapshot.prepare(`SELECT COUNT(*) FROM ${identifier(table)}`).pluck().get(), 0);
        }
        assert.deepEqual(snapshot.pragma("foreign_key_check"), []);
        // B es una proyección de lectura; mantenerla sin tablas de credenciales
        // u operación completa preserva sus responsabilidades y permisos.
        const staticNames = new Set(schemaSignature(direct).objects.map(row => row.name));
        for (const table of ["gateway_credentials", "security_metadata", "loyalty_player_access", "sales", "users"]) {
            assert.ok(!staticNames.has(table));
        }
        assert.ok(!snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_report_gateway_credentials'").get());
        assert.ok(!snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_report_room_alert_events'").get());
        assert.ok(!snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('audit_report_receipt_template_versions','audit_report_receipt_template_audit')").get(), "B recibe sólo la presentación congelada de comprobantes, no borradores ni historial del editor");
        assert.deepEqual(snapshot.pragma('table_info(audit_report_gateway_provisioning)').map(column => column.name), ["gateway_id", "reported_at", "report_json"]);
        assert.ok(!snapshot.pragma('table_info(audit_report_room_alerts)').some(column => ["condition_key", "attended_by_user_id", "attended_by", "note"].includes(column.name)));
        observed.statements.length = 0;
        publish("schema-contract-2");
        assert.deepEqual(observed.ddl(), [], "Una publicación del mismo perfil reutiliza sus tablas e índices");
        assert.ok(reportProjectionIsCurrent(snapshot, projection));
    } finally {
        production.close();
        direct.close();
        snapshot.close();
    }
});

test("la capa operativa no crea, modifica ni elimina esquemas fuera de las migraciones", () => {
    const exceptions = new Set(["audit/auditReportProjection.js"]);
    const violations = [];
    const scan = directory => {
        for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
            const filename = path.join(directory, item.name);
            const relative = path.relative(sourceRoot, filename).split(path.sep).join("/");
            if (relative.startsWith("database/migrations")) continue;
            if (item.isDirectory()) scan(filename);
            else if (item.name.endsWith(".js") && !exceptions.has(relative) && ddlPattern.test(stripComments(fs.readFileSync(filename, "utf8")))) violations.push(relative);
        }
    };
    scan(sourceRoot);
    assert.deepEqual(violations, [], "El DDL de A debe quedar en el esquema vigente o migraciones de versiones anteriores; B utiliza su proyección autorizada.");
});

for (const revisionKey of ["schema_revision", "audit_schema_revision"]) {
    test(`un cambio en ${revisionKey} exige una pareja nueva antes de escribir datos o migrar`, () => {
        const file = path.join(directory, `${revisionKey}-previous.sqlite`);
        const existing = new Database(file);
        initializeDatabase(existing);
        const metadata = existing.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(revisionKey);
        assert.match(metadata, /^[0-9a-f]{64}$/);
        existing.prepare("UPDATE security_metadata SET value=? WHERE key=?").run("0".repeat(64), revisionKey);
        existing.prepare("INSERT INTO security_metadata(key,value) VALUES('fixture','conservar')").run();
        existing.close();
        const previousBytes = fs.readFileSync(file);
        const opened = new Database(file);
        try {
            const observed = observeSql(opened);
            assert.throws(() => initializeDatabase(observed.connection), /BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
            assert.deepEqual(observed.ddl(), []);
            assert.equal(opened.prepare("SELECT value FROM security_metadata WHERE key='fixture'").pluck().get(), "conservar");
        } finally { opened.close(); }
        assert.deepEqual(fs.readFileSync(file), previousBytes);
    });
}

test("una B estática anterior recupera un índice ausente sin alterar registros existentes", async () => {
    const { initializeAuditSnapshot } = await import("../src/audit/auditSnapshot.js");
    const snapshot = new Database(":memory:");
    try {
        initializeAuditSnapshot(snapshot);
        const expected = schemaSignature(snapshot);
        snapshot.prepare("INSERT INTO audit_clients(id,name) VALUES(1,'CLIENTE DE PRUEBA')").run();
        snapshot.exec("DROP INDEX audit_records_by_period");
        initializeAuditSnapshot(snapshot);
        assert.deepEqual(schemaSignature(snapshot), expected);
        assert.deepEqual(snapshot.prepare("SELECT id,name FROM audit_clients").all(), [{ id: 1, name: "CLIENTE DE PRUEBA" }]);
    } finally { snapshot.close(); }
});
