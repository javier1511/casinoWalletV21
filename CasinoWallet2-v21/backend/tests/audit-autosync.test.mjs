import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-audit-autosync-"));
process.env.CASINO_DB_PATH = path.join(directory, "production.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";

const { default: db } = await import("../src/database/db.js");
const { startAutomaticAuditSync } = await import("../src/audit/auditSyncRunner.js");
const { getAuditStatus, withAuditSnapshot } = await import("../src/audit/auditSnapshot.js");
const { schemaStatement } = await import("../src/database/schemaDefinition.js");

after(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

async function waitForPublication(previous) {
    for (let attempt = 0; attempt < 100; attempt++) {
        const status = getAuditStatus();
        if (status.generation && status.generation !== previous) return status;
        await delay(40);
    }
    assert.fail("No se publicó una generación nueva");
}

test("la sincronización automática actualiza la misma sesión y omite escrituras fuera de la proyección", async () => {
    const day = "2026-11-19";
    const time = "16:00:00";
    const stamp = { created_date: day, created_time: time, updated_date: day, updated_time: time };
    const userId = insert(db, "users", { username: "audit sync", role: "superadmin", password: "fixture", ...stamp });
    const clientId = insert(db, "clients", { nombre: "Cliente", celular: "test", curp: "test", nacimiento: "1990-01-01",
        genero: "M", registro: day, hora: time, card_uid: "AUDIT0001", ...stamp });
    const gatewayId = insert(db, "gateways", { device_id: "AUDIT-GATEWAY", name: "Audit", ...stamp });
    const machineId = insert(db, "machines", { machine_code: "AUDIT", name: "Auditoría", gateway_id: gatewayId,
        sas_address: 2, ...stamp });
    const sessionId = insert(db, "machine_sessions", { machine_id: machineId, client_id: clientId, business_date: day,
        status: "active", denomination: 0.25, started_date: day, started_time: time, ...stamp });
    // Sólo esta base temporal recrea la cola anterior para probar su migración.
    const legacyQueue = schemaStatement("audit_publication_queue")
        .replace(/(actor_id\s+INTEGER)(\s+REFERENCES)/i, "$1 NOT NULL$2");
    db.transaction(() => {
        db.exec("DROP INDEX audit_only_one_pending_publication; DROP TABLE audit_publication_queue");
        db.exec(legacyQueue);
        db.exec(schemaStatement("audit_only_one_pending_publication", "index"));
    }).immediate();
    assert.equal(db.pragma("table_info(audit_publication_queue)").find(column => column.name === "actor_id").notnull, 1);
    db.prepare(`INSERT INTO audit_publication_queue
        (id, operation, actor_id, request_key, request_hash, source_instance_id, created_at, published_at)
        VALUES ('legacy', 'sync', ?, 'key', 'hash', (SELECT value FROM security_metadata WHERE key = 'instance_id'), ?, ?)`)
        .run(userId, day, day);

    const readSession = () => withAuditSnapshot((copy) => copy.prepare(`
        SELECT status, payload_json FROM audit_records WHERE record_type = 'machine_sessions' AND record_id = ?
    `).get(String(sessionId)));

    const stop = startAutomaticAuditSync(35);
    try {
        const first = await waitForPublication(null);
        assert.ok(first.synchronizedAt);
        assert.equal(readSession().status, "active");
        assert.equal(db.prepare("SELECT actor_id FROM audit_publication_queue WHERE id = 'legacy'").pluck().get(), userId);
        assert.equal(db.prepare("SELECT actor_id FROM audit_publication_queue WHERE id = ?").pluck().get(first.generation), null);

        db.prepare("UPDATE gateways SET last_ip = '127.0.0.2' WHERE id = ?").run(gatewayId);
        await delay(300);
        assert.equal(getAuditStatus().generation, first.generation);

        db.prepare("UPDATE gateways SET connection_status = 'online' WHERE id = ?").run(gatewayId);
        const roomUpdate = await waitForPublication(first.generation);
        assert.equal(withAuditSnapshot((copy) => copy.prepare(`
            SELECT connection_status FROM audit_report_gateways WHERE id = ?
        `).pluck().get(gatewayId)), "online");
        assert.equal(roomUpdate.recordCount, first.recordCount);

        db.prepare("UPDATE machine_sessions SET status = 'completed', coin_in_amount = 20 WHERE id = ?").run(sessionId);
        const next = await waitForPublication(roomUpdate.generation);
        assert.equal(readSession().status, "completed");
        assert.equal(JSON.parse(readSession().payload_json).coin_in_amount, 20);
        assert.equal(next.recordCount, first.recordCount);
    } finally {
        await stop();
    }
});
