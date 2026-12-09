const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");

async function assertAnchoredNear(page, inputLocator, label) {
    const popover = page.locator(".date-input-popover");
    await popover.waitFor({ state: "visible" });
    const [inputBox, popBox, viewport] = await Promise.all([
        inputLocator.boundingBox(),
        popover.boundingBox(),
        page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
    ]);
    assert.ok(inputBox && popBox, `${label}: faltan bounding boxes`);
    assert.ok(popBox.width >= 200 && popBox.height >= 200, `${label}: tamaño inválido del calendario`);
    // Nunca fijado en la esquina superior izquierda (0,0) cuando el campo está lejos de (0,0)
    if (inputBox.x > 60 || inputBox.y > 60) {
        assert.ok(popBox.x > 4 || popBox.y > 4, `${label}: calendario desubicado cerca de (0,0)`);
    }
    // Dentro de los bordes del viewport
    assert.ok(popBox.x >= 4 && popBox.x + popBox.width <= viewport.width - 4, `${label}: desbordamiento horizontal (${popBox.x}, ${popBox.width}, vw=${viewport.width})`);
    assert.ok(popBox.y >= 4 && popBox.y + popBox.height <= viewport.height - 4, `${label}: desbordamiento vertical (${popBox.y}, ${popBox.height}, vh=${viewport.height})`);
    // Posicionado justo debajo o justo encima del campo
    const verticalGapBelow = Math.abs(popBox.y - (inputBox.y + inputBox.height));
    const verticalGapAbove = Math.abs(inputBox.y - (popBox.y + popBox.height));
    assert.ok(
        Math.min(verticalGapBelow, verticalGapAbove) <= 24,
        `${label}: calendario separado del campo (below=${verticalGapBelow}, above=${verticalGapAbove})`,
    );
    return { inputBox, popBox };
}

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

        // 1) Reporte diario (escritorio): apertura por mouse, selección DD/MM/AAAA, contrato ISO y teclado
        await page.goto(`${base}/reporteDiario.html`);
        const startDate = page.locator("#startDate");
        await startDate.waitFor();
        await startDate.click();
        await assertAnchoredNear(page, startDate, "reporteDiario #startDate (desktop)");
        await page.locator(".date-input-popover__month").selectOption("11");
        await page.locator(".date-input-popover__year").selectOption("2026");
        await page.locator('.date-input-popover__day[data-date="2026-11-15"]').click();
        assert.equal(await page.locator(".date-input-popover").count(), 0);
        const state1 = await startDate.evaluate((el) => ({
            iso: el.value,
            display: el.displayValue,
            dateValue: el.dateValue,
            pickerIso: el.nextElementSibling?.value,
        }));
        assert.deepEqual(state1, {
            iso: "2026-11-15",
            display: "15/11/2026",
            dateValue: "2026-11-15",
            pickerIso: "2026-11-15",
        });

        // Navegación por teclado: Enter abre, ArrowRight avanza 1 día, Enter confirma, Backspace limpia
        await startDate.focus();
        await page.keyboard.press("Enter");
        await page.locator(".date-input-popover").waitFor({ state: "visible" });
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
        assert.equal(await startDate.evaluate((el) => el.value), "2026-11-16");
        await page.keyboard.press("Backspace");
        assert.equal(await startDate.evaluate((el) => el.value), "");

        // 2) CRM (<details> y scroll): posicionamiento real en móvil (390x844) y escritorio
        await page.goto(`${base}/crm.html`);
        const crmStart = page.locator("#startDate");
        await crmStart.waitFor();
        await crmStart.scrollIntoViewIfNeeded();
        await crmStart.click();
        await assertAnchoredNear(page, crmStart, "crm #startDate (desktop)");
        await page.keyboard.press("Escape");

        await page.setViewportSize({ width: 390, height: 844 });
        await crmStart.scrollIntoViewIfNeeded();
        await crmStart.click();
        await assertAnchoredNear(page, crmStart, "crm #startDate (mobile 390x844)");
        await page.keyboard.press("Escape");

        // 3) Modal con overflow:hidden (clients.html -> modal editar cliente -> #updateClientsModalBirthday)
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`${base}/clients.html`);
        await page.locator("#nombreInput").fill("CLIENTE");
        await page.locator(".clients__search-button").click();
        const clientRow = page.locator(".clients__data-row").first();
        await clientRow.waitFor({ state: "visible" });
        await clientRow.click();
        await page.locator(".clients__modal-options-button-update").first().click();
        const modalBirthday = page.locator("#updateClientsModalBirthday");
        await modalBirthday.waitFor({ state: "visible" });
        await modalBirthday.click();
        await assertAnchoredNear(page, modalBirthday, "clients modal #updateClientsModalBirthday");
        await page.keyboard.press("Escape");

        // 4) Campañas: campos nativos date y datetime-local presentes, visibles y no desubicados
        await page.goto(`${base}/campanas.html`);
        const campStart = page.locator('#campaign-form input[name="starts_on"]');
        await campStart.waitFor({ state: "visible" });
        const campBox = await campStart.boundingBox();
        assert.ok(campBox && campBox.width > 100 && campBox.y > 40);

        assert.deepEqual(errors, []);
        console.log("OK: calendarios posicionados correctamente en páginas, scroll, modal, móvil y teclado.");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
