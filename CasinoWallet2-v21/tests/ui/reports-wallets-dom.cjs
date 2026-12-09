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
    available: 1,
    operationalOccupied: 1,
    offline: 1,
    outOfService: 1,
    attention: 1,
    occupancyPercent: 20,
    pendingLoadCount: 1,
    pendingLoadAmount: 1.25,
    creditVerified: 1,
    credit: 3872.5,
    clients: 6,
    historical_machines: 1,
    sessions: 7,
    completed: 5,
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
    games_measured_sessions: 3,
    duration_measured_sessions: 3,
    legacy_sessions: 1,
    zones: ["Zona antigua"],
    average_wagered: 4.1,
    average_session_seconds: 40,
    first_visit: "2026-11-06T19:00:00Z",
    balance_loaded: 1,
    promotion_loaded: 2,
    courtesy_loaded: 3,
    promotion_withdrawable_loaded: 4,
    ageSeconds: 12,
    sas_online: true,
    status: "connected",
    connection_status: "online",
    active_sessions: 1,
    reviews: 0,
    telemetry: {
        accounting: { value: 0.01 },
        credit: { totalCents: 387250, updatedAt: "2026-11-06T20:00:00Z" },
    },
};
const activeMachine = {
    machineId: 1, machineName: "Máquina A", machineCode: "M-001", zone: "Zona A",
    operationalState: "occupied", connected: true, lastSeenAt: "2026-11-06T20:00:00Z", activeSessions: 1,
    activeSession: { id: 11, clientId: 5, clientName: "Cliente <prueba>", startedAt: "2026-11-06T19:58:00Z",
        durationSeconds: 120, loaded: 100.25, pendingLoadAmount: 0, wagered: 20.5, won: 0,
        games: 9, metricsStatus: "provisional", meterObservedAt: "2026-11-06T20:00:00Z" },
    creditObservedAmount: 80.75, creditObservedAt: "2026-11-06T20:00:00Z", pendingLoadCount: 0,
    pendingLoadAmount: 0, reviews: 0,
};
const machineRows = [activeMachine, {
    ...activeMachine, machineId: 2, machineName: "Máquina desconectada", machineCode: "M-002",
    operationalState: "offline", connected: false, creditObservedAmount: null, creditObservedAt: null,
    activeSession: { ...activeMachine.activeSession, id: 12, clientId: 6, clientName: "Sesión de cliente B",
        wagered: null, won: null, games: null, metricsStatus: "offline", meterObservedAt: null },
}, {
    ...activeMachine, machineId: 3, machineName: "Máquina disponible", machineCode: "M-003",
    operationalState: "available", activeSessions: 0, activeSession: null,
    creditObservedAmount: 0,
}];
async function loadPage(name, { inventoryMachines = machineRows, auditCutoff } = {}) {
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
        if (url.includes("/analytics/room-alerts")) {
            data = { alerts: [], history: [], canAttend: true, generatedAt: "2026-11-06T20:00:00Z" };
        } else if (url.includes("/analytics/zones")) {
            const inventoryOnly = new URL(url).searchParams.get("inventoryOnly") === "1";
            data = {
                rows: [row], historyRows: inventoryOnly ? [] : [row], inventoryRows: [row], machineRows: inventoryMachines, availableZones: ["Zona A", "Zona antigua"],
                summary: { current: row, history: inventoryOnly ? null : { ...row, clients: 8 }, previous: null, previousRange: null },
                note: "Prueba", generatedAt: "2026-11-06T20:00:00Z",
            };
        } else if (url.includes("/analytics/client-machines")) {
            data = {
                rows: [row], ranking: [row, { ...row, client_name: "Otro cliente", games: 10 }],
                summary: { ...row, games: 99, clients: 8, loaded: 530, won: 50.25, returned: 400,
                    pending: 16.5, sessions: 16, completed: 8, active: 3, review: 2, days: 4,
                    wagered: 130, play_time_seconds: 480, duration_measured_sessions: 4 },
                page: 1, pageSize: 25, total: 26, note: "Prueba", generatedAt: "2026-11-06T20:00:00Z",
            };
        } else if (url.includes("/analytics/health")) {
            data = { rows: [{ ...row, connected: true, occupied: true, operationalState: "occupied", requiresAttention: false }], generatedAt: "2026-11-06T20:00:00Z" };
        } else if (url.includes("/analytics/"))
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
        return { ok: true, json: async () => ({ ok: true, data }), headers: new window.Headers(auditCutoff ? { "X-Audit-Cutoff": auditCutoff } : {}) };
    };
    const stubs = {
        "PageSession.js": auditCutoff
            ? 'import { configureReportSource } from "./ReportSource.js"; configureReportSource("auditor", location.href);'
            : "export {};",
        "menuItems.js": "export default function() {}",
        "ApiFetch.js":
            "export const apiFetch = (...args) => globalThis.testFetch(...args); export async function loadSession() { return {}; }",
        "config.js": 'export const API_URL="http://localhost/api";',
        "ReportChart.js": "export default class { constructor(container) { this.container=container; } render(options) { this.container.dataset.chartLabels=JSON.stringify(options.labels); } }",
        "RoomRiskMap.js": "export default class { render() {} focusMachine() {} destroy() {} }",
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
        ["reporteZonas", 16],
        ["reporteClienteMaquinas", 28],
        ["saludSala", 10],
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
        if (name !== "saludSala") {
            const cells = checkColumns(d, count);
            const headerStyle = dom.window.getComputedStyle(d.querySelector("#rows > .explicit-report__headers"));
            const rowStyle = dom.window.getComputedStyle(d.querySelector("#rows > .explicit-report__row"));
            assert.equal(headerStyle.display, "grid");
            assert.equal(rowStyle.display, "grid");
            assert.equal(headerStyle.gridAutoFlow, "column");
            assert.equal(rowStyle.gridAutoColumns, headerStyle.gridAutoColumns);
            assert.equal(rowStyle.textAlign, "center");
            assert.equal(cells[8].textContent, "$100.25");
            assert.equal(cells[9].textContent, "$20.50");
            assert.equal(cells[10].textContent, "$3.75");
            assert.equal(cells[11].textContent, "$16.75");
            cells[name === "reporteZonas" ? 15 : 26]
                .querySelector("button")
                .click();
            assert.ok(d.querySelector("dialog[open]"));
            const card = title => [...d.querySelectorAll("#summary .ops-kpi")].find(element => element.querySelector("p").textContent === title).querySelector("strong").textContent;
            assert.equal(card("Clientes únicos"), "8");
            if (name === "reporteZonas") {
                assert.equal(d.querySelectorAll("#inventory-rows > .explicit-report__headers > *").length, 15);
                assert.equal(d.querySelectorAll("#inventory-rows > .explicit-report__row > *")[8].textContent, "20 %");
                assert.deepEqual([...d.querySelectorAll("#zone-options option")].map(option => option.value), ["Zona A", "Zona antigua"]);
                const currentMachines = () => [...d.querySelectorAll("#machine-rows tbody tr[data-machine-id]")];
                const machineCell = (id, field) => d.querySelector(`#machine-rows tbody tr[data-machine-id='${id}'] td[data-field='${field}']`);
                assert.equal(currentMachines().length, 3);
                assert.match(machineCell(1, "clientName").textContent, /Cliente <prueba>/);
                assert.equal(machineCell(1, "clientName").querySelector("prueba"), null, "El nombre del cliente no contiene HTML interpretado");
                assert.match(machineCell(1, "loaded").textContent, /\$100\.25/);
                assert.match(machineCell(1, "wagered").textContent, /\$20\.50/);
                assert.match(machineCell(1, "won").textContent, /\$0\.00/);
                assert.match(machineCell(1, "games").textContent, /9/);
                assert.match(machineCell(2, "clientName").textContent, /Sesión de cliente B/);
                assert.match(machineCell(2, "operationalState").textContent, /Sin conexión/i);
                assert.match(machineCell(2, "wagered").textContent, /Sin verificar/i);
                assert.match(machineCell(2, "won").textContent, /Sin verificar/i);
                assert.match(machineCell(2, "games").textContent, /Sin verificar/i);
                assert.match(machineCell(3, "wagered").textContent, /No aplica/i);
                assert.match(machineCell(3, "creditObservedAmount").textContent, /\$0\.00/);
                const filter = d.querySelector("#machine-filter");
                filter.value = "active";
                filter.dispatchEvent(new dom.window.Event("change"));
                assert.deepEqual(currentMachines().map(tr => tr.dataset.machineId), ["1", "2"]);
                filter.value = "all";
                filter.dispatchEvent(new dom.window.Event("change"));
                const search = d.querySelector("#machine-search");
                search.value = "M-003";
                search.dispatchEvent(new dom.window.Event("input"));
                assert.deepEqual(currentMachines().map(tr => tr.dataset.machineId), ["3"]);
                search.value = "sesión de cliente b";
                search.dispatchEvent(new dom.window.Event("input"));
                assert.deepEqual(currentMachines().map(tr => tr.dataset.machineId), ["2"]);
            } else {
                assert.equal(card("Giros registrados"), "99");
                // Los nuevos indicadores usan el resumen del filtro, no la página ni el ranking.
                for (const [title, expected] of [
                    ["Días operativos del filtro", "4"], ["Sesiones activas del filtro", "3"],
                    ["Sesiones completadas", "8"], ["Sesiones en revisión", "2"],
                    ["Cargado en máquinas", "$530.00"], ["Premios confirmados", "$50.25"],
                    ["Devuelto desde máquinas", "$400.00"], ["Carga pendiente", "$16.50"],
                    ["Duración promedio verificable", "0 h 02 min"], ["Apostado promedio por cierre", "$16.25"],
                ]) assert.equal(card(title), expected, title);
                assert.equal(JSON.parse(d.querySelector("#analytics").dataset.chartLabels).length, 2);
                assert.ok(form.elements.zone);
                assert.ok(form.elements.status);
            }
        } else {
            assert.ok(d.querySelector("#room-map"));
            const inventory = d.querySelector("#rows").closest("details");
            assert.equal(inventory.open, false);
            inventory.open = true;
            const cells = d.querySelectorAll("#rows tbody tr td");
            assert.equal(d.querySelectorAll("#rows thead th").length, count);
            assert.equal(cells.length, count);
            assert.equal(cells[7].textContent, "$0.01");
            assert.equal(cells[8].textContent, "$3,872.50");
        }
        dom.window.close();
    }
    // La sala grande mantiene una página manejable sin perder equipos del filtro.
    const largeInventory = Array.from({ length: 360 }, (_, i) => ({
        ...machineRows[2], machineId: i + 1, machineName: `Máquina ${i + 1}`, machineCode: `Sala-${i + 1}`,
    }));
    const large = await loadPage("reporteZonas", { inventoryMachines: largeInventory });
    const largeDocument = large.window.document;
    const visibleMachines = () => [...largeDocument.querySelectorAll("#machine-rows tbody tr[data-machine-id]")];
    assert.ok(visibleMachines().length > 0 && visibleMachines().length < 360);
    assert.match(largeDocument.querySelector("#machine-view-count").textContent, /360/);
    const initialPage = visibleMachines().map(tr => tr.dataset.machineId);
    largeDocument.querySelector("#machine-next").click();
    assert.ok(visibleMachines().every(tr => !initialPage.includes(tr.dataset.machineId)));
    const largeSearch = largeDocument.querySelector("#machine-search");
    largeSearch.value = "Sala-360";
    largeSearch.dispatchEvent(new large.window.Event("input"));
    assert.deepEqual(visibleMachines().map(tr => tr.dataset.machineId), ["360"]);
    assert.equal(largeDocument.querySelector("#machine-previous").disabled, true);
    large.window.close();
    const auditedPage = await loadPage("reporteZonas", { auditCutoff: "2026-11-05T18:10:00Z" });
    const auditNote = auditedPage.window.document.querySelector("#inventory-status").textContent;
    assert.match(auditNote, /Base B/);
    assert.match(auditNote, /5\/11\/2026/);
    assert.match(auditNote, /no es una lectura directa en vivo/i);
    auditedPage.window.close();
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
