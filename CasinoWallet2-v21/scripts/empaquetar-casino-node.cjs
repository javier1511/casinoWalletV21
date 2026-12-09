"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const project = path.join(root, "casino-node");
const directories = new Set(["config", "display", "gateway", "modules", "routes", "scripts", "security", "tests"]);
const rootFiles = new Set([".env.example", ".gitattributes", ".gitignore", "README.md", "Diamante_Pantalla_Interactiva.html", "app.js", "config.js", "package.json", "package-lock.json", "sas_engine.c", "command_reader.h", "compilar_motor.sh"]);
const allowedExtensions = /\.(?:js|cjs|mjs|json|css|html|md|sh|py|service|c|h|png|svg|jpg|jpeg|webp)$/i;
const blocked = /(?:^|\/)(?:node_modules|data|logs|respaldos|__pycache__|\.git|\.env|\.cache)(?:\/|$)/i;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const checked = (command, args, cwd) => {
    const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 120000, windowsHide: true });
    if (result.status !== 0) throw new Error(`No se pudo ejecutar ${command}: ${result.error?.message ?? result.stderr}`);
    return result.stdout;
};

function packageRelease() {
    const version = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).version;
    const lock = JSON.parse(fs.readFileSync(path.join(project, "package-lock.json"), "utf8"));
    if (!/^\d+\.\d+\.\d+-rc\.\d+$/.test(version) || lock.version !== version || lock.packages[""]?.version !== version) throw new Error("La versión de casino-node y su lock deben coincidir.");
    const backendVersion = /export const gatewayReleaseVersion = "([^"]+)";/.exec(fs.readFileSync(path.join(root,"backend/src/gateway/gatewayProvisioningDefaults.js"),"utf8"))?.[1];
    if (backendVersion !== version) throw new Error("La versión de credenciales de Gateways no coincide con el paquete.");
    const files = [...new Set(checked("git", ["-c", `safe.directory=${project.replace(/\\/g, "/")}`, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], project).split("\0").filter(Boolean))].sort();
    const included = files.filter(file => rootFiles.has(file) || (directories.has(file.split("/")[0]) && allowedExtensions.test(file) && !blocked.test(file) && !file.split("/").some(part => part.startsWith("."))));
    for (const file of rootFiles) if (!included.includes(file)) throw new Error(`Falta ${file} en el proyecto.`);
    for (const file of ["scripts/instalar-casino-node.sh", "scripts/actualizar-casino-node.sh", "scripts/casino-ip-estado.sh", "scripts/casino-instalar-con-estado.sh"]) if (!included.includes(file)) throw new Error(`Falta ${file} en la versión completa.`);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "casino-release-"));
    try {
        const staging = path.join(temporary, "casino-node");
        fs.mkdirSync(staging);
        const manifest = [];
        for (const file of included) {
            const source = path.resolve(project, file);
            if (!source.startsWith(project + path.sep) || !fs.lstatSync(source).isFile()) throw new Error(`Archivo de versión no permitido: ${file}`);
            const target = path.join(staging, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            let bytes = fs.readFileSync(source);
            if (!/\.(png|jpg|jpeg|webp)$/i.test(file)) bytes = Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"));
            fs.writeFileSync(target, bytes);
            manifest.push(`${sha(bytes)}  ${file}`);
        }
        fs.writeFileSync(path.join(staging, "SHA256SUMS"), manifest.join("\n") + "\n");
        const filename = `casino-node-v${version}.zip`;
        const archive = path.join(temporary, filename);
        if (process.platform === "win32") checked("tar.exe", ["-a", "-cf", archive, "casino-node"], temporary);
        else checked("zip", ["-q", "-r", archive, "casino-node"], temporary);
        const release = { version, filename, sha256: sha(fs.readFileSync(archive)), files: included.length + 1 };
        fs.copyFileSync(archive, path.join(root, filename));
        fs.writeFileSync(path.join(__dirname, "casino-node-release.json"), JSON.stringify(release, null, 4) + "\n");
        // Las herramientas anteriores conservan la referencia, pero la fuente
        // canónica del iniciador reside en el proyecto de la Raspberry.
        for (const file of ["casino-ip-estado.sh", "casino-instalar-con-estado.sh"]) fs.copyFileSync(path.join(staging, "scripts", file), path.join(__dirname, file));
        return release;
    } finally {
        if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("casino-release-")) fs.rmSync(temporary, { recursive: true, force: true });
    }
}

if (require.main === module) {
    try { console.log(JSON.stringify(packageRelease(), null, 2)); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { packageRelease };
