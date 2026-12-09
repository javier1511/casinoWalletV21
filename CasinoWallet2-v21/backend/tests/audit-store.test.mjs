import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-audit-"));
const productionPath = path.join(directory, "production.sqlite");
process.env.CASINO_DB_PATH = productionPath;
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-fixture-only-audit-card-digest-secret";
const { default: db } = await import("../src/database/db.js");
const store = await import("../src/audit/auditStore.service.js");
const { stageProjection } = await import("../src/audit/auditDatabase.js");
const { extractReportProjection, installReportViews, reportCardDigest, reportProjectionIsCurrent,
    stageReportProjection, publishReportProjection } = await import("../src/audit/auditReportProjection.js");
const { initializeAuditSnapshot } = await import("../src/audit/auditSnapshot.js");
const { runAuditSync } = await import("../src/audit/auditSyncRunner.js");
const { createReceipt } = await import("../src/services/digitalReceipts.service.js");
after(() => {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

const time = "16:00:00";
const searchStartDate = "2026-11-01";
const searchEndDate = "2026-11-30";
const startDate = "2026-11-10";
const endDate = "2026-11-12";
const stamp = (day = startDate) => ({ created_date: day, created_time: time, updated_date: day, updated_time: time });
const userId = insert(db, "users", { username: "audit test", password: "test only", role: "superadmin", ...stamp() });
const actor = { id: userId, username: "audit test" };

function client(name, suffix) {
    return insert(db, "clients", { nombre: name, celular: `test${suffix}`, curp: `test${suffix}`,
        nacimiento: "1990-01-01", genero: "M", registro: searchStartDate, hora: time,
        card_uid: `TEST00${suffix}`, ...stamp() });
}

const a = client("Cliente A", "11");
const b = client("Cliente B", "22");
const salesDays = new Map();

function sale(clientId, day, amount, { receipt = false, split = false, replacementFee = 0 } = {}) {
    if (!salesDays.has(day)) {
        const businessDayId = insert(db, "business_days", { business_date: day, opening_time: time,
            status: "closed", opened_by_user_id: userId, ...stamp(day) });
        const cashierSessionId = insert(db, "cashier_sessions", { business_day_id: businessDayId,
            user_id: userId, opening_time: time, status: "closed", ...stamp(day) });
        salesDays.set(day, { business_day_id: businessDayId, cashier_session_id: cashierSessionId });
    }
    const id = insert(db, "sales", { ...salesDays.get(day), user_id: userId, client_id: clientId,
        nombre: "Cliente", card_uid: "SECRETO-1234", business_date: day, client_register_date: searchStartDate,
        client_birth_date: "1990-01-01", client_gender: "M", usuario: actor.username,
        fecha_real: day, hora_real: time, efectivo: amount, reposicion_tarjeta: replacementFee, ...stamp(day) });
    if (split) {
        insert(db, "sale_deposit_breakdown", { sale_id: id, gross_cents: amount * 100,
            base_cents: amount * 75, reserve_cents: amount * 7.5, custody_cents: amount * 67.5 });
    }
    return { id, receipt: receipt ? createReceipt(id) : null };
}

function exclusions(clientIds, from = startDate, to = endDate) {
    return { clientIds, searchStartDate, searchEndDate, startDate: from, endDate: to };
}

function request(scope, preview, reason, idempotencyKey) {
    return { ...scope, generation: preview.generation, fingerprint: preview.fingerprint, reason, idempotencyKey };
}

function record(type, id) {
    return store.withAuditSnapshot((database) => database.prepare(`
        SELECT * FROM audit_records WHERE record_type = ? AND record_id = ?
    `).get(type, String(id)));
}

test("los reportes requieren una publicación compatible y las columnas de A son obligatorias", () => {
    const legacyCopy = new Database(":memory:");
    const invalidSource = new Database(":memory:");
    try {
        legacyCopy.exec("CREATE TABLE audit_metadata (generation TEXT); INSERT INTO audit_metadata VALUES ('legacy')");
        assert.throws(() => installReportViews(legacyCopy), { code: "AUDIT_REPORT_PROJECTION_UNAVAILABLE", status: 503 });
        invalidSource.exec("CREATE TABLE sales (id INTEGER, user_id INTEGER)");
        assert.throws(() => extractReportProjection(invalidSource), { code: "SQLITE_ERROR" });
    } finally {
        legacyCopy.close();
        invalidSource.close();
    }
});

test("la proyección B sustituye solamente tablas generadas de perfiles faltantes u obsoletos", () => {
    const copy = new Database(":memory:");
    try {
        copy.pragma("foreign_keys=ON");
        initializeAuditSnapshot(copy);
        const generation = "synthetic-profile";
        copy.prepare("INSERT INTO audit_staged_metadata (generation,synchronized_at,schema_version) VALUES (?,?,20)")
            .run(generation, "2026-11-26T00:00:00Z");
        const projection = extractReportProjection(db);
        copy.transaction(() => {
            stageReportProjection(copy, generation, projection);
            publishReportProjection(copy, generation);
        }).immediate();
        assert.equal(reportProjectionIsCurrent(copy, projection), true);
        installReportViews(copy);
        const original = copy.prepare("SELECT COUNT(*) FROM sales").pluck().get();
        // Estas alteraciones afectan exclusivamente a la copia en memoria.
        copy.exec(`DROP TABLE audit_report_sales;
            CREATE TABLE audit_report_old_profile (obsolete TEXT) STRICT;
            INSERT INTO audit_report_old_profile VALUES ('synthetic');
            CREATE TABLE demo_note (value TEXT) STRICT;
            INSERT INTO demo_note VALUES ('conservar');`);
        assert.equal(reportProjectionIsCurrent(copy, projection), false);
        assert.throws(() => installReportViews(copy), { code: "AUDIT_REPORT_PROJECTION_UNAVAILABLE", status: 503 });
        copy.transaction(() => publishReportProjection(copy, generation)).immediate();
        installReportViews(copy);
        assert.equal(reportProjectionIsCurrent(copy, projection), true);
        assert.equal(copy.prepare("SELECT COUNT(*) FROM sales").pluck().get(), original);
        assert.equal(copy.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_report_old_profile'").get(), undefined);
        assert.equal(copy.prepare("SELECT value FROM demo_note").pluck().get(), "conservar");
        assert.ok(copy.prepare("SELECT 1 FROM sqlite_master WHERE name='audit_report_metadata'").get());
    } finally {
        copy.close();
    }
});

test("publicación, exclusión independiente, archivo, solapamiento, sincronización y recuperación", async () => {
    assert.equal(store.getAuditStatus().generation, null);
    assert.throws(() => store.searchAuditClients({ startDate, endDate }), { code: "AUDIT_SNAPSHOT_UNAVAILABLE" });
    const outside = sale(a, searchStartDate, 100);
    const selected = sale(a, startDate, 5500, { split: true, receipt: true });
    const second = sale(a, endDate, 200, { replacementFee: 75.5 });
    const other = sale(b, startDate, 400);
    const originalSales = db.prepare("SELECT * FROM sales ORDER BY id").all();

    const synchronization = runAuditSync(actor);
    await assert.rejects(runAuditSync(actor), { code: "AUDIT_SYNC_IN_PROGRESS" });
    const first = await synchronization;
    assert.equal(first.recordCount, 8);
    const storedTicket = JSON.parse(record("digital_receipts", selected.id).payload_json);
    assert.equal(storedTicket.folio, selected.receipt.folio);
    assert.equal(storedTicket.deposit.custody, 3712.50);
    assert.equal(JSON.parse(record("digital_receipts", outside.id).payload_json).reconstructed, true);
    assert.equal(db.prepare("SELECT COUNT(*) FROM digital_receipts").pluck().get(), 1);
    store.withAuditSnapshot((copy) => {
        for (const table of ["users", "web_sessions", "client_card_security", "sales", "audit_exclusion_items"]) {
            assert.equal(copy.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name = ?").pluck().get(table), 0);
        }
        assert.equal(copy.prepare("SELECT COUNT(*) FROM audit_records WHERE instr(payload_json, 'SECRETO-1234') > 0").pluck().get(), 0);
        installReportViews(copy);
        assert.deepEqual(copy.prepare("SELECT id, card_uid, curp, nacimiento FROM clients WHERE card_uid_hash = ?")
            .get(reportCardDigest("TEST0011")), { id: a, card_uid: null, curp: null, nacimiento: null });
        assert.deepEqual(copy.prepare("SELECT id, username FROM users WHERE id = ?").get(userId), actor);
        assert.throws(() => copy.prepare("SELECT password FROM users"), { code: "SQLITE_ERROR" });
    });
    const empty = { clients: [], records: [] };
    const capturedAt = new Date().toISOString();
    stageProjection("candidate-a", empty, capturedAt, first.generation);
    stageProjection("candidate-b", empty, capturedAt, first.generation);
    store.withAuditSnapshot((copy) => {
        assert.equal(copy.prepare("SELECT COUNT(*) FROM audit_staged_metadata").pluck().get(), 2);
        assert.equal(copy.prepare("SELECT COUNT(*) FROM audit_records").pluck().get(), 8);
    });
    const clients = store.searchAuditClients({ startDate: searchStartDate, endDate: searchEndDate });
    assert.deepEqual(clients.rows.map(({ clientId }) => clientId), [a, b]);
    const scope = exclusions([a]);
    const exactScope = { ...scope, recordKeys: [`sales:${selected.id}`] };
    const exact = store.previewAuditExclusion(exactScope);
    const affectedKeys = exact.clients[0].records.map(({ recordType, recordId }) => `${recordType}:${recordId}`);
    assert.deepEqual(affectedKeys.sort(), [`digital_receipts:${selected.id}`, `sales:${selected.id}`]);
    assert.throws(() => store.previewAuditExclusion({ ...scope, recordKeys: [`sales:${other.id}`] }),
        { code: "AUDIT_RECORD_SELECTION_CHANGED" });
    const preview = store.previewAuditExclusion(scope);
    assert.equal(preview.summary.records, 4);
    assert.equal(preview.summary.depositCustody, 3912.50);
    assert.equal(preview.summary.replacementFees, 75.5);
    const details = store.listAuditExclusionPreviewDetails({ ...scope, clientId: a, generation: preview.generation,
        fingerprint: preview.fingerprint, limit: 1, offset: 2 });
    assert.equal(details.total, 4);
    assert.equal(details.rows.length, 1);
    const body = request(scope, preview, "Exclusión de prueba", "first-exclusion");
    await assert.rejects(store.applyAuditExclusion(body, actor, () => false), { code: "AUDIT_EXCLUSION_PERMISSION_REQUIRED" });
    assert.equal(store.listAuditExclusions().total, 0);

    // Un fallo de B deja el archivo en A y la generación anterior visible.
    const snapshot = new Database(`${productionPath}.audit.sqlite`);
    snapshot.exec(`CREATE TRIGGER simulate_publication_error BEFORE UPDATE OF visible ON audit_records
        WHEN NEW.visible = 0 BEGIN SELECT RAISE(ABORT, 'simulated B failure'); END`);
    await assert.rejects(store.applyAuditExclusion(body, actor), /simulated B failure/);
    assert.equal(store.getAuditStatus().generation, first.generation);
    assert.equal(store.listAuditExclusions().total, 1);
    assert.equal(record("sales", selected.id).visible, 1);
    snapshot.exec("DROP TRIGGER simulate_publication_error");
    snapshot.close();

    const result = await store.applyAuditExclusion(body, actor);
    assert.equal(result.replayed, true);
    assert.equal(record("sales", selected.id).visible, 0);
    assert.equal(record("sales", outside.id).visible, 1);
    assert.equal(record("sales", other.id).visible, 1);
    assert.throws(() => stageProjection("old-candidate", empty, capturedAt, first.generation), { code: "AUDIT_SYNC_CONFLICT" });
    assert.equal(store.withAuditSnapshot((copy) => copy.prepare("SELECT COUNT(*) FROM audit_staged_metadata").pluck().get()), 0);
    assert.deepEqual(db.prepare("SELECT * FROM sales ORDER BY id").all(), originalSales);
    assert.equal(store.getAuditExclusion(result.lot.id).events.length, 1);

    const overlapping = exclusions([a, b], startDate, startDate);
    const overlapPreview = store.previewAuditExclusion(overlapping);
    assert.equal(overlapPreview.summary.records, 2);
    const overlap = await store.applyAuditExclusion(request(overlapping, overlapPreview, "Otro alcance", "next-exclusion"), actor);
    assert.equal(overlap.lot.recordCount, 4);
    assert.equal(store.listExcludedAuditRecords().summary.sales, 3);
    assert.equal(store.listExcludedAuditRecords().summary.replacementFees, 75.5);
    const byDay = store.listExcludedAuditRecords({ breakdown: "date", limit: 1, offset: 1 });
    assert.equal(byDay.total, 2);
    assert.equal(byDay.rows[0].businessDate, endDate);
    assert.equal(byDay.rows[0].sales, 1);
    assert.equal(byDay.rows[0].replacementFees, 75.5);
    const byClient = store.listExcludedAuditRecords({ breakdown: "client" });
    assert.equal(byClient.total, 2);
    assert.equal(byClient.rows.reduce((total, row) => total + row.sales, 0), 3);

    const partial = { items: [{ recordType: "sales", recordId: String(selected.id) }] };
    const partialPreview = store.previewAuditRecovery(result.lot.id, { ...partial, limit: 1 });
    assert.equal(partialPreview.total, 2);
    assert.equal(partialPreview.summary.expanded, 1);
    assert.equal(partialPreview.summary.stillExcluded, 2);
    assert.equal(partialPreview.records.length, 1);
    const restore = request(partial, partialPreview, "Restauración parcial", "first-restoration");
    assert.equal((await store.applyAuditRecovery(result.lot.id, restore, actor)).lot.status, "partially_restored");
    assert.equal(record("sales", selected.id).visible, 0);

    const late = sale(a, endDate, 600);
    const eventsBeforeSync = store.getAuditExclusion(result.lot.id).events.length;
    const beforeLate = store.getAuditStatus().generation;
    const intermittent = new Database(`${productionPath}.audit.sqlite`);
    intermittent.exec(`CREATE TRIGGER simulate_snapshot_copy_error BEFORE INSERT ON audit_records
        BEGIN SELECT RAISE(ABORT, 'simulated sync failure'); END`);
    await assert.rejects(runAuditSync(actor), { code: "SQLITE_CONSTRAINT_TRIGGER", message: "simulated sync failure" });
    assert.equal(store.getAuditStatus().generation, beforeLate);
    assert.equal(record("sales", late.id), undefined);
    assert.equal(intermittent.prepare("SELECT COUNT(*) FROM audit_staged_metadata").pluck().get(), 1);
    const pendingRestore = store.previewAuditRecovery(result.lot.id);
    await assert.rejects(
        store.applyAuditRecovery(result.lot.id,
            request({}, pendingRestore, "Recuperación durante sincronización", "pending-restoration"), actor),
        { code: "AUDIT_SYNC_PUBLICATION_PENDING" },
    );
    intermittent.exec("DROP TRIGGER simulate_snapshot_copy_error");
    intermittent.close();
    await runAuditSync(actor);
    assert.equal(record("sales", late.id).visible, 1);
    assert.equal(record("sales", second.id).visible, 0);
    assert.equal(store.getAuditExclusion(result.lot.id).events.length, eventsBeforeSync);

    const undoOverlap = store.previewAuditRecovery(overlap.lot.id);
    const undo = await store.applyAuditRecovery(overlap.lot.id,
        request({}, undoOverlap, "Restaurar lote", "second-restoration"), actor);
    assert.equal(undo.lot.status, "restored");
    assert.equal(record("sales", selected.id).visible, 1);
    assert.equal(record("sales", other.id).visible, 1);
    await store.withAuditSnapshotAsync(async (copy, status) => {
        await store.synchronizeAudit(actor);
        assert.equal(copy.prepare("SELECT generation FROM audit_metadata").pluck().get(), status.generation);
        assert.notEqual(store.getAuditStatus().generation, status.generation);
    });
    assert.equal(record("sales", selected.id).visible, 1);
    assert.equal(record("sales", late.id).visible, 1);
});

test("sesiones abiertas y dependencia a otra fecha conservan la última versión íntegra", async () => {
    const gateway = insert(db, "gateways", { device_id: "AUDIT-GATEWAY", name: "Auditoría", ...stamp() });
    const machine = insert(db, "machines", { machine_code: "AUDIT", name: "Auditoría", gateway_id: gateway,
        sas_address: 2, ...stamp() });
    const id = insert(db, "machine_sessions", { machine_id: machine, client_id: b, business_date: endDate,
        status: "active", denomination: 0.25, started_date: endDate, started_time: time, ...stamp(endDate) });
    const before = await store.synchronizeAudit(actor);
    const scope = exclusions([b], endDate, endDate);
    const pending = store.previewAuditExclusion(scope);
    assert.equal(pending.canApply, false);
    assert.match(pending.warnings[0], /sesión abierta/);
    db.prepare("UPDATE machine_sessions SET status = 'completed' WHERE id = ?").run(id);
    await store.synchronizeAudit(actor);
    const settled = store.previewAuditExclusion(scope);
    await assert.rejects(store.applyAuditExclusion(request(scope, pending, "Previa obsoleta", "stale-preview"), actor),
        { code: "AUDIT_PREVIEW_CHANGED" });
    const exclusion = await store.applyAuditExclusion(request(scope, settled, "Cierre completo", "settled-exclusion"), actor);
    assert.notEqual(exclusion.status.generation, before.generation);
    const nextDay = "2026-11-13";
    insert(db, "financial_recoveries", { id: "test-recovery", session_id: id, session_created_at: "fixture",
        machine_id: machine, client_id: b, business_date: nextDay, status: "queued", requested_by: userId,
        reason: "Nueva dependencia de otro día", created_at: nextDay, updated_at: nextDay });
    await assert.rejects(store.synchronizeAudit(actor), { code: "AUDIT_EXCLUDED_DEPENDENCY_CHANGED" });
    assert.equal(store.getAuditStatus().generation, exclusion.status.generation);
    assert.equal(record("machine_sessions", id).visible, 0);
    assert.equal(record("financial_recoveries", "test-recovery"), undefined);
});
