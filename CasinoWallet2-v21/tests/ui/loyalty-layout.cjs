const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const pages = [
    ["campanas", "campanas.html", "#campaign-form"],
    ["crm", "crm.html", ".crm__segment-panel"],
    ["segmentos", "segmentosCRM.html", "#segments table"],
    ["reglas", "rules.html", "#ruleName"],
    ["marketing", "marketing.html", "#message-form"],
    ["equivalencias", "configuracionPuntos.html", "#points-settings fieldset"],
    ["puntos", "lealtad.html?view=points", "#view form"],
    ["recompensas", "lealtad.html?view=catalog", "#view form"],
    ["canjes", "lealtad.html?view=redemptions", "#view button"],
    ["reporte-puntos", "reportePuntos.html", "#view form"],
    ["retiro-ventas", "ventas.html", ".sales-withdrawal-preview"],
];

async function main() {
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1", TEST_UI_SUPERADMIN: "1" },
    });
    let browser;
    try {
        const port = await new Promise((resolve, reject) => {
            server.stdout.on("data", data => {
                const match = String(data).match(/BROWSER_LAB_READY (\d+)/);
                if (match) resolve(Number(match[1]));
            });
            server.stderr.on("data", data => process.stderr.write(data));
            server.once("exit", code => reject(new Error(`Laboratorio: ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;
        browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
        const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 1000 } });
        await context.route("https://fonts.googleapis.com/**", route => route.abort());
        const login = await context.request.post(`${base}/api/auth/signin`, { data: { username: "admin", password: "SoloPruebas2026-no-real!" } });
        assert.equal(login.status(), 200);
        const token = (await login.json()).csrfToken;
        const post = async (url, data) => {
            const response = await context.request.post(`${base}/api${url}`, { headers: { "X-CSRF-Token": token }, data });
            assert.ok(response.ok(), await response.text());
            return (await response.json()).data;
        };
        const segment = await post("/loyalty/segments", { name: "SEGMENTO DE DISEÑO", clientIds: [1] });
        const rule = await post("/rules", { name: "REGLA DE DISEÑO", description: "Depósito mínimo", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [] });
        const { promotion } = await post("/promotions", { name: "PROMOCIÓN DE DISEÑO", amount: 20, status: "active", valid_from_date: "2026-10-20", valid_until_date: "2026-10-20", delivery_mode: "rule_automatic", auto_activate: 0 });
        const campaign = await post("/loyalty/campaigns", { name: "CAMPAÑA DE DISEÑO", objective: "Validación de operaciones", starts_on: "2026-10-20", ends_on: "2026-10-20", budget_cents: 200000, status: "active", segments: [segment.id], rules: [rule.id], promotions: [promotion.id] });
        await post("/loyalty/messages", { campaign_id: campaign.id, rule_id: null, channel: "internal", subject: "COMUNICACIÓN DE DISEÑO", body: "Texto de comunicación ficticia.", status: "ready" });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const results = path.join(root, "tests/results/layout");
        fs.mkdirSync(results, { recursive: true });
        for (const [width, height] of [[1440, 1000], [390, 844]]) {
            await page.setViewportSize({ width, height });
            for (const [name, address, ready] of pages) {
                await page.goto(`${base}/${address}`);
                await page.locator(ready).first().waitFor({ state: "visible" });
                await page.locator(".app-layout--ready").waitFor();
                if (name === "campanas") {
                    await page.locator("#campaigns").getByText("CAMPAÑA DE DISEÑO", { exact: true }).waitFor();
                    assert.equal(await page.locator("#campaigns th").count(), 6);
                    await page.getByText("CAMPAÑA DE DISEÑO", { exact: true }).first().scrollIntoViewIfNeeded();
                    await page.locator("#campaigns details summary").click();
                    assert.ok(await page.getByText("Clientes con puntos", { exact: true }).isVisible());
                } else if (name === "crm") {
                    await page.locator("#nombre").fill("CLIENTE");
                    await page.locator("#searchClient").click();
                    await page.locator(".crm__row-container").first().waitFor();
                    assert.ok(await page.locator(".crm__client-selection input").first().isChecked());
                } else if (name === "reglas") {
                    assert.ok(await page.locator(".rules__general-inputs > .rules__field").count() >= 10);
                } else if (name === "puntos") {
                    const lookupCard = page.locator('#view input[name="cardUid"]').first();
                    const readerValue = String(parseInt("DDCCBBAA", 16));
                    await lookupCard.pressSequentially(readerValue);
                    for (let attempt = 0; attempt < 20 && await lookupCard.inputValue() !== "AABBCCDD"; attempt++) await page.waitForTimeout(50);
                    assert.equal(await lookupCard.inputValue(), "AABBCCDD");
                    await page.locator("#view button[type=submit]").first().click();
                    await page.locator(".loyalty-metrics dd").first().waitFor();
                    assert.equal(await page.locator(".loyalty-metrics dd").count(), 4);
                    const redeemCard = page.locator('#view input[name="cardUid"]').last();
                    await redeemCard.pressSequentially(readerValue);
                    for (let attempt = 0; attempt < 20 && await redeemCard.inputValue() !== "AABBCCDD"; attempt++) await page.waitForTimeout(50);
                    assert.equal(await redeemCard.inputValue(), "AABBCCDD");
                } else if (name === "equivalencias" && width === 1440) {
                    const groups = await page.locator("#points-settings > fieldset").evaluateAll(fields => fields.slice(0, 3).map(field => field.getBoundingClientRect().height));
                    assert.ok(Math.max(...groups) - Math.min(...groups) <= 2, `Tarjetas de equivalencias desalineadas: ${groups}`);
                }
                await page.evaluate(() => scrollTo(0, 0));
                const geometry = await page.evaluate(() => {
                    const main = document.querySelector(".app-layout > :not(.menu-container)");
                    const viewport = document.documentElement.clientWidth;
                    const box = main.getBoundingClientRect();
                    const bad = Array.from(main.querySelectorAll("input:not(.date-input-picker), select, textarea, button, fieldset"))
                        .filter(el => {
                            const rect = el.getBoundingClientRect();
                            return rect.width > 0 && rect.height > 0 && rect.right > viewport + 2 && !el.closest(".loyalty-table-wrap, .crm__table-container, .rule-demo__result, dialog");
                        }).map(el => `${el.tagName} ${el.id || el.name || el.className}`);
                    return { viewport, document: document.documentElement.scrollWidth, main: Math.ceil(box.right), bad };
                });
                console.log(`${name} ${width}: ${JSON.stringify(geometry)}`);
                await page.screenshot({ path: path.join(results, `${name}-${width}.png`) });
                assert.ok(geometry.document <= geometry.viewport + 2, `${name} desborda el documento: ${JSON.stringify(geometry)}`);
                assert.ok(geometry.main <= geometry.viewport + 2, `${name} desborda el contenido: ${JSON.stringify(geometry)}`);
                assert.deepEqual(geometry.bad, [], `${name} controles fuera del área visible`);
            }
        }
        const superLogin = await context.request.post(`${base}/api/auth/signin`, { data: { username: "superadmin-ui", password: "SoloPruebas2026-no-real!" } });
        assert.equal(superLogin.status(), 200);
        for (const [width, height] of [[1440, 1000], [390, 844]]) {
            await page.setViewportSize({ width, height });
            await page.goto(`${base}/configuracionBalance.html`);
            await page.locator("#balance-wagering button:not(:disabled)").waitFor();
            assert.ok(await page.locator("#balance-wagering .loyalty-field--check").isVisible());
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2));
            await page.screenshot({ path: path.join(results, `balance-${width}.png`) });
        }
        assert.deepEqual(errors, []);
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
