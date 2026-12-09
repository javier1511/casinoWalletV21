import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { readAuditSchema, readFiscal20261202Schema } from "../src/database/schemaDefinition.js";
import {
    migrateFiscalConfigurationRevision,
    FISCAL_CONFIGURATION_REVISIONS,
    expectedFiscalConfigurationAdditions,
    priorSaleDepositBreakdownSql,
    priorSaleWithdrawalBreakdownSql,
} from "../src/database/migrations/fiscalConfigurationRevision.js";

// Prueba aislada en memoria sobre copias ficticias: nunca abre la base real.
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_DB_PATH = path.join(os.tmpdir(), `fiscal-revision-${randomUUID()}.sqlite`);
const { extractReportProjection, stageReportProjection, publishReportProjection } = await import("../src/audit/auditReportProjection.js");

function fixture(t) {
    const a = new Database(":memory:");
    const b = new Database(":memory:");
    t.after(() => { a.close(); b.close(); });
    a.pragma("foreign_keys=ON");
    b.pragma("foreign_keys=ON");
    // La fixture nace desde la revisión publicada anterior al editor de tickets.
    a.exec(readFiscal20261202Schema());
    a.pragma("user_version=20");
    const instanceId = randomUUID();
    const metadataFixture = a.prepare("INSERT INTO security_metadata(key,value) VALUES (?,?)");
    for (const [key,value] of Object.entries({instance_id:instanceId,schema_family:"CasinoWallet2/v20",schema_revision:FISCAL_CONFIGURATION_REVISIONS.to.schemaRevision,audit_schema_revision:FISCAL_CONFIGURATION_REVISIONS.to.auditSchemaRevision})) metadataFixture.run(key,value);
    a.prepare("INSERT INTO promotion_automation_state(id,last_client_id) VALUES(1,0)").run();
    a.exec(`
        INSERT INTO users (id,username,password,role,created_date,created_time,updated_date,updated_time)
        VALUES (1,'admin-fix','$2a$04$fixturehashvalue0000000000000000000000000000000000000','admin','2026-11-01','10:00:00','2026-11-01','10:00:00');
        INSERT INTO business_days (id,business_date,opening_time,status,opened_by_user_id,created_date,created_time,updated_date,updated_time)
        VALUES (1,'2026-11-01','10:00:00','open',1,'2026-11-01','10:00:00','2026-11-01','10:00:00');
        INSERT INTO cashier_sessions (id,business_day_id,user_id,opening_time,status,created_date,created_time,updated_date,updated_time)
        VALUES (1,1,1,'10:00:00','open','2026-11-01','10:00:00','2026-11-01','10:00:00');
        INSERT INTO clients (id,nombre,celular,curp,nacimiento,genero,registro,hora,card_uid,balance,created_date,created_time,updated_date,updated_time)
        VALUES (1,'Cliente Historico','5550000001','CURP-HIST-001','1990-01-01','M','2026-11-01','10:00:00','AA112233',925,'2026-11-01','10:00:00','2026-11-01','10:00:00');
        INSERT INTO sales (id,business_day_id,cashier_session_id,user_id,client_id,nombre,card_uid,business_date,client_register_date,client_birth_date,client_gender,usuario,fecha_real,hora_real,efectivo,pago,pago_balance,status,created_date,created_time,updated_date,updated_time)
        VALUES (1,1,1,1,1,'Cliente Historico','AA112233','2026-11-01','2026-11-01','1990-01-01','M','admin-fix','2026-11-01','10:05:00',1000,0,0,'active','2026-11-01','10:05:00','2026-11-01','10:05:00');
        INSERT INTO sales (id,business_day_id,cashier_session_id,user_id,client_id,nombre,card_uid,business_date,client_register_date,client_birth_date,client_gender,usuario,fecha_real,hora_real,efectivo,pago,pago_balance,status,created_date,created_time,updated_date,updated_time)
        VALUES (2,1,1,1,1,'Cliente Historico','AA112233','2026-11-01','2026-11-01','1990-01-01','M','admin-fix','2026-11-01','11:00:00',0,1500,1500,'active','2026-11-01','11:00:00','2026-11-01','11:00:00');
        INSERT INTO sale_deposit_breakdown (sale_id,gross_cents,base_cents,reserve_cents,custody_cents,credited_cents)
        VALUES (1,100000,75000,7500,67500,92500);
        INSERT INTO sale_withdrawal_breakdown (sale_id,full_withdrawal,gross_cents,refund_cents,prize_cents,federal_cents,state_cents,unclassified_cents,withdrawal_kind)
        VALUES (2,1,150000,92500,57500,575,3450,0,'full');
    `);

    const generation = "fixture-profile-11";
    b.exec(readAuditSchema());
    b.prepare("INSERT INTO audit_metadata VALUES(1,?,?,'2026-11-01','2026-11-01',20)").run(generation, instanceId);
    b.prepare("INSERT INTO audit_staged_metadata VALUES(?,NULL,'2026-11-01',20)").run(generation);
    stageReportProjection(b, generation, extractReportProjection(a));
    publishReportProjection(b, generation);
    b.exec(`
        DELETE FROM audit_staged_metadata;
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
        UPDATE audit_report_metadata SET profile_version=11;
    `);

    // Regresar la copia :memory: de A al estado exacto de la revisión 95776e.
    a.pragma("foreign_keys=OFF");
    const depositRows = a.prepare("SELECT sale_id,gross_cents,base_cents,reserve_cents,custody_cents,credited_cents,play_only_cents FROM sale_deposit_breakdown").all();
    const withdrawalRows = a.prepare("SELECT sale_id,full_withdrawal,gross_cents,refund_cents,prize_cents,federal_cents,state_cents,unclassified_cents,withdrawal_kind FROM sale_withdrawal_breakdown").all();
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
    `);
    for (const row of depositRows) {
        a.prepare("INSERT INTO sale_deposit_breakdown VALUES(@sale_id,@gross_cents,@base_cents,@reserve_cents,@custody_cents,@credited_cents,@play_only_cents)").run(row);
    }
    for (const row of withdrawalRows) {
        a.prepare("INSERT INTO sale_withdrawal_breakdown (sale_id,full_withdrawal,gross_cents,refund_cents,prize_cents,federal_cents,state_cents,unclassified_cents,withdrawal_kind) VALUES(@sale_id,@full_withdrawal,@gross_cents,@refund_cents,@prize_cents,@federal_cents,@state_cents,@unclassified_cents,@withdrawal_kind)").run(row);
    }
    a.pragma("foreign_keys=ON");
    const metadata = a.prepare("UPDATE security_metadata SET value=? WHERE key=?");
    metadata.run(FISCAL_CONFIGURATION_REVISIONS.from.schemaRevision, "schema_revision");
    metadata.run(FISCAL_CONFIGURATION_REVISIONS.from.auditSchemaRevision, "audit_schema_revision");
    return { a, b, instanceId };
}

const revision = (a) => a.prepare("SELECT value FROM security_metadata WHERE key='schema_revision'").pluck().get();

test("migración fiscal explícita preserva depósitos, retiros, saldos y publicación B perfil 11", (t) => {
    const { a, b, instanceId } = fixture(t);
    const bBefore = b.serialize();
    const depositBefore = a.prepare("SELECT * FROM sale_deposit_breakdown WHERE sale_id=1").get();
    const withdrawalBefore = a.prepare("SELECT * FROM sale_withdrawal_breakdown WHERE sale_id=2").get();

    assert.throws(() => initializeDatabase(a), /BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    const result = migrateFiscalConfigurationRevision(a, b);
    assert.equal(result.instanceId, instanceId);
    assert.equal(result.auditProfileVersion, 11);
    assert.equal(result.auditReportPublicationRequired, true);
    assert.deepEqual([...result.addedObjects].sort(), [...expectedFiscalConfigurationAdditions].sort());
    assert.equal(revision(a), FISCAL_CONFIGURATION_REVISIONS.to.schemaRevision);
    assert.equal(
        a.prepare("SELECT value FROM security_metadata WHERE key='audit_schema_revision'").pluck().get(),
        FISCAL_CONFIGURATION_REVISIONS.to.auditSchemaRevision,
    );

    const depositAfter = a.prepare("SELECT * FROM sale_deposit_breakdown WHERE sale_id=1").get();
    assert.equal(depositAfter.gross_cents, depositBefore.gross_cents);
    assert.equal(depositAfter.reserve_cents, depositBefore.reserve_cents);
    assert.equal(depositAfter.credited_cents, depositBefore.credited_cents);
    assert.equal(depositAfter.fiscal_withheld_cents, 0);
    assert.equal(depositAfter.fiscal_profile_id, null);
    assert.equal(depositAfter.commercial_policy_id, null);

    const withdrawalAfter = a.prepare("SELECT * FROM sale_withdrawal_breakdown WHERE sale_id=2").get();
    assert.equal(withdrawalAfter.prize_cents, withdrawalBefore.prize_cents);
    assert.equal(withdrawalAfter.federal_cents, withdrawalBefore.federal_cents);
    assert.equal(withdrawalAfter.state_cents, withdrawalBefore.state_cents);
    assert.equal(withdrawalAfter.other_tax_cents, 0);
    assert.equal(withdrawalAfter.assumed_tax_cents, 0);
    assert.equal(withdrawalAfter.fiscal_profile_id, null);

    assert.deepEqual(b.serialize(), bBefore);
    assert.equal(a.pragma("integrity_check", { simple: true }), "ok");
    assert.equal(a.pragma("foreign_key_check").length, 0);
    // La migración histórica alcanza su revisión exacta. El inicializador
    // actual exige además la revisión explícita posterior de tickets.
    assert.throws(() => initializeDatabase(a), /BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    assert.throws(() => migrateFiscalConfigurationRevision(a, b), /FISCAL_CONFIGURATION_SOURCE_REVISION_NOT_SUPPORTED/);
});

test("huellas desconocidas, B incompatible o fallo DDL bloquean y revierten la migración fiscal", (t) => {
    const first = fixture(t);
    first.a.prepare("UPDATE security_metadata SET value='otra' WHERE key='schema_revision'").run();
    assert.throws(() => migrateFiscalConfigurationRevision(first.a, first.b), /FISCAL_CONFIGURATION_SOURCE_REVISION_NOT_SUPPORTED/);

    const second = fixture(t);
    second.b.prepare("UPDATE audit_report_metadata SET profile_version=10").run();
    assert.throws(() => migrateFiscalConfigurationRevision(second.a, second.b), /FISCAL_CONFIGURATION_AUDIT_PAIR_MISMATCH/);

    const third = fixture(t);
    third.b.prepare("INSERT INTO audit_staged_metadata VALUES('pending','fixture-profile-11','2026-11-01',20)").run();
    assert.throws(() => migrateFiscalConfigurationRevision(third.a, third.b), /FISCAL_CONFIGURATION_AUDIT_PUBLICATION_PENDING/);

    const fourth = fixture(t);
    const dbProxy = new Proxy(fourth.a, {
        get(target, prop) {
            const value = Reflect.get(target, prop, target);
            if (prop === "exec") {
                return (sql) => {
                    if (/CREATE TABLE sale_fiscal_tax_lines\b/i.test(sql)) throw new Error("SIMULATED_FISCAL_DDL_FAILURE");
                    return target.exec(sql);
                };
            }
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
    assert.throws(() => migrateFiscalConfigurationRevision(dbProxy, fourth.b), /SIMULATED_FISCAL_DDL_FAILURE/);
    assert.equal(revision(fourth.a), FISCAL_CONFIGURATION_REVISIONS.from.schemaRevision);
    assert.equal(fourth.a.prepare("SELECT 1 FROM sqlite_master WHERE name='fiscal_profiles'").get(), undefined);
});
