/* Regresión de los reportes nuevos sobre el build real y una pareja A/B
   temporal. No utiliza la sesión, las máquinas ni los saldos de la demo. */
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "../..");
const output = path.join(root, "tests/results/operations-reports");

async function main() {
    fs.mkdirSync(output, { recursive: true });
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1" },
    });
    let browser;
    try {
        const port = await new Promise((resolve, reject) => {
            let buffer = "";
            server.stdout.on("data", data => {
                buffer += data.toString();
                const match = buffer.match(/BROWSER_LAB_READY (\d+)/);
                if (match) resolve(Number(match[1]));
            });
            server.stderr.on("data", data => process.stderr.write(data));
            server.once("error", reject);
            server.once("exit", code => reject(new Error(`Laboratorio salió con código ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;
        browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
        const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: "reduce" });
        // Sin peticiones externas: fuentes remotas no son parte de esta prueba.
        await context.route("https://fonts.googleapis.com/**", route => route.fulfill({ body: "", contentType: "text/css" }));
        const auth = await context.request.post(`${base}/api/auth/signin`, {
            data: { username: "admin", password: "SoloPruebas2026-no-real!" },
        });
        assert.equal(auth.status(), 200, await auth.text());
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => {
            if (message.type() === "error") errors.push(message.text());
        });
        const range = async () => {
            await page.locator("[name=startDate]").fill("2026-10-20");
            await page.locator("[name=endDate]").fill("2026-10-20");
            await page.locator("#filters").evaluate(form => form.requestSubmit());
            await page.locator("#summary .ops-kpi").first().waitFor();
        };
        const responsiveEvidence = async (name, table) => {
            for (const width of [1440, 390, 960]) {
                await page.setViewportSize({ width, height: 1080 });
                await page.waitForTimeout(180);
                const layout = await page.locator(table).evaluate(element => {
                    const root = document.documentElement;
                    return { viewport: root.clientWidth, documentWidth: root.scrollWidth,
                        tableWidth: element.clientWidth, tableScrollWidth: element.scrollWidth };
                });
                assert.ok(layout.tableWidth > 0, `${name} ${width}: tabla sin ancho`);
                assert.ok(layout.documentWidth <= layout.viewport + 1,
                    `${name} ${width}: desbordamiento exterior ${JSON.stringify(layout)}`);
                if (name === "zonas" && width === 390) {
                    const labels = await page.locator("#machine-rows tbody tr:first-child td").evaluateAll(cells => cells.map(td => ({
                        label: td.dataset.label, pseudo: getComputedStyle(td, "::before").content,
                    })));
                    assert.ok(labels.length > 0 && labels.every(({ label, pseudo }) => label && pseudo.includes(label)),
                        `Las celdas de la tarjeta móvil deben conservar sus etiquetas: ${JSON.stringify(labels)}`);
                }
                if (width !== 960) await page.screenshot({ path: path.join(output, `${name}-${width}.png`), fullPage: true });
                console.log(name, width, layout);
            }
        };

        await page.goto(`${base}/reporteZonas.html`);
        const inventory = page.locator("#machine-rows tbody tr[data-machine-id]");
        await inventory.first().waitFor();
        assert.equal(await inventory.count(), 1);
        assert.match(await inventory.locator("[data-field=clientName]").textContent(), /CLIENTE DE PRUEBAS/);
        assert.match(await inventory.locator("[data-field=operationalState]").textContent(), /Sin conexión/i);
        assert.match(await inventory.locator("[data-field=wagered]").textContent(), /Sin verificar/);
        assert.match(await inventory.locator("[data-field=pendingLoadAmount]").textContent(), /\$100\.00/);
        await page.locator("#machine-filter").selectOption("active");
        assert.equal(await inventory.count(), 1);
        await page.locator("#machine-filter").selectOption("available");
        assert.equal(await inventory.count(), 0);
        await page.locator("#machine-filter").selectOption("offline");
        assert.equal(await inventory.count(), 1);
        await page.locator("#machine-search").fill("NO EXISTE");
        assert.equal(await inventory.count(), 0);
        await page.locator("#machine-search").fill("IGT-LAB");
        assert.equal(await inventory.count(), 1);
        await page.locator("#machine-search").fill("");
        await page.locator("#machine-filter").selectOption("all");
        await range();
        assert.equal(await inventory.count(), 1, "Consultar historial no debe perder el inventario real");
        await responsiveEvidence("zonas", "#machine-rows");

        await page.goto(`${base}/reporteClienteMaquinas.html`);
        await page.getByText("Selecciona las fechas operativas y presiona Consultar.", { exact: true }).waitFor();
        await range();
        const card = name => page.locator("#summary .ops-kpi").filter({ hasText: name }).locator("strong");
        assert.equal(await card("Clientes únicos").textContent(), "1");
        assert.equal(await card("Sesiones activas del filtro").textContent(), "1");
        assert.equal(await card("Carga pendiente").textContent(), "$100.00");
        assert.equal(await card("Duración promedio verificable").textContent(), "Sin verificar");
        assert.equal(await card("Apostado promedio por cierre").textContent(), "Sin verificar");
        await responsiveEvidence("clientes", "#rows");
        assert.deepEqual(errors, [], `Errores de navegador: ${errors.join("; ")}`);
        console.log("OK: reportes reales por zona y cliente/máquina, estados, filtros, importes y responsive sin errores.");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
