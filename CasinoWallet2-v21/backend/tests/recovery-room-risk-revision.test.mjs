import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { readAuditSchema, readFiscal20261202Schema, schemaRevision } from "../src/database/schemaDefinition.js";
import {
    migrateRecoveryRoomRiskRevision,
    RECOVERY_ROOM_RISK_REVISIONS,
    expectedRecoveryRoomRiskAdditions,
} from "../src/database/migrations/recoveryRoomRiskRevision.js";
import {
    priorSaleDepositBreakdownSql,
    priorSaleWithdrawalBreakdownSql,
} from "../src/database/migrations/fiscalConfigurationRevision.js";

// Sólo se utiliza la lógica existente de proyección para construir una fixture
// temporal exacta; ninguna prueba importa ni abre la base real del servidor.
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_DB_PATH = path.join(os.tmpdir(), `recovery-room-risk-${randomUUID()}.sqlite`);
const { extractReportProjection, stageReportProjection, publishReportProjection } = await import("../src/audit/auditReportProjection.js");

function fixture(t) {
    const a = new Database(":memory:");
    const b = new Database(":memory:");
    t.after(() => { a.close(); b.close(); });
    a.pragma("foreign_keys=ON");
    b.pragma("foreign_keys=ON");
    const fiscalSchema = readFiscal20261202Schema();
    a.exec(fiscalSchema);
    a.pragma("user_version=20");
    const instanceId = randomUUID();
    const metadataFixture = a.prepare("INSERT INTO security_metadata(key,value) VALUES (?,?)");
    for (const [key,value] of Object.entries({instance_id:instanceId,schema_family:"CasinoWallet2/v20",schema_revision:schemaRevision(fiscalSchema),audit_schema_revision:schemaRevision(readAuditSchema())})) metadataFixture.run(key,value);
    a.prepare("INSERT INTO promotion_automation_state(id,last_client_id) VALUES(1,0)").run();
    a.exec(`
        INSERT INTO clients (id,nombre,celular,curp,nacimiento,genero,registro,hora,created_date,created_time,updated_date,updated_time)
        VALUES (1,'Prueba aislada','0000000000','CURP-PRUEBA','1990-01-01','X','2026-01-01','12:00:00','2026-01-01','12:00:00','2026-01-01','12:00:00');
        INSERT INTO gateways (id,device_id,name,created_date,created_time,updated_date,updated_time)
        VALUES (1,'fixture-rpi','Fixture','2026-01-01','12:00:00','2026-01-01','12:00:00');
        INSERT INTO machines (id,gateway_id,machine_code,created_date,created_time,updated_date,updated_time)
        VALUES (1,1,'FIXTURE001','2026-01-01','12:00:00','2026-01-01','12:00:00');
        INSERT INTO machine_sessions (id,machine_id,client_id,business_date,denomination,balance_used,started_date,started_time,created_date,created_time,updated_date,updated_time)
        VALUES (1,1,1,'2026-01-01',1,92.50,'2026-01-01','12:00:00','2026-01-01','12:00:00','2026-01-01','12:00:00');
        INSERT INTO machine_fund_loads (id,machine_session_id,machine_id,gateway_id,client_id,requested_amount,balance_amount,status,requested_date,requested_time,created_date,created_time,updated_date,updated_time)
        VALUES (1,1,1,1,1,92.50,92.50,'completed','2026-01-01','12:00:00','2026-01-01','12:00:00','2026-01-01','12:00:00');
    `);
    const generation = "fixture-published";
    b.exec(readAuditSchema());
    b.prepare(`INSERT INTO audit_metadata VALUES(1,?,?,'2026-01-01','2026-01-01',20)`).run(generation, instanceId);
    b.prepare(`INSERT INTO audit_staged_metadata VALUES(?,NULL,'2026-01-01',20)`).run(generation);
    stageReportProjection(b, generation, extractReportProjection(a));
    publishReportProjection(b, generation);
    b.exec(`
        DELETE FROM audit_staged_metadata;
        DROP TABLE audit_report_gateway_provisioning;
        DROP TABLE audit_report_room_alert_scan_state;
        DROP TABLE audit_report_room_alerts;
        DROP TABLE audit_report_fiscal_profiles;
        DROP TABLE audit_report_fiscal_tax_concepts;
        DROP TABLE audit_report_fiscal_deductions;
        DROP TABLE audit_report_commercial_deposit_policies;
        DROP TABLE audit_report_fiscal_configuration_audit;
        DROP TABLE audit_report_sale_fiscal_assessments;
        DROP TABLE audit_report_sale_fiscal_tax_lines;
        DROP TABLE audit_report_sale_deposit_breakdown;
        CREATE TABLE audit_report_sale_deposit_breakdown ("sale_id" INTEGER, "gross_cents" INTEGER, "base_cents" INTEGER, "reserve_cents" INTEGER, "custody_cents" INTEGER, "credited_cents" INTEGER, "play_only_cents" INTEGER) STRICT;
        CREATE INDEX audit_report_sale_deposit_breakdown_0 ON audit_report_sale_deposit_breakdown (sale_id);
        DROP TABLE audit_report_sale_withdrawal_breakdown;
        CREATE TABLE audit_report_sale_withdrawal_breakdown ("sale_id" INTEGER, "full_withdrawal" INTEGER, "gross_cents" INTEGER, "refund_cents" INTEGER, "prize_cents" INTEGER, "federal_cents" INTEGER, "state_cents" INTEGER, "unclassified_cents" INTEGER, "origin_gross_cents" INTEGER, "origin_redeemable_cents" INTEGER, "cycle_after_sale_id" INTEGER, "balance_after_cents" INTEGER, "cycle_after_session_id" INTEGER, "available_prize_cents" INTEGER, "remaining_capital_cents" INTEGER, "prior_refund_cents" INTEGER, "prior_prize_cents" INTEGER, "prior_federal_cents" INTEGER, "prior_state_cents" INTEGER, "prior_net_paid_cents" INTEGER, "origin_reference_gross_cents" INTEGER, "origin_reference_redeemable_cents" INTEGER, "withdrawal_kind" TEXT) STRICT;
        CREATE INDEX audit_report_sale_withdrawal_breakdown_0 ON audit_report_sale_withdrawal_breakdown (sale_id);
        UPDATE audit_report_metadata SET profile_version=10;
        INSERT INTO audit_clients VALUES(1,'Persona prueba');
        INSERT INTO audit_records VALUES('fixture','1',1,'2026-01-01','activo','fixture-key','{"evidence": "keep"}',1);
    `);
    // Las tablas posteriores no existían en la revisión c60ff1.
    // Este DROP ocurre únicamente en las bases :memory: de pruebas.
    a.pragma("foreign_keys=OFF");
    a.exec(`
        DROP TABLE sale_fiscal_tax_lines;
        DROP TABLE sale_fiscal_assessments;
        DROP TABLE fiscal_configuration_audit;
        DROP TABLE fiscal_deductions;
        DROP TABLE fiscal_tax_concepts;
        DROP TABLE fiscal_profiles;
        DROP TABLE commercial_deposit_policies;
        DROP TABLE sale_deposit_breakdown;
        ${priorSaleDepositBreakdownSql};
        DROP TABLE sale_withdrawal_breakdown;
        ${priorSaleWithdrawalBreakdownSql};
        DROP TABLE room_alert_events;
        DROP TABLE room_alerts;
        DROP TABLE room_alert_scan_state;
        DROP INDEX room_alert_security_events_created;
    `);
    a.pragma("foreign_keys=ON");
    const metadata = a.prepare("UPDATE security_metadata SET value=? WHERE key=?");
    metadata.run(RECOVERY_ROOM_RISK_REVISIONS.from.schemaRevision,"schema_revision");
    metadata.run(RECOVERY_ROOM_RISK_REVISIONS.from.auditSchemaRevision,"audit_schema_revision");
    return { a,b,instanceId };
}

const revision = a => a.prepare("SELECT value FROM security_metadata WHERE key='schema_revision'").pluck().get();
const assertOld = a => {
    assert.equal(revision(a),RECOVERY_ROOM_RISK_REVISIONS.from.schemaRevision);
    assert.equal(a.prepare("SELECT 1 FROM sqlite_master WHERE name='room_alerts'").get(),undefined);
};

test("revisión anterior exacta: migración explícita preserva sesión, carga, instancia y publicación B", t => {
    const { a,b,instanceId } = fixture(t);
    const bBefore = b.serialize();
    const sessionBefore = a.prepare("SELECT * FROM machine_sessions").get();
    const fundsBefore = a.prepare("SELECT * FROM machine_fund_loads").get();
    assert.throws(() => initializeDatabase(a), /BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    const result = migrateRecoveryRoomRiskRevision(a,b);
    assert.equal(result.instanceId,instanceId);
    assert.equal(result.auditProfileVersion,10);
    assert.equal(result.auditReportPublicationRequired,true);
    assert.deepEqual([...result.addedObjects].sort(),[...expectedRecoveryRoomRiskAdditions].sort());
    assert.equal(revision(a),RECOVERY_ROOM_RISK_REVISIONS.to.schemaRevision);
    assert.equal(a.prepare("SELECT value FROM security_metadata WHERE key='audit_schema_revision'").pluck().get(),RECOVERY_ROOM_RISK_REVISIONS.to.auditSchemaRevision);
    assert.deepEqual(a.prepare("SELECT * FROM machine_sessions").get(),sessionBefore);
    assert.equal(sessionBefore.status,"active");
    assert.deepEqual(a.prepare("SELECT * FROM machine_fund_loads").get(),fundsBefore);
    assert.equal(sessionBefore.balance_used,92.5);
    assert.deepEqual(b.serialize(),bBefore);
    assert.equal(a.pragma("integrity_check",{simple:true}),"ok");
    assert.equal(a.pragma("foreign_key_check").length,0);
    // La revisión intermedia 95776e requiere también la migración fiscal antes de abrir en HEAD.
    assert.throws(()=>initializeDatabase(a),/BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    assert.throws(()=>migrateRecoveryRoomRiskRevision(a,b),/RECOVERY_ROOM_RISK_SOURCE_REVISION_NOT_SUPPORTED/);
});

test("huella de A desconocida o estructura alterada bloquean la migración", t => {
    const first=fixture(t);
    first.a.prepare("UPDATE security_metadata SET value='unexpected' WHERE key='schema_revision'").run();
    assert.throws(()=>migrateRecoveryRoomRiskRevision(first.a,first.b),/RECOVERY_ROOM_RISK_SOURCE_REVISION_NOT_SUPPORTED/);
    assert.equal(first.a.prepare("SELECT 1 FROM sqlite_master WHERE name='room_alerts'").get(),undefined);
    const second=fixture(t);
    second.a.exec("CREATE TABLE unexpected_extra (id INTEGER PRIMARY KEY)");
    assert.throws(()=>migrateRecoveryRoomRiskRevision(second.a,second.b),/RECOVERY_ROOM_RISK_SOURCE_STRUCTURE_MISMATCH/);
    assertOld(second.a);
});

test("una pareja B ajena, alterada o de otro perfil nunca se acepta", t => {
    const first=fixture(t);
    first.b.prepare("UPDATE audit_metadata SET source_instance_id='other'").run();
    assert.throws(()=>migrateRecoveryRoomRiskRevision(first.a,first.b),/RECOVERY_ROOM_RISK_AUDIT_PAIR_MISMATCH/);
    assertOld(first.a);
    const second=fixture(t);
    second.b.exec("CREATE TABLE unknown_report (id INTEGER PRIMARY KEY)");
    assert.throws(()=>migrateRecoveryRoomRiskRevision(second.a,second.b),/RECOVERY_ROOM_RISK_AUDIT_STRUCTURE_MISMATCH/);
    assertOld(second.a);
    const third=fixture(t);
    third.b.prepare("UPDATE audit_report_metadata SET profile_version=11").run();
    assert.throws(()=>migrateRecoveryRoomRiskRevision(third.a,third.b),/RECOVERY_ROOM_RISK_AUDIT_PAIR_MISMATCH/);
    assertOld(third.a);
});

test("no modifica A si B tiene una candidata de publicación pendiente", t => {
    const { a,b }=fixture(t);
    b.prepare("INSERT INTO audit_staged_metadata VALUES('pending','fixture-published','2026-01-01',20)").run();
    const before=b.serialize();
    assert.throws(()=>migrateRecoveryRoomRiskRevision(a,b),/RECOVERY_ROOM_RISK_AUDIT_PUBLICATION_PENDING/);
    assertOld(a);
    assert.deepEqual(b.serialize(),before);
});

test("fallo de autorización SQLite al crear un objeto revierte toda la migración", t => {
    const { a,b }=fixture(t);
    // Simula la excepción que el disco/control de escritura puede devolver en
    // mitad de las declaraciones sin crear datos ni escribir archivos reales.
    const db = new Proxy(a, { get(target, property) {
        const value=Reflect.get(target,property,target);
        if (property === "exec") return sql => {
            if (/^CREATE TABLE room_alert_events\b/i.test(sql)) throw Error("SIMULATED_DDL_FAILURE");
            return target.exec(sql);
        };
        return typeof value === "function" ? value.bind(target) : value;
    } });
    assert.throws(()=>migrateRecoveryRoomRiskRevision(db,b),/SIMULATED_DDL_FAILURE/);
    assertOld(a);
    assert.equal(a.prepare("SELECT 1 FROM sqlite_master WHERE name='room_alerts_active_condition'").get(),undefined);
});
