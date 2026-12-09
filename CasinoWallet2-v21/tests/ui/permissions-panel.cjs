const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const adminPass = "SoloPruebas2026-no-real!";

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
            server.once("exit", (code) => reject(new Error(`Server exit ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;

        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        });

        const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
        await adminCtx.route("https://fonts.googleapis.com/**", (route) => route.abort());
        const signIn = await adminCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "admin", password: adminPass },
        });
        assert.equal(signIn.status(), 200);

        const adminPage = await adminCtx.newPage();
        const errors = [];
        adminPage.on("pageerror", (error) => errors.push(error.message));

        await adminPage.goto(`${base}/permisos.html`);
        await adminPage.locator('.permisos-panel__tab[data-role="user"]').waitFor();
        await adminPage.waitForTimeout(500);

        // Verifica sin desbordamiento en escritorio y captura visual
        assert.equal(
            await adminPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
            false,
            "Desbordamiento horizontal en escritorio en permisos.html",
        );
        if (process.env.PERMISOS_SHOT_DIR) {
            fs.mkdirSync(process.env.PERMISOS_SHOT_DIR, { recursive: true });
            await adminPage.screenshot({
                path: path.join(process.env.PERMISOS_SHOT_DIR, "verify-permisos.png"),
                fullPage: true,
            });
        }

        // Verificar que vendedor (role: user) solo ve Caja (Ventas + Sesiones de cajeros) y no puede abrir reporteDiario.html
        const cashierCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await cashierCtx.route("https://fonts.googleapis.com/**", (route) => route.abort());
        const cashierSignIn = await cashierCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "vendedor", password: adminPass },
        });
        assert.equal(cashierSignIn.status(), 200);

        const cashierPage = await cashierCtx.newPage();
        cashierPage.on("pageerror", (error) => errors.push(error.message));
        await cashierPage.goto(`${base}/cashiersSessions.html`);
        await cashierPage.locator("#application-menu").waitFor();

        // Menú inicial de cajero: tiene Ventas y Sesiones de cajeros, NO tiene Reporte diario ni Gateways ni Clientes
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./ventas.html"]').count(), 1);
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./cashiersSessions.html"]').count(), 1);
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./reporteDiario.html"]').count(), 0);
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./gateways.html"]').count(), 0);
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./clients.html"]').count(), 0);

        // Acceso directo por URL a reporteDiario.html redirige de vuelta a cashiersSessions.html
        await cashierPage.goto(`${base}/reporteDiario.html`);
        await cashierPage.waitForURL("**/cashiersSessions.html");

        // Admin activa "Reportes financieros y KPIs de clientes" para Cajero/Vendedor desde el panel
        const financialCheckbox = adminPage.locator('.permisos-panel__item[data-permission="financial_reports"] input[type="checkbox"]');
        assert.equal(await financialCheckbox.isChecked(), false);
        await financialCheckbox.check();
        assert.equal(await adminPage.locator("#permisos-dirty-badge").isVisible(), true);
        await adminPage.locator("#permisos-save-btn").click();

        const confirmDialog = adminPage.locator("dialog.operation-confirm[open]");
        await confirmDialog.waitFor();
        await confirmDialog.getByRole("button", { name: "Confirmar" }).click();

        const authDialog = adminPage.locator("dialog.quick-authorization[open]");
        await authDialog.waitFor();
        await authDialog.locator('input[type="password"]').fill(adminPass);
        await authDialog.getByRole("button", { name: "Autorizar" }).click();
        await adminPage.locator('#permisos-status[data-state="success"]').waitFor();

        // Cajero recarga: ahora VE Reporte diario en menú y PUEDE abrir reporteDiario.html
        await cashierPage.goto(`${base}/reporteDiario.html`);
        await cashierPage.locator(".report__title").waitFor();
        assert.equal(await cashierPage.locator('#application-menu a.menu__link[href="./reporteDiario.html"]').count(), 1);

        // Admin restaura predeterminados del rol user
        await adminPage.locator("#permisos-reset-role").click();
        await confirmDialog.waitFor();
        await confirmDialog.getByRole("button", { name: "Confirmar" }).click();
        await adminPage.locator('#permisos-status[data-state="success"]').waitFor();

        // Cajero intenta volver a abrir reporteDiario.html y vuelve a quedar bloqueado
        await cashierPage.goto(`${base}/reporteDiario.html`);
        await cashierPage.waitForURL("**/cashiersSessions.html");

        // Móvil 390px sin desbordamiento horizontal en permisos.html
        await adminPage.setViewportSize({ width: 390, height: 844 });
        await adminPage.goto(`${base}/permisos.html`);
        await adminPage.locator('.permisos-panel__tab[data-role="user"]').waitFor();
        assert.equal(
            await adminPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
            false,
            "Desbordamiento móvil en permisos.html",
        );

        await cashierCtx.close();
        await adminCtx.close();
        assert.deepEqual(errors, []);
        console.log("PERMISSIONS_PANEL_UI_OK");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
