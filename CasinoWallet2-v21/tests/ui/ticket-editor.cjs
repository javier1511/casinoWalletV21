/* Regresión de retirada de pantallas A/B. Únicamente fixtures del servidor de laboratorio. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const requireBackend = createRequire(path.join(root, "backend/package.json"));
const Database = requireBackend("better-sqlite3");

function snapshotFinancial(tempDir) {
    const read = (filename, tables) => {
        if (!fs.existsSync(filename)) return null;
        const db = new Database(filename, { readonly: true, fileMustExist: true });
        try {
            return Object.fromEntries(tables.map(table => [table, db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table)
                ? db.prepare(`SELECT * FROM ${table}`).all() : null]));
        } finally { db.close(); }
    };
    const tables = ["sales", "clients", "wallet_transactions", "digital_receipts", "sale_fiscal_assessments", "sale_fiscal_tax_lines", "machine_fund_loads", "machine_sessions"];
    const source = path.join(tempDir, "browser.sqlite");
    return { A: read(source, tables), B: read(`${source}.audit.sqlite`, tables.map(table => `audit_report_${table}`)) };
}

async function main() {
    const server = spawn(process.execPath, ["tests/ui/server.mjs"], { cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1", TEST_UI_SUPERADMIN: "1" } });
    let browser;
    try {
        const { port, tempDir } = await new Promise((resolve, reject) => {
            let log = "";
            server.stdout.on("data", data => {
                log += data.toString();
                const match = log.match(/BROWSER_LAB_READY (\d+) ([^\r\n]+)/);
                if (match) resolve({ port: Number(match[1]), tempDir: match[2].trim() });
            });
            server.stderr.on("data", data => process.stderr.write(data));
            server.once("exit", code => reject(new Error(`Laboratorio salió con código ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;
        const password = "SoloPruebas2026-no-real!";
        browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
        const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
        await context.route("https://fonts.googleapis.com/**", route => route.abort());
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        const signIn = async username => {
            const response = await context.request.post(`${base}/api/auth/signin`, { data: { username, password } });
            assert.equal(response.status(), 200, await response.text());
            return (await response.json()).csrfToken;
        };
        // La ruta /api conserva sus controles y permite comprobar que las
        // consultas y previsualizaciones no modifican los comprobantes persistidos.
        assert.equal((await context.request.get(`${base}/api/receipt-templates`)).status(), 401);
        const vendorCsrf = await signIn("vendedor");
        assert.equal((await context.request.get(`${base}/api/receipt-templates`)).status(), 403);
        assert.equal((await context.request.post(`${base}/api/receipt-templates/preview`, {
            headers: { "X-CSRF-Token": vendorCsrf },
            data: { target: "A", kind: "deposit", layout: { rows: [] }, amount: 1000 },
        })).status(), 403);
        const before = snapshotFinancial(tempDir);
        for (const username of ["vendedor", "admin", "superadmin-ui"]) {
            const csrfToken = await signIn(username);
            await page.goto(`${base}/cuenta.html`);
            await page.locator("#application-menu").waitFor();
            for (const route of ["configuracionFiscal.html", "editorTickets.html"]) {
                assert.equal(await page.locator(`a[href*="${route}"]`).count(), 0);
                assert.equal((await context.request.get(`${base}/${route}`)).status(), 404);
            }
            if (username === "admin") {
                assert.equal(await page.locator("#application-menu .menu__title").filter({ hasText: /^Administración$/ }).count(), 0);
                assert.equal(await page.locator('#application-menu a[href="./reporteFiscal.html"]').count(), 0);
            }
            if (username === "superadmin-ui") {
                const wageringLink = page.locator('a.menu__link[href="./configuracionBalance.html"]');
                await wageringLink.waitFor({ state: "attached" });
                await page.locator('a.menu__link[href="./reporteFiscal.html"]').waitFor({ state: "attached" });
            }
            if (username !== "vendedor") {
                // Los reportes y las funciones de consulta conservan sus permisos.
                if (username === "admin") {
                    await page.goto(`${base}/reporteFiscal.html?startDate=2026-10-20&endDate=2026-10-20`);
                    await page.locator("#fiscal-report-source-subtitle").waitFor();
                    assert.equal(await page.locator("#fiscal-config-link").count(), 0);
                }
                for (const kind of ["deposit", "refund", "prize"]) {
                    for (const target of ["A", "B"]) {
                        const data = { target, kind, layout: { rows: [] }, amount: 1000 };
                        const preview = await context.request.post(`${base}/api/receipt-templates/preview`, {
                            headers: { "X-CSRF-Token": csrfToken }, data,
                        });
                        assert.equal(preview.status(), 200, await preview.text());
                        const result = (await preview.json()).data;
                        assert.equal(result.receipt.simulation, true);
                        assert.equal(result.receipt.presentation.target, target);
                        assert.equal(result.receipt.presentation.kind, kind);
                    }
                }
                const rejected = await context.request.post(`${base}/api/receipt-templates/preview`, {
                    headers: { "X-CSRF-Token": csrfToken },
                    data: { target: "A", kind: "deposit", layout: { rows: [{ concept: "Retención", value: "0" }] }, amount: 1000 },
                });
                assert.equal(rejected.status(), 400, await rejected.text());
            }
        }
        assert.deepEqual(snapshotFinancial(tempDir), before);
        assert.deepEqual(errors, []);
        console.log("OK: configuración fiscal y editor de tickets retirados; wagering, reportes, permisos y previsualizaciones de prueba conservan la integridad.");
    } finally {
        if (browser) await browser.close();
        if (server.exitCode == null) server.kill();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
