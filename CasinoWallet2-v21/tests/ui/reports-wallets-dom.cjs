/* Regresión desde los HTML reales. API simulada; renderizado, formato,
   formularios y popups reales. JSDOM no verifica la geometría visual. */
const { JSDOM } = require("jsdom");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../../frontend");
const flush = () => new Promise((resolve) => setImmediate(resolve));
const promotion = {
    id: 7,
    client_id: 1,
    promotion_name: "Bono <prueba>",
    status: "active",
    granted_amount: 1000,
    wagered_amount: 524.5,
    remaining_amount: 475.5,
    locked_winnings_amount: 0,
    gross_winnings_amount: 3297,
    released_winnings_amount: 0,
    valid_until_date: "2026-12-31",
};
const detail = {
    promotion,
    balance: {
        lockedCents: 0,
        availableCents: 0,
        reservedCents: 0,
        inMachineCents: 329700,
        eligible: true,
    },
    progress: [
        {
            session_id: 3,
            principal_attributed_cents: 45000,
            locked_attributed_cents: 250,
            attributed_cents: 45250,
            applied_cents: 45250,
            confirmed_at: "2026-11-06T20:24:39Z",
        },
    ],
    sessions: [
        {
            session_id: 4,
            status: "open",
            loaded_cents: 329700,
            released_cents: 0,
        },
    ],
};
const row = {
    id: 1,
    name: "Máquina A",
    zone: "Zona A",
    client_name: "Cliente A",
    machine_name: "Máquina A",
    client_id: 1,
    machine_id: 1,
    machines: 2,
    connected: 3,
    occupied: 4,
    stale: 5,
    clients: 6,
    sessions: 7,
    unsettled: 8,
    loaded: 100.25,
    wagered: 20.5,
    won: 3.75,
    net: 16.75,
    returned: 83.5,
    pending: 1.25,
    games: 9,
    review: 0,
    visits: 2,
    last_visit: "2026-11-06T20:00:00Z",
    play_time_seconds: 120,
    balance_loaded: 1,
    promotion_loaded: 2,
    courtesy_loaded: 3,
    promotion_withdrawable_loaded: 4,
    ageSeconds: 12,
    sas_online: true,
    active_sessions: 1,
    reviews: 0,
    telemetry: {
        accounting: { value: 0.01 },
        credit: { totalCents: 387250, updatedAt: "2026-11-06T20:00:00Z" },
    },
};
async function loadPage(name) {
    const dom = new JSDOM(
        fs.readFileSync(path.join(root, name + ".html"), "utf8"),
        {
            url: "http://localhost/" + name + ".html",
            runScripts: "outside-only",
        },
    );
    const window = dom.window;
    const style = window.document.createElement("style");
    style.textContent = fs.readFileSync(path.join(root, "styles.css"), "utf8");
    window.document.head.appendChild(style);
    window.localStorage.setItem("role", "admin");
    window.localStorage.setItem("username", "Prueba");
    window.HTMLDialogElement.prototype.showModal = function () {
        this.open = true;
    };
    window.HTMLDialogElement.prototype.close = function () {
        this.open = false;
    };
    window.testFetch = async (url) => {
        let data = {};
        if (url.includes("/analytics/"))
            data = {
                rows: [row],
                page: 1,
                pageSize: 25,
                total: 1,
                note: "Prueba",
                generatedAt: "2026-11-06T20:00:00Z",
            };
        else if (url.endsWith("/replay")) data = detail;
        else if (url.includes("/promotions/clients/"))
            data = {
                activePromotion: promotion,
                availablePromotions: [],
                history: [promotion],
            };
        else if (url.includes("/rfid/"))
            data = { client: { id: 1, nombre: "Cliente", card_uid: "TEST" } };
        return { ok: true, json: async () => ({ ok: true, data }) };
    };
    const stubs = {
        "PageSession.js": "export {};",
        "menuItems.js": "export default function() {}",
        "ApiFetch.js":
            "export const apiFetch = (...args) => globalThis.testFetch(...args); export async function loadSession() { return {}; }",
        "config.js": 'export const API_URL="http://localhost/api";',
        "ReportChart.js": "export default class { render() {} }",
        "AutoRefresh.js": "export default class { start() {} }",
        "Auth.js": "export default class {protectPage() {}}",
        "SaleLayout.js":
            "export function initializeSaleLayout() {} export function updateCustomerSummary() {}",
        "Ticket.js": "export default class {render() {} }",
    };
    const modules = new Map();
    const context = dom.getInternalVMContext();
    function moduleAt(file) {
        if (modules.has(file)) return modules.get(file);
        const m = new vm.SourceTextModule(
            stubs[path.basename(file)] ?? fs.readFileSync(file, "utf8"),
            { context, identifier: file },
        );
        modules.set(file, m);
        return m;
    }
    const entry = window.document.querySelector(`script[src="./${name}.js"]`);
    assert.ok(entry);
    const m = moduleAt(path.resolve(root, entry.getAttribute("src")));
    await m.link((specifier, reference) =>
        moduleAt(path.resolve(path.dirname(reference.identifier), specifier)),
    );
    await m.evaluate();
    await flush();
    return dom;
}
function checkColumns(document, count) {
    const headers = [
        ...document.querySelectorAll("#rows > .explicit-report__headers > *"),
    ];
    const cells = [
        ...document.querySelectorAll("#rows > .explicit-report__row > *"),
    ];
    assert.equal(headers.length, count);
    assert.equal(cells.length, count);
    headers.forEach((h, i) => {
        const field = h.dataset.field;
        if (
            [
                "zone",
                "client_name",
                "machine_name",
                "machines",
                "connected",
                "occupied",
                "stale",
                "clients",
                "sessions",
                "unsettled",
                "active_sessions",
                "reviews",
            ].includes(field)
        )
            assert.equal(cells[i].textContent, String(row[field]), field);
    });
    return cells;
}
(async () => {
    for (const [name, count] of [
        ["reporteZonas", 15],
        ["reporteClienteMaquinas", 20],
        ["saludSala", 9],
    ]) {
        const dom = await loadPage(name);
        const d = dom.window.document;
        const form = d.querySelector("#filters");
        if (form) {
            assert.equal(form.elements.startDate.value, "");
            form.elements.startDate.value = "2026-11-06";
            form.elements.endDate.value = "2026-11-06";
            form.dispatchEvent(
                new dom.window.Event("submit", { cancelable: true }),
            );
            await flush();
        }
        const cells = checkColumns(d, count);
        const headerStyle = dom.window.getComputedStyle(d.querySelector("#rows > .explicit-report__headers"));
        const rowStyle = dom.window.getComputedStyle(d.querySelector("#rows > .explicit-report__row"));
        assert.equal(headerStyle.display, "grid");
        assert.equal(rowStyle.display, "grid");
        assert.equal(headerStyle.gridAutoFlow, "column");
        assert.equal(rowStyle.gridAutoColumns, headerStyle.gridAutoColumns);
        assert.equal(rowStyle.textAlign, "center");
        if (name !== "saludSala") {
            assert.equal(cells[8].textContent, "$100.25");
            assert.equal(cells[9].textContent, "$20.50");
            assert.equal(cells[10].textContent, "$3.75");
            assert.equal(cells[11].textContent, "$16.75");
            cells[name === "reporteZonas" ? 14 : 18]
                .querySelector("button")
                .click();
            assert.ok(d.querySelector("dialog[open]"));
        } else {
            assert.equal(cells[6].textContent, "$0.01");
            assert.equal(cells[7].textContent, "$3,872.50");
        }
        dom.window.close();
    }
    for (const name of ["promotionHistoryClients", "ventas"]) {
        const dom = await loadPage(name);
        const d = dom.window.document;
        d.querySelector("#clientVentasInput").value = "TEST";
        d.querySelector(".ventas__client-button").click();
        await flush();
        await flush();
        if (name === "promotionHistoryClients") {
            assert.equal(
                d.querySelector(".ventas__promotions-headers-container")
                    .children.length,
                d.querySelector(".promotion__history-row").children.length,
            );
        } else {
            const history = [...d.querySelectorAll("button")].find(
                (b) => b.textContent === "Historial de promociones (1)",
            );
            assert.ok(history);
            history.click();
            assert.ok(d.querySelector("dialog[open] .promotion-wager-summary"));
        }
        d.querySelector(".promotion-details-button").click();
        await flush();
        const panel = d.querySelector(".promotion-replay-panel");
        assert.ok(panel);
        assert.match(panel.textContent, /52.45%/);
        assert.match(panel.textContent, /\$3,297.00/);
        assert.match(panel.textContent, /\$452.50/);
        assert.match(panel.textContent, /Pendiente de liquidar/);
        assert.equal(
            panel.querySelectorAll("table")[0].querySelector("thead tr")
                .children.length,
            6,
        );
        assert.equal(
            panel.querySelectorAll("table")[0].querySelector("tbody tr")
                .children.length,
            6,
        );
        assert.equal(d.querySelector("prueba"), null);
        dom.window.close();
    }
    console.log(
        "OK: columnas y datos de 3 reportes, fechas vacías, popups, historial en caja, ganancias bloqueadas y wagering.",
    );
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
