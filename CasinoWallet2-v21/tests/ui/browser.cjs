const { chromium } = require("playwright");
const path = require("node:path");
const projectRoot = path.resolve(__dirname, "../..");
process.chdir(projectRoot);

const fs = require("fs");
const assert = require("assert/strict");
fs.mkdirSync("tests/results", { recursive: true });
let server;
(async () => {
    server = require("child_process").spawn(
        process.execPath,
        ["tests/ui/server.mjs"],
        {
            cwd: projectRoot,
        },
    );
    await new Promise((resolve, reject) => {
        server.stdout.on("data", (data) => {
            if (data.toString().includes("BROWSER_LAB_READY")) resolve();
        });
        server.stderr.on("data", (data) => process.stderr.write(data));
        server.on("exit", (code) => reject(new Error("Server exit " + code)));
    });
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        args: ["--no-sandbox", "--single-process", "--no-zygote"],
    });
    const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        acceptDownloads: true,
    });
    await context.route("https://fonts.googleapis.com/**", (r) => r.abort());
    const auth = await context.request.post(
        "http://127.0.0.1:4013/api/auth/signin",
        {
            data: { username: "admin", password: "SoloPruebas2026-no-real!" },
        },
    );
    assert.equal(auth.status(), 200);
    const results = [];
    for (const filename of fs
        .readdirSync("frontend")
        .filter((n) => n.endsWith(".html"))) {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto("http://127.0.0.1:4013/" + filename);
        await page.waitForTimeout(100);
        const dates = await page
            .locator("input[type=date]")
            .evaluateAll((nodes) =>
                nodes
                    .filter((n) => n.value)
                    .map((n) => ({ id: n.id, value: n.value })),
            );
        results.push({ filename, errors, dates });
        await page.close();
    }
    fs.writeFileSync(
        "tests/results/browser-pages.json",
        JSON.stringify(results, null, 2),
    );
    console.log("PAGES", results.length);
    assert.deepEqual(
        results.filter((r) => r.errors.length || r.dates.length),
        [],
    );
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    async function open(name) {
        await page.goto("http://127.0.0.1:4013/" + name + ".html");
        await page.waitForTimeout(100);
    }
    async function dates(start, end) {
        await page.evaluate(
            ({ start, end }) => {
                for (const [id, value] of [
                    ["startDate", start],
                    ["endDate", end],
                    ["sasStartDate", start],
                    ["sasEndDate", end],
                ]) {
                    const input =
                        document.getElementById(id) ||
                        document.querySelector(`[name=${id}]`);
                    if (input) {
                        input.value = value;
                        input.dispatchEvent(
                            new Event("change", { bubbles: true }),
                        );
                    }
                }
            },
            { start, end },
        );
    }
    await open("gateways");
    await page.waitForSelector(".gateways__data-row");
    const gateway = await page.evaluate(() => {
        const h = document.querySelector(".gateways__headers-container");
        const r = document.querySelector(".gateways__data-row");
        return [
            h.children.length,
            r.children.length,
            getComputedStyle(h).gridTemplateColumns.split(" ").length,
            getComputedStyle(r).gridTemplateColumns.split(" ").length,
        ];
    });
    assert.deepEqual(gateway, [40, 40, 40, 40]);
    console.log("GATEWAYS", gateway);
    await open("sasEvents");
    assert.equal(await page.locator(".sasEvents__data-row").count(), 0);
    await dates("2026-10-20", "2026-10-20");
    await page.locator("#sasGatewayInput").fill("1");
    await page.locator(".gatewaysEvents__search-button").click();
    await page.waitForSelector(".sasEvents__data-row");
    assert.equal(await page.locator(".sasEvents__data-row").count(), 1);
    console.log("SAS filtrado y madrugada OK");
    await open("sasEventsByMachineId");
    await dates("2026-10-20", "2026-10-20");
    await page.locator("#machineIdInput").fill("1");
    await page.locator(".sasEvents__search-button").click();
    await page.waitForSelector(".crm__row-container");
    console.log("SAS por máquina OK");
    for (const name of [
        "reporteZonas",
        "registeredClientsReport",
        "reporteClienteMaquinas",
        "machineSessions",
    ]) {
        await open(name);
        await dates("2026-10-20", "2026-10-20");
        await page.locator("#filters").evaluate((f) => f.requestSubmit());
        await page.waitForTimeout(400);
        console.log(
            name,
            (await page.locator("#page-status").textContent()).trim(),
        );
        if (name === "reporteZonas") {
            await page
                .getByRole("button", { name: "Ver importes por cartera" })
                .first()
                .click();
            await page.waitForSelector("dialog[open]");
            assert.ok(await page.locator("dialog[open]").innerText());
            const columnsAligned = await page
                .locator("dialog[open]")
                .evaluate((dialog) => {
                    const head = dialog.querySelector(
                        ".explicit-report__headers",
                    );
                    const row = dialog.querySelector(".explicit-report__row");
                    return (
                        getComputedStyle(head).gridTemplateColumns ===
                        getComputedStyle(row).gridTemplateColumns
                    );
                });
            assert.ok(columnsAligned, "popup columns");
            await page.screenshot({ path: "tests/results/wallet-popup.png" });
            await page.keyboard.press("Escape");
            assert.equal(await page.locator("dialog[open]").count(), 0);
        }
        if (name === "machineSessions") {
            await page
                .getByRole("button", { name: "Ver datos", exact: true })
                .first()
                .click();
            await page.waitForSelector("dialog[open]");
            await page.keyboard.press("Escape");
        }
    }
    await open("machineSessionById");
    await page.locator("[name=sessionId]").fill("1");
    await page.locator("#session-search").evaluate((f) => f.requestSubmit());
    await page.waitForTimeout(500);
    console.log(
        "SESSION DETAIL",
        (await page.locator("#page-status").textContent()).trim(),
    );
    // Promotion validation and successful creation run against the isolated database.
    await open("createPromotion");
    await page.locator("[name=name]").fill("Promoción prueba v11");
    await page.locator("[name=amount]").fill("100");
    await page.locator("[name=valid_from_date]").fill("2026-10-20");
    await page.locator("[name=valid_until_date]").fill("2026-12-31");
    await page.locator("#submit").click();
    await page.waitForTimeout(400);
    assert.equal(await page.locator(".modal--active").count(), 1);
    console.log("PROMOTION POPUP OK");
    await open("rules");
    await page.locator("#ruleName").fill("Prueba de ayuda y simulación");
    await page.locator("#ruleEvent").selectOption("deposit_created");
    await page
        .locator(".rules__condition-parameter")
        .selectOption("deposit_amount");
    await page.locator(".rules__condition-operator").selectOption(">=");
    await page.locator(".rules__condition-value").fill("100");
    await page.locator(".rules__action-type").selectOption("set_category");
    await page.locator(".rules__action-value").fill("2");
    await page
        .getByRole("button", { name: "Ayuda: Periodo consultado", exact: true })
        .click();
    await page.locator("dialog[open]").waitFor();
    assert.match(
        await page.locator("dialog[open]").innerText(),
        /movimientos anteriores/,
    );
    await page.keyboard.press("Escape");
    await page.locator("#demoClientId").fill("1");
    await page.locator("#demoDepositAmount").fill("100");
    await page.locator("#simulateRuleButton").click();
    await page
        .getByRole("heading", { name: "Cumple las condiciones", exact: true })
        .waitFor();
    assert.match(
        await page.locator("#ruleDemoStatus").innerText(),
        /No se modificaron datos/,
    );
    console.log("AYUDAS Y SIMULACIÓN OK");
    await open("createdPromotionsHistory");
    await dates("2026-10-20", "2026-10-20");
    await page.locator(".createdPromotions__search-button").click();
    await page.waitForTimeout(200);
    await page
        .getByRole("button", { name: "Ver detalles de la campaña" })
        .first()
        .click();
    await page.waitForSelector("dialog[open]");
    await page.keyboard.press("Escape");
    console.log("CAMPAIGN POPUP OK");
    await open("reporteDiario");
    await dates("2026-10-20", "2026-10-20");
    await page.locator(".report__search-button").click();
    await page.waitForSelector(".report-row-container");
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#exportExcel").click();
    const download = await downloadPromise;
    await download.saveAs("tests/results/daily-export.xlsx");
    const ExcelJS = require(
        path.join(projectRoot, "frontend/node_modules/exceljs"),
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile("tests/results/daily-export.xlsx");
    const sheet = workbook.worksheets[0];
    assert.ok(sheet.rowCount >= 2);
    const numeric = sheet
        .getRow(sheet.rowCount)
        .values.filter((v) => typeof v === "number");
    assert.ok(numeric.length >= 10);
    console.log("EXCEL", sheet.rowCount, "rows, numeric cells", numeric.length);

    await open("ventas");
    await page
        .getByRole("button", { name: "Ver datos completos del cliente" })
        .click();
    await page.waitForSelector("dialog[open]");
    await page.keyboard.press("Escape");
    console.log("SALES POPUP OK");
    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = [];
    for (const name of [
        "gateways",
        "sasEvents",
        "createPromotion",
        "rules",
        "reporteZonas",
        "ventas",
    ]) {
        await open(name);
        mobile.push({
            name,
            overflow: await page.evaluate(
                () => document.documentElement.scrollWidth > innerWidth + 1,
            ),
        });
    }
    console.log("MOBILE", mobile);
    console.log("INTERACTION ERRORS", errors);
    assert.equal(errors.length, 0);
    fs.writeFileSync(
        "tests/results/browser-interactions.json",
        JSON.stringify({ gateway, mobile, errors }, null, 2),
    );
    await browser.close();
    server.kill();
})().catch((e) => {
    console.error(e);
    server?.kill();
    process.exit(1);
});
