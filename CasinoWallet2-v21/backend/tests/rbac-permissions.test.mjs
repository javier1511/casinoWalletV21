import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-rbac-"));
process.env.CASINO_DB_PATH = path.join(directory, "rbac.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
process.env.GATEWAY_KEYS_JSON = "{}";
process.env.GATEWAY_URLS_JSON = "{}";

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");

const stamp = {
    created_date: "2026-12-07",
    created_time: "10:00:00",
    updated_date: "2026-12-07",
    updated_time: "10:00:00",
};
const pass = "ClaveRbacPruebas2026!";
const hash = bcrypt.hashSync(pass, 4);

const adminId = insert(db, "users", { username: "admin_rbac", password: hash, role: "admin", ...stamp });
insert(db, "users", { username: "cajero_rbac", password: hash, role: "user", cashier_type: "caja", ...stamp });
insert(db, "users", { username: "vendedor_rbac", password: hash, role: "user", cashier_type: "vendedor", ...stamp });
insert(db, "users", { username: "sup_rbac", password: hash, role: "moderator", ...stamp });
insert(db, "users", { username: "mkt_rbac", password: hash, role: "marketing", ...stamp });
insert(db, "users", { username: "sys_rbac", password: hash, role: "systems", ...stamp });
insert(db, "users", { username: "aud_rbac", password: hash, role: "auditor", ...stamp });
insert(db, "users", { username: "super_rbac", password: hash, role: "superadmin", ...stamp });

insert(db, "business_days", {
    business_date: "2026-12-07",
    opening_time: "09:00:00",
    status: "open",
    opened_by_user_id: adminId,
    ...stamp,
});
insert(db, "clients", {
    nombre: "JUAN",
    primer_apellido: "PEREZ",
    celular: "5512345678",
    email: "juan@example.com",
    curp: "PERJ900101HDFRRR01",
    nacimiento: "1990-01-01",
    genero: "M",
    registro: "2026-12-07",
    hora: "10:00:00",
    card_uid: "AABB1122",
    balance: 100,
    ...stamp,
});

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function req(route, { method = "GET", auth = null, body = null } = {}) {
    const headers = { "content-type": "application/json" };
    if (auth?.cookie) {
        headers.cookie = auth.cookie;
        if (auth.csrf) headers["x-csrf-token"] = auth.csrf;
    }
    const response = await fetch(`${origin}/api${route}`, {
        method,
        headers,
        body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    });
    const text = await response.text();
    let data = text;
    try {
        data = JSON.parse(text);
    } catch {
        // plain text
    }
    const cookie = (response.headers.getSetCookie?.() || [])
        .find((c) => c.startsWith("cw_session=") && !c.startsWith("cw_session=;"))
        ?.split(";")[0];
    return { status: response.status, data, cookie };
}

async function login(username) {
    const res = await req("/auth/signin", {
        method: "POST",
        body: { username, password: pass },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return { cookie: res.cookie, csrf: res.data.csrfToken, permissions: res.data.permissions };
}

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

test("permisos predeterminados cierran brechas entre roles operativos", async () => {
    const cajero = await login("cajero_rbac");
    const vendedor = await login("vendedor_rbac");
    const sup = await login("sup_rbac");
    const mkt = await login("mkt_rbac");
    const sys = await login("sys_rbac");
    const aud = await login("aud_rbac");
    const superadmin = await login("super_rbac");

    // Cajero y vendedor tienen exactamente los mismos permisos por defecto: solo sesiones de cajero y ventas
    assert.deepEqual(cajero.permissions, ["cashier_sessions", "cashier_sales"]);
    assert.deepEqual(vendedor.permissions, cajero.permissions);
    assert.equal((await req("/days/operationDate", { auth: cajero })).status, 200);
    assert.equal((await req("/rfid/AABB1122", { auth: cajero })).status, 200);
    assert.equal((await req("/dailyReport?startDate=2026-12-07&endDate=2026-12-07", { auth: cajero })).status, 403);
    assert.equal((await req("/searchClient?nombre=JUAN", { auth: cajero })).status, 403);
    assert.equal((await req("/gateway", { auth: cajero })).status, 403);
    assert.equal((await req("/machines", { auth: cajero })).status, 403);
    assert.equal((await req("/loyalty/campaigns", { auth: cajero })).status, 403);
    assert.equal((await req("/permissions", { auth: cajero })).status, 403);

    // Supervisor: Indicadores y sala, Alertas SAS y Bloqueo de tarjetas
    assert.deepEqual(sup.permissions.sort(), ["cards_security", "room_indicators", "sas_recovery"]);
    assert.equal((await req("/analytics/zones?startDate=2026-12-07&endDate=2026-12-07", { auth: sup })).status, 200);
    assert.equal((await req("/analytics/health", { auth: sup })).status, 200);
    assert.equal((await req("/recovery/alerts", { auth: sup })).status, 200);
    assert.equal((await req("/card-security/1", { auth: sup })).status, 200);
    assert.equal((await req("/sales/deposit-preview", { method: "POST", auth: sup, body: {} })).status, 403);
    assert.equal((await req("/cashier/open", { method: "POST", auth: sup, body: {} })).status, 403);
    assert.equal((await req("/crm", { auth: sup })).status, 403);
    assert.equal((await req("/rules", { auth: sup })).status, 403);

    // Marketing: solo Campañas y Marketing (bloqueado de caja, clientes, reportes y máquinas)
    assert.deepEqual(mkt.permissions, ["marketing_campaigns"]);
    assert.equal((await req("/loyalty/campaigns", { auth: mkt })).status, 200);
    assert.equal((await req("/loyalty/messages", { auth: mkt })).status, 200);
    assert.equal((await req("/sms/status", { auth: mkt })).status, 200);
    assert.equal((await req("/sales", { method: "POST", auth: mkt, body: {} })).status, 403);
    assert.equal((await req("/cashier/open", { method: "POST", auth: mkt, body: {} })).status, 403);
    assert.equal((await req("/register", { method: "POST", auth: mkt, body: {} })).status, 403);
    assert.equal((await req("/dailyReport?startDate=2026-12-07&endDate=2026-12-07", { auth: mkt })).status, 403);
    assert.equal((await req("/machines", { auth: mkt })).status, 403);

    // Sistemas: Gateways, Máquinas e Indicadores de sala (bloqueado de caja, ventas, clientes y marketing)
    assert.equal((await req("/gateway", { auth: sys })).status, 200);
    assert.equal((await req("/machines", { auth: sys })).status, 200);
    assert.equal((await req("/analytics/health", { auth: sys })).status, 200);
    assert.equal((await req("/sales", { method: "POST", auth: sys, body: {} })).status, 403);
    assert.equal((await req("/cashier/open", { method: "POST", auth: sys, body: {} })).status, 403);
    assert.equal((await req("/register", { method: "POST", auth: sys, body: {} })).status, 403);
    assert.equal((await req("/loyalty/campaigns", { auth: sys })).status, 403);

    // Auditoría y Superadmin siguen bloqueados de /api/permissions
    assert.equal((await req("/permissions", { auth: aud })).status, 403);
    assert.equal((await req("/permissions", { auth: superadmin })).status, 403);
});

test("panel /api/permissions actualiza permisos en vivo con reautenticación y auditoría", async () => {
    const admin = await login("admin_rbac");
    const cajero = await login("cajero_rbac");

    // Admin lee catálogo completo
    const catalogRes = await req("/permissions", { auth: admin });
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.data.ok, true);
    assert.equal(catalogRes.data.data.roles.length, 4);
    assert.equal(catalogRes.data.data.lockedRoles.length, 3);

    // PUT sin reautenticación debe fallar 403 REAUTH_REQUIRED
    const noReauth = await req("/permissions/user", {
        method: "PUT",
        auth: admin,
        body: { permissions: ["cashier_sessions", "cashier_sales", "financial_reports"] },
    });
    assert.equal(noReauth.status, 403);
    assert.equal(noReauth.data.code, "REAUTH_REQUIRED");

    const reauth = await req("/auth/reauthenticate", {
        method: "POST",
        auth: admin,
        body: { adminPassword: pass },
    });
    assert.equal(reauth.status, 200);

    // No se pueden modificar roles bloqueados ni permisos inexistentes
    assert.equal(
        (await req("/permissions/admin", { method: "PUT", auth: admin, body: { permissions: [] } })).status,
        400,
    );
    assert.equal(
        (await req("/permissions/superadmin", { method: "PUT", auth: admin, body: { permissions: [] } })).status,
        400,
    );
    assert.equal(
        (await req("/permissions/user", { method: "PUT", auth: admin, body: { permissions: ["inexistente"] } })).status,
        400,
    );

    // Habilitar financial_reports y clients_manage para user en vivo
    const updated = await req("/permissions/user", {
        method: "PUT",
        auth: admin,
        body: {
            permissions: [
                "cashier_sessions",
                "cashier_sales",
                "financial_reports",
                "clients_manage",
            ],
        },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.data));

    // La sesión y API del cajero reflejan el cambio inmediatamente
    const sess = await req("/auth/session", { auth: cajero });
    assert.equal(sess.status, 200);
    assert.ok(sess.data.permissions.includes("financial_reports"));
    assert.ok(sess.data.permissions.includes("clients_manage"));
    assert.equal(
        (await req("/dailyReport?startDate=2026-12-07&endDate=2026-12-07", { auth: cajero })).status,
        200,
    );
    assert.equal((await req("/searchClient?nombre=JUAN", { auth: cajero })).status, 200);

    // Restaurar predeterminados revoca el acceso inmediatamente
    const reset = await req("/permissions/reset", {
        method: "POST",
        auth: admin,
        body: { role: "user" },
    });
    assert.equal(reset.status, 200);
    assert.equal(
        (await req("/dailyReport?startDate=2026-12-07&endDate=2026-12-07", { auth: cajero })).status,
        403,
    );

    // Eventos registrados en security_events
    const events = db
        .prepare("SELECT event_type FROM security_events WHERE event_type IN ('role_permissions_updated', 'role_permissions_reset')")
        .all()
        .map((row) => row.event_type);
    assert.ok(events.includes("role_permissions_updated"));
    assert.ok(events.includes("role_permissions_reset"));
});
