const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { parseEnv } = require("node:util");

const root = path.resolve(__dirname, "..");
const backendEnvPath = path.join(root, "backend", ".env");
const backendEnv = fs.existsSync(backendEnvPath)
    ? parseEnv(fs.readFileSync(backendEnvPath, "utf8")) : {};
const configuredPort = Number(process.env.PORT || backendEnv.PORT || "5000");
const configuredFrontendPort = Number(process.env.FRONTEND_PORT || "8081");
const host = process.env.HOST || backendEnv.HOST || "0.0.0.0";
const frontendHost = process.env.FRONTEND_HOST || "0.0.0.0";
const children = [];
let stopping = false;

function startService(name, environment = process.env) {
    const child = spawn(process.execPath, [process.env.npm_execpath, "run", "dev"], {
        cwd: path.join(root, name),
        env: environment,
        stdio: "inherit",
    });
    children.push(child);
    child.on("error", error => {
        console.error(`No se pudo iniciar ${name}: ${error.message}`);
        stop(1);
    });
    child.on("exit", code => {
        if (!stopping) {
            console.error(`${name} se detuvo. Código: ${code}`);
            stop(code || 1);
        }
    });
}

function stop(code) {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
        if (!child.pid || child.exitCode !== null) continue;
        if (process.platform === "win32") {
            const result = spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
            if (result.status !== 0) child.kill();
        } else {
            child.kill("SIGTERM");
        }
    }
    process.exitCode = code;
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

async function backendReady(target) {
    try {
        const response = await fetch(new URL("/api/health", target), { signal: AbortSignal.timeout(1000) });
        if (!response.ok) return false;
        const data = await response.json();
        return data.ok === true && typeof data.version === "string";
    } catch {
        return false;
    }
}

function availablePort(port, bindHost = host) {
    return new Promise(resolve => {
        const server = net.createServer();
        server.once("error", () => resolve(null));
        server.listen(port, bindHost, () => {
            const selected = server.address().port;
            server.close(() => resolve(selected));
        });
    });
}

async function resolveFrontendPort() {
    if (!Number.isInteger(configuredFrontendPort) || configuredFrontendPort < 1 || configuredFrontendPort > 65535) {
        throw new Error("El puerto del frontend debe ser un entero entre 1 y 65535.");
    }
    let port = await availablePort(configuredFrontendPort, frontendHost);
    if (!port && !process.env.FRONTEND_PORT) {
        for (const candidate of [5173, 5174, 8300, 8881, 0]) {
            port = await availablePort(candidate, frontendHost);
            if (port) break;
        }
        if (!port) throw new Error("No se encontró un puerto libre para el frontend.");
        console.log(`Puerto ${configuredFrontendPort} ocupado o reservado por Windows. Usando ${port} para el frontend (http://localhost:${port}).`);
    }
    if (!port) {
        throw new Error(`El puerto ${configuredFrontendPort} del frontend no está disponible. Define FRONTEND_PORT con otro puerto libre.`);
    }
    return port;
}

async function startFrontend(proxyTarget) {
    const frontendPort = await resolveFrontendPort();
    console.log(`Iniciando frontend en http://localhost:${frontendPort} (proxy /api -> ${proxyTarget})...`);
    startService("frontend", {
        ...process.env,
        API_PROXY_TARGET: proxyTarget,
        FRONTEND_PORT: String(frontendPort),
        FRONTEND_HOST: frontendHost,
    });
}

async function start() {
    if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) {
        throw new Error("El puerto del backend debe ser un entero entre 1 y 65535.");
    }
    let proxyTarget = process.env.API_PROXY_TARGET || `http://127.0.0.1:${configuredPort}`;
    if (await backendReady(proxyTarget)) {
        console.log(`Backend ya disponible en ${proxyTarget}.`);
        await startFrontend(proxyTarget);
        return;
    }
    let port = await availablePort(configuredPort);
    if (!port && !process.env.API_PROXY_TARGET) {
        port = await availablePort(5000) || await availablePort(8082) || await availablePort(5050) || await availablePort(0);
        if (!port) throw new Error("No se encontró un puerto libre para el backend.");
        proxyTarget = `http://127.0.0.1:${port}`;
        console.log(`Puerto ${configuredPort} ocupado o reservado. Usando ${port} para el backend.`);
    }
    if (!port) throw new Error(`El puerto ${configuredPort} no está disponible. Revisa API_PROXY_TARGET y PORT.`);
    startService("backend", { ...process.env, PORT: String(port) });
    console.log(`Esperando al backend en ${proxyTarget}...`);
    for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
        if (await backendReady(proxyTarget)) {
            console.log("Backend listo.");
            await startFrontend(proxyTarget);
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (!stopping) {
        console.error(`El backend no respondió en ${proxyTarget}. Revisa los mensajes anteriores.`);
        stop(1);
    }
}

start().catch(error => {
    console.error(error.message);
    stop(1);
});
