const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("el aviso operativo conserva Wagering y no enlaza pantallas retiradas", async () => {
    const dom = new JSDOM('<main class="page-content"></main>', {
        url: "http://localhost/cuenta.html",
    });
    const previous = { document: global.document, window: global.window, fetch: global.fetch };
    try {
        global.document = dom.window.document;
        global.window = dom.window;
        let state = { ready: false, businessDate: "2026-12-03", fiscalConfigured: true, wageringConfigured: false };
        global.fetch = async (url) => {
            assert.equal(url, "/api/fiscal/operation-readiness");
            return { ok: true, json: async () => ({ ok: true, data: state }) };
        };
        const { mountOperationReadiness } = await import(pathToFileURL(path.resolve(__dirname, "../../frontend/OperationReadiness.js")).href);
        const flush = () => new Promise(resolve => setImmediate(resolve));
        mountOperationReadiness("superadmin", "cuenta.html");
        await flush();
        const banner = document.querySelector(".operation-readiness");
        assert.equal(banner.dataset.state, "pending");
        assert.match(banner.textContent, /Configura Wagering de Balance/);
        assert.equal(banner.querySelector("a").getAttribute("href"), "./configuracionBalance.html");
        assert.doesNotMatch(banner.textContent, /Configuración fiscal|Editor de tickets/);

        state = { ...state, ready: true, wageringConfigured: true, fiscalConfigured: false, fiscalReason: "expired" };
        document.dispatchEvent(new dom.window.Event("operation-configuration-changed"));
        await flush();
        assert.equal(banner.dataset.state, "ready");
        assert.equal(banner.hidden, true);
        assert.doesNotMatch(banner.textContent, /Validación contable pendiente|responsable fiscal/i);
    } finally {
        dom.window.close();
        Object.assign(global, previous);
    }
});
