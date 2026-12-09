const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "../..");
const adminPass = "SoloPruebas2026-no-real!";

async function main() {
    let mockOrigin = "";
    let sessionState = "PENDIENTE_FRENTE";
    let lastParentOrigin = null;
    const sessionId = "ifs_e2e_8f4c1a2e9b7d4e3a";

    const mockIdentiflow = http.createServer((req, res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        if (url.pathname === "/api/sesiones" && req.method === "POST") {
            const chunks = [];
            req.on("data", (c) => chunks.push(c));
            req.on("end", () => {
                const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
                lastParentOrigin = body.parentOrigin || null;
                sessionState = "PENDIENTE_FRENTE";
                res.setHeader("Content-Type", "application/json");
                res.statusCode = 201;
                res.end(
                    JSON.stringify({
                        ok: true,
                        sessionId,
                        sessionUrl: `${mockOrigin}/sesion.html#s=${sessionId}&t=ift_e2e_secret`,
                        expiresAt: new Date(Date.now() + 20 * 60000).toISOString(),
                        ttlMinutes: 20,
                        session: {
                            sessionId,
                            estado: sessionState,
                            externalRef: body.externalRef,
                        },
                    }),
                );
            });
            return;
        }

        if (url.pathname === `/api/sesiones/${sessionId}/resultado` && req.method === "GET") {
            res.setHeader("Content-Type", "application/json");
            res.statusCode = 200;
            if (sessionState !== "COMPLETADO") {
                res.end(JSON.stringify({ ok: true, sessionId, estado: sessionState }));
                return;
            }
            res.end(
                JSON.stringify({
                    ok: true,
                    sessionId,
                    estado: "COMPLETADO",
                    externalRef: "CW-REG-E2E",
                    folio: "KYC-675A1B2C3D4E5F6789012345",
                    profileId: "675a1b2c3d4e5f6789012345",
                    ineArchivada: true,
                    completedAt: new Date().toISOString(),
                    datos: {
                        nombre: "MARIA ELENA",
                        primerApellido: "LOPEZ",
                        segundoApellido: "RAMIREZ",
                        curp: "LORM900514MDFPMR01",
                        rfc: "LORM900514AB1",
                        fechaNacimiento: "1990-05-14",
                        genero: "Femenino",
                        celular: "81 1234 5678",
                        direccionLinea1: "AV JUAREZ 120",
                        direccionLinea2: "COL CENTRO 64000",
                        direccionLinea3: "MONTERREY NL",
                    },
                }),
            );
            return;
        }

        if (url.pathname === "/mock-complete" && req.method === "POST") {
            sessionState = "COMPLETADO";
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        if (url.pathname === "/sesion.html") {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(`<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>IdentiFlow Sesión Mock</title></head>
<body>
  <h1>Captura INE IdentiFlow (Mock)</h1>
  <p id="opener-check"></p>
  <button id="mock-step-btn" type="button">Capturar frente</button>
  <button id="mock-finish-btn" type="button">Finalizar captura</button>
  <script>
    const params = new URLSearchParams(location.hash.slice(1));
    const sid = params.get("s");
    const targetOrigin = ${JSON.stringify(lastParentOrigin || "*")};
    document.getElementById("opener-check").textContent = window.opener ? "OPENER_OK" : "OPENER_MISSING";
    if (window.opener) {
      window.opener.postMessage({ source: "identiflow-session", type: "identiflow:session.ready", sessionId: sid }, targetOrigin);
    }
    document.getElementById("mock-step-btn").addEventListener("click", () => {
      if (window.opener) {
        window.opener.postMessage({
          source: "identiflow-session",
          type: "identiflow:session.step",
          sessionId: sid,
          payload: { lado: "frontal", estado: "PENDIENTE_REVERSO" }
        }, targetOrigin);
      }
    });
    document.getElementById("mock-finish-btn").addEventListener("click", async () => {
      await fetch("/mock-complete", { method: "POST" });
      if (window.opener) {
        window.opener.postMessage({
          source: "identiflow-session",
          type: "identiflow:session.completed",
          sessionId: sid
        }, targetOrigin);
      }
    });
  </script>
</body>
</html>`);
            return;
        }

        res.statusCode = 404;
        res.end("Not found");
    });

    await new Promise((resolve) => mockIdentiflow.listen(0, "127.0.0.1", resolve));
    mockOrigin = `http://127.0.0.1:${mockIdentiflow.address().port}`;

    const server = spawn(process.execPath, ["tests/ui/server.mjs"], {
        cwd: root,
        env: {
            ...process.env,
            TEST_BROWSER_PORT: "0",
            TEST_BACKEND_BUILD: "1",
            IDENTIFLOW_API_KEY: "ck_live_e2e_session",
            IDENTIFLOW_SESSIONS_URL: mockOrigin,
        },
    });
    let browser;

    try {
        const port = await new Promise((resolve, reject) => {
            server.stdout.on("data", (data) => {
                const match = data.toString().match(/BROWSER_LAB_READY (\d+)/);
                if (match) resolve(Number(match[1]));
            });
            server.stderr.on("data", (data) => process.stderr.write(data));
            server.once("exit", (code) => reject(new Error(`Server exit ${code}`)));
        });
        const base = `http://127.0.0.1:${port}`;

        browser = await chromium.launch({
            headless: true,
            executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
        });
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
        await ctx.route("https://fonts.googleapis.com/**", (route) => route.abort());

        const auth = await ctx.request.post(`${base}/api/auth/signin`, {
            data: { username: "admin", password: adminPass },
        });
        assert.equal(auth.status(), 200);

        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));

        await page.goto(`${base}/registro.html`);
        await page.locator("#ineSessionStartButton").waitFor();

        // Abrir sesión de captura INE en popup cross-origin
        const [popup] = await Promise.all([
            ctx.waitForEvent("page"),
            page.locator("#ineSessionStartButton").click(),
        ]);
        await popup.waitForLoadState("domcontentloaded");
        await popup.locator("#opener-check").waitFor();
        assert.equal(await popup.locator("#opener-check").textContent(), "OPENER_OK");
        assert.equal(lastParentOrigin, base);

        // Verificar notificación postMessage ready + step
        await page.locator("#ineSessionLiveBar").waitFor({ state: "visible" });
        await popup.locator("#mock-step-btn").click();
        await page.locator("#ineSessionLiveText").filter({ hasText: /Anverso capturado/i }).waitFor();

        // Finalizar captura en el popup -> debe confirmar servidor-a-servidor y autocompletar el formulario
        await popup.locator("#mock-finish-btn").click();
        await page.locator(".registro__ocr-status").waitFor({ state: "visible" });

        assert.equal(await page.locator("#nombre").inputValue(), "MARIA ELENA");
        assert.equal(await page.locator("#primerApellido").inputValue(), "LOPEZ");
        assert.equal(await page.locator("#segundoApellido").inputValue(), "RAMIREZ");
        assert.equal(await page.locator("#curp").inputValue(), "LORM900514MDFPMR01");
        assert.equal(await page.locator("#nacimiento").inputValue(), "14/05/1990");
        assert.equal(await page.locator("#nacimiento").evaluate((el) => el.value), "1990-05-14");
        assert.equal(await page.locator("#genero").inputValue(), "F");
        assert.equal(await page.locator("#mobile").inputValue(), "8112345678");
        assert.equal(await page.locator("#direccion1").inputValue(), "AV JUAREZ 120");
        assert.equal(await page.locator("#direccion2").inputValue(), "COL CENTRO 64000");
        assert.equal(await page.locator("#direccion3").inputValue(), "MONTERREY NL");

        const statusText = await page.locator(".registro__ocr-status").textContent();
        assert.match(statusText, /Folio KYC: KYC-675A1B2C3D4E5F6789012345/);
        assert.match(statusText, /RFC: LORM900514AB1/);
        assert.match(statusText, /INE archivada en IdentiFlow: Sí/);

        if (process.env.IDENTIFLOW_SHOT_DIR) {
            fs.mkdirSync(process.env.IDENTIFLOW_SHOT_DIR, { recursive: true });
            await page.locator(".registro__OCR-container").scrollIntoViewIfNeeded();
            await page.screenshot({
                path: path.join(process.env.IDENTIFLOW_SHOT_DIR, "verify-registro-identiflow-session.png"),
                fullPage: true,
            });
        }

        await ctx.close();
        assert.deepEqual(errors, []);
        console.log("IDENTIFLOW_SESSIONS_UI_OK");
    } finally {
        await browser?.close();
        server.kill();
        await new Promise((resolve) => mockIdentiflow.close(resolve));
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
