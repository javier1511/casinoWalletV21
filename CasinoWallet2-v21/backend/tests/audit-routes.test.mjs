import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-audit-routes-"));
Object.assign(process.env, {
    CASINO_FINANCIAL_TEST: "1",
    CASINO_DB_PATH: path.join(directory, "production.sqlite"),
    DOTENV_CONFIG_PATH: path.join(directory, "absent.env"),
    ALLOW_LEGACY_BEARER: "1",
    JWT_SECRET: "prueba-auditoria-temporal-token-separado",
    NODE_ENV: "test",
});
const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { createReceipt } = await import("../src/services/digitalReceipts.service.js");
const password = "Auditoria-Prueba-Aislada-123!";
const stamp = {
    created_date: "2026-11-01",
    created_time: "10:00:00",
    updated_date: "2026-11-01",
    updated_time: "10:00:00",
};

const users = Object.fromEntries(["admin", "auditor", "superadmin", "user", "moderator", "marketing", "systems"].map((role) => [
    role,
    insert(db, "users", { username: role, role, password: bcrypt.hashSync(password, 4), ...stamp }),
]));
const clients = ["Cliente A", "Cliente B"].map((name, index) => insert(db, "clients", {
    nombre: name,
    celular: `000000000${index}`,
    curp: `AUDITORIA0000000${index}`,
    nacimiento: "1990-01-01",
    genero: "M",
    registro: stamp.created_date,
    hora: stamp.created_time,
    card_uid: `0000000${index + 1}`,
    ...stamp,
}));
const saleFor = (clientId, date, amount) => {
    let dayId = db.prepare("SELECT id FROM business_days WHERE business_date = ?").get(date)?.id;
    if (!dayId) {
        dayId = insert(db, "business_days", {
            business_date: date,
            opening_time: "09:00:00",
            status: "closed",
            opened_by_user_id: users.admin,
            ...stamp,
        });
        insert(db, "cashier_sessions", {
            user_id: users.admin,
            business_day_id: dayId,
            opening_time: "09:00:00",
            status: "closed",
            ...stamp,
        });
    }
    const cashierSessionId = db.prepare("SELECT id FROM cashier_sessions WHERE business_day_id = ?")
        .get(dayId).id;
    return insert(db, "sales", {
        business_day_id: dayId,
        cashier_session_id: cashierSessionId,
        user_id: users.admin,
        client_id: clientId,
        nombre: "Cliente de prueba",
        card_uid: "00000001",
        business_date: date,
        client_register_date: stamp.created_date,
        client_birth_date: "1990-01-01",
        client_gender: "M",
        usuario: "admin",
        fecha_real: date,
        hora_real: stamp.created_time,
        efectivo: amount,
        ...stamp,
    });
};
const searchedSale = saleFor(clients[0], "2026-11-01", 20);
const selectedSale = saleFor(clients[0], "2026-11-03", 100);
const otherSale = saleFor(clients[1], "2026-11-03", 80);
const original = createReceipt(selectedSale);

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (entry.isFile()) {
            fs.unlinkSync(path.join(directory, entry.name));
        }
    }
    fs.rmdirSync(directory);
});

const request = async (route, { method = "GET", auth, body, headers = {} } = {}) => {
    const response = await fetch(`${origin}/api${route}`, {
        method,
        headers: {
            ...(auth ? { cookie: auth.cookie, "x-csrf-token": auth.csrfToken } : {}),
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
    });
    if (response.headers.get("content-type")?.includes("application/json")) {
        return { status: response.status, body: await response.json(), headers: response.headers };
    }
    return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
};

const signIn = async (username) => {
    const result = await request("/auth/signin", { method: "POST", body: { username, password } });
    assert.equal(result.status, 200);
    const cookie = result.headers.getSetCookie().at(-1).split(";")[0];
    return { cookie, csrfToken: result.body.csrfToken, token: result.body.token };
};
const reauth = async (auth) => {
    const result = await request("/auth/reauthenticate", {
        method: "POST", auth, body: { adminPassword: password },
    });
    assert.equal(result.status, 200);
};
const admin = await signIn("admin");
const auditor = await signIn("auditor");
const superadmin = await signIn("superadmin");
const reportPeriod = "?startDate=2026-11-01&endDate=2026-11-04";
const exclusion = {
    clientIds: [clients[0]],
    searchStartDate: "2026-11-01",
    searchEndDate: "2026-11-01",
    startDate: "2026-11-03",
    endDate: "2026-11-03",
};

const saleState = () => db.prepare("SELECT id, client_id, status, efectivo FROM sales ORDER BY id").all();

test("el auditor consulta reportes y solo el superadmin accede a los comprobantes históricos y Auditoría", async () => {
    assert.equal((await request("/audit/status")).status, 401);
    assert.equal((await request("/audit/status", { auth: admin })).status, 403);
    const report = `/audit/production/dailyReport${reportPeriod}`;
    assert.equal((await request(report)).status, 401);
    assert.equal((await request(report, { auth: admin })).status, 403);
    const empty = await request(report, { auth: auditor });
    assert.equal(empty.status, 503);
    assert.equal(empty.body.code, "AUDIT_SNAPSHOT_UNAVAILABLE");
    assert.equal(empty.body.message, "El reporte no está disponible por el momento.");
    assert.equal(auditor.token, undefined);
    assert.equal(superadmin.token, undefined);
    assert.equal((await request("/auth/session", { auth: auditor })).body.user.role, "auditor");
    for (const route of ["/sales/receipts", `/sales/${selectedSale}/receipt`, "/dailyReport", "/countRegisterClientes", "/machines"]) {
        assert.equal((await request(route, { auth: auditor })).status, 403, route);
    }
    for (const route of [
        "/audit/status", "/audit/clients", "/audit/tickets", `/audit/tickets/${selectedSale}`,
        `/audit/tickets/${selectedSale}/pdf`, "/audit/reports", "/audit/reports/facts",
        "/audit/reports/export/xlsx", "/audit/admin/exclusions", "/audit/admin/excluded/export/pdf",
        "/audit/production/sales/receipts", `/audit/production/sales/${selectedSale}/receipt`,
        `/audit/production/sales/${selectedSale}/receipt/pdf`,
    ]) {
        assert.equal((await request(route, { auth: auditor })).status, 403, route);
    }
    assert.equal((await request("/sales/receipts", { auth: admin })).status, 404);
    assert.equal((await request(`/sales/${selectedSale}/receipt`, { auth: admin })).status, 200);
    assert.equal((await request("/audit/tickets/pdf", { method: "POST", auth: auditor, body: {} })).status, 403);
    assert.equal((await request("/audit/tickets" + reportPeriod, { auth: superadmin })).body.code, "AUDIT_SNAPSHOT_UNAVAILABLE");
    for (const route of [
        "/sales/receipts", `/sales/${selectedSale}/receipt`, "/dailyReport" + reportPeriod,
        "/machines", "/analytics/health", "/cashier/currentSession", "/searchClient",
    ]) {
        assert.equal((await request(route, { auth: superadmin })).status, 403, route);
    }
    assert.equal((await request("/sales", { method: "POST", auth: superadmin, body: {} })).status, 403);
    assert.equal((await request("/auth/session", { auth: superadmin })).body.user.role, "superadmin");
    assert.equal((await request("/audit/admin/exclusions", { auth: superadmin })).status, 200);
    assert.equal((await request("/audit/admin/exclusions", { auth: admin })).status, 403);
    assert.equal((await request("/audit/exclusions", { method: "POST", auth: superadmin, body: exclusion })).body.code, "REAUTH_REQUIRED");
    assert.equal((await request("/audit/admin/sync", { method: "POST", auth: superadmin, body: {} })).body.code, "REAUTH_REQUIRED");
    assert.equal((await request("/audit/exclusions", { method: "POST", auth: auditor, body: exclusion })).status, 403);
});

test("solo el admin de producción puede crear usuarios de cualquier rol", async () => {
    const createUser = (auth, username, role) => request("/auth/signup", {
        method: "POST", auth, body: { username, role, password },
    });
    assert.equal((await createUser(undefined, "alta-anonima", "superadmin")).status, 401);
    assert.equal((await createUser(superadmin, "alta-no-permitida-superadmin", "user")).status, 403);
    for (const role of ["auditor", "user", "moderator", "marketing", "systems"]) {
        const auth = role === "auditor" ? auditor : await signIn(role);
        assert.equal((await createUser(auth, `no-permitido-${role}`, "user")).status, 403);
    }
    const selectRole = db.prepare("SELECT role FROM users WHERE username = ?").pluck();
    for (const role of Object.keys(users)) {
        const username = `alta-admin-${role}`;
        const result = await createUser(admin, username, role);
        assert.equal(result.status, 201, JSON.stringify(result.body));
        assert.equal(selectRole.get(username), role);
    }
    assert.equal((await createUser(admin, "alta-invalida-admin", "rol-inexistente")).status, 400);
    assert.equal(selectRole.get("alta-anonima"), undefined);
});

test("exclusión, sincronización tardía, exportación y recuperación respetan A y el periodo de B", async () => {
    await reauth(superadmin);
    const synced = await request("/audit/admin/sync", { method: "POST", auth: superadmin, body: {} });
    assert.equal(synced.status, 200, JSON.stringify(synced.body));
    const dailyA = await request(`/dailyReport${reportPeriod}`, { auth: admin });
    const reportUrl = `/audit/production/dailyReport${reportPeriod}`;
    const dailyB = await request(reportUrl, { auth: auditor });
    assert.equal(dailyB.status, 200, JSON.stringify(dailyB.body));
    assert.ok(dailyB.headers.get("x-audit-generation"));
    assert.doesNotThrow(() => new Date(dailyB.headers.get("x-audit-cutoff")).toISOString());
    assert.deepEqual(dailyB.body, dailyA.body);
    assert.deepEqual((await request(reportUrl, { auth: superadmin })).body, dailyB.body);
    assert.equal((await request(reportUrl, { method: "POST", auth: auditor, body: {} })).status, 404);
    const catalog = `/promotions/allPromotions${reportPeriod}`;
    const catalogA = await request(catalog, { auth: admin });
    const catalogB = await request(`/audit/production${catalog}`, { auth: auditor });
    assert.equal(catalogA.status, 200);
    assert.equal(catalogB.status, 200);
    assert.deepEqual(catalogB.body, catalogA.body);
    const pdfUrl = `/dailyReport/pdf${reportPeriod}`;
    const reportPdfA = await request(pdfUrl, { auth: admin });
    const reportPdfB = await request(`/audit/production${pdfUrl}`, { auth: auditor });
    assert.equal(reportPdfB.status, 200, JSON.stringify(reportPdfB.body));
    assert.equal(reportPdfB.headers.get("content-disposition"), reportPdfA.headers.get("content-disposition"));
    assert.equal(reportPdfB.bytes.toString("ascii", 0, 5), "%PDF-");
    const existingTicket = await request(`/audit/tickets/${selectedSale}`, { auth: superadmin });
    assert.equal(existingTicket.status, 200, JSON.stringify(existingTicket.body));
    assert.ok(JSON.stringify(existingTicket.body).includes(original.folio));
    assert.equal((await request("/audit/production/sales/receipts", { auth: superadmin })).status, 200);
    assert.equal((await request("/audit/production/sales/audit?business_date=2026-11-03", { auth: auditor })).status, 200);
    assert.equal((await request("/audit/reports" + reportPeriod, { auth: superadmin })).status, 200);

    const grant = await request(`/audit/admin/permissions/${users.auditor}`, {
        method: "PUT", auth: superadmin, body: { canExclude: true },
    });
    assert.deepEqual(grant.body.data, { id: users.auditor, canExclude: true });
    assert.equal((await request("/audit/status", { auth: auditor })).status, 403);
    assert.equal((await request("/audit/status", { auth: superadmin })).body.data.canAdjust, true);
    assert.equal((await request("/audit/exclusions/preview", { method: "POST", auth: auditor, body: exclusion })).status, 403);
    const preview = await request("/audit/exclusions/preview", {
        method: "POST", auth: superadmin, body: exclusion,
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const { generation, fingerprint } = preview.body.data;
    assert.ok(generation && fingerprint);
    const previewPage = await request("/audit/exclusions/preview/details", {
        method: "POST", auth: superadmin, body: {
            ...exclusion, generation, fingerprint, clientId: clients[0], limit: 1, offset: 1,
        },
    });
    assert.equal(previewPage.status, 200, JSON.stringify(previewPage.body));
    assert.equal(previewPage.body.data.total, 2);
    assert.equal(previewPage.body.data.rows.length, 1);
    assert.equal(previewPage.body.data.rows[0].clientId, clients[0]);
    const requestBody = {
        ...exclusion, generation, fingerprint,
        reason: "Prueba del alcance por día operativo",
        idempotencyKey: "auditoria-exclusion-routes-01",
    };
    assert.equal((await request("/audit/exclusions", {
        method: "POST", auth: auditor, body: requestBody,
    })).status, 403);
    const before = saleState();
    await reauth(auditor);
    assert.equal((await request("/audit/exclusions", { method: "POST", auth: auditor, body: requestBody })).status, 403);
    const result = await request("/audit/exclusions", {
        method: "POST", auth: superadmin, body: requestBody,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const batchId = result.body.data.lot.id;
    assert.ok(batchId);
    assert.deepEqual(saleState(), before);
    const adjusted = await request(`/audit/tickets/${selectedSale}`, { auth: superadmin });
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.data.adjusted, true);
    assert.equal(adjusted.body.data.receipt.folio, original.folio);
    assert.equal(adjusted.body.data.adjustments[0].id, batchId);
    assert.equal(adjusted.body.data.adjustments[0].reason, requestBody.reason);
    for (const saleId of [searchedSale, otherSale]) {
        assert.equal((await request(`/audit/tickets/${saleId}`, { auth: superadmin })).status, 200);
    }
    const repeated = await request("/audit/exclusions", {
        method: "POST", auth: superadmin, body: requestBody,
    });
    assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM audit_exclusion_batches").get().total, 1);

    const lateSale = saleFor(clients[0], "2026-11-03", 70);
    const updatedA = await request(`/dailyReport${reportPeriod}`, { auth: admin });
    assert.notDeepEqual(updatedA.body, dailyA.body);
    assert.deepEqual((await request(reportUrl, { auth: auditor })).body, dailyB.body);
    const historicalReceipt = await request(`/audit/production/sales/${lateSale}/receipt`, { auth: superadmin });
    assert.equal(historicalReceipt.status, 404);
    assert.equal((await request("/audit/admin/sync", { method: "POST", auth: superadmin, body: {} })).status, 200);
    assert.deepEqual((await request(reportUrl, { auth: auditor })).body, updatedA.body);
    const receiptB = await request(`/audit/production/sales/${selectedSale}/receipt`, { auth: superadmin });
    assert.equal(receiptB.status, 200);
    assert.equal(receiptB.body.data.folio, original.folio);
    assert.deepEqual(receiptB.body.data.amounts, original.amounts);
    const historicalFromB = await request(`/audit/production/sales/${lateSale}/receipt`, { auth: superadmin });
    assert.equal(historicalFromB.status, 200);
    assert.equal(historicalFromB.body.data.reconstructed, true);
    assert.equal(db.prepare("SELECT 1 FROM digital_receipts WHERE sale_id = ?").get(lateSale), undefined);
    const lateTicket = await request(`/audit/tickets/${lateSale}`, { auth: superadmin });
    assert.equal(lateTicket.status, 200);
    assert.equal(lateTicket.body.data.adjusted, false);
    assert.equal(db.prepare(
        "SELECT COUNT(*) AS total FROM audit_exclusion_items WHERE batch_id = ? AND record_type = 'sales'",
    ).get(batchId).total, 1);

    const pdf = await request("/audit/tickets/pdf", { method: "POST", auth: superadmin, body: {
        startDate: "2026-11-01", endDate: "2026-11-04", ticketIds: [otherSale],
    } });
    assert.equal(pdf.status, 200, JSON.stringify(pdf.body));
    assert.equal(pdf.bytes.toString("ascii", 0, 5), "%PDF-");
    const inlinePdf = await request(`/audit/tickets/${otherSale}/pdf?inline=1`, { auth: superadmin });
    assert.equal(inlinePdf.status, 200, JSON.stringify(inlinePdf.body));
    assert.match(inlinePdf.headers.get("content-disposition"), /^inline;.*\.pdf/);
    assert.equal(inlinePdf.bytes.toString("ascii", 0, 5), "%PDF-");
    assert.equal((await request(`/audit/tickets/${lateSale}/pdf?inline=1`, { auth: superadmin })).status, 200);
    assert.equal((await request(`/audit/tickets/${selectedSale}/pdf?inline=1`, { auth: superadmin })).status, 200);
    assert.equal((await request(`/audit/tickets/${otherSale}/pdf?inline=1`, { auth: admin })).status, 403);
    const workbook = await request("/audit/reports/export/xlsx" + reportPeriod, { auth: superadmin });
    assert.equal(workbook.status, 200, JSON.stringify(workbook.body));
    assert.equal(workbook.bytes.toString("ascii", 0, 2), "PK");
    const archived = await request("/audit/admin/excluded/export/xlsx" + reportPeriod, { auth: superadmin });
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    assert.equal(archived.bytes.toString("ascii", 0, 2), "PK");

    const recoveryRoute = `/audit/admin/exclusions/${batchId}/recovery`;
    const recoveryPreview = await request(recoveryRoute + "/preview", {
        method: "POST", auth: superadmin, body: {},
    });
    assert.equal(recoveryPreview.status, 200, JSON.stringify(recoveryPreview.body));
    const restorable = recoveryPreview.body.data;
    const beforeRecovery = saleState();
    const recovery = await request(recoveryRoute, { method: "POST", auth: superadmin, body: {
        generation: restorable.generation, fingerprint: restorable.fingerprint,
        reason: "Restablecer toda la visibilidad", idempotencyKey: "auditoria-recovery-routes-01",
    } });
    assert.equal(recovery.status, 200, JSON.stringify(recovery.body));
    assert.deepEqual(saleState(), beforeRecovery);
    const recovered = await request(`/audit/tickets/${selectedSale}`, { auth: superadmin });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.data.adjusted, false);
    assert.equal((await request(`/audit/tickets/${lateSale}`, { auth: superadmin })).status, 200);
});
