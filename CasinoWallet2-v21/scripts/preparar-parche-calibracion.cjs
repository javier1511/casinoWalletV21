"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { readCredential } = require("./preparar-microsd.cjs");

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const project = path.resolve(__dirname, "..", "casino-node");
const files = {
    "gateway/provisioning/hardware.service.js": ["casino-parche-perifericos-p2/new", "34ed47916dba611c9b97370b077a3276bcd997987401b4f91364f8d877f9df58"],
    "scripts/calibrar-pantalla.py": ["casino-node", "a9b6140d9574bb57bfdfb5b9afd94a290566151447084e6c6f33c8b0592ffcec"],
    "scripts/diagnostico-perifericos.mjs": ["casino-node", "6d359ef5aca93a4a2cd612b34bd5f13677fad79460c141f0d1621fdec0ca9231"],
};

function prepare(bootfs, apply) {
    const root = fs.realpathSync(bootfs);
    if (process.platform === "win32" && (!/^[A-Z]:\\$/i.test(root) || root.toUpperCase() === (process.env.SystemDrive || "C:").toUpperCase() + "\\")) throw Error("Selecciona solamente bootfs.");
    const credential = readCredential(path.join(root, "casino-node.env"), { acceptedVersions: ["2.0.0-rc.4"] });
    if (credential.deviceId !== "raspberry-casino-003") throw Error("Esta revisión corresponde a la Raspberry 003.");
    const statusFile = path.join(root, "casino-ip-estado.sh");
    const status = fs.readFileSync(statusFile);
    const updated = Buffer.from(fs.readFileSync(path.join(__dirname, "casino-ip-estado.sh"), "utf8").replace(/\r\n/g, "\n"));
    if (hash(status) !== "70ca0a50b57b8b7d73e7cf0dbefe6087e5583110ddc9e64f12db34620b0f5bbd" && !status.equals(updated)) throw Error("Versión anterior de estado no reconocida.");
    const folder = path.join(root, "casino-parche-calibracion");
    const backup = statusFile + ".antes-calibracion-persistente";
    const payload = Object.entries(files).map(([file, [source, expected]]) => {
        const old = fs.readFileSync(path.join(root, source, file));
        if (hash(old) !== expected) throw Error(`Archivo anterior no reconocido: ${file}`);
        const replacement = Buffer.from(fs.readFileSync(path.join(project, file), "utf8").replace(/\r\n/g, "\n"));
        return { file, old, replacement };
    });
    const newFiles = Object.fromEntries(payload.flatMap(({ file, old, replacement }) => [[`old/${file}`, old], [`new/${file}`, replacement]]));
    newFiles.SHA256SUMS = Buffer.from(payload.map(({ file, replacement }) => `${hash(replacement)}  ${file}`).join("\n") + "\n");
    newFiles["aplicar-usuario.sh"] = Buffer.from(fs.readFileSync(path.join(__dirname, "casino-parche-calibracion.sh"), "utf8").replace(/\r\n/g, "\n"));
    for (const [file, bytes] of Object.entries(newFiles)) {
        const destination = path.join(folder, file);
        if (fs.existsSync(destination) && !fs.readFileSync(destination).equals(bytes)) throw Error(`Ya existe una actualización distinta: ${file}`);
    }
    if (apply) {
        for (const [file, bytes] of Object.entries(newFiles)) {
            const destination = path.join(folder, file);
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            if (!fs.existsSync(destination)) fs.writeFileSync(destination, bytes, { flag: "wx" });
            if (!fs.readFileSync(destination).equals(bytes)) throw Error(`No se verificó ${file}`);
        }
        if (!status.equals(updated)) {
            if (fs.existsSync(backup) && !fs.readFileSync(backup).equals(status)) throw Error("Existe un respaldo diferente.");
            if (!fs.existsSync(backup)) fs.writeFileSync(backup, status, { flag: "wx" });
            const staged = statusFile + `.${randomUUID()}.tmp`;
            fs.writeFileSync(staged, updated, { flag: "wx" });
            fs.renameSync(staged, statusFile);
        }
        if (!fs.readFileSync(statusFile).equals(updated)) throw Error("No se verificó el iniciador de la actualización.");
    }
    return { deviceId: credential.deviceId, version: credential.version, apply, files: Object.keys(files), verified: true };
}

try {
    const args = process.argv.slice(2);
    const at = args.indexOf("--bootfs");
    if (at < 0 || !args[at + 1]) throw Error("Indica --bootfs D:\\");
    console.log(JSON.stringify(prepare(args[at + 1], args.includes("--aplicar"))));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
