import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-receipt-templates-"));
const dbPath = path.join(directory, "production.sqlite");
Object.assign(process.env, {
    CASINO_FINANCIAL_TEST: "1",
    CASINO_DB_PATH: dbPath,
    CASINO_TEST_NOW: "2026-11-10T16:00:00.000Z",
    DOTENV_CONFIG_PATH: path.join(directory, "absent.env"),
    JWT_SECRET: "receipt-templates-isolated-test-credentials",
    NODE_ENV: "test",
});

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { getActiveReceiptPresentations } = await import("../src/receipts/receiptTemplates.service.js");
const { receiptPaper, receiptText } = await import("../src/utils/receiptPaper.js");

const password = "Template-Isolated-Test!";
const stamp = { created_date: "2026-11-10", created_time: "10:00:00", updated_date: "2026-11-10", updated_time: "10:00:00" };
const users = Object.fromEntries(["admin", "superadmin", "user", "moderator", "auditor", "marketing", "systems"].map((role) => [role,
    insert(db, "users", { username: role, role, password: bcrypt.hashSync(password, 4), ...stamp }),
]));

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

async function api(route = "", { method = "GET", auth, body } = {}) {
    const response = await fetch(`${origin}/api${route.startsWith("/auth/") ? route : `/receipt-templates${route}`}`, {
        method,
        headers: {
            ...(auth ? { cookie: auth.cookie, "x-csrf-token": auth.csrfToken } : {}),
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
    });
    const contentType = response.headers.get("content-type") || "";
    return contentType.includes("application/json")
        ? { status: response.status, body: await response.json(), headers: response.headers }
        : { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
}

const sessions = {};
for (const role of Object.keys(users)) {
    const signed = await api("/auth/signin", { method: "POST", body: { username: role, password } });
    assert.equal(signed.status, 200);
    sessions[role] = { cookie: signed.headers.getSetCookie().at(-1).split(";")[0], csrfToken: signed.body.csrfToken };
}

const sample = { rows: [{ concept: "Mensaje", value: "Gracias por su visita" }, { concept: "Atención", value: "Acuda a recepción" }], align: "left" };

async function draft(target, kind, layout = sample, auth = sessions.admin) {
    const response = await api("", { method: "POST", auth, body: { target, kind, layout, reason: "Crear borrador" } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.data;
}

async function action(id, name, auth = sessions.admin) {
    const response = await api(`/${id}/${name}`, { method: "POST", auth, body: { reason: "Confirmar cambio", adminPassword: password } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
}

test("permisos de edición: sólo admin y superadmin; incluso la simulación necesita autenticación", async () => {
    assert.equal((await api()).status, 401);
    for (const role of ["user", "moderator", "auditor", "marketing", "systems"]) {
        assert.equal((await api("", { auth: sessions[role] })).status, 403, role);
        assert.equal((await api("/preview", { method: "POST", auth: sessions[role], body: { target: "A", kind: "deposit", layout: sample, amount: 100 } })).status, 403, role);
        assert.equal((await api("", { method: "POST", auth: sessions[role], body: { target: "A", kind: "deposit", layout: sample, reason: "No permitido" } })).status, 403, role);
    }
    const catalog = await api("", { auth: sessions.superadmin });
    assert.equal(catalog.status, 200);
    assert.deepEqual(Object.keys(catalog.body.data.catalog.targets), ["A", "B"]);
    assert.deepEqual(Object.keys(catalog.body.data.catalog.kinds), ["deposit", "refund", "prize"]);
    assert.deepEqual(catalog.body.data.templates, []);
});

test("seis configuraciones independientes y publicación explícita; las versiones activas no son editables", async () => {
    const drafts = [];
    for (const target of ["A", "B"]) {
        for (const kind of ["deposit", "refund", "prize"]) drafts.push(await draft(target, kind));
    }
    assert.deepEqual(getActiveReceiptPresentations("deposit"), { A: null, B: null });
    const unconfirmed = await api(`/${drafts[0].id}/activate`, { method: "POST", auth: sessions.admin, body: { reason: "Sin confirmar" } });
    assert.equal(unconfirmed.status, 403);
    assert.equal(unconfirmed.body.code, "REAUTH_REQUIRED");
    for (const item of drafts) {
        const active = await action(item.id, "activate");
        assert.equal(active.status, "active");
        assert.equal(active.activatedBy, users.admin);
        assert.equal(active.version, 1);
    }
    for (const kind of ["deposit", "refund", "prize"]) {
        const active = getActiveReceiptPresentations(kind);
        assert.equal(active.A.target, "A");
        assert.equal(active.B.target, "B");
        assert.equal(active.A.kind, kind);
        assert.equal(active.B.kind, kind);
    }
    const original = getActiveReceiptPresentations("deposit");
    const changed = await api(`/${original.A.id}`, { method: "PUT", auth: sessions.admin, body: { layout: { rows: [], align: "center" }, reason: "Editar activa" } });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.code, "RECEIPT_TEMPLATE_IMMUTABLE");
    assert.equal((await api(`/${original.A.id}`, { method: "DELETE", auth: sessions.admin, body: { reason: "Borrar activa" } })).status, 409);
    assert.throws(() => db.prepare("UPDATE receipt_template_versions SET layout_json='{}' WHERE id=?").run(original.A.id), /RECEIPT_TEMPLATE_IMMUTABLE/);
    assert.throws(() => db.prepare("DELETE FROM receipt_template_versions WHERE id=?").run(original.A.id), /RECEIPT_TEMPLATE_IMMUTABLE/);

    const next = await draft("A", "deposit", { rows: [{ concept: "Mensaje", value: "Esperamos verle pronto" }], align: "center" });
    assert.equal(next.version, 2);
    assert.deepEqual(getActiveReceiptPresentations("deposit"), original);
    const updated = await api(`/${next.id}`, { method: "PUT", auth: sessions.superadmin,
        body: { layout: { rows: [{ concept: "Aviso", value: "Solicite ayuda al personal" }], align: "center" }, reason: "Cambiar mensaje" } });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.updatedBy, users.superadmin);
    await action(next.id, "activate", sessions.superadmin);
    const actual = getActiveReceiptPresentations("deposit");
    assert.equal(actual.A.id, next.id);
    assert.deepEqual(actual.B, original.B);
    const archived = await api(`/${original.A.id}`, { auth: sessions.admin });
    assert.equal(archived.body.data.status, "archived");
    assert.deepEqual(archived.body.data.layout, original.A.layout);
    assert.equal(archived.body.data.archivedBy, users.superadmin);
    assert.throws(() => db.prepare("UPDATE receipt_template_versions SET status='draft' WHERE id=?").run(original.A.id), /RECEIPT_TEMPLATE_IMMUTABLE/);
    await action(next.id, "archive", sessions.superadmin);
    assert.equal(getActiveReceiptPresentations("deposit").A, null);

    const unused = await draft("A", "deposit");
    assert.equal(unused.version, 3);
    assert.equal((await api(`/${unused.id}`, { method: "DELETE", auth: sessions.admin, body: { reason: "Borrador descartado" } })).status, 200);
    const another = await draft("A", "deposit");
    assert.equal(another.version, 4, "no reutiliza las revisiones descartadas");
    const history = (await api("/history?target=A&kind=deposit", { auth: sessions.admin })).body.data;
    assert.ok(history.every((event) => event.target === "A" && event.kind === "deposit"));
    for (const actionName of ["create", "update", "activate", "archive", "delete"]) {
        assert.ok(history.some((event) => event.action === actionName && [users.admin, users.superadmin].includes(event.actorId)), actionName);
    }
    assert.ok(history.some((event) => event.action === "delete" && event.templateId === unused.id && event.before.id === unused.id && event.after === null));
    assert.throws(() => db.prepare("UPDATE receipt_template_audit SET reason='Alterado' WHERE id=?").run(history[0].id), /RECEIPT_TEMPLATE_AUDIT_IMMUTABLE/);
    assert.throws(() => db.prepare("DELETE FROM receipt_template_audit WHERE id=?").run(history[0].id), /RECEIPT_TEMPLATE_AUDIT_IMMUTABLE/);
});

test("los controles financieros no forman parte del editor ni del texto adicional", async () => {
    const before = db.prepare("SELECT COUNT(*) FROM receipt_template_versions").pluck().get();
    const invalid = [
        { rows: [], amount: 90 },
        { rows: [], hideTax: true },
        { rows: [], header: "Recarga" },
        { rows: [{ concept: "Retención", value: "Texto alternativo" }] },
        { rows: [{ concept: "Mensaje", value: "$100.00" }] },
        { rows: [{ concept: "Mensaje", value: "Sin impuesto" }] },
        { rows: [{ concept: "Mensaje", value: "Gracias", amount: 90 }] },
        { rows: [{ concept: "Mensaje", value: "Gracias\nTotal" }] },
        { rows: [{ concept: "Mensaje", value: "<b>Hola</b>" }] },
        { rows: [{ concept: "Mensaje", value: "Gracias" }], align: "right" },
        { rows: Array.from({ length: 9 }, () => ({ concept: "Mensaje", value: "Gracias" })) },
    ];
    for (const layout of invalid) {
        const result = await api("", { method: "POST", auth: sessions.admin, body: { target: "A", kind: "deposit", layout, reason: "Validar campos" } });
        assert.equal(result.status, 400, JSON.stringify(layout));
    }
    const forbiddenField = await api("", { method: "POST", auth: sessions.admin, body: { target: "A", kind: "deposit", layout: sample, reason: "Validación", fiscalWithheld: 0 } });
    assert.equal(forbiddenField.status, 400);
    assert.equal(db.prepare("SELECT COUNT(*) FROM receipt_template_versions").pluck().get(), before);
});

test("la vista previa A/B usa los importes fiscales de referencia y no escribe operaciones", async () => {
    const tables = ["clients", "sales", "digital_receipts", "wallet_transactions", "fiscal_profiles", "sale_fiscal_assessments", "receipt_template_versions", "receipt_template_audit"];
    const count = () => tables.map((table) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get());
    const counts = count();
    const auditPath = `${dbPath}.audit.sqlite`;
    const b = fs.existsSync(auditPath) ? fs.readFileSync(auditPath) : null;
    for (const kind of ["deposit", "refund", "prize"]) {
        const drafts = [];
        for (const target of ["A", "B"]) {
            const result = await api("/preview", { method: "POST", auth: sessions.admin,
                body: { target, kind, layout: sample, amount: 1000, ...(kind === "prize" ? { capital: 100 } : {}) } });
            assert.equal(result.status, 200, JSON.stringify(result.body));
            const data = result.body.data;
            assert.equal(data.target, target);
            assert.equal(data.profileStatus, "reference");
            const receipt = data.receipt;
            assert.equal(receipt.simulation, true);
            assert.equal(receipt.presentation.target, target);
            assert.deepEqual(receipt.presentation.layout, sample);
            assert.match(receiptText(receipt), /SIMULACI[ÓO]N/i);
            assert.match(receiptText(receipt), /Gracias por su visita/);
            assert.deepEqual(receiptPaper(receipt).additionalDetails, [["Mensaje", "Gracias por su visita"], ["Atención", "Acuda a recepción"]]);
            if (kind === "deposit") {
                assert.equal(receipt.deposit.gross, 1000);
                assert.equal(receipt.deposit.fiscalWithheld, 100);
                assert.equal(receipt.deposit.credited, 900);
            } else if (kind === "refund") {
                assert.equal(receipt.withdrawal.gross, 1000);
                assert.equal(receipt.withdrawal.refund, 1000);
                assert.equal(receipt.withdrawal.prize, 0);
                assert.equal(receipt.withdrawal.net, 1000);
            } else {
                assert.equal(receipt.withdrawal.gross, 1000);
                assert.equal(receipt.withdrawal.refund, 100);
                assert.equal(receipt.withdrawal.prize, 900);
                assert.equal(receipt.withdrawal.net, 937);
            }
            const { presentation, receiptSource, ...financial } = receipt;
            drafts.push(financial);
        }
        assert.deepEqual(drafts[0], drafts[1]);
    }
    const injected = await api("/preview", { method: "POST", auth: sessions.admin,
        body: { target: "A", kind: "deposit", layout: sample, amount: 1000, fiscalProfile: { rate: 0 } } });
    assert.equal(injected.status, 400);
    const pdf = await api("/preview/pdf", { method: "POST", auth: sessions.admin, body: { target: "B", kind: "deposit", layout: sample, amount: 1000 } });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.bytes.subarray(0, 4).toString(), "%PDF");
    assert.match(pdf.headers.get("content-disposition"), /simulacion-plantilla-B-deposit/);
    assert.deepEqual(count(), counts);
    assert.deepEqual(fs.existsSync(auditPath) ? fs.readFileSync(auditPath) : null, b);
});
