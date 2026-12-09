import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { readReceiptTemplates20261203Schema, readAuditSchema } from "../src/database/schemaDefinition.js";
import { migrateClientEmailRevision, CLIENT_EMAIL_REVISIONS } from "../src/database/migrations/clientEmailRevision.js";

function fixture(t) {
    const a = new Database(":memory:");
    const b = new Database(":memory:");
    t.after(() => { a.close(); b.close(); });
    a.pragma("foreign_keys=ON");
    b.pragma("foreign_keys=ON");
    a.exec(readReceiptTemplates20261203Schema());
    b.exec(readAuditSchema());
    a.pragma("user_version=20");
    const instance = randomUUID();
    const from = CLIENT_EMAIL_REVISIONS.from;
    const set = a.prepare("INSERT INTO security_metadata(key,value) VALUES (?,?)");
    for (const [key, value] of Object.entries({
        instance_id: instance,
        schema_family: "CasinoWallet2/v20",
        schema_revision: from.schemaRevision,
        audit_schema_revision: from.auditSchemaRevision,
    })) {
        set.run(key, value);
    }
    a.exec(`
        INSERT INTO promotion_automation_state(id,last_client_id) VALUES(1,1);
        INSERT INTO users(id,username,password,role,created_date,created_time,updated_date,updated_time)
            VALUES(1,'lab','hash','admin','2026-12-03','10:00:00','2026-12-03','10:00:00');
        INSERT INTO clients(id,nombre,celular,curp,nacimiento,genero,registro,hora,card_uid,balance,created_date,created_time,updated_date,updated_time)
            VALUES(1,'CLIENTE SINTETICO','8100001234','OELM920514MDFRNR00','1992-05-14','F','2026-12-03','10:00:00','AABBCCDD',125,'2026-12-03','10:00:00','2026-12-03','10:00:00');
    `);
    b.prepare("INSERT INTO audit_metadata VALUES(1,'gen',?,'2026-12-03','2026-12-03',20)").run(instance);
    b.prepare("INSERT INTO audit_report_metadata VALUES(1,12,'hash-lab')").run();
    return { a, b, instance };
}

test("migración aditiva clients.email conserva identidad, saldos, registros y Base B intacta", (t) => {
    const { a, b, instance } = fixture(t);
    const bBefore = b.serialize();
    assert.throws(() => initializeDatabase(a), /BASE_SCHEMA_REQUIERE_NUEVA_PAREJA/);
    const result = migrateClientEmailRevision(a, b);
    assert.equal(result.instanceId, instance);
    assert.equal(result.previousRowsPreserved, true);
    assert.equal(result.auditPreserved, true);
    assert.deepEqual(result.addedColumns, ["clients.email"]);
    const migratedClient = a.prepare("SELECT id, nombre, celular, email, balance FROM clients WHERE id=1").get();
    assert.deepEqual(migratedClient, {
        id: 1,
        nombre: "CLIENTE SINTETICO",
        celular: "8100001234",
        email: null,
        balance: 125,
    });
    assert.deepEqual(b.serialize(), bBefore);
    assert.doesNotThrow(() => initializeDatabase(a));
    assert.throws(() => migrateClientEmailRevision(a, b), /SOURCE_REVISION_NOT_SUPPORTED/);
});
