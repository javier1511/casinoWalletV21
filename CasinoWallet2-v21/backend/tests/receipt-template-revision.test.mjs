import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { readFiscal20261202Schema, readAuditSchema } from "../src/database/schemaDefinition.js";
import { migrateReceiptTemplateRevision, RECEIPT_TEMPLATE_REVISIONS, expectedReceiptTemplateAdditions } from "../src/database/migrations/receiptTemplateRevision.js";
import { migrateClientEmailRevision } from "../src/database/migrations/clientEmailRevision.js";

function fixture(t){
    const a=new Database(":memory:"), b=new Database(":memory:");
    t.after(()=>{a.close();b.close();});
    a.pragma("foreign_keys=ON");b.pragma("foreign_keys=ON");
    a.exec(readFiscal20261202Schema());b.exec(readAuditSchema());a.pragma("user_version=20");
    const instance=randomUUID(),from=RECEIPT_TEMPLATE_REVISIONS.from;
    const set=a.prepare("INSERT INTO security_metadata(key,value) VALUES (?,?)");
    for(const [key,value] of Object.entries({instance_id:instance,schema_family:"CasinoWallet2/v20",schema_revision:from.schemaRevision,audit_schema_revision:from.auditSchemaRevision})) set.run(key,value);
    a.exec(`INSERT INTO promotion_automation_state(id,last_client_id) VALUES(1,1);
        INSERT INTO users(id,username,password,role,created_date,created_time,updated_date,updated_time) VALUES(1,'lab','hash-prueba','admin','2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO clients(id,nombre,celular,curp,nacimiento,genero,registro,hora,card_uid,balance,created_date,created_time,updated_date,updated_time) VALUES(1,'CLIENTE SINTETICO','0000000000','LAB-001','1990-01-01','M','2026-12-03','10:00:00','AABBCCDD',125,'2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO gateways(id,device_id,name,authorization_status,created_date,created_time,updated_date,updated_time) VALUES(1,'GATEWAY-LAB','Laboratorio','authorized','2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO business_days(id,business_date,opening_time,status,opened_by_user_id,created_date,created_time,updated_date,updated_time) VALUES(1,'2026-12-03','10:00:00','open',1,'2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO cashier_sessions(id,business_day_id,user_id,opening_time,status,created_date,created_time,updated_date,updated_time) VALUES(1,1,1,'10:00:00','open','2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO sales(id,business_day_id,cashier_session_id,user_id,client_id,nombre,card_uid,business_date,client_register_date,client_birth_date,client_gender,usuario,fecha_real,hora_real,efectivo,status,created_date,created_time,updated_date,updated_time) VALUES(1,1,1,1,1,'CLIENTE SINTETICO','AABBCCDD','2026-12-03','2026-12-03','1990-01-01','M','lab','2026-12-03','10:00:00',125,'active','2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO digital_receipts(sale_id,folio,snapshot_json,created_at) VALUES(1,'LAB-001','{"saleId":1,"folio":"LAB-001","amounts":{"efectivo":125}}','2026-12-03T10:00:00Z');`);
    b.prepare("INSERT INTO audit_metadata VALUES(1,'gen',?,'2026-12-03','2026-12-03',20)").run(instance);
    b.prepare("INSERT INTO audit_report_metadata VALUES(1,12,'hash-lab')").run();
    b.exec(`INSERT INTO audit_clients VALUES(1,'CLIENTE SINTETICO'); INSERT INTO audit_records VALUES('digital_receipts','1',1,'2026-12-03','active','sale:1','{"folio":"LAB-001","amounts":{"efectivo":125}}',1);`);
    return {a,b,instance};
}
test("migración aditiva de plantillas conserva identidad, saldos, folios y publicación B",t=>{
    const {a,b,instance}=fixture(t);const bBefore=b.serialize();
    const receiptBefore=a.prepare("SELECT * FROM digital_receipts").all();
    const customerBefore=a.prepare("SELECT * FROM clients").all();
    const gatewayBefore=a.prepare("SELECT * FROM gateways").all();
    assert.throws(()=>initializeDatabase(a),/BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    const result=migrateReceiptTemplateRevision(a,b);
    assert.equal(result.instanceId,instance);assert.equal(result.previousRowsPreserved,true);assert.equal(result.auditPreserved,true);
    assert.deepEqual([...result.addedObjects], [...expectedReceiptTemplateAdditions]);
    assert.equal(a.prepare("SELECT COUNT(*) FROM receipt_template_versions").pluck().get(),0);
    assert.equal(a.prepare("SELECT COUNT(*) FROM receipt_template_audit").pluck().get(),0);
    assert.deepEqual(a.prepare("SELECT * FROM digital_receipts").all(),receiptBefore);
    assert.deepEqual(a.prepare("SELECT * FROM clients").all(),customerBefore);
    assert.deepEqual(a.prepare("SELECT * FROM gateways").all(),gatewayBefore);
    assert.deepEqual(b.serialize(),bBefore);
    assert.equal(a.prepare("SELECT value FROM security_metadata WHERE key='schema_revision'").pluck().get(), RECEIPT_TEMPLATE_REVISIONS.to.schemaRevision);
    assert.throws(()=>migrateReceiptTemplateRevision(a,b),/SOURCE_REVISION_NOT_SUPPORTED/);
    migrateClientEmailRevision(a, b);
    assert.doesNotThrow(()=>initializeDatabase(a));
});
test("migración rechaza huella incompatible, pareja ajena y publicación pendiente sin crear tablas",t=>{
    for(const [alter,expected] of [
        [({a})=>a.prepare("UPDATE security_metadata SET value='otra' WHERE key='schema_revision'").run(),/SOURCE_REVISION_NOT_SUPPORTED/],
        [({b})=>b.prepare("UPDATE audit_metadata SET source_instance_id='otra'").run(),/AUDIT_PAIR_MISMATCH/],
        [({b})=>b.prepare("INSERT INTO audit_staged_metadata VALUES('pending','gen','2026-12-03',20)").run(),/AUDIT_PUBLICATION_PENDING/],
    ]){
        const pair=fixture(t);alter(pair);const beforeA=pair.a.serialize(),beforeB=pair.b.serialize();
        assert.throws(()=>migrateReceiptTemplateRevision(pair.a,pair.b),expected);
        assert.deepEqual(pair.a.serialize(),beforeA);assert.deepEqual(pair.b.serialize(),beforeB);
    }
});
