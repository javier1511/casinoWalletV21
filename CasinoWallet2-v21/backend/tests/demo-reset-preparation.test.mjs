import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { initializeDatabase } from "../src/database/initializeDatabase.js";
import { readAuditSchema } from "../src/database/schemaDefinition.js";
import { insert } from "./helpers.mjs";
import preparation from "../scripts/preparar_pareja_demo.cjs";

const { prepareNewDemoPair } = preparation;
const stamp = { created_date: "2026-01-01", created_time: "10:00:00", updated_date: "2026-01-01", updated_time: "10:00:00" };
const hash = filename => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");

function syntheticPair(t, { demo = true, pending = false, samePair = true } = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-empty-demo-test-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const sourcePath = path.join(directory, "source.sqlite");
    const targetDirectory = path.join(directory, "demo-reset-new");
    const a = new Database(sourcePath);
    const b = new Database(sourcePath + ".audit.sqlite");
    try {
        a.pragma("foreign_keys = ON");
        initializeDatabase(a);
        const instance = a.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get();
        if (demo) a.prepare("INSERT INTO security_metadata VALUES('gateway_registry_imported','demo-clean:2026-01-01T10:00:00.000Z')").run();
        const user = insert(a, "users", { username: "test-admin", password: "fixture-hash-not-a-real-password", role: "admin", ...stamp });
        const client = insert(a, "clients", { nombre: "QA sólo prueba", celular: "SIM-123", curp: "SIM-123", nacimiento: "2000-01-01", genero: "M", registro: "2026-01-01", hora: "10:00:00", card_uid: "AAAA0001", balance: 100, promotion_balance: 25, promotion_withdrawable_balance: 8, courtesy_balance: 5, ...stamp });
        a.prepare("INSERT INTO client_card_security(client_id,card_uid,status,pin_hash,pin_salt,updated_by,updated_at) VALUES(?,'AAAA0001','revoked','fixture-hash','fixture-salt',?,CURRENT_TIMESTAMP)").run(client, user);
        const gateway = insert(a, "gateways", { device_id: "demo-gw-001", name: "QA Gateway", authorization_status: "authorized", authorized_at: "2026-01-01", authorized_by: user, connection_status: "online", ...stamp });
        insert(a, "gateway_credentials", { device_id: "demo-gw-001", assigned_ip: "10.42.0.1", assigned_port: 3001, secret_encrypted: "fixture-ciphertext" });
        insert(a, "gateway_provisioning", { gateway_id: gateway, secret_encrypted: "fixture-ciphertext", assigned_ip: "10.42.0.1", report_json: "{}", reported_at: 10000 });
        const machine = insert(a, "machines", { gateway_id: gateway, machine_code: "QA001", zone: "QA ZONA", name: "QLAB", serial_number: "QLAB01", status: "connected", sas_online: 1, denomination: 1, ...stamp });
        insert(a, "gateway_provisioning_transfers", { gateway_id: gateway, previous_binding_json: "{}", target_serial: "QLAB01", reason: "Fixture demo", approved_by: user, completed_at: "2026-01-01" });
        const businessDay = insert(a, "business_days", { business_date: "2026-01-01", opening_time: "10:00:00", status: "open", opened_by_user_id: user, ...stamp });
        const cashier = insert(a, "cashier_sessions", { business_day_id: businessDay, user_id: user, opening_time: "10:00:00", status: "open", ...stamp });
        insert(a, "sales", { business_day_id: businessDay, cashier_session_id: cashier, user_id: user, client_id: client, nombre: "QA sólo prueba", card_uid: "AAAA0001", business_date: "2026-01-01", client_register_date: "2026-01-01", client_birth_date: "2000-01-01", client_gender: "M", usuario: "test-admin", fecha_real: "2026-01-01", hora_real: "10:00:00", efectivo: 100, ...stamp });
        insert(a, "machine_sessions", { machine_id: machine, client_id: client, business_date: "2026-01-01", status: pending ? "active" : "completed", denomination: 1, started_date: "2026-01-01", started_time: "10:00:00", ...stamp });
        insert(a, "balance_wagering_rules", { enabled: 1, multiplier_tenths: 10, user_id: user });
        b.exec(readAuditSchema());
        b.prepare("INSERT INTO audit_metadata(singleton,generation,source_instance_id,synchronized_at,published_at,schema_version) VALUES(1,'demo-previous',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,20)").run(samePair ? instance : "unrelated-instance");
    } finally { a.close(); b.close(); }
    return { sourcePath, demoRoot: directory, targetDirectory };
}

test("preparar una nueva demo sólo importa catálogos, no saldos/autoridades/operaciones ni la proyección histórica", async t => {
    const fixture = syntheticPair(t);
    const sourceA = hash(fixture.sourcePath), sourceB = hash(fixture.sourcePath + ".audit.sqlite");
    const res = await prepareNewDemoPair(fixture);
    assert.equal(res.estado, "DEMO_PREPARADA_NO_ACTIVADA");
    assert.equal(res.sourceNotice.openBusinessDays, 1);
    assert.equal(res.sourceNotice.openCashiers, 1);
    assert.equal(res.sourceNotice.clientsWithBalance, 1);
    assert.equal(res.sourceNotice.recordedSales, 1);
    assert.notEqual(res.instance, res.source.instance);
    assert.equal(hash(fixture.sourcePath), sourceA);
    assert.equal(hash(fixture.sourcePath + ".audit.sqlite"), sourceB);
    const a = new Database(res.target, { readonly: true, fileMustExist: true });
    const b = new Database(res.targetB, { readonly: true, fileMustExist: true });
    try {
        assert.deepEqual(a.prepare("SELECT balance,promotion_balance,promotion_withdrawable_balance,courtesy_balance FROM clients").get(), { balance: 0, promotion_balance: 0, promotion_withdrawable_balance: 0, courtesy_balance: 0 });
        assert.equal(a.prepare("SELECT status FROM client_card_security").pluck().get(), "revoked");
        assert.deepEqual(a.prepare("SELECT authorization_status,connection_status,authorized_by FROM gateways").get(), { authorization_status: "pending", connection_status: "offline", authorized_by: null });
        assert.deepEqual(a.prepare("SELECT status,sas_online,gateway_id,zone FROM machines").get(), { status: "disconnected", sas_online: 0, gateway_id: 1, zone: "QA ZONA" });
        assert.deepEqual(a.prepare("SELECT secret_encrypted,report_json,reported_at FROM gateway_provisioning").get(), { secret_encrypted: "fixture-ciphertext", report_json: null, reported_at: null });
        assert.equal(a.prepare("SELECT COUNT(*) FROM users").pluck().get(), 1);
        for (const table of ["sales", "machine_sessions", "wallet_transactions", "business_days", "cashier_sessions", "fiscal_profiles", "balance_wagering_rules", "gateway_provisioning_transfers", "loyalty_events", "rule_event_outbox"]) assert.equal(a.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0, table);
        assert.equal(a.prepare("SELECT last_client_id FROM promotion_automation_state WHERE id=1").pluck().get(), 1);
        assert.equal(b.prepare("SELECT COUNT(*) FROM audit_metadata").pluck().get(), 0);
        assert.equal(b.prepare("SELECT COUNT(*) FROM audit_records").pluck().get(), 0);
        assert.equal(a.pragma("integrity_check", { simple: true }), "ok");
        assert.equal(b.pragma("integrity_check", { simple: true }), "ok");
        assert.deepEqual(a.pragma("foreign_key_check"), []);
        assert.deepEqual(b.pragma("foreign_key_check"), []);
        assert.equal(fs.existsSync(path.join(fixture.targetDirectory, "PREPARACION_INCOMPLETA.txt")), false);
    } finally { a.close(); b.close(); }
    await assert.rejects(() => prepareNewDemoPair(fixture), /nunca se sobrescriben/);
});

test("rechaza una base sin procedencia demo, una pareja A/B que no coincide y una sesión no liquidada antes de crear destino", async t => {
    for (const [options, reason] of [[{ demo: false }, /no identificado como demo/], [{ samePair: false }, /pareja anterior no tiene una publicación coherente/], [{ pending: true }, /Concilia antes/]]) {
        const fixture = syntheticPair(t, options);
        const sourceA = hash(fixture.sourcePath), sourceB = hash(fixture.sourcePath + ".audit.sqlite");
        await assert.rejects(() => prepareNewDemoPair(fixture), reason);
        assert.equal(fs.existsSync(fixture.targetDirectory), false);
        assert.equal(hash(fixture.sourcePath), sourceA);
        assert.equal(hash(fixture.sourcePath + ".audit.sqlite"), sourceB);
    }
});

test("prepara la nueva demo cuando A/B están abiertas en WAL, sin bloquear ni reconfigurar el origen", async t => {
    const fixture = syntheticPair(t);
    const a = new Database(fixture.sourcePath);
    const b = new Database(fixture.sourcePath + ".audit.sqlite");
    try {
        for (const db of [a, b]) {
            db.pragma("journal_mode = WAL");
            db.pragma("wal_autocheckpoint=0");
        }
        a.prepare("UPDATE clients SET nombre='Perfil sintético de WAL',balance=125").run();
        b.prepare("UPDATE audit_metadata SET synchronized_at='2026-01-01T11:00:00Z'").run();
        assert.ok(fs.statSync(fixture.sourcePath + "-wal").size > 0);
        assert.ok(fs.statSync(fixture.sourcePath + ".audit.sqlite-wal").size > 0);
        const res = await prepareNewDemoPair(fixture);
        assert.equal(res.source.readOnly, true);
        assert.equal(res.source.mayContinueChanging, true);
        assert.equal(res.source.auditCutoff, "2026-01-01T11:00:00Z");
        const demo = new Database(res.target, { readonly: true, fileMustExist: true });
        try {
            assert.deepEqual(demo.prepare("SELECT nombre,balance FROM clients").get(), { nombre: "Perfil sintético de WAL", balance: 0 });
            assert.equal(a.prepare("SELECT balance FROM clients").pluck().get(), 125);
            a.prepare("UPDATE gateways SET connection_status='online',last_seen_at=CURRENT_TIMESTAMP").run();
            assert.equal(a.prepare("SELECT connection_status FROM gateways").pluck().get(), "online");
            assert.equal(demo.prepare("SELECT connection_status FROM gateways").pluck().get(), "offline");
        } finally { demo.close(); }
    } finally { a.close(); b.close(); }
});
