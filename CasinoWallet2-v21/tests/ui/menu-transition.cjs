const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
async function main() {
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1", TEST_UI_SUPERADMIN: "1" },
    });
    let browser;

    try {
        const port = await new Promise((resolve, reject) => {
            server.stdout.on("data", (data) => {
                const match = data.toString().match(/BROWSER_LAB_READY (\d+)/);
                if (match) {
                    resolve(Number(match[1]));
                }
            });
            server.stderr.on("data", (data) => process.stderr.write(data));
            server.once("exit", (code) => reject(new Error(`Laboratorio: ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;

        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        });
        const context = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
            reducedMotion: "no-preference",
        });
        await context.route("https://fonts.googleapis.com/**", (route) => route.abort());
        const auth = await context.request.post(`${base}/api/auth/signin`, {
            data: { username: "admin", password: "SoloPruebas2026-no-real!" },
        });
        assert.equal(auth.status(), 200, await auth.text());
        const token = (await auth.json()).csrfToken;
        const segmentResponse = await context.request.post(`${base}/api/loyalty/segments`, {
            headers: { "X-CSRF-Token": token },
            data: { name: "SEGMENTO UI PRUEBA", clientIds: [1] },
        });
        assert.equal(segmentResponse.status(), 200);
        const segmentId = (await segmentResponse.json()).data.id;

        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(`${base}/cuenta.html`);
        await page.locator("#application-menu").waitFor();

        // Espera real de la sesión en el siguiente documento, como en una red lenta.
        await context.route("**/api/auth/session", async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 700));
            await route.continue();
        });

        const report = page.locator('a.menu__link[href="./reporteDiario.html"]');
        const group = report.locator("xpath=ancestor::div[contains(@class,'menu__group')][1]");
        const title = group.locator(".menu__title");
        await title.click();
        await report.waitFor({ state: "visible" });
        assert.equal(await title.getAttribute("aria-expanded"), "true");
        await title.click();
        assert.equal(await title.getAttribute("aria-expanded"), "false");
        await title.click();
        await report.hover();
        assert.match(await report.evaluate((element) => getComputedStyle(element).transitionDuration), /0\.45s/);

        await report.click();
        await report.locator("xpath=self::*[contains(@class,'menu__link--navigating')]").waitFor();
        assert.equal(await report.evaluate((element) => getComputedStyle(element, "::before").animationDuration), "0.45s");
        assert.equal(await page.locator(".app-layout--leaving > :not(.menu-container)").first().evaluate((element) => getComputedStyle(element).animationName), "pageContentExit");
        await page.waitForTimeout(100);
        assert.match(page.url(), /cuenta\.html$/);
        await page.waitForURL("**/reporteDiario.html");
        const menu = page.locator("#application-menu");
        await menu.waitFor();
        await page.locator(".report__title").waitFor();
        const content = page.locator(".app-layout--ready > .Report");
        assert.equal(await content.evaluate((element) => getComputedStyle(element).animationName), "pageContentEnter");
        assert.equal(await content.evaluate((element) => getComputedStyle(element).animationDuration), "0.45s");
        assert.equal(await menu.evaluate((element) => getComputedStyle(element).opacity), "1");
        assert.equal(await report.getAttribute("aria-current"), "page");
        const deadline = Date.now() + 3000;
        while (await content.evaluate((element) => getComputedStyle(element).opacity) !== "1" && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.equal(await content.evaluate((element) => getComputedStyle(element).opacity), "1");

        // La aplicación conserva los permisos y las rutas de los nuevos módulos.
        const campaigns = await context.request.get(`${base}/api/loyalty/campaigns`);
        assert.equal(campaigns.status(), 200);
        assert.equal((await campaigns.json()).ok, true);
        const restricted = await context.request.get(`${base}/api/settings/balance-wagering`);
        assert.equal(restricted.status(), 403);

        const catalogLink = page.locator('a.menu__link[href="./lealtad.html?view=catalog"]');
        await catalogLink.locator("xpath=ancestor::div[contains(@class,'menu__group')][1]").locator(".menu__title").click();
        await Promise.all([
            page.waitForURL("**/lealtad.html?view=catalog"),
            catalogLink.click(),
        ]);
        await catalogLink.waitFor();
        assert.equal(await catalogLink.getAttribute("aria-current"), "page");
        assert.equal(await page.locator('a.menu__link[href="./lealtad.html?view=points"]').getAttribute("aria-current"), null);
        await page.locator(".loyalty-form").first().waitFor();
        const field = page.locator('.loyalty-form input[type="text"]').first();
        await field.waitFor();
        assert.match(await field.evaluate((element) => getComputedStyle(element).transitionDuration), /0\.45s/);
        assert.match(await field.evaluate((element) => getComputedStyle(element).backgroundImage), /183, 217, 247/);
        await field.focus();
        await page.waitForTimeout(130);
        const position = await field.evaluate((element) => getComputedStyle(element).backgroundPositionX);
        assert.notEqual(position, "100%");
        assert.notEqual(position, "0%");
        await page.waitForTimeout(500);
        assert.equal(parseFloat(await field.evaluate((element) => getComputedStyle(element).backgroundPositionX)), 0);
        const formButton = page.locator(".loyalty-form button").first();
        assert.equal(await formButton.evaluate((element) => getComputedStyle(element, "::before").transitionDuration), "0.45s");

        await page.locator('a.menu__link[href="./campanas.html"]').click();
        await page.waitForURL("**/campanas.html");
        const campaignForm = page.locator("#campaign-form");
        await campaignForm.locator('input[name="name"]').waitFor();
        assert.equal(await campaignForm.evaluate((element) => getComputedStyle(element).display), "grid");
        await campaignForm.locator('input[name="name"]').fill("CAMPAÑA DE PRUEBA UI");
        await campaignForm.locator('textarea[name="objective"]').fill("Validación visual en base temporal");
        await campaignForm.locator('select[name="segments"]').selectOption(String(segmentId));
        await context.route("**/api/loyalty/campaigns", async (route) => {
            if (route.request().method() === "POST") {
                await new Promise((resolve) => setTimeout(resolve, 650));
            }
            await route.continue();
        });
        await campaignForm.getByRole("button", { name: "Guardar campaña" }).click();
        await page.locator('#campaign-form[aria-busy="true"]').waitFor();
        assert.equal(await page.locator(".operation-feedback, .page-session--loading").count(), 0);
        assert.equal(await page.locator("#status").textContent(), "");
        await page.locator('#status[data-state="success"]').waitFor();
        await page.getByText("CAMPAÑA DE PRUEBA UI", { exact: true }).first().waitFor();
        const created = await context.request.get(`${base}/api/loyalty/campaigns`);
        const createdCampaign = (await created.json()).data.find((record) => record.name === "CAMPAÑA DE PRUEBA UI");
        assert.ok(createdCampaign);
        await page.locator("#campaigns tr").filter({ hasText: "CAMPAÑA DE PRUEBA UI" }).getByRole("button", { name: "Editar" }).click();
        assert.equal(await campaignForm.locator('input[name="name"]').inputValue(), "CAMPAÑA DE PRUEBA UI");
        assert.equal(await campaignForm.locator('select[name="segments"]').inputValue(), String(segmentId));
        await campaignForm.locator('input[name="name"]').fill("CAMPAÑA ACTUALIZADA UI");
        await campaignForm.locator('select[name="status"]').selectOption("active");
        await campaignForm.locator('input[name="budget"]').fill("123.45");
        await campaignForm.getByRole("button", { name: "Actualizar campaña" }).click();
        await page.locator("#campaigns tr").filter({ hasText: "CAMPAÑA ACTUALIZADA UI" }).waitFor();
        const updated = await context.request.get(`${base}/api/loyalty/campaigns`);
        const updatedCampaign = (await updated.json()).data.find((record) => record.id === createdCampaign.id);
        assert.equal(updatedCampaign.name, "CAMPAÑA ACTUALIZADA UI");
        assert.equal(updatedCampaign.status, "active");
        assert.equal(updatedCampaign.budget_cents, 12345);
        assert.deepEqual(updatedCampaign.segments, [segmentId]);
        await page.locator('#status[data-state="success"]').filter({ hasText: "actualizada correctamente" }).waitFor();
        assert.equal(await campaignForm.locator('input[name="name"]').inputValue(), "CAMPAÑA ACTUALIZADA UI");
        assert.equal(await campaignForm.locator('select[name="status"]').inputValue(), "active");
        assert.match(await campaignForm.locator("#campaignAutomationNotice").textContent(), /no hay automatización/);
        assert.match(await campaignForm.locator(".loyalty-campaign-notice").first().textContent(), /2026-10-20/);
        const results = path.join(root, "tests/results");
        fs.mkdirSync(results, { recursive: true });
        await page.screenshot({ path: path.join(results, "campanas-ui.png") });

        await campaignForm.locator('input[name="name"]').fill("CAMPAÑA INVALIDA");
        await campaignForm.locator('textarea[name="objective"]').fill("Fechas invertidas");
        await campaignForm.locator('input[name="starts_on"]').fill("2026-11-30");
        await campaignForm.locator('input[name="ends_on"]').fill("2026-11-01");
        await campaignForm.getByRole("button", { name: "Actualizar campaña" }).click();
        await page.locator('#status[data-state="error"]').waitFor();
        assert.equal(await campaignForm.locator('input[name="name"]').inputValue(), "CAMPAÑA INVALIDA");

        // Las reglas nuevas sólo necesitan condiciones; los beneficios se
        // eligen después, directamente en Campañas.
        await page.goto(`${base}/rules.html`);
        await page.locator("#ruleName").waitFor();
        await page.locator("#ruleName").fill("REGLA UI DEPÓSITO");
        await page.locator("#ruleEvent").selectOption("deposit_created");
        await page.locator(".rules__condition-parameter").selectOption("deposit_amount");
        await page.locator(".rules__condition-operator").selectOption(">=");
        await page.locator(".rules__condition-value").fill("100");
        await page.locator("#addActionButton").click();
        assert.equal(await page.locator('.rules__action-type option[value="assign_promotion"]').count(), 0);
        await page.locator(".rules__action-row").getByRole("button", { name: "Eliminar" }).click();
        const [ruleResponse] = await Promise.all([
            page.waitForResponse(response => response.url().endsWith("/api/rules") && response.request().method() === "POST"),
            page.locator("#saveRuleButton").click(),
        ]);
        assert.equal(ruleResponse.status(), 201, await ruleResponse.text());
        const rule = (await ruleResponse.json()).data;
        assert.deepEqual(rule.actions ?? [], []);
        assert.match(await page.locator("#ruleBusinessDate").textContent(), /2026-10-20/);

        // Revisar miembros, buscar el segmento, actualizar su padrón sin
        // perder el ID ni las campañas que ya lo utilizan.
        await page.goto(`${base}/segmentosCRM.html`);
        await page.locator("#segmentSearch").fill("SEGMENTO UI");
        const segmentRow = page.locator("#segments tr").filter({ hasText: "SEGMENTO UI PRUEBA" });
        await segmentRow.getByRole("button", { name: "Ver clientes" }).click();
        await page.locator("#segmentMembers").getByText("CLIENTE DE PRUEBAS", { exact: true }).waitFor();
        await segmentRow.getByRole("link", { name: "Editar padrón" }).click();
        await page.locator(`.crm__segment-panel`).getByText(`Editar segmento #${segmentId}`).waitFor();
        await page.locator("#nombre").fill("CLIENTE");
        await page.locator("#searchClient").click();
        const selectedClient = page.locator(".crm__client-selection input[type=checkbox]").first();
        await selectedClient.waitFor();
        assert.equal(await selectedClient.isChecked(), true);
        await selectedClient.uncheck();
        assert.equal(await page.locator("#saveCrmSegment").isEnabled(), false);
        await selectedClient.check();
        await page.locator("#crmSegmentName").fill("SEGMENTO UI EDITADO");
        await page.locator("#saveCrmSegment").click();
        await page.locator('.crm__segment-panel [data-state="success"]').waitFor();
        const segment = (await (await context.request.get(`${base}/api/loyalty/segments/${segmentId}`)).json()).data;
        assert.equal(segment.id, segmentId);
        assert.equal(segment.name, "SEGMENTO UI EDITADO");
        assert.deepEqual(segment.clientIds, [1]);

        const promotionResponse = await context.request.post(`${base}/api/promotions`, {
            headers: { "X-CSRF-Token": token },
            data: { name: "PROMOCION UI", amount: 25, status: "active", valid_from_date: "2026-10-20", valid_until_date: "2026-10-20", delivery_mode: "rule_automatic", auto_activate: 0 },
        });
        assert.equal(promotionResponse.status(), 201, await promotionResponse.text());
        const promotion = (await promotionResponse.json()).data.promotion;
        await page.goto(`${base}/campanas.html`);
        const linkedRow = page.locator("#campaigns tr").filter({ hasText: "CAMPAÑA ACTUALIZADA UI" });
        await linkedRow.getByRole("button", { name: "Editar" }).click();
        await campaignForm.locator('input[name="starts_on"]').fill("2026-10-20");
        await campaignForm.locator('input[name="ends_on"]').fill("2026-10-20");
        await campaignForm.locator('select[name="rules"]').selectOption(String(rule.id));
        await campaignForm.locator('select[name="promotions"]').selectOption(String(promotion.id));
        assert.match(await campaignForm.locator(".campaign-selection-summary").textContent(), /REGLA UI DEPÓSITO/);
        assert.match(await campaignForm.locator(".campaign-selection-summary").textContent(), /PROMOCION UI · Entrega automática/);
        await campaignForm.getByRole("button", { name: "Actualizar campaña" }).click();
        await page.locator('#status[data-state="success"]').waitFor();
        const linked = (await (await context.request.get(`${base}/api/loyalty/campaigns`)).json()).data.find(campaign => campaign.id === createdCampaign.id);
        assert.deepEqual(linked.rules, [rule.id]);
        assert.deepEqual(linked.promotions, [promotion.id]);
        assert.deepEqual(linked.segments, [segmentId]);

        await page.goto(`${base}/ventas.html`);
        const fundInput = page.locator("#fondoInput");
        await fundInput.waitFor();
        const sessionInput = page.locator("#ventasOperationalCashierSessionId");
        const fundDeadline = Date.now() + 5000;
        while (!(await sessionInput.inputValue()) && Date.now() < fundDeadline) await page.waitForTimeout(100);
        const cashierSessionId = Number(await sessionInput.inputValue());
        assert.ok(cashierSessionId > 0);
        // Sin configuración fiscal y wagering vigentes, el backend bloquea el fondo con 409.
        await fundInput.fill("1000.00");
        await page.getByRole("button", { name: "Registrar fondo" }).click();
        const fundConfirm = page.locator(".operation-confirm[open]");
        await fundConfirm.waitFor();
        assert.match(await fundConfirm.textContent(), /No se acredita el saldo de ningún cliente/);
        const [blockedFundResponse] = await Promise.all([
            page.waitForResponse((response) => response.url().endsWith("/api/cashier/funds") && response.request().method() === "POST"),
            fundConfirm.getByRole("button", { name: "Confirmar" }).click(),
        ]);
        assert.equal(blockedFundResponse.status(), 409);
        assert.equal((await blockedFundResponse.json()).code, "OPERATION_CONFIGURATION_REQUIRED");
        await page.locator(".modal--active .modal__button").click();

        // Activar perfil fiscal sintético y wagering explícito en la base aislada, luego confirmar registro 201.
        const superCtx = await browser.newContext();
        const superSignIn = await superCtx.request.post(`${base}/api/auth/signin`, {
            data: { username: "superadmin-ui", password: "SoloPruebas2026-no-real!" },
        });
        assert.equal(superSignIn.status(), 200);
        const superToken = (await superSignIn.json()).csrfToken;
        assert.equal((await superCtx.request.put(`${base}/api/settings/balance-wagering`, {
            headers: { "X-CSRF-Token": superToken },
            data: { enabled: false, multiplier: 1 },
        })).status(), 200);
        const draftRes = await superCtx.request.post(`${base}/api/fiscal/profiles/reference-draft`, {
            headers: { "X-CSRF-Token": superToken },
            data: { validFromDate: "2026-10-20" },
        });
        assert.equal(draftRes.status(), 201);
        const draftId = (await draftRes.json()).data.id;
        assert.equal((await superCtx.request.post(`${base}/api/fiscal/profiles/${draftId}/validate`, {
            headers: { "X-CSRF-Token": superToken },
            data: { validationReference: "DICTAMEN-UI-TRANSITION", reason: "Prueba UI aislada" },
        })).status(), 200);
        assert.equal((await superCtx.request.post(`${base}/api/auth/reauthenticate`, {
            headers: { "X-CSRF-Token": superToken },
            data: { adminPassword: "SoloPruebas2026-no-real!" },
        })).status(), 200);
        assert.equal((await superCtx.request.post(`${base}/api/fiscal/profiles/${draftId}/activate`, {
            headers: { "X-CSRF-Token": superToken },
            data: { approvalReason: "Activación UI aislada", validFromDate: "2026-10-20" },
        })).status(), 200);
        await superCtx.close();

        await page.getByRole("button", { name: "Registrar fondo" }).click();
        await fundConfirm.waitFor();
        const [fundResponse] = await Promise.all([
            page.waitForResponse((response) => response.url().endsWith("/api/cashier/funds") && response.request().method() === "POST"),
            fundConfirm.getByRole("button", { name: "Confirmar" }).click(),
        ]);
        assert.equal(fundResponse.status(), 201);
        const fund = (await fundResponse.json()).data;
        assert.equal(fund.amount_cents, 100000);
        await page.getByText(`Fondo de caja #${fund.id} registrado`, { exact: false }).waitFor();
        const funds = await context.request.get(`${base}/api/cashier/funds?cashierSessionId=${cashierSessionId}`);
        assert.equal((await funds.json()).data.length, 1);

        await page.goto(`${base}/seguridadTarjetas.html`);
        await page.locator("#card-client-value").fill("1");
        await page.locator("#card-reason-value").selectOption({ label: "Tarjeta extraviada" });
        await page.locator("#card-revoke").click();
        const confirmation = page.locator(".operation-confirm[open]");
        await confirmation.waitFor();
        assert.match(await confirmation.textContent(), /Bloquear la tarjeta del cliente 1/);
        await confirmation.getByRole("button", { name: "Cancelar" }).click();
        await confirmation.waitFor({ state: "detached" });
        assert.equal(await page.locator(".operation-feedback").count(), 0);

        await page.goto(`${base}/configuracionPuntos.html`);
        await page.locator('a.menu__link[href="./configuracionPuntos.html"]').waitFor();
        const manual = page.locator("fieldset").filter({ hasText: "Asignación de puntos libres" });
        await manual.waitFor();
        assert.match(await manual.textContent(), /Permitir asignación manual/);
        assert.match(await manual.textContent(), /no acredita efectivo ni promociones/);
        assert.equal(await manual.locator('input[type="checkbox"]').evaluate((element) => getComputedStyle(element).appearance), "none");
        assert.equal(await manual.locator(".loyalty-field--check").evaluate((element) => getComputedStyle(element).flexDirection), "row");
        const deposit = page.locator("fieldset").filter({ hasText: "Depósitos recibidos (importe bruto)" });
        await deposit.locator('[name="amount"]').fill("100");
        await deposit.locator('[name="points"]').fill("2");
        assert.match(await deposit.locator(".points-rule-preview").textContent(), /500 MXN de este origen = 10 puntos/);
        await manual.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(results, "puntos-ui.png") });
        await page.setViewportSize({ width: 600, height: 900 });
        assert.equal(await page.locator("#points-settings").evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1);

        await page.emulateMedia({ reducedMotion: "reduce" });
        assert.equal(await page.locator(".app-layout--ready > main").evaluate((element) => getComputedStyle(element).animationName), "none");
        const superadmin = await context.request.post(`${base}/api/auth/signin`, {
            data: { username: "superadmin-ui", password: "SoloPruebas2026-no-real!" },
        });
        assert.equal(superadmin.status(), 200);
        assert.equal((await context.request.get(`${base}/api/loyalty/settings`)).status(), 403);
        await page.goto(`${base}/configuracionPuntos.html`);
        await page.waitForURL("**/auditoriaAdmin.html");
        assert.deepEqual(errors, []);
        console.log("OK: navegación, rellenos, cuadrícula, guardado real, rechazo, regla de condiciones, edición del segmento, promociones vinculadas, confirmación cancelada y puntos libres.");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
