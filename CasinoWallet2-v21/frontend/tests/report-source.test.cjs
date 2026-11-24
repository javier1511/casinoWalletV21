const test = require("node:test");
const assert = require("node:assert/strict");

const origin = "http://localhost:8081";
const loadReportSource = () => import("../ReportSource.js");

test("los reportes del auditor y superadmin consultan B por defecto", async () => {
    const { configureReportSource, reportRequestUrl, usingAuditReportSource } = await loadReportSource();
    const page = new URL("/reporteDiario.html", origin);
    const api = new URL("/api/dailyReport?startDate=2026-11-20", origin);
    configureReportSource("superadmin", page);
    assert.equal(usingAuditReportSource(), true);
    assert.equal(reportRequestUrl(api, "GET").pathname, "/api/audit/production/dailyReport");

    configureReportSource("auditor", page);
    assert.equal(usingAuditReportSource(), true);
    assert.equal(
        reportRequestUrl(api, "GET").pathname + api.search,
        "/api/audit/production/dailyReport?startDate=2026-11-20",
    );
    const pdf = new URL("/api/dailyReport/pdf?endDate=2026-11-20", origin);
    assert.equal(
        reportRequestUrl(pdf, "GET").href,
        origin + "/api/audit/production/dailyReport/pdf?endDate=2026-11-20",
    );

    page.searchParams.set("base", "A");
    configureReportSource("superadmin", page);
    assert.equal(usingAuditReportSource(), true);
    assert.equal(reportRequestUrl(api, "GET").pathname, "/api/audit/production/dailyReport");
    configureReportSource("admin", page);
    assert.equal(usingAuditReportSource(), false);
    configureReportSource("superadmin", new URL("/ventas.html?base=B", origin));
    assert.equal(usingAuditReportSource(), false);
});

test("el auditor abre los reportes por sus enlaces habituales y queda fuera de comprobantes", async () => {
    const { canViewAuditReportPage, configureReportSource, usingAuditReportSource } = await loadReportSource();
    const { homeForRole } = await import("../RoleHome.js");
    const address = new URL("/reporteDiario.html", origin);
    assert.equal(homeForRole("auditor"), "./reporteDiario.html");
    assert.equal(canViewAuditReportPage("auditor", "reporteDiario.html"), true);
    assert.equal(canViewAuditReportPage("auditor", "auditoria.html"), false);
    assert.equal(canViewAuditReportPage("auditor", "auditoriaAdmin.html"), false);
    assert.equal(canViewAuditReportPage("auditor", "comprobantes.html"), false);
    assert.equal(canViewAuditReportPage("superadmin", "comprobantes.html"), true);

    configureReportSource("auditor", address);
    assert.equal(usingAuditReportSource(), true);
    configureReportSource("auditor", new URL("/comprobantes.html?base=B", origin));
    assert.equal(usingAuditReportSource(), false);
});

test("B admite las consultas permitidas de la página y el cierre de sesión", async () => {
    const { configureReportSource, reportRequestUrl } = await loadReportSource();
    configureReportSource("superadmin", new URL("/comprobantes.html?base=B", origin));
    const resolve = (path, method = "GET") => reportRequestUrl(new URL(path, origin), method).pathname;
    assert.equal(resolve("/api/sales/42/receipt/pdf"), "/api/audit/production/sales/42/receipt/pdf");
    assert.equal(resolve("/api/auth/signout", "POST"), "/api/auth/signout");
    assert.throws(() => resolve("/api/sales/42/receipt", "PUT"), /Consulta no disponible/);
    assert.throws(() => resolve("/api/sales/42/receipt/reprint"), /Consulta no disponible/);
    assert.throws(() => resolve("/api/recovery/alerts"), /Consulta no disponible/);
    assert.throws(() => resolve("/api/dailyReport"), /Consulta no disponible/);

    configureReportSource("auditor", new URL("/createdRulesReport.html", origin));
    assert.equal(
        resolve("/api/rules/created-report/72/executions"),
        "/api/audit/production/rules/created-report/72/executions",
    );
    assert.throws(() => resolve("/api/rules/created-report/%37%32"), /Consulta no disponible/);
});
