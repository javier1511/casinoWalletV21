const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const backendRequire = createRequire(path.join(root, "backend/package.json"));
const Database = backendRequire("better-sqlite3");

// Sólo leer la pareja TEMPORAL que crea tests/ui/server.mjs. Una simulación
// no puede registrar ventas, impuestos, cambios de configuración ni alterar B.
function fiscalStateSnapshot(tempDir) {
    const snapshotDb = (filename, tables) => {
        if (!fs.existsSync(filename)) return null;
        const db = new Database(filename, { readonly: true, fileMustExist: true });
        try {
            const result = {};
            for (const table of tables) {
                const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
                result[table] = exists ? db.prepare(`SELECT * FROM ${table}`).all() : null;
            }
            return result;
        } finally {
            db.close();
        }
    };
    const filename = path.join(tempDir, "browser.sqlite");
    const fiscalTables = [
        "sales", "clients", "sale_deposit_breakdown", "sale_withdrawal_breakdown",
        "fiscal_profiles", "fiscal_tax_concepts", "commercial_deposit_policies", "fiscal_deductions",
        "fiscal_configuration_audit", "sale_fiscal_assessments", "sale_fiscal_tax_lines",
    ];
    return {
        A: snapshotDb(filename, fiscalTables),
        B: snapshotDb(`${filename}.audit.sqlite`, [
            "audit_metadata", "audit_report_metadata", ...fiscalTables.map((table) => `audit_report_${table}`),
        ]),
    };
}

async function main() {
    const outDir = path.join(root, "tests/results/fiscal");
    fs.mkdirSync(outDir, { recursive: true });

    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: { ...process.env, TEST_BROWSER_PORT: "0", TEST_BACKEND_BUILD: "1", TEST_UI_SUPERADMIN: "1" },
    });

    let browser;
    try {
        const { port, tempDir } = await new Promise((resolve, reject) => {
            server.stdout.on("data", (data) => {
                const match = data.toString().match(/BROWSER_LAB_READY (\d+) (.+)/);
                if (match) resolve({ port: Number(match[1]), tempDir: match[2].trim() });
            });
            server.stderr.on("data", (data) => process.stderr.write(data));
            server.once("exit", (code) => reject(new Error(`Laboratorio salió con código ${code}`)));
        });

        const base = `http://127.0.0.1:${port}`;
        const password = "SoloPruebas2026-no-real!";

        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        });
        const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
        await context.route("https://fonts.googleapis.com/**", (route) => route.abort());

        const signIn = async (username) => {
            const res = await context.request.post(`${base}/api/auth/signin`, {
                data: { username, password },
            });
            assert.equal(res.status(), 200, await res.text());
            return (await res.json()).csrfToken;
        };

        const unauthenticatedFiscal = await context.request.get(`${base}/api/fiscal/catalog`);
        assert.equal(unauthenticatedFiscal.status(), 401);
        const vendorCsrf = await signIn("vendedor");
        const forbiddenSimulation = await context.request.post(`${base}/api/fiscal/simulate`, {
            headers: { "X-CSRF-Token": vendorCsrf },
            data: { depositAmount: 1000 },
        });
        assert.equal(forbiddenSimulation.status(), 403);

        let adminCsrf = await signIn("admin");
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        const snapshotBeforeSimulation = fiscalStateSnapshot(tempDir);

        // La pantalla fiscal se retiró, pero permanecen los controles del motor
        // y los reportes. Las pruebas exclusivamente en el fixture conservan los
        // cálculos y comprueban que la simulación nunca escribe en las bases.
        await page.goto(`${base}/cuenta.html`);
        await page.locator("#application-menu").waitFor();
        assert.equal(await page.locator('a[href="./configuracionFiscal.html"], a[href="./editorTickets.html"]').count(), 0);
        assert.equal((await context.request.get(`${base}/configuracionFiscal.html`)).status(), 404);
        assert.equal((await context.request.get(`${base}/editorTickets.html`)).status(), 404);
        const blockedPreview = await context.request.post(`${base}/api/sales/deposit-preview`, {
            headers: { "X-CSRF-Token": adminCsrf }, data: { efectivo: 100, tarjeta: 0, dolares: 0 },
        });
        assert.equal(blockedPreview.status(), 409, await blockedPreview.text());
        assert.equal((await blockedPreview.json()).code, "OPERATION_CONFIGURATION_REQUIRED");

        const sim = {
            profileId: "reference", commercialPolicyId: "zero", businessDate: "2026-10-20",
            depositAmount: 1000, prizeAmount: 5000,
        };
        const simulate = async (data) => {
            const response = await context.request.post(`${base}/api/fiscal/simulate`, {
                headers: { "X-CSRF-Token": adminCsrf }, data: { ...sim, ...data },
            });
            assert.equal(response.status(), 200, await response.text());
            const result = (await response.json()).data;
            assert.equal(result.simulation, true);
            return result;
        };
        const dep = (await simulate({})).deposit;
        assert.equal(dep.gross, 1000);
        assert.equal(dep.fiscalWithheld, 100);
        assert.equal(dep.credited, 900);
        assert.equal(dep.receipt.simulation, true);
        const refund = (await simulate({ withdrawalKind: "full", withdrawalGrossAmount: 650, refundCapitalAmount: 650 })).prize;
        assert.equal(refund.refund, 650);
        assert.equal(refund.prize, 0);
        assert.equal(refund.totalWithheld, 0);
        assert.equal(refund.net, 650);
        const prize = (await simulate({ withdrawalKind: "full", withdrawalGrossAmount: 5000, refundCapitalAmount: 0 })).prize;
        assert.equal(prize.prize, 5000);
        assert.equal(prize.federal, 50);
        assert.equal(prize.state, 300);
        assert.equal(prize.totalWithheld, 350);
        assert.equal(prize.net, 4650);
        assert.equal(prize.receipt.simulation, true);
        const mixed = (await simulate({ withdrawalKind: "full", withdrawalGrossAmount: 5000, refundCapitalAmount: 500 })).prize;
        assert.equal(mixed.prize, 4500);
        assert.equal(mixed.totalWithheld, 315);
        assert.equal(mixed.net, 4685);

        for (const [ticketKind, fileName, operation] of [
            ["deposit", "ticket-simulacion-deposito.pdf", {}],
            ["prize", "ticket-simulacion-devolucion.pdf", { withdrawalKind: "full", withdrawalGrossAmount: 650, refundCapitalAmount: 650 }],
            ["prize", "ticket-simulacion-premio.pdf", { withdrawalKind: "full", withdrawalGrossAmount: 5000, refundCapitalAmount: 0 }],
        ]) {
            const pdfRes = await context.request.post(`${base}/api/fiscal/simulate/ticket-pdf`, {
                headers: { "X-CSRF-Token": adminCsrf }, data: { ...sim, ticketKind, ...operation },
            });
            assert.equal(pdfRes.status(), 200, await pdfRes.text());
            const buf = await pdfRes.body();
            assert.equal(buf.toString("ascii", 0, 5), "%PDF-");
            fs.writeFileSync(path.join(outDir, fileName), buf);
        }
        assert.deepEqual(fiscalStateSnapshot(tempDir), snapshotBeforeSimulation, "Simular y exportar PDFs no escribe en A/B");

        const refRes = await context.request.post(`${base}/api/fiscal/profiles/reference-draft`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { valid_from_date: "2026-10-20", valid_until_date: "2027-12-31" },
        });
        assert.equal(refRes.status(), 201, await refRes.text());
        const refId = (await refRes.json()).data.id;
        const refProfile = (await (await context.request.get(`${base}/api/fiscal/profiles/${refId}`)).json()).data;
        assert.equal(refProfile.status, "draft");
        assert.equal(refProfile.fiscal_validated, false);
        assert.equal(refProfile.valid_from_date, "2026-10-20");
        assert.equal(refProfile.valid_until_date, "2027-12-31");
        assert.equal(refProfile.concepts.find((c) => c.code === "state_betting_participation").rate_bps, 1000);
        assert.equal(refProfile.concepts.find((c) => c.code === "federal_isr_prize").rate_bps, 100);
        assert.equal(refProfile.concepts.find((c) => c.code === "state_prize_tax").rate_bps, 600);
        assert.equal(refProfile.withdrawal_rule_mode, "full_only");
        const zeroPolicyRes = await context.request.post(`${base}/api/fiscal/commercial-policies`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { template: "zero_reserve", valid_from_date: "2026-10-20", reason: "Prueba aislada" },
        });
        assert.equal(zeroPolicyRes.status(), 201, await zeroPolicyRes.text());
        const zeroPolicy = (await zeroPolicyRes.json()).data;
        assert.equal(zeroPolicy.status, "draft");
        assert.equal(zeroPolicy.reserve_percent_bps, 0);
        const activeBefore = fiscalStateSnapshot(tempDir);
        assert.ok(activeBefore.A.fiscal_profiles.every((p) => p.status === "draft"));
        assert.ok(activeBefore.A.commercial_deposit_policies.every((p) => p.status === "draft"));
        assert.deepEqual(activeBefore.A.sales, snapshotBeforeSimulation.A.sales);

        // 5. En esta base AISLADA de prueba: activar política comercial 0% + perfil Tamaulipas 2026,
        //    ejecutar depósito $1,000 + depósito $500 cancelado + premio $5,000, sincronizar B y abrir Reporte fiscal B
        const reauthAdmin = await context.request.post(`${base}/api/auth/reauthenticate`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { adminPassword: password },
        });
        assert.equal(reauthAdmin.status(), 200);

        const rejectedUnvalidated = await context.request.post(`${base}/api/fiscal/profiles/${refProfile.id}/activate`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { approvalReason: "Prueba aislada: no activar perfil sin validar" },
        });
        assert.equal(rejectedUnvalidated.status(), 409, await rejectedUnvalidated.text());
        assert.equal((await rejectedUnvalidated.json()).code, "FISCAL_VALIDATION_REQUIRED");

        assert.equal((await context.request.post(`${base}/api/fiscal/profiles/${refProfile.id}/validate`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { validationReference: "DICTAMEN-PRUEBA-E2E-2026", reason: "Validación de prueba aislada" },
        })).status(), 200);

        assert.equal((await context.request.post(`${base}/api/fiscal/profiles/${refProfile.id}/activate`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { approvalReason: "Activación en base aislada de prueba E2E" },
        })).status(), 200);

        assert.equal((await context.request.post(`${base}/api/fiscal/commercial-policies/${zeroPolicy.id}/activate`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { approvalReason: "Activación en base aislada de prueba E2E" },
        })).status(), 200);

        // El perfil vigente, por sí solo, no habilita la operación. El rol
        // superadmin configura explícitamente el wagering (en esta prueba, apagado).
        const oneMissing = await context.request.get(`${base}/api/fiscal/operation-readiness`);
        assert.deepEqual((await oneMissing.json()).data.missing, ["wagering"]);
        await signIn("superadmin-ui");
        await page.goto(`${base}/configuracionBalance.html`);
        await page.locator('.operation-readiness[data-state="pending"]').waitFor();
        assert.match(await page.locator('.operation-readiness').textContent(), /Configura Wagering de Balance/);
        await page.locator('#balance-wagering [name="enabled"]').uncheck();
        await page.locator('#balance-wagering [name="multiplier"]').fill("1");
        await Promise.all([
            page.waitForResponse(r => r.url().endsWith("/api/settings/balance-wagering") && r.request().method() === "PUT" && r.ok()),
            page.locator('#balance-wagering button[type="submit"]').click(),
        ]);
        await page.locator('.operation-readiness[data-state="ready"]').waitFor();
        adminCsrf = await signIn("admin");
        const reauthAfterConfiguration = await context.request.post(`${base}/api/auth/reauthenticate`, {
            headers: { "X-CSRF-Token": adminCsrf }, data: { adminPassword: password },
        });
        assert.equal(reauthAfterConfiguration.status(), 200, await reauthAfterConfiguration.text());
        const readyPreview = await context.request.post(`${base}/api/sales/deposit-preview`, {
            headers: { "X-CSRF-Token": adminCsrf }, data: { efectivo: 100, tarjeta: 0, dolares: 0 },
        });
        assert.equal(readyPreview.status(), 200, await readyPreview.text());

        // Preparar un cliente limpio en la BD temporal para depósito $1,000, cancelación $500 y premio $5,000
        const tempDb = new Database(path.join(tempDir, "browser.sqlite"));
        const businessDay = tempDb.prepare("SELECT id, business_date FROM business_days WHERE status = 'open'").get();
        const adminRow = tempDb.prepare("SELECT id FROM users WHERE username = 'admin'").get();
        const cashierSession = tempDb.prepare("SELECT id FROM cashier_sessions WHERE user_id = ? AND status = 'open'").get(adminRow.id);
        const clientInfo = tempDb.prepare(`
            INSERT INTO clients (nombre, primer_apellido, segundo_apellido, celular, curp, nacimiento, genero, registro, hora, card_uid, balance, created_date, created_time, updated_date, updated_time)
            VALUES ('CLIENTE', 'FISCAL', 'PRUEBA', '8340001122', 'CFPR900101HTMRRN09', '1990-01-01', 'M', '2026-10-20', '10:00:00', 'F15C4100', 0, '2026-10-20', '10:00:00', '2026-10-20', '10:00:00')
        `).run();
        const clientId = Number(clientInfo.lastInsertRowid);
        tempDb.close();

        const postSale = async (key, amounts, extra = {}) => {
            const res = await context.request.post(`${base}/api/sales`, {
                headers: { "X-CSRF-Token": adminCsrf, "Idempotency-Key": key },
                data: {
                    client_id: clientId,
                    business_day_id: businessDay.id,
                    cashier_session_id: cashierSession.id,
                    user_id: adminRow.id,
                    nombre: "CLIENTE",
                    primer_apellido: "FISCAL",
                    segundo_apellido: "PRUEBA",
                    client_gender: "M",
                    client_register_date: "2026-10-20",
                    client_birth_date: "1990-01-01",
                    card_uid: "F15C4100",
                    business_date: businessDay.business_date,
                    fecha_real: businessDay.business_date,
                    hora_real: "11:00:00",
                    hora_transaccion: "11:00:00",
                    usuario: "admin",
                    ...amounts,
                    ...extra,
                },
            });
            assert.equal(res.status(), 201, await res.text());
            return await res.json();
        };

        // Depósito real $1,000 -> Participación estatal 10% ($100), acreditado $900
        const dep1000 = await postSale("e2e-fiscal-dep-1000-key", { efectivo: 1000 });
        assert.equal(dep1000.client.balance, 900);
        assert.equal(dep1000.receipt.amounts.efectivo, 1000);

        // Depósito $500 cancelado -> reverso fiscal compensatorio -$50
        const dep500 = await postSale("e2e-fiscal-dep-500-key", { efectivo: 500 });
        const cancelRes = await context.request.put(`${base}/api/sales/${dep500.id}`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: {
                cancelled_date: businessDay.business_date,
                cancelled_time: "11:05:00",
                cancellation_reason: "Prueba de cancelación legítima compensatoria",
            },
        });
        assert.equal(cancelRes.status(), 200, await cancelRes.text());

        // Simular sesión de máquina liquidada con premio $5,000 -> saldo $5,900
        const tempDb2 = new Database(path.join(tempDir, "browser.sqlite"));
        const machine = tempDb2.prepare("SELECT id FROM machines LIMIT 1").get();
        tempDb2.prepare(`
            INSERT INTO machine_sessions (
                machine_id, client_id, card_uid, business_date, status, denomination,
                coin_in_amount, coin_out_amount, machine_win, balance_coin_in_amount, balance_winnings,
                started_date, started_time, ended_date, ended_time,
                created_date, created_time, updated_date, updated_time
            ) VALUES (?, ?, 'F15C4100', ?, 'completed', 1, 3500, 8500, -5000, 3500, 5000, ?, '11:10:00', ?, '11:40:00', ?, '11:10:00', ?, '11:40:00')
        `).run(machine.id, clientId, businessDay.business_date, businessDay.business_date, businessDay.business_date, businessDay.business_date, businessDay.business_date);
        tempDb2.prepare("UPDATE clients SET balance = 5900 WHERE id = ?").run(clientId);
        tempDb2.close();

        const partial = await context.request.post(`${base}/api/sales/withdrawal-preview/${clientId}`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { withdrawal_kind: "prize_only", pago: 5000, pago_balance: 5000 },
        });
        assert.equal((await partial.json()).eligible, false, "La referencia de Tamaulipas no permite retirar sólo premio y conservar remanente");
        const wp = await context.request.post(`${base}/api/sales/withdrawal-preview/${clientId}`, {
            headers: { "X-CSRF-Token": adminCsrf },
            data: { withdrawal_kind: "full", pago: 5900, pago_balance: 5900 },
        });
        const wpBody = await wp.json();
        assert.equal(wpBody.eligible, true, JSON.stringify(wpBody));
        const prize5000 = await postSale(
            "e2e-fiscal-prize-5000-key",
            { pago: 5900, pago_balance: 5900 },
            { withdrawal_kind: "full", withdrawal_expected: wpBody.fingerprint },
        );
        assert.equal(prize5000.receipt.withdrawal.net, 5550);

        // 6. Iniciar sesión como superadmin-ui, sincronizar A -> B, abrir Reporte fiscal desde Base B y descargar PDF B
        const superCsrf = await signIn("superadmin-ui");
        assert.equal((await context.request.post(`${base}/api/auth/reauthenticate`, {
            headers: { "X-CSRF-Token": superCsrf },
            data: { adminPassword: password },
        })).status(), 200);
        const syncRes = await context.request.post(`${base}/api/audit/admin/sync`, {
            headers: { "X-CSRF-Token": superCsrf },
            data: {},
        });
        assert.equal(syncRes.status(), 200, await syncRes.text());

        await page.goto(`${base}/reporteFiscal.html?startDate=2026-10-20&endDate=2026-10-20`);
        await page.locator(".fiscal-report-output .fiscal-table").first().waitFor();
        const reportBText = await page.locator("#fiscal-report-output").textContent();
        assert.match(reportBText, /Base B de Auditoría/);
        assert.match(reportBText, /Conciliación verificada \(paridad OK\)/);
        assert.match(reportBText, /Participación estatal en apuestas \(10%\)/);
        assert.match(reportBText, /ISR federal sobre premios \(1%\)/);
        assert.match(reportBText, /Impuesto estatal sobre premios \(6%\)/);
        assert.match(reportBText, /\$5,550\.00/);
        await page.waitForTimeout(600);
        await page.screenshot({ path: path.join(outDir, "fiscal-report-b.png"), fullPage: true });

        const reportBPdf = await context.request.get(`${base}/api/audit/production/fiscal/report/pdf?startDate=2026-10-20&endDate=2026-10-20`);
        assert.equal(reportBPdf.status(), 200);
        const reportBPdfBuf = await reportBPdf.body();
        assert.equal(reportBPdfBuf.toString("ascii", 0, 5), "%PDF-");
        fs.writeFileSync(path.join(outDir, "reporte-fiscal-b-prueba.pdf"), reportBPdfBuf);

        // También guardar resumen JSON del Reporte B para incluir sus cifras exactas en el reporte final
        const reportBJson = await (await context.request.get(`${base}/api/audit/production/fiscal/report?startDate=2026-10-20&endDate=2026-10-20`)).json();
        fs.writeFileSync(path.join(outDir, "reporte-fiscal-b-prueba.json"), JSON.stringify(reportBJson.data, null, 2));

        assert.deepEqual(errors, [], `Errores de página: ${errors.join("; ")}`);
        console.log("OK: pantallas retiradas, motor fiscal, tickets PDF, wagering y conciliación fiscal A/B verificados.");
    } finally {
        await browser?.close();
        server.kill();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
