import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-users-mgmt-"));
process.env.CASINO_DB_PATH = path.join(directory, "users-test.sqlite");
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
const initialPass = "ClaveInicialPrueba2026!";

const adminId = insert(db, "users", {
    username: "admin_principal",
    password: bcrypt.hashSync(initialPass, 4),
    role: "admin",
    cashier_type: null,
    ...stamp,
});
const cashierId = insert(db, "users", {
    username: "cajero_uno",
    password: bcrypt.hashSync(initialPass, 4),
    role: "user",
    cashier_type: "caja",
    ...stamp,
});
insert(db, "users", {
    username: "superadmin_uno",
    password: bcrypt.hashSync(initialPass, 4),
    role: "superadmin",
    cashier_type: null,
    ...stamp,
});
insert(db, "users", {
    username: "auditor_uno",
    password: bcrypt.hashSync(initialPass, 4),
    role: "auditor",
    cashier_type: null,
    ...stamp,
});

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function request(route, { method = "GET", auth = null, body = null } = {}) {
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
        // leave text
    }
    const setCookies = response.headers.getSetCookie?.() || [];
    const sessionCookie = setCookies
        .find((c) => c.startsWith("cw_session=") && !c.startsWith("cw_session=;"))
        ?.split(";")[0];
    return { status: response.status, data, sessionCookie };
}

async function signIn(username, password = initialPass) {
    const res = await request("/auth/signin", {
        method: "POST",
        body: { username, password },
    });
    if (res.status !== 200) {
        return res;
    }
    return {
        ...res,
        auth: {
            cookie: res.sessionCookie,
            csrf: res.data.csrfToken,
        },
    };
}

async function reauth(auth, adminPassword = initialPass) {
    const res = await request("/auth/reauthenticate", {
        method: "POST",
        auth,
        body: { adminPassword },
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
}

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

test("solo admin autenticado puede acceder a /api/users", async () => {
    assert.equal((await request("/users")).status, 401);
    const cashier = await signIn("cajero_uno");
    assert.equal(cashier.status, 200);
    assert.equal((await request("/users", { auth: cashier.auth })).status, 403);

    const superadmin = await signIn("superadmin_uno");
    assert.equal(superadmin.status, 200);
    assert.equal((await request("/users", { auth: superadmin.auth })).status, 403);

    const auditor = await signIn("auditor_uno");
    assert.equal(auditor.status, 200);
    assert.equal((await request("/users", { auth: auditor.auth })).status, 403);
});

test("admin lista, crea, edita, cambia contraseña, desactiva/reactiva y revoca sesiones", async () => {
    const adminSignIn = await signIn("admin_principal");
    assert.equal(adminSignIn.status, 200);
    let adminAuth = adminSignIn.auth;

    // 1. Listar y verificar que jamás se devuelve password
    const listRes = await request("/users", { auth: adminAuth });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.ok, true);
    assert.ok(listRes.data.data.rows.length >= 4);
    for (const row of listRes.data.data.rows) {
        assert.equal("password" in row, false);
    }

    // 2. Crear usuario con validaciones
    const weakPass = await request("/users", {
        method: "POST",
        auth: adminAuth,
        body: { username: "vendedor_nuevo", role: "seller", password: "corta" },
    });
    assert.equal(weakPass.status, 400);

    const created = await request("/users", {
        method: "POST",
        auth: adminAuth,
        body: {
            username: "vendedor_nuevo",
            role: "seller",
            password: "ClaveVendedor2026!",
        },
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const targetId = created.data.data.id;
    assert.equal(created.data.data.role, "user");
    assert.equal(created.data.data.cashier_type, "vendedor");
    assert.equal(created.data.data.role_key, "seller");

    // Duplicado insensible a mayúsculas
    const dup = await request("/users", {
        method: "POST",
        auth: adminAuth,
        body: {
            username: "VENDEDOR_NUEVO",
            role: "cashier",
            password: "ClaveVendedor2026!",
        },
    });
    assert.equal(dup.status, 400);

    // Iniciar sesión con el usuario recién creado
    const sellerLogin = await signIn("vendedor_nuevo", "ClaveVendedor2026!");
    assert.equal(sellerLogin.status, 200);

    // 3. Editar exige reautenticación
    const noReauth = await request(`/users/${targetId}`, {
        method: "PUT",
        auth: adminAuth,
        body: { username: "supervisor_nuevo", role: "moderator" },
    });
    assert.equal(noReauth.status, 403);
    assert.equal(noReauth.data.code, "REAUTH_REQUIRED");

    await reauth(adminAuth);

    // Protecciones: no puede degradarse ni desactivarse a sí mismo
    const selfDemote = await request(`/users/${adminId}`, {
        method: "PUT",
        auth: adminAuth,
        body: { username: "admin_principal", role: "moderator" },
    });
    assert.equal(selfDemote.status, 400);

    const selfDisable = await request(`/users/${adminId}/status`, {
        method: "PATCH",
        auth: adminAuth,
        body: { active: false },
    });
    assert.equal(selfDisable.status, 400);

    // Editar usuario cambia nombre y rol y revoca sesión activa previa
    const edited = await request(`/users/${targetId}`, {
        method: "PUT",
        auth: adminAuth,
        body: { username: "supervisor_nuevo", role: "moderator" },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    assert.equal(edited.data.data.user.username, "supervisor_nuevo");
    assert.equal(edited.data.data.user.role, "moderator");
    assert.equal(edited.data.data.revokedSessions, 1);

    // La sesión previa de vendedor_nuevo ya no es válida
    assert.equal(
        (await request("/auth/session", { auth: sellerLogin.auth })).status,
        401,
    );

    // 4. Restablecer contraseña de otro usuario
    const supLogin1 = await signIn("supervisor_nuevo", "ClaveVendedor2026!");
    assert.equal(supLogin1.status, 200);

    const resetRes = await request(`/users/${targetId}/password`, {
        method: "POST",
        auth: adminAuth,
        body: { newPassword: "NuevaClaveSupervisor99!" },
    });
    assert.equal(resetRes.status, 200, JSON.stringify(resetRes.data));
    assert.equal(resetRes.data.data.revokedSessions, 1);

    // Sesión revocada y clave anterior rechazada
    assert.equal(
        (await request("/auth/session", { auth: supLogin1.auth })).status,
        401,
    );
    assert.equal(
        (await signIn("supervisor_nuevo", "ClaveVendedor2026!")).status,
        401,
    );

    // Inicia sesión con la nueva contraseña y cambia su propia contraseña
    const supLogin2 = await signIn("supervisor_nuevo", "NuevaClaveSupervisor99!");
    assert.equal(supLogin2.status, 200);

    const samePass = await request("/auth/password", {
        method: "POST",
        auth: supLogin2.auth,
        body: {
            currentPassword: "NuevaClaveSupervisor99!",
            newPassword: "NuevaClaveSupervisor99!",
        },
    });
    assert.equal(samePass.status, 400);

    const selfPassChange = await request("/auth/password", {
        method: "POST",
        auth: supLogin2.auth,
        body: {
            currentPassword: "NuevaClaveSupervisor99!",
            newPassword: "ClavePropiaSupervisor2026!",
        },
    });
    assert.equal(selfPassChange.status, 200);
    const supAuth3 = {
        cookie: selfPassChange.sessionCookie,
        csrf: selfPassChange.data.csrfToken,
    };
    assert.equal((await request("/auth/session", { auth: supAuth3 })).status, 200);

    // 5. Desactivar cuenta revoca sesiones y bloquea login
    const disableRes = await request(`/users/${targetId}/status`, {
        method: "PATCH",
        auth: adminAuth,
        body: { active: false, reason: "Baja temporal" },
    });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.data.data.user.active, false);
    assert.equal(disableRes.data.data.revokedSessions, 1);

    assert.equal((await request("/auth/session", { auth: supAuth3 })).status, 401);
    const blockedSignIn = await signIn("supervisor_nuevo", "ClavePropiaSupervisor2026!");
    assert.equal(blockedSignIn.status, 403);
    assert.equal(blockedSignIn.data.code, "USER_DISABLED");

    // 6. Reactivar cuenta permite volver a iniciar sesión
    const enableRes = await request(`/users/${targetId}/status`, {
        method: "PATCH",
        auth: adminAuth,
        body: { active: true },
    });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.data.data.user.active, true);

    const supLogin4 = await signIn("supervisor_nuevo", "ClavePropiaSupervisor2026!");
    assert.equal(supLogin4.status, 200);

    // 7. Revocar sesiones de un usuario manualmente
    const revokeRes = await request(`/users/${targetId}/revoke-sessions`, {
        method: "POST",
        auth: adminAuth,
        body: { reason: "Cierre de turno" },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.data.data.revokedSessions, 1);
    assert.equal((await request("/auth/session", { auth: supLogin4.auth })).status, 401);

    // 8. Admin cambia su propia contraseña desde /api/users/:id/password y conserva sesión renovada
    const adminSelfReset = await request(`/users/${adminId}/password`, {
        method: "POST",
        auth: adminAuth,
        body: { newPassword: "NuevaClaveAdmin2026!" },
    });
    assert.equal(adminSelfReset.status, 200, JSON.stringify(adminSelfReset.data));
    assert.equal(adminSelfReset.data.data.selfUpdated, true);
    assert.ok(adminSelfReset.sessionCookie);
    assert.ok(adminSelfReset.data.csrfToken);
    adminAuth = {
        cookie: adminSelfReset.sessionCookie,
        csrf: adminSelfReset.data.csrfToken,
    };
    assert.equal((await request("/users", { auth: adminAuth })).status, 200);

    // 9. Auditoría en security_events sin contraseñas en texto plano
    const events = db
        .prepare("SELECT event_type, detail_json FROM security_events")
        .all();
    const types = new Set(events.map((e) => e.event_type));
    for (const expected of [
        "user_created",
        "user_updated",
        "user_password_reset_by_admin",
        "user_disabled",
        "user_enabled",
        "user_sessions_revoked_by_admin",
    ]) {
        assert.ok(types.has(expected), `Falta evento ${expected}`);
    }
    const serialized = JSON.stringify(events);
    assert.equal(serialized.includes("NuevaClaveSupervisor99!"), false);
    assert.equal(serialized.includes("NuevaClaveAdmin2026!"), false);
    assert.equal(serialized.includes("ClaveVendedor2026!"), false);

    // 10. Filtro de búsqueda por rol y estado
    const filtered = await request(`/users?search=cajero_uno&role=cashier&status=active`, {
        auth: adminAuth,
    });
    assert.equal(filtered.status, 200);
    assert.equal(filtered.data.data.rows.length, 1);
    assert.equal(filtered.data.data.rows[0].id, cashierId);
});
