const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { readCredential } = require("./preparar-microsd.cjs");

const oldUrl = "http://192.168.1.99:4000/gateway";
const newUrl = "http://192.168.1.88:5000/gateway";
const originalStatusHash = "dc5e7ff6de24449e9b40f6665e2cb78f3162dfc51f896abdebaa18643b54b8ca";
const files = ["display/LoyaltyScreen.js", "display/display.css", "gateway/display/loyaltyDisplay.service.js"];
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const normalized = (file) => Buffer.from(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"));

function replaceUrl(bytes) {
    const text = bytes.toString("utf8");
    const rows = [...text.matchAll(/^API_URL=([^\r\n]+)\r?$/gm)];
    if (rows.length !== 1 || ![oldUrl, newUrl].includes(rows[0][1])) {
        throw Error("La URL de la credencial no corresponde a la revisión esperada.");
    }
    return Buffer.from(text.replace(`API_URL=${rows[0][1]}`, `API_URL=${newUrl}`));
}

function replaceFile(file, bytes) {
    if (fs.readFileSync(file).equals(bytes)) return;
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
        fs.writeFileSync(temp, bytes, { flag: "wx" });
        fs.renameSync(temp, file);
    } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
    if (!fs.readFileSync(file).equals(bytes)) throw Error("No se verificó el archivo actualizado.");
}

function prepare(root, apply = false) {
    if (process.platform === "win32" && (!/^[A-Z]:\\$/i.test(root) || root.toUpperCase() === `${(process.env.SystemDrive || "C:").toUpperCase()}\\`)) {
        throw Error("Selecciona únicamente la raíz de bootfs de la Raspberry.");
    }
    for (const name of ["config.txt", "cmdline.txt", "casino-node.env", "casino-ip-estado.sh"]) {
        if (!fs.statSync(path.join(root, name)).isFile()) throw Error("La partición no parece ser la microSD de Raspberry.");
    }
    const configFile = path.join(root, "casino-node.env");
    const credential = readCredential(configFile, { acceptedVersions: ["2.0.0-rc.4"] });
    if (credential.deviceId !== "raspberry-casino-003") throw Error("La credencial no corresponde a la Raspberry 003.");
    const config = fs.readFileSync(configFile);
    const updatedConfig = replaceUrl(config);
    const statusFile = path.join(root, "casino-ip-estado.sh");
    const oldStatus = fs.readFileSync(statusFile);
    const updatedStatus = normalized(path.join(__dirname, "casino-ip-estado.sh"));
    if (hash(oldStatus) !== originalStatusHash && !oldStatus.equals(updatedStatus)) throw Error("El iniciador de estado tiene una revisión distinta.");

    const payload = new Map();
    payload.set("casino-parche-conexion/aplicar-usuario.sh", normalized(path.join(__dirname, "casino-parche-conexion.sh")));
    const previousRoot = path.join(root, "casino-parche-puntos");
    const previousManifest = new Map(fs.readFileSync(path.join(previousRoot, "SHA256SUMS"), "utf8").trim().split(/\r?\n/).map((line) => {
        const [digest, filename] = line.split(/\s{2,}/);
        return [filename, digest];
    }));
    const oldHashes = [], newHashes = [];
    for (const file of files) {
        const previous = fs.readFileSync(path.join(previousRoot, "new", file));
        if (hash(previous) !== previousManifest.get(file)) throw Error(`Anterior revisión no verificada: ${file}`);
        const next = normalized(path.join(__dirname, "../casino-node", file));
        payload.set(`casino-parche-canje-directo/old/${file}`, previous);
        payload.set(`casino-parche-canje-directo/new/${file}`, next);
        oldHashes.push(`${hash(previous)}  ${file}`);
        newHashes.push(`${hash(next)}  ${file}`);
    }
    payload.set("casino-parche-canje-directo/SHA256SUMS.old", Buffer.from(oldHashes.join("\n") + "\n"));
    payload.set("casino-parche-canje-directo/SHA256SUMS", Buffer.from(newHashes.join("\n") + "\n"));
    payload.set("casino-parche-canje-directo/aplicar-usuario.sh", normalized(path.join(__dirname, "casino-parche-canje-directo.sh")));

    for (const [relative, bytes] of payload) {
        const file = path.join(root, relative);
        if (fs.existsSync(file) && !fs.readFileSync(file).equals(bytes)) throw Error(`Existe otra revisión: ${relative}`);
    }
    const backup = statusFile + ".antes-conexion-5000";
    if (fs.existsSync(backup) && hash(fs.readFileSync(backup)) !== originalStatusHash) throw Error("Respaldo del iniciador distinto.");
    if (apply) {
        for (const [relative, bytes] of payload) {
            const file = path.join(root, relative);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { flag: "wx" });
            if (!fs.readFileSync(file).equals(bytes)) throw Error(`No se verificó: ${relative}`);
        }
        if (!oldStatus.equals(updatedStatus)) {
            if (!fs.existsSync(backup)) fs.writeFileSync(backup, oldStatus, { flag: "wx" });
            replaceFile(statusFile, updatedStatus);
        }
        replaceFile(configFile, updatedConfig);
        readCredential(configFile, { acceptedVersions: ["2.0.0-rc.4"] });
    }
    return { deviceId: credential.deviceId, url: newUrl, apply, payloadFiles: payload.size, verified: true };
}

if (require.main === module) {
    try {
        const args = process.argv.slice(2);
        const at = args.indexOf("--bootfs");
        if (at < 0 || !args[at + 1]) throw Error("Indica --bootfs D:\\");
        console.log(JSON.stringify(prepare(fs.realpathSync(args[at + 1]), args.includes("--aplicar"))));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = { replaceUrl };
