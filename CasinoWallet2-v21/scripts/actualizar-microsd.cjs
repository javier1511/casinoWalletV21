"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { validateBootfs, configuredAccount, readCredential, equalTree, extractRelease, verifyRelease, enableSshMarker, release } = require("./preparar-microsd.cjs");

const archivePath = path.resolve(__dirname, "..", release.filename);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const digest = file => hash(fs.readFileSync(file));
const previousVersion = version => {
    const pattern = /^(\d+)\.(\d+)\.(\d+)-rc\.(\d+)$/;
    const a = pattern.exec(version), b = pattern.exec(release.version);
    if (!a || !b) throw Error("Versión de la microSD no reconocida.");
    for (let i = 1; i < a.length; i++) {
        if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
    }
    return true;
};

function updateMicrosd({ bootfs, account = "casino", archive = archivePath, config, reprovision = false, apply = false, allowDirectory = false }) {
    if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(account) || account === "root") throw Error("Usuario local inválido.");
    if (Boolean(config) !== reprovision) throw Error("Para preparar una nueva credencial utiliza --config RUTA junto con --reprovisionar.");
    const root = validateBootfs(bootfs, allowDirectory);
    const child = name => {
        if (path.basename(name) !== name || name === "." || name === "..") throw Error("Ruta de microSD inválida.");
        const file = path.resolve(root, name);
        if (path.dirname(file) !== path.resolve(root)) throw Error("La ruta sale de bootfs.");
        return file;
    };
    verifyRelease(archive);
    if (!configuredAccount(fs.readFileSync(child("user-data"), "utf8"), account)) throw Error("La cuenta local de la tarjeta no coincide.");
    const target = child("casino-node");
    if (!fs.existsSync(target) || !fs.lstatSync(target).isDirectory() || fs.lstatSync(target).isSymbolicLink()) throw Error("No se encontró un paquete anterior de CasinoWallet en la tarjeta.");
    const oldVersion = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8")).version;
    if (!previousVersion(oldVersion)) throw Error("No se instala una versión anterior sobre otra más nueva.");
    const legacy = fs.readdirSync(root, { withFileTypes: true }).filter(item => /^casino-parche-[a-z0-9-]+$/.test(item.name));
    if (legacy.some(item => !item.isDirectory() || item.isSymbolicLink())) throw Error("Se encontró una carpeta histórica no regular; no se modifica.");
    const helpers = ["casino-ip-estado.sh", "casino-instalar-con-estado.sh", "casino-node-firstboot.service"];
    for (const name of helpers) if (fs.existsSync(child(name)) && !fs.lstatSync(child(name)).isFile()) throw Error(`Archivo de inicio no regular: ${name}.`);
    const credentialName = "casino-node.env";
    const credentialFile = child(credentialName);
    let previousCredential, newCredential;
    if (reprovision) {
        if (!fs.existsSync(credentialFile) || !fs.lstatSync(credentialFile).isFile()) throw Error("Falta la credencial original de la microSD. Restaura su copia original para verificar el Device ID antes de reprovisionar.");
        const [, base, rc] = /^(\d+\.\d+\.\d+)-rc\.(\d+)$/.exec(release.version);
        const acceptedVersions = Array.from({length:Number(rc)}, (_, index) => `${base}-rc.${index + 1}`);
        previousCredential = readCredential(credentialFile, {acceptedVersions});
        newCredential = readCredential(config, {acceptedVersions});
        if (previousCredential.deviceId !== newCredential.deviceId) throw Error("La nueva credencial pertenece a otro Device ID. La identidad de esta microSD se conserva.");
    }
    const replaceCredential = Boolean(newCredential && !newCredential.bytes.equals(previousCredential.bytes));
    const protectedFiles = [credentialName, "user-data", "meta-data", "network-config", "config.txt", "cmdline.txt"].filter(name => (reprovision && name === credentialName) || fs.existsSync(child(name)));
    const protectedHashes = protectedFiles.map(name => [name, name === credentialName && previousCredential ? hash(previousCredential.bytes) : digest(child(name))]);
    const verifyProtected = (credentialInstalled = false) => protectedHashes.every(([name, expected]) => digest(child(name)) === (credentialInstalled && replaceCredential && name === credentialName ? hash(newCredential.bytes) : expected));
    const plan = { root, account, previousVersion: oldVersion, version: release.version, mode: reprovision ? "actualizacion-con-reprovisionamiento" : "actualizacion-completa", legacyFolders: legacy.length, preservesConfiguration: !replaceCredential, ssh: "habilitar al arranque", apply };
    if (reprovision) {
        plan.preservesSystemConfiguration = true;
        plan.credential = { deviceId: newCredential.deviceId, previousIp: previousCredential.ip, ip: newCredential.ip, version: newCredential.version, network: newCredential.network, changed: replaceCredential };
        plan.requiresLinuxReprovision = true;
        plan.linuxCommand = `sudo bash /boot/firmware/casino-node/scripts/actualizar-casino-node.sh ${account} --reprovisionar`;
    }
    if (!apply) return plan;

    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "casino-upgrade-sd-"));
    const id = randomUUID();
    const backup = child(`casino-respaldo-${oldVersion}-${id}`);
    const staging = child(`.casino-version-${id}`);
    const moved = [], installed = [];
    try {
        const source = extractRelease(archive, temporary);
        const unit = fs.readFileSync(path.join(source, "scripts", "casino-node-firstboot.service"), "utf8")
            .replace(/^(ExecStart=\/usr\/bin\/bash \/boot\/firmware\/casino-node\/scripts\/instalar-casino-node\.sh )casino$/m, `$1${account}`)
            .replace("/boot/firmware/casino-node/scripts/instalar-casino-node.sh", "/boot/firmware/casino-instalar-con-estado.sh");
        if (!unit.includes(`casino-instalar-con-estado.sh ${account}`)) throw Error("No se pudo preparar el instalador completo.");
        const content = new Map([
            [helpers[0], fs.readFileSync(path.join(source,"scripts",helpers[0]))],
            [helpers[1], fs.readFileSync(path.join(source,"scripts",helpers[1]))],
            [helpers[2], Buffer.from(unit)],
        ]);
        const same = !replaceCredential && oldVersion === release.version && !legacy.length && equalTree(source,target) && [...content].every(([name,bytes]) => fs.existsSync(child(name)) && fs.readFileSync(child(name)).equals(bytes));
        if (same) {
            enableSshMarker(root);
            return {...plan, verified:verifyProtected(), files:release.files, already:true};
        }
        fs.mkdirSync(staging);
        fs.cpSync(source, path.join(staging, "casino-node"), {recursive:true, errorOnExist:true, force:false});
        for (const [name, bytes] of content) fs.writeFileSync(path.join(staging,name),bytes,{flag:"wx"});
        const replacementNames = ["casino-node", ...helpers];
        if (replaceCredential) {
            fs.writeFileSync(path.join(staging,credentialName),newCredential.bytes,{flag:"wx",mode:0o600});
            if (!fs.readFileSync(path.join(staging,credentialName)).equals(newCredential.bytes)) throw Error("No se verificó la nueva credencial preparada.");
            replacementNames.push(credentialName);
        }
        if (!equalTree(source,path.join(staging,"casino-node")) || !verifyProtected()) throw Error("No se verificó la versión preparada.");
        fs.mkdirSync(backup);
        for (const name of [...replacementNames, ...legacy.map(item=>item.name)]) {
            const old = child(name);
            if (name === credentialName || fs.existsSync(old)) {
                fs.renameSync(old,path.join(backup,name));
                moved.push(name);
            }
        }
        for (const name of replacementNames) {
            fs.renameSync(path.join(staging,name),child(name));
            installed.push(name);
        }
        if (!equalTree(source,target) || ![...content].every(([name,bytes]) => fs.readFileSync(child(name)).equals(bytes)) || !verifyProtected(true)) throw Error("La actualización no pasó la verificación final.");
        // Último paso: mecanismo oficial de Raspberry Pi OS. No modifica la
        // autenticación, contraseña, llave ni configuración del sistema Linux.
        if (!enableSshMarker(root)) throw Error("No se pudo crear el marcador SSH.");
        fs.rmdirSync(staging);
        return {...plan, verified:true, files:release.files, backup:path.basename(backup), sshMarker:true};
    } catch (error) {
        // Restaurar los archivos anteriores, sin borrar las credenciales ni un
        // árbol desconocido. Si faltara espacio, conservar el staging para revisión.
        for (const name of installed.reverse()) fs.renameSync(child(name),path.join(staging,name));
        for (const name of moved.reverse()) fs.renameSync(path.join(backup,name),child(name));
        if (replaceCredential && fs.existsSync(path.join(staging,credentialName))) fs.unlinkSync(path.join(staging,credentialName));
        throw error;
    } finally {
        if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("casino-upgrade-sd-")) fs.rmSync(temporary,{recursive:true,force:true});
    }
}

if (require.main === module) {
    try {
        const args = process.argv.slice(2), options = {};
        while (args.length) {
            const key = args.shift();
            if (key === "--aplicar") options.apply = true;
            else if (key === "--reprovisionar") options.reprovision = true;
            else if (["--bootfs", "--usuario", "--config"].includes(key)) {
                const value = args.shift();
                if (!value || value.startsWith("--")) throw Error(`Falta el valor de ${key}.`);
                options[({"--bootfs":"bootfs","--usuario":"account","--config":"config"})[key]] = value;
            }
            else throw Error(`Opción desconocida: ${key}`);
        }
        if (!options.bootfs) throw Error("Uso: npm run actualizar:microsd -- --bootfs D:\\ --usuario casino [--config archivo.env --reprovisionar] [--aplicar]");
        console.log(JSON.stringify(updateMicrosd(options),null,2));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { updateMicrosd };
