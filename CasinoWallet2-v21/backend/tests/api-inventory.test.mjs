/* Todas las rutas registradas: HTTP real, SQLite temporal y sesiones por
   cookie. Los flujos financieros completos se prueban en integrated,
   dispatch, recovery, qa-lifecycle y qa-replay-closures. */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { configureSyntheticOperationsFixture, insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-api-inventory-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
process.env.GATEWAY_KEYS_JSON = "{}";
process.env.GATEWAY_URLS_JSON = "{}";
const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const inventory = JSON.parse(
    fs.readFileSync(new URL("./fixtures/api-inventory.json", import.meta.url)),
);
const fixture = JSON.parse(
    fs.readFileSync(
        new URL("./fixtures/session9-sanitized.json", import.meta.url),
    ),
);
const password = "API-laboratorio-temporal-123!";
for (const name of [
    "users",
    "business_days",
    "clients",
    "promotions",
    "client_promotions",
    "gateways",
    "machines",
    "machine_sessions",
]) {
    for (const row of fixture[name]) insert(db, name, row);
}
db.prepare("UPDATE users SET password=?").run(bcrypt.hashSync(password, 4));
const admin = db
    .prepare("SELECT * FROM users WHERE role='admin' LIMIT 1")
    .get();
configureSyntheticOperationsFixture(db, admin.id);
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let cookie;
let csrf;
const results = [];
async function request(
    route,
    method = "GET",
    body = null,
    authenticated = true,
) {
    const headers = { "content-type": "application/json" };
    if (authenticated && cookie) {
        headers.cookie = cookie;
        headers["x-csrf-token"] = csrf;
    }
    const options = { method, headers, signal: AbortSignal.timeout(10000) };
    if (method !== "GET") options.body = JSON.stringify(body || {});
    const response = await fetch(origin + "/api" + route, options);
    const text = await response.text();
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        data = text;
    }
    results.push({
        method,
        route,
        authenticated,
        status: response.status,
        message: data?.message || null,
    });
    return { response, status: response.status, data };
}
const signin = await request(
    "/auth/signin",
    "POST",
    { username: admin.username, password },
    false,
);
assert.equal(signin.status, 200);
cookie = signin.response.headers
    .getSetCookie()
    .find(
        (value) =>
            value.startsWith("cw_session=") &&
            !value.startsWith("cw_session=;"),
    )
    .split(";")[0];
csrf = signin.data.csrfToken;
const publicRoutes = new Map([
    ["GET /health", 200],
    ["GET /gateway/ping", 200],
    ["POST /auth/signin", 400],
]);
const samplePath = (route) =>
    route
        .replace(/(sessions)\/:id/g, "$1/" + fixture.machine_sessions[0].id)
        .replace(/:card_uid/g, fixture.clients[0].card_uid)
        .replace(/:key/g, "request-not-created")
        .replace(/:[A-Za-z]+/g, "1");

for (const entry of inventory) {
    test(`HTTP sin credenciales: ${entry.method} ${entry.path}`, async () => {
        const key = entry.method + " " + entry.path;
        const response = await request(
            samplePath(entry.path),
            entry.method,
            null,
            false,
        );
        if (publicRoutes.has(key))
            assert.equal(
                response.status,
                publicRoutes.get(key),
                JSON.stringify(response.data),
            );
        else
            assert.ok(
                [401, 403].includes(response.status),
                JSON.stringify(response),
            );
    });
}
for (const entry of inventory.filter((entry) => entry.method === "GET")) {
    test(`HTTP lectura autenticada: ${entry.path}`, async () => {
        const query =
            "?startDate=2026-10-29&endDate=2026-10-29&business_date=2026-10-29&date=2026-10-29&year=2026&month=10&clientId=1&gatewayId=1&machineId=1&card_uid=" +
            fixture.clients[0].card_uid;
        const response = await request(samplePath(entry.path) + query);
        const expected = {
            "/gateway/:gatewayId/commands/pending": 401,
            "/gateway/player-display": 401,
            "/sales/requests/:key": 404,
            "/sales/:id/receipt": 404,
            "/receipt-templates/:id": 404,
            "/cashier/currentSession": 404,
            "/rules/:ruleId": 404,
            "/rules/created-report/:ruleId": 404,
            "/rules/created-report/:ruleId/executions": 404,
            "/recovery/batches/:id": 409,
            "/sms/balance": 503,
            "/ocr/sessions/:sessionId/result": 400,
        };
        assert.equal(
            response.status,
            expected[entry.path] || 200,
            JSON.stringify(response),
        );
        if (!entry.path.endsWith(".csv"))
            assert.notEqual(
                typeof response.data,
                "string",
                "La API debe responder JSON",
            );
    });
}

test("SAS HTTP usa el ID de consulta y el estado de conexión del gateway", async () => {
    db.prepare(
        "UPDATE gateways SET connection_status='online' WHERE id=1",
    ).run();
    db.prepare("UPDATE machines SET sas_online=1 WHERE id=1").run();
    const online = await request("/sas/status?machineId=1");
    assert.equal(online.status, 200);
    assert.equal(online.data.data.online, true);
    assert.equal(online.data.data.gateway.status, "online");
    db.prepare(
        "UPDATE gateways SET connection_status='offline' WHERE id=1",
    ).run();
    assert.equal(
        (await request("/sas/status?machineId=1")).data.data.online,
        false,
    );
    assert.equal((await request("/sas/status?machineId=texto")).status, 400);
    assert.equal((await request("/sas/status?machineId=999999")).status, 404);
});

test("promociones HTTP: crear, consultar, cambiar estado y eliminar catálogo sin uso", async () => {
    const created = await request("/promotions", "POST", {
        name: "API matriz",
        description: "Laboratorio",
        amount: 10,
        status: "active",
        valid_from_date: "2026-10-01",
        valid_until_date: "2026-12-31",
        auto_assign: 0,
        auto_activate: 0,
        new_clients_only: 0,
        forfeit_winnings_on_expiration: 1,
        reuse_locked_winnings: 1,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = db
        .prepare("SELECT id FROM promotions WHERE name='API matriz'")
        .get().id;
    const auth = await request("/auth/reauthenticate", "POST", {
        adminPassword: password,
    });
    assert.equal(auth.status, 200);
    const changed = await request(`/promotions/${id}/catalog-status`, "PATCH", {
        status: "inactive",
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal(
        db.prepare("SELECT status FROM promotions WHERE id=?").get(id).status,
        "inactive",
    );
    assert.equal((await request(`/promotions/${id}`, "DELETE")).status, 200);
    assert.equal(
        db.prepare("SELECT id FROM promotions WHERE id=?").get(id),
        undefined,
    );
});

test("reglas HTTP: crear, consultar, ejecutar evento, desactivar y eliminar", async () => {
    const created = await request("/rules", "POST", {
        name: "API regla",
        rule_type: "category",
        event: "deposit_created",
        priority: 1,
        conditions: [
            { parameter: "deposit_amount", operator: ">=", value: 100 },
        ],
        actions: [{ action_type: "set_category", action_value: 2 }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = db
        .prepare("SELECT id FROM rules WHERE name='API regla'")
        .get().id;
    assert.equal((await request(`/rules/${id}`)).status, 200);
    const previousCategory = db
        .prepare("SELECT category FROM clients WHERE id=1")
        .get().category;
    const triggered = await request("/rules/test/event", "POST", {
        event: "deposit_created",
        clientId: 1,
        context: { deposit_amount: 100 },
    });
    assert.equal(triggered.status, 200, JSON.stringify(triggered.data));
    assert.equal(
        db.prepare("SELECT category FROM clients WHERE id=1").get().category,
        previousCategory,
    );
    assert.equal(triggered.data.data.results[0].actions[0].simulated, true);
    assert.equal(
        (await request(`/rules/${id}/status`, "PATCH", { status: "inactive" }))
            .status,
        200,
    );
    assert.equal((await request(`/rules/${id}`, "DELETE")).status, 200);
});

after(async () => {
    const output = process.env.QA_OUT || path.resolve("qa-results");
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(
        path.join(output, "api-http-inventory.json"),
        JSON.stringify(results, null, 2),
    );
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

test("reglas HTTP: simulación inválida y confirmar reserva dos veces", async () => {
    const { default: campaigns } =
        await import("../src/promotions/promotions.repository.js");
    const { default: rules } =
        await import("../src/repositories/rules.repository.js");
    const { validateRuleInput } = await import("../src/rules/ruleInput.js");
    const { dispatchPendingRuleEvents } =
        await import("../src/rules/ruleEvents.service.js");
    const campaign = campaigns.create({
        name: "Confirmación HTTP",
        amount: 25,
        status: "active",
        delivery_mode: "rule_manual",
        valid_from_date: "2026-10-01",
        valid_until_date: "2026-12-31",
        auto_activate: 0,
    });
    const input = {
        name: "Beneficio por categoría HTTP",
        rule_type: "category",
        event: "category_changed",
        analysis_scope: "business_day",
        max_grants: 1,
        conditions: [
            { parameter: "current_category", operator: "=", value: 7 },
        ],
        actions: [
            { action_type: "assign_promotion", action_value: campaign.id },
        ],
    };
    rules.create(validateRuleInput(input));
    db.prepare("UPDATE clients SET category='7' WHERE id=1").run();
    dispatchPendingRuleEvents({ clientId: 1, limit: 100 });
    const pending = await request("/rules/pending-grants");
    assert.equal(pending.status, 200);
    const claim = pending.data.data.find(
        (row) => row.promotion_id === campaign.id,
    );
    assert.ok(claim);
    assert.equal(
        (await request(`/rules/pending-grants/${claim.id}/confirm`, "POST"))
            .status,
        200,
    );
    const replay = await request(
        `/rules/pending-grants/${claim.id}/confirm`,
        "POST",
    );
    assert.equal(replay.status, 200);
    assert.equal(replay.data.data.changed, false);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM client_promotions WHERE promotion_id=?",
            )
            .get(campaign.id).n,
        1,
    );
    assert.equal(
        (await request("/rules/pending-grants/abc/confirm", "POST")).status,
        400,
    );
    assert.equal(
        (await request("/rules/pending-grants/999999/confirm", "POST")).status,
        404,
    );
    assert.equal(
        (
            await request("/rules/test/event", "POST", {
                event: "deposit_created",
                clientId: 999999,
            })
        ).status,
        404,
    );
    assert.equal(
        (
            await request("/rules/test/event", "POST", {
                event: "deposit_created",
                clientId: 1,
                rule: input,
            })
        ).status,
        400,
    );
});

test("HTTP v17: actor autenticado, creación operativa, detalles archivados y fechas independientes", async () => {
    const operationalDate = db.prepare("SELECT business_date FROM business_days WHERE status='open' ORDER BY id DESC LIMIT 1").get().business_date;
    const created = await request("/rules", "POST", {
        name: "Regla reporte v17", rule_type: "category", event: "deposit_created",
        created_by: 99999, created_business_date: "1990-01-01",
        analysis_scope: "business_day", recurrence: "per_event",
        conditions: [{ parameter: "deposit_amount", operator: ">=", value: 20 }],
        actions: [{ action_type: "set_category", action_value: 2 }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const rule = created.data.data;
    assert.equal(rule.created_by, admin.id);
    assert.equal(rule.created_business_date, operationalDate);
    const range = new URLSearchParams({ startDate: operationalDate, endDate: operationalDate, search: String(rule.id) });
    const report = await request(`/rules/created-report?${range}`);
    assert.equal(report.status, 200);
    assert.equal(report.data.total, 1);
    assert.equal(report.data.rows[0].creator_name, admin.username);
    assert.equal((await request(`/rules/${rule.id}`, "DELETE")).status, 200);
    const detail = await request(`/rules/created-report/${rule.id}`);
    assert.equal(detail.status, 200);
    assert.ok(detail.data.deleted_at);
    assert.equal(detail.data.conditions.length, 1);
    assert.equal((await request(`/rules/created-report/${rule.id}/executions`)).status, 400);
    assert.equal((await request(`/rules/created-report/${rule.id}/executions?${range}`)).status, 200);
    assert.equal((await request("/rules/created-report?startDate=2026-02-30&endDate=2026-03-01")).status, 400);
    assert.equal((await request("/rules/created-report/abc")).status, 400);
    const promotions = await request(`/promotions/clients/reportByDate?${range}`);
    assert.equal(promotions.status, 200);
    assert.ok(Array.isArray(promotions.data.rows));
    assert.ok(Array.isArray(promotions.data.currentBalances));
    assert.ok(Number.isSafeInteger(promotions.data.totals.assigned_cents));
});
