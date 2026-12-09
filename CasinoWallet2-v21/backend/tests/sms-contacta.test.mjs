import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-sms-contacta-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
process.env.GATEWAY_KEYS_JSON = "{}";
process.env.GATEWAY_URLS_JSON = "{}";

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const {
    normalizeMexicoPhone,
    renderSmsMessage,
    validateSmsMessage,
    buildBasicAuthHeader,
    isSmsConfigured,
} = await import("../src/services/sms.service.js");
const { default: rulesService } = await import("../src/services/rules.service.js");
const { dispatchQueuedRuleSms } = await import("../src/rules/ruleEvents.service.js");

const nowStamp = {
    created_date: "2026-12-07",
    created_time: "12:00:00",
    updated_date: "2026-12-07",
    updated_time: "12:00:00",
};
const password = "Sms-Contacta-Test-Password-123!";
const adminId = insert(db, "users", {
    username: "admin_sms",
    password: bcrypt.hashSync(password, 4),
    role: "admin",
    ...nowStamp,
});
const cashierId = insert(db, "users", {
    username: "cajero_sms",
    password: bcrypt.hashSync(password, 4),
    role: "user",
    ...nowStamp,
});
assert.ok(adminId && cashierId);

const client1Id = insert(db, "clients", {
    nombre: "MARIANA",
    primer_apellido: "ORTEGA",
    segundo_apellido: "LUNA",
    celular: "8100001234",
    curp: "OELM920514MDFRNR00",
    nacimiento: "1992-05-14",
    genero: "F",
    registro: "2026-12-07",
    hora: "12:00:00",
    card_uid: "AABB0001",
    balance: 0,
    ...nowStamp,
});
const client2Id = insert(db, "clients", {
    nombre: "CARLOS",
    primer_apellido: "RUIZ",
    segundo_apellido: "",
    celular: "+52 81-1111-2222",
    curp: "RUCA900815HJCRRS01",
    nacimiento: "1990-08-15",
    genero: "M",
    registro: "2026-12-07",
    hora: "12:00:00",
    card_uid: "AABB0002",
    balance: 0,
    ...nowStamp,
});
const clientInvalidPhoneId = insert(db, "clients", {
    nombre: "SIN_CEL",
    primer_apellido: "TEST",
    segundo_apellido: "",
    celular: "12345",
    curp: "SCTE910101HDFRRS02",
    nacimiento: "1991-01-01",
    genero: "M",
    registro: "2026-12-07",
    hora: "12:00:00",
    card_uid: "AABB0003",
    balance: 0,
    ...nowStamp,
});

const campaignId = insert(db, "marketing_campaigns", {
    name: "Campaña SMS VIP",
    objective: "Pruebas Contacta.mx",
    status: "active",
    starts_on: "2026-12-01",
    ends_on: "2026-12-31",
    created_by: adminId,
});
insert(db, "business_days", {
    business_date: "2026-12-07",
    opening_time: "08:00:00",
    status: "open",
    opened_by_user_id: adminId,
    ...nowStamp,
});
const readyMessageId = insert(db, "marketing_messages", {
    campaign_id: campaignId,
    channel: "sms",
    subject: "Bienvenida Diamante",
    body: "Hola {nombre}, tu bono Diamante te espera hoy.",
    status: "ready",
    created_by: adminId,
});
const draftMessageId = insert(db, "marketing_messages", {
    campaign_id: campaignId,
    channel: "sms",
    subject: "Borrador SMS",
    body: "Borrador sin aprobar",
    status: "draft",
    created_by: adminId,
});

const contactaCalls = [];
let contactaMock = {
    sendStatus: 200,
    sendBody: (payload) => ({
        status: true,
        error: false,
        description: {
            added_on: "2026-12-07 19:55:00",
            charge: 0.45,
            country: { country: "MEXICO", iso_code: "MX", type: "MOVIL" },
            encoding: "gsm",
            id: 500001 + contactaCalls.length,
            job_id: String(500001 + contactaCalls.length),
            length: payload.msg.length,
            message: payload.msg,
            number: payload.phone,
            segments: 1,
            sender: payload.sender || "Diamante",
        },
    }),
    balanceStatus: 200,
    balanceBody: {
        status: true,
        error: false,
        description: [{ username: "Diamante", name: "Diamante", balance: 1500.5, limit_credit: 0 }],
    },
};

const readBody = (req) =>
    new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });

const mockServer = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const url = new URL(req.url, "http://127.0.0.1");
    const jsonBody = raw ? JSON.parse(raw) : null;
    contactaCalls.push({
        method: req.method,
        pathname: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        authorization: req.headers.authorization || null,
        body: jsonBody,
    });
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/v2/sms/send") {
        res.statusCode = contactaMock.sendStatus;
        const body = typeof contactaMock.sendBody === "function"
            ? contactaMock.sendBody(jsonBody)
            : contactaMock.sendBody;
        res.end(JSON.stringify(body));
        return;
    }
    if (url.pathname === "/v2/balance") {
        res.statusCode = contactaMock.balanceStatus;
        res.end(JSON.stringify(contactaMock.balanceBody));
        return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ status: false, error: true, description: "Not found" }));
});

await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const mockSendUrl = `http://127.0.0.1:${mockServer.address().port}/v2/sms/send`;

const appServer = app.listen(0, "127.0.0.1");
await new Promise((resolve) => appServer.once("listening", resolve));
const appBase = `http://127.0.0.1:${appServer.address().port}`;

const loginAs = async (username) => {
    const res = await fetch(`${appBase}/api/auth/signin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    const cookie = res.headers
        .getSetCookie()
        .find((v) => v.startsWith("cw_session=") && !v.startsWith("cw_session=;"))
        .split(";")[0];
    return { cookie, csrf: data.csrfToken };
};

const adminAuth = await loginAs("admin_sms");
const cashierAuth = await loginAs("cajero_sms");

const apiReq = async (route, { method = "GET", body = null, auth = adminAuth } = {}) => {
    const headers = { cookie: auth.cookie, "x-csrf-token": auth.csrf };
    if (body !== null) headers["Content-Type"] = "application/json";
    const res = await fetch(`${appBase}/api${route}`, {
        method,
        headers,
        ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, data: await res.json() };
};

after(async () => {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => mockServer.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

test("Contacta.mx utilidades: normalización 10 dígitos MX, plantillas, Basic Auth y protección en entorno test", () => {
    assert.equal(normalizeMexicoPhone("8100001234"), "8100001234");
    assert.equal(normalizeMexicoPhone("+52 81-0000-1234"), "8100001234");
    assert.equal(normalizeMexicoPhone("5218100001234"), "8100001234");
    assert.equal(normalizeMexicoPhone("12345"), "");

    assert.equal(
        renderSmsMessage("Hola {nombre} {primer_apellido}!", {
            nombre: "Mariana",
            primer_apellido: "Ortega",
        }),
        "Hola Mariana Ortega!",
    );
    assert.equal(validateSmsMessage("ab").valid, false);
    assert.equal(validateSmsMessage("a".repeat(161)).valid, false);
    assert.equal(validateSmsMessage("Hola Diamante").valid, true);

    assert.equal(
        buildBasicAuthHeader("Diamante", "secret-key"),
        `Basic ${Buffer.from("Diamante:secret-key").toString("base64")}`,
    );

    // En NODE_ENV=test sin SMS_ALLOW_IN_TEST=1 no debe disparar envíos reales accidentalmente
    assert.equal(
        isSmsConfigured({
            NODE_ENV: "test",
            SMS_CONTACTA_USER: "Diamante",
            SMS_CONTACTA_API_KEY: "test_key",
            SMS_CONTACTA_URL: mockSendUrl,
        }),
        false,
    );
});

test("HTTP /api/sms: estado, saldo, envío individual, lote CRM y campaña Marketing con Basic Auth Contacta.mx", async () => {
    process.env.SMS_CONTACTA_USER = "Diamante";
    process.env.SMS_CONTACTA_API_KEY = "test_api_key_contacta";
    process.env.SMS_CONTACTA_URL = mockSendUrl;
    process.env.SMS_ALLOW_IN_TEST = "1";
    contactaCalls.length = 0;

    try {
        const expectedAuth = buildBasicAuthHeader("Diamante", "test_api_key_contacta");

        const statusRes = await apiReq("/sms/status");
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.data.configured, true);
        assert.equal(statusRes.data.provider, "contacta");

        const forbidden = await apiReq("/sms/send", {
            method: "POST",
            auth: cashierAuth,
            body: { phone: "8100001234", message: "Prueba cajero" },
        });
        assert.equal(forbidden.status, 403);

        const balanceRes = await apiReq("/sms/balance");
        assert.equal(balanceRes.status, 200);
        assert.equal(balanceRes.data.accounts[0].username, "Diamante");
        assert.equal(balanceRes.data.accounts[0].balance, 1500.5);
        assert.equal(contactaCalls.at(-1).authorization, expectedAuth);

        const singleRes = await apiReq("/sms/send", {
            method: "POST",
            body: { phone: "+52 81-0000-1234", message: "Bienvenido a Casino Diamante" },
        });
        assert.equal(singleRes.status, 200);
        assert.equal(singleRes.data.ok, true);
        assert.equal(singleRes.data.number, "8100001234");
        const lastSingle = contactaCalls.at(-1);
        assert.equal(lastSingle.pathname, "/v2/sms/send");
        assert.equal(lastSingle.authorization, expectedAuth);
        assert.equal(lastSingle.body.phone, "8100001234");
        assert.equal(lastSingle.body.msg, "Bienvenido a Casino Diamante");
        assert.equal("sender" in lastSingle.body, false);

        const bulkRes = await apiReq("/sms/send", {
            method: "POST",
            body: {
                client_ids: [client1Id, client2Id, clientInvalidPhoneId],
                message: "Hola {nombre}, promoción activa hoy.",
            },
        });
        assert.equal(bulkRes.status, 200);
        assert.equal(bulkRes.data.sent, 2);
        assert.equal(bulkRes.data.failed, 0);
        assert.equal(bulkRes.data.skipped, 1);

        const draftRes = await apiReq(`/sms/messages/${draftMessageId}/send`, { method: "POST", body: {} });
        assert.equal(draftRes.status, 409);

        const mktRes = await apiReq(`/sms/messages/${readyMessageId}/send`, { method: "POST", body: {} });
        assert.equal(mktRes.status, 200);
        assert.equal(mktRes.data.sent, 2);
        assert.equal(mktRes.data.skipped, 1);

        // Regla automática send_sms: simulación NO envía; ejecución real encola y despacha fuera de SQLite
        const beforeRuleCalls = contactaCalls.length;
        const ruleId = insert(db, "rules", {
            name: "Regla SMS Bienvenida",
            rule_type: "sms",
            event: "deposit_created",
            status: "active",
            priority: 1,
            analysis_scope: "business_day",
            recurrence: "per_event",
            created_by: adminId,
            ...nowStamp,
        });
        insert(db, "rule_conditions", {
            rule_id: ruleId,
            parameter: "deposit_amount",
            operator: ">=",
            value: "100",
        });
        insert(db, "rule_actions", {
            rule_id: ruleId,
            action_type: "send_sms",
            action_value: "Gracias {nombre} por tu visita.",
        });

        const sim = rulesService.processEvent({
            event: "deposit_created",
            clientId: client1Id,
            context: { deposit_amount: 500 },
            simulation: true,
        });
        assert.equal(contactaCalls.length, beforeRuleCalls);
        const simAction = sim.results.find((r) => r.rule_id === ruleId).actions[0];
        assert.equal(simAction.simulated, true);
        assert.equal(simAction.action_type, "send_sms");
        assert.equal(simAction.action_value, "Gracias {nombre} por tu visita.");

        const realExec = rulesService.processEvent({
            event: "deposit_created",
            clientId: client1Id,
            context: { deposit_amount: 500 },
            sourceEvent: { id: 99, event_key: "evt-sms-99" },
            simulation: false,
        });
        const realAction = realExec.results.find((r) => r.rule_id === ruleId).actions[0];
        assert.equal(realAction.executed, true);
        assert.equal(realAction.queued, true);
        const dispatched = await dispatchQueuedRuleSms({ result: realExec });
        assert.equal(dispatched.length, 1);
        assert.equal(dispatched[0].ok, true);
        assert.equal(contactaCalls.at(-1).body.msg, "Gracias MARIANA por tu visita.");

        // Errores Contacta.mx: 401 (whitelist/key) y 402 (sin créditos)
        contactaMock.sendStatus = 401;
        contactaMock.sendBody = { status: false, error: true, description: "Your key auth is not valid" };
        const unauth = await apiReq("/sms/send", {
            method: "POST",
            body: { phone: "8100001234", message: "Prueba 401" },
        });
        assert.equal(unauth.status, 502);
        assert.equal(unauth.data.code, "CONTACTA_UNAUTHORIZED");

        contactaMock.sendStatus = 402;
        contactaMock.sendBody = { status: false, error: true, description: "No credits" };
        const noCredits = await apiReq("/sms/send", {
            method: "POST",
            body: { phone: "8100001234", message: "Prueba 402" },
        });
        assert.equal(noCredits.status, 402);
        assert.equal(noCredits.data.code, "CONTACTA_NO_CREDITS");
    } finally {
        delete process.env.SMS_CONTACTA_USER;
        delete process.env.SMS_CONTACTA_API_KEY;
        delete process.env.SMS_CONTACTA_URL;
        delete process.env.SMS_ALLOW_IN_TEST;
    }
});
