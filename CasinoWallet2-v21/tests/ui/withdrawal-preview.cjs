const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
async function main() {
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1", TEST_UI_WITHDRAWAL: "1", TEST_UI_SUPERADMIN: "1" },
    });
    let browser;
    try {
        const port = await new Promise((resolve, reject) => {
            server.stdout.on("data", data => {
                const match = data.toString().match(/BROWSER_LAB_READY (\d+)/);
                if (match) resolve(Number(match[1]));
            });
            server.stderr.on("data", data => process.stderr.write(data));
            server.once("exit", code => reject(new Error(`Laboratorio: ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;
        browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
        await context.route("https://fonts.googleapis.com/**", route => route.abort());
        const auth = await context.request.post(`${base}/api/auth/signin`, { data: { username: "admin", password: "SoloPruebas2026-no-real!" } });
        assert.equal(auth.status(), 200, await auth.text());
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(`${base}/ventas.html`);
        async function selectCustomer(cardUid = "AABBCCEE") {
            assert.equal(await page.locator("#clientVentasInput").getAttribute("type"), "password");
            await page.locator("#clientVentasInput").fill(cardUid);
            await page.locator(".ventas__client-button").click();
            await page.locator(".sales-customer-summary").getByText("RETIRO DE PRUEBAS", { exact: true }).waitFor();
        }
        await selectCustomer();
        const input = page.locator("#pagoInput");
        await input.evaluate(element => { element.value = "1500.00"; element.dispatchEvent(new Event("change", { bubbles: true })); });
        const previewPanel = page.locator(".sales-withdrawal-preview");
        const [response] = await Promise.all([
            page.waitForResponse(value => value.url().includes("/api/sales/withdrawal-preview/")),
            previewPanel.getByRole("button", { name: "Calcular retiro" }).click(),
        ]);
        assert.equal(response.status(), 200, await response.text());
        const preview = await response.json();
        assert.equal(preview.eligible, true, JSON.stringify(preview));
        assert.equal(preview.withdrawal.origin.depositGross, 1000);
        assert.equal(preview.withdrawal.origin.redeemableCapital, 925);
        assert.equal(preview.withdrawal.refund, 925);
        assert.equal(preview.withdrawal.prize, 575);
        assert.equal(preview.withdrawal.net, 1459.75);
        await previewPanel.getByText("$1,459.75", { exact: true }).waitFor();
        await previewPanel.getByText("Depósitos incluidos (1)").click();
        assert.match(await previewPanel.locator("details").textContent(), /Venta #\d+.*\$1,000\.00.*\$925\.00/);
        const results = path.join(root, "tests/results");
        fs.mkdirSync(results, { recursive: true });
        await previewPanel.screenshot({ path: path.join(results, "retiro-fiscal-ui.png") });

        await page.locator(".ventas__amount-button").click();
        const confirm = page.locator(".operation-confirm[open]");
        await confirm.waitFor();
        assert.match(await confirm.textContent(), /Total a entregar: \$1,459\.75/);
        await confirm.getByRole("button", { name: "Cancelar" }).click();
        await confirm.waitFor({ state: "detached" });

        await page.locator("#withdrawal-kind").selectOption("prize_only");
        await input.evaluate(element => { element.value = "600"; element.dispatchEvent(new Event("change", { bubbles: true })); });
        const [excess] = await Promise.all([
            page.waitForResponse(value => value.url().includes("/api/sales/withdrawal-preview/")),
            previewPanel.getByRole("button", { name: "Calcular retiro" }).click(),
        ]);
        const denied = await excess.json();
        assert.equal(denied.eligible, false);
        assert.equal(denied.code, "WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE");
        assert.equal(denied.withdrawal.availablePrize, 575);
        assert.equal(denied.fingerprint, null);

        async function registerPrize(amount, net, remaining, priorTaxes) {
            await page.locator("#withdrawal-kind").selectOption("prize_only");
            await input.evaluate((element, value) => { element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })); }, String(amount));
            const [calculation] = await Promise.all([
                page.waitForResponse(value => value.url().includes("/api/sales/withdrawal-preview/")),
                previewPanel.getByRole("button", { name: "Calcular retiro" }).click(),
            ]);
            const candidate = await calculation.json();
            assert.equal(candidate.eligible, true, JSON.stringify(candidate));
            assert.equal(candidate.withdrawal.refund, 0);
            assert.equal(candidate.withdrawal.prize, amount);
            assert.equal(candidate.withdrawal.net, net);
            assert.equal(candidate.withdrawal.balanceAfter, remaining);
            assert.equal(Math.round((candidate.withdrawal.priorFederal + candidate.withdrawal.priorState) * 100), Math.round(priorTaxes * 100));
            await previewPanel.screenshot({ path: path.join(results, "retiro-premio-ui.png") });
            await page.locator(".ventas__amount-button").click();
            await confirm.waitFor();
            assert.match(await confirm.textContent(), /Retiro de premio/);
            const [paid] = await Promise.all([
                page.waitForResponse(value => value.url().endsWith("/api/sales") && value.request().method() === "POST"),
                confirm.getByRole("button", { name: "Confirmar" }).click(),
            ]);
            const record = await paid.json();
            assert.equal(paid.status(), 201, JSON.stringify(record));
            assert.equal(record.receipt.withdrawal.kind, "prize_only");
            assert.equal(record.receipt.withdrawal.net, net);
            assert.equal(record.client.balance, remaining);
            const receipt = page.locator("dialog.digital-receipt[open]");
            await receipt.getByText("Sólo premio", { exact: true }).waitFor();
            assert.equal(await page.locator("#clientVentasInput").inputValue(), "");
            await receipt.getByRole("button", { name: "Terminar" }).click();
            await receipt.waitFor({ state: "detached" });
        }
        await registerPrize(300, 279, 1200, 0);
        await selectCustomer();
        await registerPrize(275, 255.75, 925, 21);

        await selectCustomer();
        await page.locator("#withdrawal-kind").selectOption("full");
        await input.evaluate(element => { element.value = "925"; element.dispatchEvent(new Event("change", { bubbles: true })); });
        await page.locator(".ventas__amount-button").click();
        await confirm.waitFor();
        const [saleResponse] = await Promise.all([
            page.waitForResponse(value => value.url().endsWith("/api/sales") && value.request().method() === "POST"),
            confirm.getByRole("button", { name: "Confirmar" }).click(),
        ]);
        assert.equal(saleResponse.status(), 201, await saleResponse.text());
        const sale = await saleResponse.json();
        assert.equal(sale.receipt.withdrawal.net, 925);
        assert.equal(sale.receipt.withdrawal.prize, 0);
        assert.equal(sale.receipt.withdrawal.refund, 925);
        assert.equal(sale.receipt.withdrawal.priorPrizePaid, 575);
        assert.equal(sale.receipt.withdrawal.priorFederal, 5.75);
        assert.equal(sale.receipt.withdrawal.priorState, 34.5);
        assert.ok(saleResponse.request().postDataJSON().withdrawal_expected);
        assert.equal(sale.client.balance, 0);
        const finalReceipt = page.locator("dialog.digital-receipt[open]");
        await finalReceipt.getByText("$40.25", { exact: true }).waitFor();
        await finalReceipt.getByRole("button", { name: "Terminar" }).click();
        await finalReceipt.waitFor({ state: "detached" });

        const superContext = await browser.newContext();
        const superAuth = await superContext.request.post(`${base}/api/auth/signin`, { data: { username: "superadmin-ui", password: "SoloPruebas2026-no-real!" } });
        assert.equal(superAuth.status(), 200);
        const superToken = (await superAuth.json()).csrfToken;
        const settings = await superContext.request.put(`${base}/api/settings/balance-wagering`, { headers: { "X-CSRF-Token": superToken }, data: { enabled: true, multiplier: 1 } });
        assert.equal(settings.status(), 200, await settings.text());
        await superContext.close();
        await selectCustomer();
        await page.locator("#efectivoInput").evaluate(element => { element.value = "100"; element.dispatchEvent(new Event("change", { bubbles: true })); });
        await page.locator(".ventas__amount-button").click();
        await confirm.waitFor();
        const [depositResponse] = await Promise.all([
            page.waitForResponse(value => value.url().endsWith("/api/sales") && value.request().method() === "POST"),
            confirm.getByRole("button", { name: "Confirmar" }).click(),
        ]);
        const deposit = await depositResponse.json();
        assert.equal(depositResponse.status(), 201, JSON.stringify(deposit));
        assert.equal(deposit.receipt.wagering.base, 100);
        assert.equal(deposit.receipt.wagering.required, 100);
        const depositReceipt = page.locator("dialog.digital-receipt[open]");
        await depositReceipt.getByText("Importe bruto recibido", { exact: true }).waitFor();
        await depositReceipt.getByText("Saldo acreditado", { exact: true }).waitFor();
        assert.equal(deposit.receipt.deposit.gross, 100);
        assert.equal(deposit.receipt.deposit.reserve, 7.5);
        assert.equal(deposit.receipt.deposit.credited, 92.5);
        assert.doesNotMatch(await depositReceipt.textContent(), /Wagering de Balance|Base del depósito recibido|Apuesta requerida por abono/);
        await depositReceipt.getByRole("button", { name: "Terminar" }).click();
        assert.equal(await page.locator("#clientVentasInput").inputValue(), "");
        await selectCustomer();
        await page.locator(".sales-customer-summary").getByText("Wagering pendiente: $100.00").waitFor();
        await page.getByRole("button", { name: "Ver datos completos del cliente" }).click();
        const wagering = page.locator(".sales-wagering-detail");
        await wagering.getByText("Consultar depósitos (1)").click();
        assert.match(await wagering.textContent(), /Depósito #\d+.*Recibido\$100\.00.*Acreditado\$92\.50/s);
        await wagering.screenshot({ path: path.join(results, "wagering-por-deposito-ui.png") });
        assert.deepEqual(errors, []);
        console.log("Dos retiros de premio, devolución final, retenciones anteriores y wagering por depósito bruto verificados.");
    } finally {
        await browser?.close();
        server.kill();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
