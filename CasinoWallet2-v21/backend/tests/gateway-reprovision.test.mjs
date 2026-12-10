import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-reprovision-"));
Object.assign(process.env, {
    CASINO_DB_PATH: path.join(directory, "test.sqlite"),
    CASINO_FINANCIAL_TEST: "1",
    NODE_ENV: "test",
    ALLOW_LEGACY_BEARER: "0",
    DOTENV_CONFIG_PATH: path.join(directory, "absent.env"),
    GATEWAY_KEYS_JSON: "{}",
    GATEWAY_URLS_JSON: "{}",
    GATEWAY_PROVISIONING_KEY: "isolated-test-reprovision-key-".repeat(2),
});

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { createGatewayCredentials, rotateGatewayCredentials } = await import(
    "../src/gateway/gatewayProvisioning.service.js"
);
const {
    getGatewayInstallationPlan,
    probeGatewayConnectivity,
    applyReprovisionViaSsh,
    parseRemoteSteps,
} = await import("../src/gateway/gatewayReprovision.service.js");
const { gatewayConfig } = await import("../src/security/gatewayAuth.js");

const stamp = {
    created_date: "2026-12-08",
    created_time: "10:00:00",
    updated_date: "2026-12-08",
    updated_time: "10:00:00",
};
const pass = "AdminReprov2026!";
const hash = bcrypt.hashSync(pass, 4);
const adminId = insert(db, "users", { username: "admin_rep", password: hash, role: "admin", ...stamp });
insert(db, "users", { username: "cashier_rep", password: hash, role: "user", cashier_type: "caja", ...stamp });

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

async function httpReq(route, { method = "GET", auth = null, body = null } = {}) {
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
    try { data = JSON.parse(text); } catch { /* plain */ }
    const cookie = (response.headers.getSetCookie?.() || [])
        .find((c) => c.startsWith("cw_session=") && !c.startsWith("cw_session=;"))
        ?.split(";")[0];
    return { status: response.status, headers: response.headers, data, cookie };
}

async function login(username) {
    const res = await httpReq("/auth/signin", { method: "POST", body: { username, password: pass } });
    assert.equal(res.status, 200);
    return { cookie: res.cookie, csrf: res.data.csrfToken };
}

const created = createGatewayCredentials(
    { deviceId: "raspberry-reprov-001", ip: "192.168.50.106", apiUrl: "http://192.168.50.10:5000/gateway" },
    adminId,
);

test("plan de instalacion y probe diagnostican casino-node con credencial anterior sin exponer secretos", async () => {
    const plan = getGatewayInstallationPlan(created.gatewayId);
    assert.equal(plan.managed, true);
    assert.equal(plan.deviceId, "raspberry-reprov-001");
    assert.equal(plan.assignedIp, "192.168.50.106");
    assert.doesNotMatch(JSON.stringify(plan), new RegExp(created.variables.GATEWAY_SHARED_SECRET));

    const probe = await probeGatewayConnectivity(
        created.gatewayId,
        { host: "192.168.50.106", sshPort: 22 },
        {
            tcpProbe: async (_host, port) => ({ open: true, latencyMs: port === 22 ? 8 : 11, error: null }),
            healthProbe: async () => ({ httpStatus: 401, respondingAsCasinoNode: true }),
        },
    );
    assert.equal(probe.ssh.open, true);
    assert.equal(probe.gatewayService.respondingAsCasinoNode, true);
    assert.equal(probe.suggestedAction, "reprovision_ssh");
    assert.match(probe.diagnosis, /\/opt\/casino-node\/\.env/);
});

test("rotacion de credencial renueva secreto, exige autorizacion pendiente y bloquea con operaciones activas", () => {
    const originalSecret = created.variables.GATEWAY_SHARED_SECRET;
    const rotated = rotateGatewayCredentials(
        created.gatewayId,
        { apiUrl: "http://192.168.50.10:5000/gateway" },
        adminId,
    );
    assert.equal(rotated.deviceId, created.deviceId);
    assert.notEqual(rotated.variables.GATEWAY_SHARED_SECRET, originalSecret);
    assert.equal(gatewayConfig(created.deviceId).secret, rotated.variables.GATEWAY_SHARED_SECRET);

    // Comando pendiente bloquea nueva rotacion
    db.prepare(`
        INSERT INTO gateway_commands (gateway_id, command, status, created_date, created_time, updated_date, updated_time)
        VALUES (?, 'READ_SYSTEM_INFO', 'pending', '2026-12-08', '10:00:00', '2026-12-08', '10:00:00')
    `).run(created.gatewayId);
    assert.throws(
        () => rotateGatewayCredentials(created.gatewayId, { apiUrl: "http://192.168.50.10:5000/gateway" }, adminId),
        /pendientes/,
    );
    db.prepare("DELETE FROM gateway_commands WHERE gateway_id = ?").run(created.gatewayId);
});

test("applyReprovisionViaSsh valida entradas, aplica env por stdin, limpia secretos y registra auditoria", async () => {
    const currentSecret = gatewayConfig(created.deviceId).secret;
    const fakePassword = "MiPasswordRpiSegura!99";

    await assert.rejects(
        () => applyReprovisionViaSsh(created.gatewayId, { sshUser: "root", apiUrl: "http://192.168.50.10:5000/gateway" }, adminId),
        /usuario local/i,
    );
    await assert.rejects(
        () => applyReprovisionViaSsh(created.gatewayId, { sshUser: "casino", sshHost: "8.8.8.8", apiUrl: "http://192.168.50.10:5000/gateway" }, adminId),
        /IPv4 privada/,
    );

    let capturedStdin = "";
    let capturedArgs = [];
    const result = await applyReprovisionViaSsh(
        created.gatewayId,
        {
            sshUser: "casino",
            sshHost: "192.168.50.106",
            sshPort: 22,
            sshPassword: fakePassword,
            apiUrl: "http://192.168.50.10:5000/gateway",
            allowIdentityChange: true,
            updatePackage: false,
        },
        adminId,
        {
            executableFinder: (name) => `/usr/bin/${name}`,
            execCommand: async (_bin, args, opts) => {
                capturedArgs = args;
                capturedStdin = opts.stdinData || "";
                assert.equal(opts.env.CW_SSH_AUTH_SECRET, fakePassword);
                assert.equal(opts.env.SSH_ASKPASS_REQUIRE, "force");
                // Simular salida real de Raspberry (e intentar colar secreto en stderr para verificar scrubbing)
                return {
                    code: 0,
                    stdout: [
                        "STEP|check_install|ok|Instalación existente detectada en /opt/casino-node.",
                        "STEP|check_safety|ok|Sin calibración ni sesión de jugador activa.",
                        "STEP|check_identity|ok|Cambio de identidad confirmado (raspberry-casino-001 -> raspberry-reprov-001).",
                        "STEP|backup_env|ok|Respaldo privado creado en /opt/casino-node/data/env-backups.",
                        "STEP|apply_env|ok|Nueva credencial instalada en /opt/casino-node/.env.",
                        "STEP|restart_service|ok|Servicio casino-node.service activo.",
                        "STEP|verify_backend|ok|La Raspberry alcanzó correctamente al servidor.",
                    ].join("\n"),
                    stderr: `debug ${currentSecret} ${fakePassword}`,
                    timedOut: false,
                };
            },
        },
    );

    assert.equal(result.ok, true);
    assert.equal(result.steps.length, 7);
    assert.ok(capturedArgs.includes("casino@192.168.50.106"));
    assert.ok(!capturedArgs.join(" ").includes(currentSecret));
    assert.ok(!capturedArgs.join(" ").includes(fakePassword));
    assert.match(capturedStdin, /ALLOW_IDENTITY_CHANGE='1'/);
    // El vínculo de máquina nunca se retira (habilita el traslado conciliado) y se restaura si faltaba.
    assert.doesNotMatch(capturedStdin, /mv \/opt\/casino-node\/data\/machine-binding\.json/);
    assert.match(capturedStdin, /restore_binding/);
    assert.match(capturedStdin, /aft-state-v2\.sqlite/);
    assert.match(capturedStdin, /chmod 755 \/opt\/casino-node\/scripts\/\*\.sh/);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(currentSecret));
    assert.doesNotMatch(JSON.stringify(result), new RegExp(fakePassword));

    const event = db
        .prepare("SELECT event_type, description FROM gateway_events WHERE gateway_id = ? ORDER BY id DESC LIMIT 1")
        .get(created.gatewayId);
    assert.equal(event.event_type, "reprovision_ssh_applied");
    assert.doesNotMatch(event.description, new RegExp(currentSecret));
    assert.doesNotMatch(event.description, new RegExp(fakePassword));

    assert.equal(parseRemoteSteps("noise\nSTEP|a|ok|detalle | extra\n").length, 1);
});

test("rutas HTTP de instalacion y reprovisionamiento exigen permisos de gateways_admin", async () => {
    const admin = await login("admin_rep");
    const cashier = await login("cashier_rep");

    assert.equal((await httpReq(`/gateway/${created.gatewayId}/installation`)).status, 401);
    assert.equal((await httpReq(`/gateway/${created.gatewayId}/installation`, { auth: cashier })).status, 403);
    assert.equal((await httpReq(`/gateway/${created.gatewayId}/reprovision/credentials`, { method: "POST", auth: cashier })).status, 403);
    assert.equal((await httpReq(`/gateway/${created.gatewayId}/reprovision/ssh`, { method: "POST", auth: cashier })).status, 403);

    const planRes = await httpReq(`/gateway/${created.gatewayId}/installation`, { auth: admin });
    assert.equal(planRes.status, 200);
    assert.equal(planRes.data.data.deviceId, "raspberry-reprov-001");

    const rotRes = await httpReq(`/gateway/${created.gatewayId}/reprovision/credentials`, {
        method: "POST",
        auth: admin,
        body: { apiUrl: "http://192.168.50.10:5000/gateway" },
    });
    assert.equal(rotRes.status, 200);
    assert.equal(rotRes.headers.get("cache-control"), "no-store");
    assert.match(rotRes.data.data.variables.GATEWAY_SHARED_SECRET, /^[a-f0-9]{64}$/);
});
