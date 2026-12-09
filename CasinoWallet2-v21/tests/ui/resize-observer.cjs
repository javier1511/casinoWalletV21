/* Regresión en Chromium: cambiar ancho de un mapa pausado no debe alterar
 * el layout dentro de la entrega de ResizeObserver. Sin API ni bases reales. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const origin = "http://resize-observer.test";
const fixture = `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><link rel="stylesheet" href="/styles.css">
</head><body><main id="host" style="width:800px"></main>
<script type="module">
  import RoomRiskMap from "/RoomRiskMap.js";
  const host = document.getElementById("host");
  const map = new RoomRiskMap(host);
  window.fixture = { host, map, draws: 0 };
  const draw = map.draw.bind(map);
  map.draw = () => { ++window.fixture.draws; return draw(); };
  map.pause();
  map.render({ machines: [{ id: 1, zone: "Zona 1", name: "A", state: "available" }] });
</script></body></html>`;

(async () => {
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 768 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(error.message));
        await page.addInitScript(() => {
            window.layoutErrors = [];
            window.addEventListener("error", event => window.layoutErrors.push(event.message));
        });
        await page.route("**/*", async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: fixture });
            const name = url.pathname.slice(1);
            if (!["styles.css", "RoomRiskMap.js", "FrameResize.js"].includes(name)) return route.abort();
            return route.fulfill({
                contentType: name.endsWith(".css") ? "text/css" : "application/javascript",
                body: fs.readFileSync(path.join(root, "frontend", name), "utf8"),
            });
        });
        await page.goto(`${origin}/`);
        await page.waitForFunction(() => (window.fixture?.draws || 0) > 0);

        const settle = () => page.evaluate(() => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        ));
        const read = () => page.evaluate(() => {
            const { map, draws } = window.fixture;
            return {
                draws, width: map.stage.clientWidth, metricWidth: map.metrics.width,
                canvasWidth: map.canvas.width, canvasHeight: map.canvas.height,
                canvasStyleHeight: Number.parseFloat(map.canvas.style.height),
                paused: !map.playing,
            };
        });

        await settle();
        let previous = await read();
        assert.equal(previous.width, 800);
        assert.equal(previous.metricWidth, 800);
        assert.equal(previous.canvasWidth, 800);
        assert.equal(previous.canvasHeight, previous.canvasStyleHeight);
        assert.equal(previous.paused, true);

        for (const width of [500, 700]) {
            await page.evaluate(value => { window.fixture.host.style.width = `${value}px`; }, width);
            await page.waitForFunction(value => window.fixture.map.metrics.width === value, width);
            await settle();
            const current = await read();
            assert.equal(current.width, width);
            assert.equal(current.metricWidth, width);
            assert.equal(current.canvasWidth, width);
            assert.equal(current.canvasHeight, current.canvasStyleHeight);
            assert.notEqual(current.canvasHeight, previous.canvasHeight);
            assert.ok(current.draws > previous.draws, "El mapa pausado debe redibujarse al cambiar el ancho");
            assert.equal(current.paused, true, "Redimensionar no debe reactivar la rotación");
            previous = current;
        }

        // Notificaciones repetidas con el mismo ancho/DPR no deben redibujar.
        await page.evaluate(() => {
            for (let i = 0; i < 8; i++) window.dispatchEvent(new Event("resize"));
        });
        await settle();
        assert.equal((await read()).draws, previous.draws, "El mismo ancho no debe causar redibujos repetidos");

        // Una tarea de resize pendiente al retirar el componente no se ejecuta.
        const drawsAtDestroy = await page.evaluate(() => {
            const { host, map } = window.fixture;
            host.style.width = "600px";
            window.dispatchEvent(new Event("resize"));
            map.destroy();
            return window.fixture.draws;
        });
        await page.evaluate(() => {
            window.fixture.host.style.width = "450px";
            window.dispatchEvent(new Event("resize"));
        });
        await settle();
        assert.equal(await page.evaluate(() => window.fixture.draws), drawsAtDestroy, "destroy cancela redibujos pendientes y libera observadores");
        assert.equal(await page.locator(".room-risk-map").count(), 0);

        const layoutErrors = await page.evaluate(() => window.layoutErrors);
        assert.deepEqual(layoutErrors, [], "No deben emitirse avisos ResizeObserver ni errores de la página");
        assert.deepEqual(pageErrors, []);
        console.log("ResizeObserver: mapa pausado 800→500→700, dimensiones y redibujos correctos, destroy sin tareas pendientes ni errores.");
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
