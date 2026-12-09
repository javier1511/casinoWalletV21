/* Centro de riesgos real en Chromium. API y personal ficticios; sin tocar A/B. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "../..");
const origin = "http://room.test";
const stamp = "2026-12-01T18:42:00Z";
const zoneSizes = [45, 39, 50, 51, 38, 40, 47, 50];
const machines = [];
zoneSizes.forEach((size, zone) => {
    for (let i = 0; i < size; i++) {
        const id = machines.length + 1;
        machines.push({ id, name: `M-${String(id).padStart(3, "0")}`, zone: `Zona ${zone + 1}`, connected: id % 19 !== 0, occupied: id % 3 === 0, active_sessions: id % 3 === 0 ? 1 : 0, reviews: id === 176 ? 1 : 0, status: "active", ageSeconds: 12,
            telemetry: { credit: { totalCents: id === 176 ? 125000 : 0, updatedAt: stamp } }, creditFresh: true,
        });
    }
});
const makeAlert = (id, machineId, severity, message) => ({ id, machineId, machineName: machines[machineId - 1].name, zone: machines[machineId - 1].zone, code: "TEST_EVIDENCE", severity, message, status: "open", firstDetectedAt: stamp, lastDetectedAt: stamp, details: machineId === 176 ? { totalCents: 125000 } : {}, attendedBy: null, attendedAt: null, note: null, resolvedAt: null });
const samples = [makeAlert(1, 176, "critical", "Saldo pendiente de recuperación"), makeAlert(2, 329, "high", "Gateway desconectado"), makeAlert(3, 24, "medium", "Puerta abierta")];

async function testPage(browser, role) {
    const context = await browser.newContext({ viewport: { width: 1680, height: 980 }, reducedMotion: "reduce" });
    const audit = role === "auditor";
    let alerts = samples.map(item => ({ ...item }));
    let visibleMachines = audit ? machines : [];
    let postCount = 0;
    let failAlerts = false;
    const errors = [];
    await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const endpoint = url.pathname;
        const response = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
        if (endpoint === "/api/auth/session") return response({ user: { id: 22, username: "supervisor.demo", role }, csrfToken: "fixture-csrf" });
        if (endpoint === "/api/recovery/alerts") return response({ ok: true, data: { count: 0 } });
        const prefix = audit ? "/api/audit/production/analytics" : "/api/analytics";
        if (endpoint === `${prefix}/health`) return response({ ok: true, data: { rows: visibleMachines, generatedAt: stamp } });
        if (endpoint === `${prefix}/room-alerts`) {
            if (failAlerts) return response({ ok: false, message: "Prueba de pérdida de conexión" }, 503);
            const visibleIds = new Set(visibleMachines.map(item => item.id));
            const current = alerts.filter(item => visibleIds.has(item.machineId));
            return response({ ok: true, data: { generatedAt: stamp, alerts: audit ? current.map(item => ({...item, attendedBy: null, note: null})) : current, history: [], canAttend: !audit } });
        }
        if (!audit && endpoint === "/api/analytics/room-alerts/1/attend" && route.request().method() === "POST") {
            postCount++;
            assert.equal(route.request().headers()["x-csrf-token"], "fixture-csrf");
            assert.deepEqual(route.request().postDataJSON(), { note: "Revisión técnica iniciada" });
            const updated = { ...alerts[0], status: "attended", attendedAt: stamp, attendedBy: "supervisor.demo", note: "Revisión técnica iniciada" };
            alerts = alerts.map(item => item.id === 1 ? updated : item);
            return response({ ok: true, data: updated });
        }
        if (endpoint.startsWith("/api/")) return response({ ok: false, message: "Ruta no prevista en la prueba" }, 404);
        const file = path.resolve(root, endpoint.slice(1));
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
        const contentType = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" }[path.extname(file)];
        if (!contentType) return route.abort();
        // La entrada Webpack añade styles.css a todas las páginas.
        if (endpoint === "/frontend/saludSala.html") return route.fulfill({ contentType, body: fs.readFileSync(file, "utf8").replace("</head>", '<link rel="stylesheet" href="./styles.css" /></head>') });
        return route.fulfill({ path: file, contentType });
    });
    try {
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.clock.install();
        await page.goto(`${origin}/frontend/saludSala.html`);
        if (!audit) {
            await page.waitForFunction(() => document.querySelector(".room-risk-map")?.dataset.machineCount === "0");
            assert.equal(await page.locator(".room-zone-tile").count(), 0);
            assert.equal(await page.locator(".room-kpi--total strong").textContent(), "0");
            visibleMachines = machines.slice(0, 1);
            await page.clock.fastForward(30000);
            await page.waitForFunction(() => document.querySelector(".room-risk-map")?.dataset.machineCount === "1");
            assert.equal(await page.locator(".room-zone-tile").count(), 1);
            visibleMachines = machines;
            await page.locator("#refresh").click();
        }
        await page.waitForFunction(() => document.querySelectorAll(".room-kpi").length === 6 && document.querySelectorAll(".room-zone-tile").length === 8);
        assert.equal(await page.locator(".room-kpi--total strong").textContent(), "360");
        assert.match(await page.locator("#room-zone-summary").textContent(), /Zona 4.*51 máquinas/s);
        assert.equal(await page.locator("#room-alert-heading").textContent(), "Alertas activas (3)");
        assert.match(await page.locator("#room-detail").textContent(), /M-176/);
        assert.match(await page.locator("#room-detail").textContent(), /\$1,250\.00/);
        if (audit) {
            assert.equal(await page.locator("#room-attend").isVisible(), false);
            assert.match(await page.locator("#room-subtitle").textContent(), /Base B/);
            assert.equal(postCount, 0);
        } else {
            assert.equal(await page.locator("#room-attend").isVisible(), true);
            const output = process.env.CW_ROOM_LAYOUT_OUTPUT;
            if (output) await page.screenshot({ path: output, fullPage: true });
            await page.locator("#room-alerts button").filter({ hasText: "M-176" }).click();
            await page.locator("#room-attend-button").click();
            await page.locator("#room-note").fill("Revisión técnica iniciada");
            await page.locator("#room-attend-confirm").click();
            await page.waitForFunction(() => document.querySelector("#room-history").textContent.includes("supervisor.demo"));
            assert.equal(postCount, 1);
            assert.match(await page.locator("#room-detail").textContent(), /Atendida · incidencia vigente/);
            assert.equal(await page.locator("#room-attend").isVisible(), false);
            assert.equal(await page.locator("#room-alert-heading").textContent(), "Alertas activas (3)");
            await page.locator("#room-zone").selectOption("Zona 1");
            assert.equal(await page.locator("#room-alert-heading").textContent(), "Alertas activas (1)");
            await page.locator("#room-only-alerts").check();
            await page.locator("#room-alerts button").click();
            assert.match(await page.locator("#room-detail").textContent(), /M-024/);
            failAlerts = true;
            await page.locator("#refresh").click();
            await page.waitForFunction(() => document.querySelector("#page-status").textContent.includes("Actualización incompleta"));
            assert.equal(await page.locator("#room-attend").isVisible(), false);
            assert.match(await page.locator("#room-alert-notice").textContent(), /no verificadas/);
            assert.equal(postCount, 1);
        }
        assert.deepEqual(errors, []);
        await page.setViewportSize({ width: 430, height: 900 });
        const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 4);
        assert.equal(hasOverflow, false, "el panel no debe desbordar horizontalmente en móvil");
    } finally { await context.close(); }
}

(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
    try { await testPage(browser, "admin"); await testPage(browser, "auditor"); }
    finally { await browser.close(); }
    console.log("OK: mapa de 360 máquinas, zonas reales, prioridad, atención atribuible, incidencia vigente, fallo de lectura y Base B de solo lectura.");
})().catch(error => { console.error(error); process.exitCode = 1; });
