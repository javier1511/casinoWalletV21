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

        const page = await adminCtx.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));

        await page.goto(`${base}/usuarios.html`);
        await page.locator("#users-table-container tbody tr").first().waitFor();

        // Verifica que el menú muestra Administración de usuarios y Mi cuenta y contraseña
        assert.equal(await page.locator('#application-menu a.menu__link[href="./usuarios.html"]').count(), 1);
        assert.equal(await page.locator('#application-menu a.menu__link[href="./cuenta.html"]').count(), 1);

        // Sin desbordamiento horizontal en escritorio
        const desktopOverflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth,
        );
        assert.equal(desktopOverflow, false, "Desbordamiento horizontal en escritorio en usuarios.html");

        // Crear nuevo usuario desde el modal
        await page.locator("#users-create-btn").click();
        const createDialog = page.locator("dialog.usuarios-admin__dialog[open]");
        await createDialog.waitFor();
        await createDialog.locator("#create-username").fill("cajera_e2e");
        await createDialog.locator("#create-role").selectOption("cashier");
        await createDialog.locator("#create-password").fill("ClaveCajeraInicial2026!");
        await createDialog.locator("#create-password-confirm").fill("ClaveCajeraInicial2026!");
        await createDialog.getByRole("button", { name: "Crear usuario" }).click();
        await createDialog.waitFor({ state: "detached" });

        const targetRow = page
            .locator("#users-table-container tbody tr")
            .filter({ hasText: "cajera_e2e" });
        await targetRow.waitFor();
        assert.match(await targetRow.textContent(), /Cajero/);
        assert.match(await targetRow.textContent(), /Activo/);

        // Captura visual si se solicita ruta
        if (process.env.USERS_SHOT_DIR) {
            fs.mkdirSync(process.env.USERS_SHOT_DIR, { recursive: true });
            await page.screenshot({
                path: path.join(process.env.USERS_SHOT_DIR, "verify-usuarios.png"),
                fullPage: true,
            });
        }

        // Editar usuario a Supervisor (dispara autorización de administrador)
        await targetRow.getByRole("button", { name: "Editar" }).click();
        const editDialog = page.locator("dialog.usuarios-admin__dialog[open]");
        await editDialog.waitFor();
        await editDialog.locator("#edit-role").selectOption("moderator");
        await editDialog.getByRole("button", { name: "Guardar cambios" }).click();

        const authDialog = page.locator("dialog.quick-authorization[open]");
        await authDialog.waitFor();
        await authDialog.locator('input[type="password"]').fill(adminPass);
        await authDialog.getByRole("button", { name: "Autorizar" }).click();
        await editDialog.waitFor({ state: "detached" });
        await page
            .locator("#users-table-container tbody tr")
            .filter({ hasText: "cajera_e2e" })
            .filter({ hasText: "Supervisor" })
            .waitFor();

        // Cambiar contraseña de cajera_e2e desde Administración de usuarios
        await targetRow.getByRole("button", { name: "Contraseña" }).click();
        const passDialog = page.locator("dialog.usuarios-admin__dialog[open]");
        await passDialog.waitFor();
        await passDialog.locator("#reset-new-password").fill("ClaveReseteadaAdmin2026!");
        await passDialog.locator("#reset-confirm-password").fill("ClaveReseteadaAdmin2026!");
        await passDialog.getByRole("button", { name: "Actualizar contraseña" }).click();
        const confirmDialog = page.locator("dialog.operation-confirm[open]");
        await confirmDialog.waitFor();
        await confirmDialog.getByRole("button", { name: "Confirmar" }).click();
        await passDialog.waitFor({ state: "detached" });
        await page.locator('#users-status[data-state="success"]').waitFor();

        // Verificar que cajera_e2e inicia sesión con la contraseña reseteada
        const employeeCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await employeeCtx.route("https://fonts.googleapis.com/**", (route) => route.abort());
        const empLogin = await employeeCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "cajera_e2e", password: "ClaveReseteadaAdmin2026!" },
        });
        assert.equal(empLogin.status(), 200);

        // No-admin (Supervisor) no puede abrir usuarios.html y aterriza en su inicio (saludSala.html)
        const empPage = await employeeCtx.newPage();
        empPage.on("pageerror", (error) => errors.push(error.message));
        await empPage.goto(`${base}/usuarios.html`);
        await empPage.waitForURL("**/saludSala.html");

        // Cambio de contraseña propio en cuenta.html
        await empPage.goto(`${base}/cuenta.html`);
        await empPage.locator("#password-form").waitFor();
        assert.equal(await empPage.locator("#account-admin-shortcut").isHidden(), true);
        await empPage.locator('input[name="currentPassword"]').fill("ClaveReseteadaAdmin2026!");
        await empPage.locator('input[name="newPassword"]').fill("ClavePropiaE2E2026!");
        await empPage.locator('input[name="confirmation"]').fill("ClavePropiaE2E2026!");
        await empPage.locator('#password-form button[type="submit"]').click();
        await empPage.locator('#account-message[data-state="success"]').waitFor();

        // Desactivar cajera_e2e desde admin
        await targetRow.getByRole("button", { name: "Desactivar" }).click();
        await confirmDialog.waitFor();
        await confirmDialog.getByRole("button", { name: "Confirmar" }).click();
        await page
            .locator("#users-table-container tbody tr")
            .filter({ hasText: "cajera_e2e" })
            .filter({ hasText: "Desactivado" })
            .waitFor();

        // Verificar que cajera_e2e ya no tiene sesión ni puede loguearse
        assert.equal((await employeeCtx.request.get(`${base}/api/auth/session`)).status(), 401);
        const blocked = await employeeCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "cajera_e2e", password: "ClavePropiaE2E2026!" },
        });
        assert.equal(blocked.status(), 403);

        // Reactivar cajera_e2e
        await targetRow.getByRole("button", { name: "Activar" }).click();
        await confirmDialog.waitFor();
        await confirmDialog.getByRole("button", { name: "Confirmar" }).click();
        await page
            .locator("#users-table-container tbody tr")
            .filter({ hasText: "cajera_e2e" })
            .filter({ hasText: "Activo" })
            .waitFor();

        const restored = await employeeCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "cajera_e2e", password: "ClavePropiaE2E2026!" },
        });
        assert.equal(restored.status(), 200);

        // Abrir cuenta.html como admin y verificar enlace a Administración de usuarios + captura
        await page.goto(`${base}/cuenta.html`);
        await page.locator("#account-admin-shortcut").waitFor({ state: "visible" });
        await page.waitForTimeout(550);
        if (process.env.USERS_SHOT_DIR) {
            await page.screenshot({
                path: path.join(process.env.USERS_SHOT_DIR, "verify-cuenta.png"),
                fullPage: true,
            });
        }

        // Móvil 390px sin desbordamiento en usuarios.html y cuenta.html
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${base}/usuarios.html`);
        await page.locator("#users-table-container tbody tr").first().waitFor();
        assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
            false,
            "Desbordamiento móvil en usuarios.html",
        );
        await page.goto(`${base}/cuenta.html`);
        await page.locator("#password-form").waitFor();
        assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
            false,
            "Desbordamiento móvil en cuenta.html",
        );

        await employeeCtx.close();
        await adminCtx.close();
        assert.deepEqual(errors, []);
        console.log("USERS_MANAGEMENT_UI_OK");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
