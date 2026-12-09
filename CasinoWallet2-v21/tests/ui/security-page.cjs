const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");

async function main() {
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1" },
    });
    let browser;
    try {
        const port = await new Promise((resolve, reject) => {
            server.stdout.on("data", (data) => {
                const match = data.toString().match(/BROWSER_LAB_READY (\d+)/);
                if (match) resolve(Number(match[1]));
            });
            server.stderr.on("data", (data) => process.stderr.write(data));
            server.once("exit", (code) => reject(new Error(`Laboratorio: ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;
        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        });
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await context.route("https://fonts.googleapis.com/**", (route) => route.abort());
        const auth = await context.request.post(`${base}/api/auth/signin`, {
            data: { username: "admin", password: "SoloPruebas2026-no-real!" },
        });
        assert.equal(auth.status(), 200);

        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${base}/seguridad.html`);
        await page.locator("#security-policy h2").waitFor({ state: "visible" });
        await page.locator("#security-sessions table").waitFor({ state: "visible" });
        assert.match(await page.locator("#security-policy").textContent(), /2FA: Deshabilitado/);
        assert.match(await page.locator("#security-sessions").textContent(), /admin/);
        await page.locator("#security-operations h2").waitFor({ state: "visible" });
        assert.equal(await page.locator("#security-terminals, #security-cards, #security-incidents").count(), 0);
        assert.equal(await page.locator(".menu__link[aria-current=page]").textContent(), "Centro de Seguridad");
        assert.equal(await page.getByRole("link", { name: "Administrar equipos", exact: true }).count(), 0);
        assert.equal(await page.getByRole("link", { name: "Historial de seguridad", exact: true }).count(), 0);

        await page.goto(`${base}/seguridadTarjetas.html`);
        await page.locator("#card-consult").waitFor();
        assert.match(await page.locator("h1").textContent(), /Estado y bloqueo de tarjetas/);
        assert.deepEqual(errors, []);
        console.log("OK: Centro de Seguridad simplificado sin Administrar equipos ni Historial de seguridad.");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
