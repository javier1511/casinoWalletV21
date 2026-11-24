/* Interacción de los reportes con DOM simulado. No sustituye la revisión visual.
   Las clases de inputs, tablas, popups y validación son las del proyecto.
   API, menú y gráfica se aíslan; las API se prueban por HTTP en backend/tests. */
const { JSDOM } = require("jsdom");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../../frontend");
const flush = () => new Promise((resolve) => setImmediate(resolve));
const calls = [];
const catalog = {
    events: [{ key: "deposit_created", label: "Depósito realizado" }],
    parameters: [{ key: "deposit_amount", label: "Importe del depósito" }],
    actions: [{ key: "set_category", label: "Asignar categoría" }],
};
const rule = { id: 17, name: '<img src=x onerror="alert(1)">', event: "deposit_created", analysis_scope: "business_day", recurrence: "once_per_period", priority: 1, status: "active", created_business_date: "2026-11-06", creator_name: "admin", created_at: "2026-11-06T18:00:00Z", conditions: [{ parameter: "deposit_amount", operator: ">=", value: "10" }], actions: [{ action_type: "set_category", action_value: "2" }], campaigns: [] };
const amounts = { reserved_cents: 0, assigned_cents: 1005, activated_cents: 1005, wagered_cents: 115, replayed_cents: 30, won_cents: 75, released_cents: 25, capital_expired_cents: 0, winnings_expired_cents: 0, cancelled_cents: 0 };
let promotionFailure = false;
async function respond(url) {
    const parsed = new URL(url, "http://localhost"); calls.push(parsed);
    let data;
    if (parsed.pathname.endsWith("/rules/catalog")) data = catalog;
    else if (parsed.pathname.endsWith("/executions")) data = { rows: [{ id: 1, client_id: 4, business_date: "2026-11-07", event_key: "deposit_created:12", result: { matched: true, actions: [{ action_type: "set_category", executed: true }] } }], page: 1, pageSize: 25, total: 1 };
    else if (parsed.pathname.endsWith("/created-report/17")) data = rule;
    else if (parsed.pathname.endsWith("/created-report")) data = { rows: [rule], total: 30, page: Number(parsed.searchParams.get("page")), pageSize: 25 };
    else if (parsed.pathname.endsWith("/reportByDate")) {
        if (promotionFailure) return { ok: false, json: async () => ({ message: "Fallo de consulta simulado" }) };
        data = { rows: [{ business_date: "2026-11-06", promotion_id: 3, promotion_name: rule.name, ...amounts }], totals: amounts, note: "Etapas separadas", generatedAt: "2026-11-06T20:00:00Z", currentBalances: [{ promotion_id: 3, promotion_name: rule.name, pending_cents: 0, available_cents: 0, active_cents: 890, locked_cents: 75, withdrawable_cents: 25 }] };
    } else throw new Error("URL inesperada: " + url);
    return { ok: true, json: async () => structuredClone(data) };
}
async function loadPage(name) {
    const dom = new JSDOM(fs.readFileSync(path.join(root, name + ".html"), "utf8"), { url: "http://localhost/" + name + ".html", runScripts: "outside-only" });
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    dom.window.testFetch = respond;
    dom.window.localStorage.setItem("username", "admin");
    const context = dom.getInternalVMContext();
    const modules = new Map();
    const stubs = {
        "PageSession.js": "export {};",
        "menuItems.js": "export default function renderMenu() {}",
        "ApiFetch.js": "export const apiFetch = (...args) => globalThis.testFetch(...args);",
        "config.js": 'export const API_URL = "http://localhost/api";',
        "ReportChart.js": "export default class ReportChart { render(data) { globalThis.lastChart = data; } }",
    };
    const getModule = (filename) => {
        if (modules.has(filename)) return modules.get(filename);
        const source = stubs[path.basename(filename)] ?? fs.readFileSync(filename, "utf8");
        const module = new vm.SourceTextModule(source, { context, identifier: filename });
        modules.set(filename, module); return module;
    };
    const entry = dom.window.document.querySelector(`script[src="./${name}.js"]`);
    assert.ok(entry, "El HTML debe cargar el script de la página");
    const module = getModule(path.resolve(root, entry.getAttribute("src")));
    await module.link((specifier, reference) => getModule(path.resolve(path.dirname(reference.identifier), specifier)));
    await module.evaluate(); await flush();
    return dom;
}
(async () => {
    const rulesDom = await loadPage("createdRulesReport");
    const document = rulesDom.window.document;
    assert.equal(document.querySelector("#ruleCreatedStart").value, "");
    assert.equal(document.querySelector("#ruleCreatedEnd").value, "");
    assert.equal(document.querySelector("#ruleReportEvent").options.length, 2);
    document.querySelector("#ruleCreatedStart").value = "2026-11-06";
    document.querySelector("#ruleCreatedEnd").value = "2026-11-06";
    document.querySelector("#createdRulesFilters").dispatchEvent(new rulesDom.window.Event("submit", { cancelable: true }));
    await flush();
    assert.equal(document.querySelector("#rulesReportHeaders").children.length, 10);
    assert.equal(document.querySelector("#rulesReportData").firstChild.children.length, 10);
    assert.equal(document.querySelector("#rulesReportData img"), null);
    document.querySelector("#rulesReportData button").click(); await flush();
    assert.equal(document.querySelector("dialog.report-details-modal").open, true);
    assert.equal(document.querySelector("#ruleExecutionStart").value, "");
    assert.equal(document.querySelector("#ruleExecutionEnd").value, "");
    assert.match(document.querySelector(".report-details-modal__content").textContent, /Importe del depósito/);
    document.querySelector("#ruleExecutionStart").value = "2026-11-07";
    document.querySelector("#ruleExecutionEnd").value = "2026-11-07";
    document.querySelector(".rule-report__execution-dates > button").click(); await flush();
    assert.match(document.querySelector(".rule-report__executions").textContent, /Ejecutada/);
    assert.equal(calls.find((url) => url.pathname.endsWith("/executions")).searchParams.get("startDate"), "2026-11-07");
    document.querySelector("#ruleCreatedStart").value = "2026-10-01";
    document.querySelector("#rulesReportNext").click(); await flush();
    const secondPage = calls.filter((url) => url.pathname.endsWith("/created-report")).at(-1);
    assert.equal(secondPage.searchParams.get("page"), "2");
    assert.equal(secondPage.searchParams.get("startDate"), "2026-11-06");
    rulesDom.window.close();
    const promotionsDom = await loadPage("promotionReportByDate");
    const page = promotionsDom.window.document;
    assert.equal(page.querySelector("#startDate").value, "");
    assert.equal(page.querySelector("#endDate").value, "");
    page.querySelector(".report__search-button").click(); await flush();
    assert.equal(page.querySelector(".promotionReportByDate__fetch").children.length, 0);
    page.querySelector("#startDate").value = "2026-11-06";
    page.querySelector("#endDate").value = "2026-11-06";
    page.querySelector(".report__search-button").click(); await flush();
    const headers = page.querySelector(".promotionReportByDate__headers-container");
    const rows = page.querySelector(".promotionReportByDate__fetch");
    assert.equal(headers.children.length, 14);
    assert.equal(rows.children.length, 2);
    for (const row of rows.children) assert.equal(row.children.length, headers.children.length);
    assert.equal(rows.querySelector("img"), null);
    assert.equal(rows.firstChild.children[6].dataset.exportValue, "1.15");
    rows.querySelector("button").click();
    assert.equal(page.querySelector("dialog.report-details-modal").open, true);
    assert.match(page.querySelector(".report-details-modal__content").textContent, /8\.90/);
    promotionFailure = true;
    page.querySelector(".report__search-button").click(); await flush();
    assert.equal(rows.children.length, 0);
    assert.equal(page.querySelector("#exportExcel").disabled, true);
    assert.match(page.querySelector("#promotionReportStatus").textContent, /Fallo de consulta/);
    promotionsDom.window.close();
    console.log("DOM_REPORTS_OK: fechas vacías, catálogos, filtros, paginación, popups, columnas, centavos, texto seguro y error sin datos antiguos.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
