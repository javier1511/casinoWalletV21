import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-qa-security-"));
process.env.CASINO_DB_PATH = path.join(dir, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.CASINO_TEST_NOW = "2026-11-30T18:00:00Z";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";
process.env.JWT_SECRET = "test-secret-for-defensive-security-32ch";

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const {
    updateSecurityPolicy,
    registerTerminal,
    revokeTerminal,
    acquireClientOperationLock,
    recordRfidPresentation,
    resetVolatileSecurityState,
    getSecurityOverview,
} = await import("../src/security/securityCoordination.service.js");
const { revokeCard, validateCardForMachine } = await import("../src/security/cardSecurity.js");

const stamp = {
    created_date: "2026-11-30",
    created_time: "10:00:00",
    updated_date: "2026-11-30",
    updated_time: "10:00:00",
};
const pw = "ClaveSeguridad2026!";
const hash = bcrypt.hashSync(pw, 4);

const adminId = insert(db, "users", { username: "admin-sec", password: hash, role: "admin", ...stamp });
configureSyntheticOperationsFixture(db,adminId);
const cashierUserId = insert(db, "users", { username: "caja-sec", password: hash, role: "user", cashier_type: "caja", ...stamp });
const superId = insert(db, "users", { username: "super-sec", password: hash, role: "superadmin", ...stamp });
const auditorId = insert(db, "users", { username: "audit-sec", password: hash, role: "auditor", ...stamp });

const dayId = insert(db, "business_days", {
    business_date: "2026-11-30",
    opening_time: "10:00:00",
    status: "open",
    opened_by_user_id: adminId,
    ...stamp,
});
const cashierSessionId = insert(db, "cashier_sessions", {
    business_day_id: dayId,
    user_id: cashierUserId,
    opening_time: "10:00:00",
    status: "open",
    ...stamp,
});
const gatewayId = insert(db, "gateways", {
    device_id: "gw-sec-1",
    name: "GW SEC 1",
    authorization_status: "authorized",
    connection_status: "online",
    ...stamp,
});
const machine1Id = insert(db, "machines", {
    gateway_id: gatewayId,
    machine_code: "SEC-01",
    status: "connected",
    denomination: 0.05,
    ...stamp,
});
const gateway2Id = insert(db, "gateways", {
    device_id: "gw-sec-2",
    name: "GW SEC 2",
    authorization_status: "authorized",
    connection_status: "online",
    ...stamp,
});
const machine2Id = insert(db, "machines", {
    gateway_id: gateway2Id,
    machine_code: "SEC-02",
    status: "connected",
    denomination: 0.05,
    ...stamp,
});
const clientId = insert(db, "clients", {
    nombre: "LUIS",
    primer_apellido: "SEGURIDAD",
    celular: "5544332211",
    curp: "LUISSEC900101HDF01",
    nacimiento: "1990-01-01",
    genero: "M",
    registro: "2026-11-30",
    hora: "10:00:00",
    card_uid: "DEADBEEF",
    balance: 500,
    ...stamp,
});

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

function extractSessionCookie(res) {
    return res.headers
        .getSetCookie()
        .map((item) => item.split(";")[0])
        .filter((item) => item.startsWith("cw_session=") && item.length > "cw_session=".length)
        .at(-1);
}

async function signIn(username, extraBody = {}, extraHeaders = {}) {
    const res = await fetch(`${baseUrl}/api/auth/signin`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...extraHeaders },
        body: JSON.stringify({ username, password: pw, ...extraBody }),
    });
    const body = await res.json();
    return { status: res.status, body, cookie: extractSessionCookie(res) };
}

after(async () => {
    resetVolatileSecurityState();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

test("SEG-01: una sesión web activa por empleado (modo transición revoca previa y modo estricto exige traslado autorizado)", async () => {
    // Modo transición (predeterminado): segundo login revoca la primera sesión atómicamente
    const s1 = await signIn("caja-sec");
    assert.equal(s1.status, 200);
    const s2 = await signIn("caja-sec");
    assert.equal(s2.status, 200);
    assert.equal(s2.body.sessionControl.replacedCount, 1);

    // La primera cookie queda inmediatamente revocada; la segunda sigue activa
    const check1 = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: s1.cookie } });
    assert.equal(check1.status, 401);
    const check2 = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: s2.cookie } });
    assert.equal(check2.status, 200);

    // Modo estricto (block_until_transfer): rechaza segundo acceso con 409 y exige supervisor para trasladar
    updateSecurityPolicy({ single_web_session_mode: "block_until_transfer" }, adminId);
    const blocked = await signIn("caja-sec");
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "ACTIVE_SESSION_EXISTS");

    // Traslado con supervisor inválido -> 403
    const deniedTransfer = await signIn("caja-sec", {
        transferSession: true,
        supervisorUsername: "caja-sec",
        supervisorPassword: pw,
    });
    assert.equal(deniedTransfer.status, 403);
    assert.equal(deniedTransfer.body.code, "SUPERVISOR_AUTHORIZATION_REQUIRED");

    // Traslado con administrador válido -> 200 y revoca la sesión previa
    const approvedTransfer = await signIn("caja-sec", {
        transferSession: true,
        supervisorUsername: "admin-sec",
        supervisorPassword: pw,
    });
    assert.equal(approvedTransfer.status, 200);
    assert.equal(approvedTransfer.body.sessionControl.transferredBy, "admin-sec");
    const checkOld = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: s2.cookie } });
    assert.equal(checkOld.status, 401);
    const checkNew = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: approvedTransfer.cookie } });
    assert.equal(checkNew.status, 200);

    // Restaurar modo transición
    updateSecurityPolicy({ single_web_session_mode: "replace_and_audit" }, adminId);
});

let cachedAdminLogin = null;
let cachedCajaLogin = null;

test("SEG-02: terminales autorizadas (token opaco independiente de IP, revocación y roles) + revocación remota sin liquidar finanzas", async () => {
    const enrolled = registerTerminal({ label: "Caja 1", type: "caja", allowedRoles: ["user", "admin"] }, adminId);
    updateSecurityPolicy({ terminal_authorization_mode: "enforce" }, adminId);

    // Sin token de terminal -> 403 (IP por sí sola no acredita identidad)
    const noTerm = await signIn("caja-sec");
    assert.equal(noTerm.status, 403);
    assert.equal(noTerm.body.code, "TERMINAL_NOT_AUTHORIZED");

    // Con token autorizado y rol permitido -> 200
    const okTerm = await signIn("caja-sec", {}, { "X-Terminal-Id": enrolled.token });
    assert.equal(okTerm.status, 200);
    assert.equal(okTerm.body.terminal.authorized, true);
    assert.equal(okTerm.body.terminal.id, enrolled.terminal.id);

    // Al revocar la terminal, deja de autorizar accesos
    revokeTerminal(enrolled.terminal.id, adminId, "Equipo retirado");
    const afterRevoke = await signIn("caja-sec", {}, { "X-Terminal-Id": enrolled.token });
    assert.equal(afterRevoke.status, 403);

    // Restaurar modo auditoría
    updateSecurityPolicy({ terminal_authorization_mode: "audit" }, adminId);

    // Revocar sesión web remotamente NO liquida ni modifica sesiones de máquina / recuperaciones abiertas
    const activeMachineSessionId = insert(db, "machine_sessions", {
        machine_id: machine1Id,
        client_id: clientId,
        business_date: "2026-11-30",
        status: "active",
        denomination: 0.05,
        started_date: "2026-11-30",
        started_time: "11:00:00",
        ...stamp,
    });
    cachedAdminLogin = await signIn("admin-sec");
    assert.equal(cachedAdminLogin.status, 200);
    const reauth = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedAdminLogin.cookie,
            "X-CSRF-Token": cachedAdminLogin.body.csrfToken,
        },
        body: JSON.stringify({ adminPassword: pw }),
    });
    assert.equal(reauth.status, 200);

    const overviewRes = await fetch(`${baseUrl}/api/security/overview`, {
        headers: { Cookie: cachedAdminLogin.cookie },
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()).data;
    const cajaWeb = overview.webSessions.find((s) => s.username === "caja-sec");
    assert.ok(cajaWeb);
    assert.equal(cajaWeb.sessionId.length, 12);

    const revokeRes = await fetch(`${baseUrl}/api/security/sessions/${cajaWeb.sessionId}/revoke`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedAdminLogin.cookie,
            "X-CSRF-Token": cachedAdminLogin.body.csrfToken,
        },
        body: JSON.stringify({ reason: "Prueba defensiva" }),
    });
    assert.equal(revokeRes.status, 200);
    const checkRevoked = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: okTerm.cookie } });
    assert.equal(checkRevoked.status, 401);
    // La sesión de máquina activa sigue intacta
    assert.equal(
        db.prepare("SELECT status FROM machine_sessions WHERE id = ?").pluck().get(activeMachineSessionId),
        "active",
    );
    db.prepare("UPDATE machine_sessions SET status = 'completed' WHERE id = ?").run(activeMachineSessionId);
});

test("SEG-03: coordinación caja/máquina, presentaciones RFID simultáneas, lectura permitida y permisos del Centro de Seguridad", async () => {
    resetVolatileSecurityState();

    // 1) Operación monetaria en caja en curso bloquea inicio en máquina
    const releaseCashier = acquireClientOperationLock({
        clientId,
        cardUid: "DEADBEEF",
        source: `cashier:${cashierUserId}`,
        kind: "cashier",
    });
    try {
        assert.throws(
            () => validateCardForMachine(machine1Id, "DEADBEEF", gatewayId),
            /CLIENT_CASHIER_OPERATION_IN_PROGRESS/,
        );
    } finally {
        releaseCashier();
    }

    // 2) Presentación simultánea en dos máquinas distintas bloquea la segunda y registra incidente con client_id
    const releaseM1 = acquireClientOperationLock({
        clientId,
        cardUid: "DEADBEEF",
        source: `machine:${machine1Id}`,
        machineId: machine1Id,
        kind: "machine",
    });
    try {
        assert.throws(
            () =>
                acquireClientOperationLock({
                    clientId,
                    cardUid: "DEADBEEF",
                    source: `machine:${machine2Id}`,
                    machineId: machine2Id,
                    kind: "machine",
                }),
            /RFID_SIMULTANEOUS_PRESENTATION/,
        );
    } finally {
        releaseM1();
    }
    recordRfidPresentation({ clientId, cardUid: "DEADBEEF", source: `machine:${machine1Id}`, machineId: machine1Id });
    assert.throws(
        () => recordRfidPresentation({ clientId, cardUid: "DEADBEEF", source: `machine:${machine2Id}`, machineId: machine2Id }),
        /RFID_SIMULTANEOUS_PRESENTATION/,
    );
    const incident = db
        .prepare("SELECT * FROM security_events WHERE event_type = 'rfid_simultaneous_presentation' ORDER BY id DESC LIMIT 1")
        .get();
    assert.ok(incident);
    assert.equal(incident.client_id, clientId);

    // 3) Consulta de sólo lectura (RFID / puntos) permanece permitida incluso con sesión de máquina activa
    const activeSessionId = insert(db, "machine_sessions", {
        machine_id: machine1Id,
        client_id: clientId,
        business_date: "2026-11-30",
        status: "active",
        denomination: 0.05,
        started_date: "2026-11-30",
        started_time: "12:00:00",
        ...stamp,
    });
    cachedCajaLogin = await signIn("caja-sec");
    assert.equal(cachedCajaLogin.status, 200);
    const rfidLookup = await fetch(`${baseUrl}/api/rfid/DEADBEEF`, {
        headers: { Cookie: cachedCajaLogin.cookie },
    });
    assert.equal(rfidLookup.status, 200);
    const rfidData = (await rfidLookup.json()).data.client;
    assert.equal(rfidData.active_machine_session?.id, activeSessionId);
    assert.equal(rfidData.card_status, "enabled");

    // 4) Tarjeta revocada bloquea también depósitos en caja
    revokeCard(clientId, adminId, "Tarjeta extraviada");
    const blockedDeposit = await fetch(`${baseUrl}/api/sales`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedCajaLogin.cookie,
            "X-CSRF-Token": cachedCajaLogin.body.csrfToken,
        },
        body: JSON.stringify({
            business_day_id: dayId,
            cashier_session_id: cashierSessionId,
            user_id: cashierUserId,
            client_id: clientId,
            nombre: "LUIS",
            card_uid: "DEADBEEF",
            business_date: "2026-11-30",
            usuario: "caja-sec",
            fecha_real: "2026-11-30",
            hora_real: "12:05:00",
            client_register_date: "2026-11-30",
            client_birth_date: "1990-01-01",
            client_gender: "M",
            efectivo: 100,
        }),
    });
    assert.equal(blockedDeposit.status, 409);
    assert.match((await blockedDeposit.json()).message, /bloqueada/i);

    // 5) Permisos en /api/security/overview: user -> 403, admin -> 200, sin sesión -> 401
    assert.equal(
        (await fetch(`${baseUrl}/api/security/overview`, { headers: { Cookie: cachedCajaLogin.cookie } })).status,
        403,
    );
    assert.equal((await fetch(`${baseUrl}/api/security/overview`)).status, 401);
    const adminOverview = await fetch(`${baseUrl}/api/security/overview`, {
        headers: { Cookie: cachedAdminLogin.cookie },
    });
    assert.equal(adminOverview.status, 200);
    const ov = getSecurityOverview();
    assert.equal(ov.policy.two_factor_enabled, false);
    assert.ok(ov.revokedCards.some((c) => c.client_id === clientId));

    // 6) Trazabilidad HTTP: registrar y revocar terminal conserva actor_id real (no NULL)
    const reauthRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedAdminLogin.cookie,
            "X-CSRF-Token": cachedAdminLogin.body.csrfToken,
        },
        body: JSON.stringify({ adminPassword: pw }),
    });
    assert.equal(reauthRes.status, 200);
    const termCreateRes = await fetch(`${baseUrl}/api/security/terminals`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedAdminLogin.cookie,
            "X-CSRF-Token": cachedAdminLogin.body.csrfToken,
        },
        body: JSON.stringify({ label: "Terminal Trazabilidad HTTP", type: "caja", bindCurrentBrowser: false }),
    });
    assert.equal(termCreateRes.status, 201);
    const createdTerm = (await termCreateRes.json()).data.terminal;
    assert.equal(createdTerm.created_by, adminId);
    const termEvent = db.prepare(
        "SELECT actor_id FROM security_events WHERE event_type = 'terminal_registered' ORDER BY id DESC LIMIT 1",
    ).get();
    assert.equal(termEvent?.actor_id, adminId);
    const termRevokeRes = await fetch(`${baseUrl}/api/security/terminals/${createdTerm.id}/revoke`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: cachedAdminLogin.cookie,
            "X-CSRF-Token": cachedAdminLogin.body.csrfToken,
        },
        body: JSON.stringify({ reason: "Prueba de trazabilidad HTTP" }),
    });
    assert.equal(termRevokeRes.status, 200);
    assert.equal((await termRevokeRes.json()).data.revoked_by, adminId);
});
