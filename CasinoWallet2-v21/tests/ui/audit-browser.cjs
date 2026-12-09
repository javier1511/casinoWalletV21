const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const frontend = path.resolve(__dirname, "../../frontend");
const calls = [];
const stamp = "2026-11-20T16:00:00.000Z";
const snapshot = { generation: "generacion-prueba", synchronizedAt: stamp, publishedAt: stamp, recordCount: 95, canExclude: true };
const day = "2026-11-15";
const record = { recordType: "sales", recordId: "51", name: "Cliente de prueba", clientId: 1001, businessDate: day, status: "active", payload: { efectivo: 5500 } };
const client = { clientId: 1001, name: record.name, sales: 1, sessions: 0, tickets: 1, operations: 2, firstDate: day, lastDate: day };
const lot = { id: "lote-prueba", actorId: 1, actorName: "Auditor de prueba", searchStartDate: "2026-11-01", searchEndDate: "2026-11-30", startDate: "2026-11-10", endDate: day, reason: "Motivo de exclusión de prueba", createdAt: stamp, status: "active", recordCount: 26, activeCount: 26, restoredCount: 0, clientIds: [1001] };
const ticket = { ticketId: 51, folio: "CW-PRUEBA", clientId: 1001, clientName: record.name, businessDate: day, recordedAt: stamp, operation: "deposit", amount: 3712.5, status: "active" };
const totals = { clients: 1, operations: 4, totalSales: 5500, deposits: 3712.5, withdrawals: 0, tickets: 1, sessions: 0, promotionConsumed: 0, courtesyConsumed: 0 };
let authorized = false;
let recovered = false;

function json(response, data) {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ok: true, data }));
}
async function requestBody(request) {
    let content = "";
    for await (const part of request) content += part;
    return content ? JSON.parse(content) : null;
}
function pageData(rows, total = rows.length, offset = 0) {
    return { rows, total, offset, limit: 25 };
}

const server = http.createServer(async (request, response) => {
    try {
        const url = new URL(request.url, "http://localhost");
        const route = url.pathname;
        if (!route.startsWith("/api/")) {
            if (route === "/ChartLibrary.js") {
                response.setHeader("Content-Type", "application/javascript");
                response.end("export const init = () => ({ setOption() {}, resize() {} }); export const getInstanceByDom = () => null;");
                return;
            }
            if (["/backend/src/utils/receiptPaper.js", "/backend/src/utils/depositReceiptIdentity.js", "/backend/src/utils/receiptPresentation.js", "/backend/src/utils/dailyReportFields.js", "/backend/src/services/saleDeposit.service.js"].includes(route)) {
                response.setHeader("Content-Type", "application/javascript");
                response.end(fs.readFileSync(path.resolve(frontend, ".." + route), "utf8"));
                return;
            }
            const name = route.slice(1);
            if (!/^[a-z][\w]*\.(html|js|css)$/i.test(name)) {
                response.writeHead(404).end();
                return;
            }
            const content = fs.readFileSync(path.join(frontend, name), "utf8");
            const extension = path.extname(name);
            response.setHeader("Content-Type", { ".html": "text/html", ".js": "application/javascript", ".css": "text/css" }[extension]);
            response.end(extension === ".html" ? content.replace("</head>", '<link rel="stylesheet" href="styles.css"></head>') : content.replace(/^@import .*$/gm, ""));
            return;
        }
        const body = await requestBody(request);
        const query = Object.fromEntries(url.searchParams);
        calls.push({ route, method: request.method, query, body });
        if (route === "/api/auth/session") {
            const role = request.headers.cookie?.match(/(?:^|;\s*)test-role=(admin|superadmin)(?:;|$)/)?.[1] ?? "auditor";
            response.setHeader("Content-Type", "application/json");
            response.end(JSON.stringify({
                ok: true, csrfToken: "csrf-prueba",
                user: { id: 1, username: "prueba", role },
                reauthenticatedUntil: authorized ? Date.now() + 60000 : null,
            }));
            return;
        }
        if (route === "/api/auth/reauthenticate") { authorized = true; json(response, {}); return; }
        const auditReport = "/api/audit/production";
        if ([auditReport + "/dailyReport", "/api/dailyReport"].includes(route)) {
            const fromB = route.startsWith(auditReport);
            if (fromB) {
                response.setHeader("X-Audit-Generation", snapshot.generation);
                response.setHeader("X-Audit-Cutoff", snapshot.synchronizedAt);
            }
            response.setHeader("Content-Type", "application/json");
            response.end(JSON.stringify([{ business_date: day, deposit_credited_amount: fromB ? 5087.50 : 4825.00 }]));
            return;
        }
        if (route === auditReport + "/dailyReport/pdf") {
            response.setHeader("Content-Type", "application/pdf");
            response.setHeader("X-Audit-Generation", snapshot.generation);
            response.setHeader("X-Audit-Cutoff", snapshot.synchronizedAt);
            response.end("%PDF-1.4\n");
            return;
        }
        if ([auditReport + "/analytics/incidents", "/api/analytics/incidents"].includes(route)) {
            response.setHeader("X-Audit-Generation", "generacion-de-consulta-complementaria");
            response.setHeader("X-Audit-Cutoff", "2026-11-20T17:00:00.000Z");
            json(response, { summary: {}, rows: [], total: 0 });
            return;
        }
        if (route.endsWith("/status")) {
            json(response, { ...snapshot, canAdjust: Boolean(request.headers.cookie?.includes("superadmin")) });
            return;
        }
        if (route.endsWith("/tickets")) {
            const page = Number(query.page || 1);
            json(response, { ...snapshot, page, pageSize: 25, total: 26, rows: [page === 1 ? ticket : { ...ticket, ticketId: 52, folio: "CW-SEGUNDO" }] });
            return;
        }
        if (route.endsWith("/tickets/51")) {
            json(response, { ...ticket, receipt: { folio: ticket.folio, saleId: 51, customer: record.name, cashier: "cajero", businessDate: day, status: "active", amounts: { efectivo: 5500 }, notice: "Prueba" } });
            return;
        }
        if (route.endsWith("/tickets/pdf") || route.includes("/export/")) {
            response.setHeader("Content-Type", "application/pdf");
            response.end("%PDF-1.4\n");
            return;
        }
        if (route.endsWith("/reports")) {
            const group = { page: 1, pageSize: 25, total: 1 };
            json(response, {
                ...snapshot, totals, byClient: { ...group, rows: [{ clientId: 1001, clientName: record.name, ...totals }] },
                byDate: { ...group, rows: [{ businessDate: day, ...totals }] },
            });
            return;
        }
        if (route.endsWith("/reports/facts")) {
            json(response, { ...snapshot, page: 1, pageSize: 25, total: 1, rows: [{ type: "sales", id: "51", clientId: 1001, businessDate: day, status: "active", data: record.payload }] });
            return;
        }
        if (route.endsWith("/clients")) {
            const next = { ...client, clientId: 1002, name: "Otro cliente" };
            json(response, { status: snapshot, ...pageData(query.limit === "500" ? [client, next] : [client], 2) });
            return;
        }
        if (route.endsWith("/exclusions/preview")) {
            const selectedClients = body.clientIds.map((clientId) => ({
                clientId, name: "Cliente " + clientId, recordCount: 101, counts: { sales: 1, wallet_transactions: 100 },
                impact: { depositGross: 5500, depositCustody: 3712.5, withdrawals: 0 }, warnings: [],
                records: Array.from({ length: 100 }, () => ({ ...record, clientId })),
            }));
            json(response, {
                generation: snapshot.generation, fingerprint: "huella-prueba",
                summary: { clients: selectedClients.length, records: selectedClients.length * 101 },
                clients: selectedClients, warnings: ["Una sesión abierta conserva su visibilidad."], canApply: true,
            });
            return;
        }
        if (route.endsWith("/exclusions/preview/details")) {
            json(response, pageData([record], 101, body.offset));
            return;
        }
        if (route === "/api/audit/exclusions") { json(response, { lot }); return; }
        if (route.endsWith("/admin/sync")) { json(response, snapshot); return; }
        if (route.endsWith("/admin/exclusions")) { json(response, pageData([lot])); return; }
        if (route.endsWith("/admin/exclusions/lote-prueba")) {
            json(response, { ...pageData([{ ...record, restoredAt: recovered ? stamp : null }], 26, Number(query.offset)), lot, events: [] });
            return;
        }
        if (route.endsWith("/recovery/preview")) {
            json(response, {
                generation: snapshot.generation, fingerprint: "huella-recuperacion",
                records: [record], summary: { records: 26, requested: 1, expanded: 25, stillExcluded: 0 },
                warnings: [], canApply: true, total: 26, limit: 25, offset: body.offset,
            });
            return;
        }
        if (route.endsWith("/recovery")) { recovered = true; json(response, { lot }); return; }
        if (route.endsWith("/admin/excluded")) {
            if (query.breakdown) {
                json(response, pageData([{
                    clientId: record.clientId, name: record.name, businessDate: day,
                    records: 1, sales: 1, tickets: 0, sessions: 0, depositGross: 5500,
                    depositCustody: 3712.5, replacementFees: 0, withdrawals: 0,
                }]));
                return;
            }
            json(response, {
                ...pageData([{ ...record, lotId: lot.id, archivedAt: stamp, actorName: lot.actorName, restoredAt: recovered ? stamp : null }]),
                summary: { records: 1, clients: 1, sales: 1, tickets: 0, sessions: 0, depositGross: 5500, depositCustody: 3712.5, withdrawals: 0, counts: { sales: 1 } },
            });
            return;
        }
        response.writeHead(404).end();
    } catch (error) {
        console.error(error);
        response.writeHead(500).end();
    }
});

async function fillRange(form, start, end) {
    await form.locator('[name="startDate"]').fill(start);
    if (end) await form.locator('[name="endDate"]').fill(end);
}
const latest = (route) => calls.findLast((call) => call.route === route);

async function searchDailyReport(page) {
    for (const field of ["#startDate", "#endDate"]) {
        await page.locator(field).evaluate((input, date) => {
            input.value = date;
        }, day);
    }
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
}

(async () => {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
    });
    let superadmin;
    const errors = [];
    const missingResources = [];
    try {
        const auditor = await browser.newPage({ viewport: { width: 390, height: 844 } });
        auditor.setDefaultTimeout(8000);
        auditor.on("pageerror", (error) => errors.push(error.message));
        auditor.on("response", (response) => {
            if (response.status() >= 400 && ["script", "document"].includes(response.request().resourceType())) {
                missingResources.push(`${response.status()} ${new URL(response.url()).pathname}`);
            }
        });
        const firstAuditorCall = calls.length;
        const bDaily = "/api/audit/production/dailyReport";
        for (const restrictedPage of [
            "/auditoria.html?view=tickets",
            "/auditoria.html?view=client",
            "/auditoria.html?view=adjustments",
            "/auditoriaAdmin.html",
            "/comprobantes.html",
            "/comprobantes.html?base=B",
        ]) {
            await auditor.goto(origin + restrictedPage);
            await auditor.waitForURL(origin + "/reporteDiario.html");
        }
        await auditor.goto(origin + "/reporteDiario.html?base=B");
        await auditor.waitForURL(origin + "/reporteDiario.html");

        await auditor.locator(".mobile-menu-toggle").click();
        const reportsMenu = auditor.getByRole("button", { name: /^Reportes\b/ });
        await reportsMenu.waitFor();
        if ((await reportsMenu.getAttribute("aria-expanded")) !== "true") {
            await reportsMenu.click();
        }
        const menu = auditor.locator("#application-menu");
        const dailyLink = menu.getByRole("link", { name: "Reporte diario", exact: true });
        await dailyLink.waitFor();
        assert.equal(await dailyLink.getAttribute("aria-current"), "page");
        assert.equal(await menu.locator('a[href*="auditoria"], a[href*="comprobantes"], a[href*="base=B"]').count(), 0);
        assert.doesNotMatch(await menu.innerText(), /base b|auditoría|tickets|comprobantes/i);
        await dailyLink.click();
        await auditor.waitForURL(origin + "/reporteDiario.html");
        await searchDailyReport(auditor);
        await auditor.locator(".report__data-container").getByText("$5,087.50", { exact: true }).waitFor();
        const incidentsLink = auditor.getByRole("link", { name: "Abrir reporte completo de incidencias" });
        await incidentsLink.waitFor();
        const incidentAddress = new URL(await incidentsLink.getAttribute("href"), auditor.url());
        assert.equal(incidentAddress.pathname, "/reporteIncidenciasSesiones.html");
        assert.equal(incidentAddress.searchParams.has("base"), false);
        assert.doesNotMatch(await auditor.title(), /base b|auditoría|\bcorte\b/i);
        assert.doesNotMatch(await auditor.locator("body").innerText(), /base b|auditoría|generacion-prueba|\bcorte\b/i);
        assert.equal(await auditor.locator(".report-base-label").count(), 0);
        assert.deepEqual(latest(bDaily).query, { startDate: day, endDate: day });
        assert.ok(latest("/api/audit/production/analytics/incidents"));

        const [pdfRequest] = await Promise.all([
            auditor.context().waitForEvent("request", (request) => new URL(request.url()).pathname === bDaily + "/pdf"),
            auditor.locator("#printDailyPdf").click(),
        ]);
        const pdfResponse = await pdfRequest.response();
        assert.equal(pdfResponse.headers()["content-type"], "application/pdf");
        assert.deepEqual(latest(bDaily + "/pdf").query, { startDate: day, endDate: day });
        assert.ok(calls.slice(firstAuditorCall).every(({ route }) =>
            route.startsWith("/api/audit/production/") || route === "/api/auth/session"
        ));

        const operator = await browser.newPage({ viewport: { width: 390, height: 844 } });
        operator.setDefaultTimeout(8000);
        await operator.context().addCookies([{ name: "test-role", value: "admin", url: origin }]);
        await operator.goto(origin + "/comprobantes.html");
        await operator.waitForURL(origin + "/cashiersSessions.html");
        await operator.goto(origin + "/reporteDiario.html");
        await searchDailyReport(operator);
        await operator.locator(".report__data-container").getByText("$4,825.00", { exact: true }).waitFor();
        assert.deepEqual(latest("/api/dailyReport").query, { startDate: day, endDate: day });
        await operator.close();

        superadmin = await browser.newPage({ viewport: { width: 390, height: 844 } });
        superadmin.setDefaultTimeout(8000);
        superadmin.on("pageerror", (error) => errors.push(error.message));
        await superadmin.context().addCookies([{ name: "test-role", value: "superadmin", url: origin }]);
        for (const restrictedPage of ["ventas.html", "cashiersSessions.html", "registroEmpleados.html"]) {
            await superadmin.goto(`${origin}/${restrictedPage}`);
            await superadmin.waitForURL(origin + "/auditoriaAdmin.html");
        }
        await superadmin.goto(origin + "/auditoria.html?view=tickets");
        await superadmin.locator("#audit-status").getByText(/Generación generacion-prueba/).waitFor();

        const ticketSearch = superadmin.locator("#audit-ticket-search");
        await fillRange(ticketSearch, day);
        const [ticketResponse] = await Promise.all([
            superadmin.waitForResponse((response) => response.url().includes("/api/audit/tickets?")),
            ticketSearch.getByRole("button").click(),
        ]);
        assert.deepEqual((await ticketResponse.json()).data.rows, [ticket]);
        await superadmin.locator("#audit-ticket-rows").getByText("51", { exact: true }).waitFor();
        assert.equal(latest("/api/audit/tickets").query.endDate, day);
        await superadmin.getByRole("button", { name: "Ver ticket" }).click();
        const preview = superadmin.locator("dialog.digital-receipt");
        await preview.getByRole("button", { name: "Imprimir PDF" }).waitFor();
        await preview.getByRole("button", { name: "Terminar" }).click();
        await Promise.all([
            superadmin.waitForResponse((response) => response.url().includes("sort=folio")),
            superadmin.locator("#audit-ticket-rows").getByRole("button", { name: "Folio" }).click(),
        ]);
        await superadmin.locator('th[aria-sort="ascending"]').getByText("Folio").waitFor();
        await superadmin.locator("#audit-ticket-select-page").check();
        await superadmin.locator("#audit-ticket-pages").getByRole("button", { name: "Siguiente" }).click();
        await superadmin.locator("#audit-ticket-rows").getByText("52", { exact: true }).waitFor();
        assert.equal(latest("/api/audit/tickets").query.sort, "folio");
        await superadmin.locator("#audit-ticket-select-page").check();
        await Promise.all([
            superadmin.waitForEvent("download"),
            superadmin.locator("#audit-ticket-selected-pdf").click(),
        ]);
        assert.deepEqual(latest("/api/audit/tickets/pdf").body.ticketIds, [51, 52]);
        await Promise.all([
            superadmin.waitForEvent("download"),
            superadmin.locator("#audit-ticket-all-pdf").click(),
        ]);
        assert.equal(latest("/api/audit/tickets/pdf").body.ticketIds, undefined);

        await superadmin.goto(origin + "/auditoria.html?view=client");
        const report = superadmin.locator("#audit-report-search");
        await fillRange(report, day);
        await report.getByRole("button").click();
        await superadmin.locator("#audit-report-totals").getByText("$3,712.50").waitFor();
        await superadmin.locator("#audit-report-clients").getByRole("button", { name: "Ver movimientos", exact: true }).click();
        await superadmin.getByRole("dialog").getByText("51", { exact: true }).waitFor();
        assert.equal(latest("/api/audit/reports/facts").query.clientIds, "1001");
        await superadmin.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();
        await superadmin.locator("#audit-report-clients tbody").getByRole("button", { name: /Importe de ventas/ }).click();
        await superadmin.getByRole("dialog").getByText("Conciliado", { exact: true }).waitFor();
        await superadmin.getByRole("dialog").getByText("51", { exact: true }).waitFor();
        assert.equal(latest("/api/audit/reports/facts").query.indicator, "totalSales");
        await superadmin.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();

        await superadmin.goto(origin + "/auditoria.html?view=adjustments");

        const searchClients = superadmin.locator("#audit-client-search");
        await fillRange(searchClients, lot.searchStartDate, lot.searchEndDate);
        await searchClients.getByRole("button").click();
        await superadmin.locator("#audit-client-rows").getByText(record.name).waitFor();
        await superadmin.locator("#audit-client-select-all").click();
        await superadmin.locator("#audit-client-selected").getByText("2 clientes seleccionados").waitFor();
        await fillRange(superadmin.locator("#audit-exclusion-preview"), lot.startDate, lot.endDate);
        await superadmin.locator("#audit-preview-button").click();
        await superadmin.locator("#audit-exclusion-rows tbody tr").last().waitFor();
        assert.equal(await superadmin.locator("#audit-exclusion-rows tbody tr").count(), 2);
        assert.deepEqual(latest("/api/audit/exclusions/preview").body, {
            clientIds: [1001, 1002],
            searchStartDate: lot.searchStartDate, searchEndDate: lot.searchEndDate,
            startDate: lot.startDate, endDate: lot.endDate,
        });
        await superadmin.getByRole("button", { name: "Ver detalles" }).first().click();
        const detail = superadmin.getByRole("dialog");
        await Promise.all([
            superadmin.waitForResponse((response) => response.url().endsWith("/exclusions/preview/details")),
            detail.getByRole("button", { name: "Siguiente" }).click(),
        ]);
        assert.equal(latest("/api/audit/exclusions/preview/details").body.offset, 25);
        await detail.getByRole("button", { name: "Cerrar" }).click();
        await superadmin.locator('#audit-exclusion-apply [name="reason"]').fill("Motivo de prueba registrado");
        await superadmin.locator("#audit-apply-button").click();
        const authorization = superadmin.getByRole("dialog");
        await authorization.locator("input").fill("password-de-prueba");
        await authorization.getByRole("button", { name: "Autorizar" }).click();
        await superadmin.locator("#audit-exclusion-status").getByText("Ajuste registrado. Lote lote-prueba.").waitFor();
        assert.equal(latest("/api/audit/exclusions").body.fingerprint, "huella-prueba");
        assert.match(latest("/api/audit/exclusions").body.idempotencyKey, /^[a-f0-9]{48}$/);
        for (const width of [390, 768, 1280]) {
            await superadmin.setViewportSize({ width, height: 844 });
            assert.ok(await superadmin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }

        const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
        admin.setDefaultTimeout(8000);
        admin.on("pageerror", (error) => errors.push(error.message));
        await admin.context().addCookies([{ name: "test-role", value: "superadmin", url: origin }]);
        await admin.goto(origin + "/auditoriaAdmin.html");
        await admin.locator("#audit-admin-status").getByText(/Generación generacion-prueba/).waitFor();
        assert.equal(await admin.locator('#application-menu a[href="./ventas.html"]').count(), 0);
        assert.equal(await admin.locator('#application-menu a[href="./auditoria.html?view=tickets"]').count(), 1);
        assert.equal(await admin.locator('#application-menu a[href="./auditoriaAdmin.html"]').count(), 1);
        await admin.goto(origin + "/auditoria.html");
        await admin.locator("#audit-status").getByText(/Generación generacion-prueba/).waitFor();
        await admin.goto(origin + "/auditoriaAdmin.html");
        authorized = false;
        await admin.locator("#audit-sync-run").click();
        const adminAuthorization = admin.locator("dialog.quick-authorization");
        await adminAuthorization.getByLabel("Tu contraseña").fill("password-de-prueba");
        await adminAuthorization.getByRole("button", { name: "Autorizar" }).click();
        await admin.locator("#audit-sync-status").getByText("Sincronización publicada.").waitFor();
        assert.equal(await admin.locator("#audit-permissions-load").count(), 0);
        assert.equal(await admin.getByRole("link", { name: "Registrar ajuste" }).getAttribute("href"), "./auditoria.html?view=adjustments");
        await admin.locator("#audit-lot-search").getByRole("button").click();
        await admin.getByRole("button", { name: "Ver lote" }).click();
        const lotDetail = admin.getByRole("dialog");
        await lotDetail.getByRole("checkbox").check();
        await lotDetail.getByRole("button", { name: "Previsualizar selección" }).click();
        await lotDetail.getByText("Dependencias incluidas").waitFor();
        await Promise.all([
            admin.waitForResponse((response) => response.url().endsWith("/recovery/preview")),
            lotDetail.getByRole("navigation", { name: "Páginas de la previsualización de recuperación" }).getByRole("button", { name: "Siguiente" }).click(),
        ]);
        assert.equal(latest("/api/audit/admin/exclusions/lote-prueba/recovery/preview").body.offset, 25);
        await lotDetail.locator('[name="reason"]').fill("Recuperación de prueba");
        await lotDetail.getByRole("button", { name: "Confirmar recuperación" }).click();
        await lotDetail.getByText("Recuperación registrada.").waitFor();
        assert.deepEqual(latest("/api/audit/admin/exclusions/lote-prueba/recovery").body.items, [{ recordType: "sales", recordId: "51" }]);
        await lotDetail.getByRole("button", { name: "Cerrar" }).click();
        const historyForm = admin.locator("#audit-excluded-search");
        await historyForm.getByLabel("Operación desde").fill(day);
        await historyForm.getByLabel("Ajuste desde").fill("2026-11-20");
        await historyForm.getByLabel("Estado del ajuste").selectOption("restored");
        await historyForm.getByRole("button").click();
        await admin.locator("#audit-excluded-totals").getByText("$3,712.50").waitFor();
        assert.deepEqual(latest("/api/audit/admin/excluded").query, {
            startDate: day, endDate: day, excludedStartDate: "2026-11-20", excludedEndDate: "2026-11-20",
            status: "restored", limit: "25", offset: "0",
        });
        await admin.locator("#audit-excluded-rows").getByText("Depósito $5,500.00").waitFor();
        await admin.locator("#audit-excluded-rows").getByRole("cell", { name: "Revertido", exact: true }).waitFor();
        await admin.locator("#audit-excluded-rows").getByRole("button", { name: "Ver ajuste" }).click();
        await admin.getByRole("dialog").getByText(/Motivo de exclusión de prueba/).waitFor();
        await admin.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();
        await admin.getByText("Subtotales por cliente", { exact: true }).click();
        await admin.locator("#audit-excluded-client-rows").getByText("$3,712.50").waitFor();
        await admin.getByText("Subtotales por día operativo", { exact: true }).click();
        await admin.locator("#audit-excluded-date-rows").getByText("$3,712.50").waitFor();
        assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

        const firstSuperadminReportCall = calls.length;
        await admin.goto(origin + "/reporteDiario.html");
        await searchDailyReport(admin);
        await admin.locator(".report__data-container").getByText("$5,087.50", { exact: true }).waitFor();
        assert.equal(await admin.locator(".report-base-label").count(), 0);
        assert.equal(await admin.locator('#application-menu a[href="./reporteDiario.html"][aria-current="page"]').count(), 1);
        assert.equal(await admin.locator('#application-menu a[href="./ventas.html"], #application-menu a[href="./registroEmpleados.html"]').count(), 0);

        await admin.goto(origin + "/reporteDiario.html?base=A");
        await admin.waitForURL(origin + "/reporteDiario.html");
        await searchDailyReport(admin);
        await admin.locator(".report__data-container").getByText("$5,087.50", { exact: true }).waitFor();
        assert.deepEqual(latest(bDaily).query, { startDate: day, endDate: day });
        assert.ok(calls.slice(firstSuperadminReportCall).every(({ route }) =>
            route.startsWith("/api/audit/production/") || route === "/api/auth/session"
        ));
        assert.deepEqual(errors, []);
        console.log("Interfaz verificada para auditor y superadmin, con reportes, PDF, tickets y ajustes sujetos a sus permisos.");
    } catch (error) {
        console.error("Rutas solicitadas:", calls.map(({ route, method }) => `${method} ${route}`));
        if (missingResources.length) console.error("Recursos del navegador:", missingResources);
        if (errors.length) console.error("Errores del navegador:", errors);
        if (superadmin && await superadmin.locator("#audit-ticket-status").count()) {
            console.error("Estado de consulta:", await superadmin.locator("#audit-ticket-status").textContent({ timeout: 1000 }));
            console.error("Tabla de tickets:", await superadmin.locator("#audit-ticket-rows").innerText({ timeout: 1000 }));
        }
        throw error;
    } finally {
        await browser.close();
    }
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
