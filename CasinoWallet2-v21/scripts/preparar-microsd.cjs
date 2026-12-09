"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash, randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { isIPv4 } = require("node:net");

const release = require("./casino-node-release.json");
const { version, sha256: archiveHash } = release;
const begin = "# BEGIN CASINOWALLET FIRSTBOOT";
const end = "# END CASINOWALLET FIRSTBOOT";
const sourceRoot = path.resolve(__dirname, "..");
const validAccount = account => /^[a-z_][a-z0-9_-]{0,31}$/.test(account) && account !== "root";
const invalid = message => { throw new Error(message); };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

const previousFirstBootCommands = account => [
    ["/usr/bin/install", "-m", "0644", "/boot/firmware/casino-node-firstboot.service", "/etc/systemd/system/casino-node-firstboot.service"],
    ["/usr/bin/env", `SUDO_USER=${account}`, "/usr/bin/raspi-config", "nonint", "do_boot_behaviour", "B4"],
    ["/usr/bin/systemctl", "daemon-reload"],
    ["/usr/bin/systemctl", "enable", "--now", "--no-block", "casino-node-firstboot.service"],
];
const statusFirstBootCommands = account => [
    ...previousFirstBootCommands(account).slice(0,1),
    ["/usr/sbin/runuser", "-u", account, "--", "/usr/bin/bash", "/boot/firmware/casino-ip-estado.sh", "--instalar"],
    ...previousFirstBootCommands(account).slice(1),
];
const sshCommand = ["/usr/bin/systemctl", "enable", "--now", "ssh.service"];
const firstBootCommands = account => [sshCommand, ...statusFirstBootCommands(account)];

/* Conserva el cloud-config producido por Imager y agrega el arranque del
   instalador y SSH, sin cambiar cuentas, contraseñas o la red. */
function appendFirstBoot(userData, account, { upgradeStatus = false } = {}) {
    if (!validAccount(account)) invalid("Usuario de Raspberry inválido.");
    if (!userData.startsWith("#cloud-config")) invalid("La tarjeta no contiene user-data de cloud-init compatible.");
    const newline = userData.includes("\r\n") ? "\r\n" : "\n";
    const lines = userData.split(/\r?\n/);
    const existingBegin = lines.findIndex(line => line.trim() === begin);
    const existingEnd = lines.findIndex(line => line.trim() === end);
    if (existingBegin !== -1 || existingEnd !== -1) {
        if (existingBegin < 0 || existingEnd <= existingBegin || lines.filter(line => line.trim() === begin).length !== 1 || lines.filter(line => line.trim() === end).length !== 1) invalid("El bloque CasinoWallet está incompleto.");
        const expected = firstBootCommands(account).map(command => `- ${JSON.stringify(command)}`);
        const actual = lines.slice(existingBegin + 1, existingEnd).map(line => line.trim());
        const previous = [previousFirstBootCommands(account), statusFirstBootCommands(account), firstBootCommands(account).filter(command => command[0] !== "/usr/sbin/runuser")];
        previous.push(...previous.slice(0,2).map(commands => commands.filter(command => command[1] !== "daemon-reload")));
        const knownPrevious=previous.some(commands => JSON.stringify(actual) === JSON.stringify(commands.map(command=>`- ${JSON.stringify(command)}`)));
        // Cloud-init puede haber ejecutado el bloque anterior. Se conserva y
        // el técnico puede activar el nuevo estado IP desde la sesión local.
        if (JSON.stringify(actual) !== JSON.stringify(expected) && !knownPrevious) invalid("La tarjeta ya fue preparada para otro usuario o instalador. No se sobrescribirá.");
        if(upgradeStatus && knownPrevious){
            const indent=lines[existingBegin].match(/^\s*/)[0];
            lines.splice(existingBegin+1,existingEnd-existingBegin-1,...expected.map(line=>indent+line));
            return lines.join(newline);
        }
        return userData;
    }
    const starts = lines.map((line, index) => /^runcmd\s*:/.test(line) ? index : -1).filter(index => index >= 0);
    if (starts.length > 1) invalid("user-data contiene más de una sección runcmd.");
    let insertion, indent;
    if (!starts.length) {
        const documentEnd = lines.findIndex(line => /^\.\.\.\s*$/.test(line));
        insertion = documentEnd >= 0 ? documentEnd : lines.length;
        if (insertion === lines.length && lines.at(-1) === "") insertion--;
        lines.splice(insertion, 0, "", "runcmd:");
        insertion += 2;
        indent = "  ";
    } else {
        const start = starts[0];
        const header = lines[start];
        if (/^runcmd\s*:\s*\[\s*\]\s*(?:#.*)?$/.test(header)) {
            lines[start] = header.replace(/\[\s*\]/, "");
        } else if (!/^runcmd\s*:\s*(?:#.*)?$/.test(header)) {
            invalid("La sección runcmd no usa una lista YAML en bloque compatible.");
        }
        insertion = lines.length;
        for (let i = start + 1; i < lines.length; i++) {
            // La secuencia de YAML también admite elementos sin sangría.
            if (/^[^\s#-]/.test(lines[i])) { insertion = i; break; }
        }
        const firstEntry = lines.slice(start + 1, insertion).find(line => /^\s*-\s/.test(line));
        indent = firstEntry ? firstEntry.match(/^\s*/)[0] : "  ";
        while (insertion > start + 1 && lines[insertion - 1].trim() === "") insertion--;
    }
    const block = [
        `${indent}${begin}`,
        ...firstBootCommands(account).map(command => `${indent}- ${JSON.stringify(command)}`),
        `${indent}${end}`,
    ];
    lines.splice(insertion, 0, ...block);
    return lines.join(newline).replace(/(?:\r?\n)*$/, newline);
}

// Sólo para imágenes nuevas: si se eligió contraseña local y no se ha
// configurado ninguna clave SSH, permite el acceso con esa misma contraseña.
// Las imágenes con autenticación de llave conservan su elección de Imager.
function enableSshAuthentication(userData, account) {
    if (!configuredAccount(userData, account)) invalid("Primero configura la cuenta local en Imager.");
    if (/^\s*ssh_authorized_keys\s*:/m.test(userData)) return userData;
    const accounts = [...userData.matchAll(/^\s*(?:-\s*)?name\s*:\s*["']?([a-z_][a-z0-9_-]*)["']?\s*$/gm)];
    if (accounts.length !== 1 || accounts[0][1] !== account || !/^\s*passwd\s*:\s*["']?\$[1256y]\$/m.test(userData) || /^\s*lock_passwd\s*:\s*true\s*$/m.test(userData)) return userData;
    const newline = userData.includes("\r\n") ? "\r\n" : "\n";
    if (/^ssh_pwauth[ \t]*:/m.test(userData)) return userData.replace(/^ssh_pwauth[ \t]*:[ \t]*(?:false|true)(?=[ \t]*(?:#.*)?\r?$)/m, "ssh_pwauth: true");
    const end = /^\.\.\.[ \t]*\r?$/m.exec(userData);
    if (end) return userData.slice(0,end.index) + "ssh_pwauth: true" + newline + userData.slice(end.index);
    return userData.trimEnd() + newline + "ssh_pwauth: true" + newline;
}

function addSshPublicKey(userData, account, publicKey) {
    const key=publicKey.trim();
    if (!/^ssh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]+)?$/.test(key) || key.length>1024) invalid("Selecciona una llave pública SSH Ed25519 (.pub) válida.");
    if (!configuredAccount(userData,account)) invalid("La cuenta local no coincide con la llave SSH.");
    if (userData.split(/\r?\n/).some(line=>[ `- ${key}`, `- ${JSON.stringify(key)}` ].includes(line.trim()))) return userData;
    if (/^\s*ssh_authorized_keys\s*:/m.test(userData)) invalid("Imager ya contiene otra llave pública; se conserva su configuración.");
    const listAccount = new RegExp(`^([ \\t]*)-\\s+name:\\s*["']?${account}["']?[ \\t]*\\r?$`,"m").exec(userData);
    const defaultAccount = /^user:[ \t]*\r?$/m.test(userData) ? new RegExp(`^([ \\t]+)name:\\s*["']?${account}["']?[ \\t]*\\r?$`,"m").exec(userData) : null;
    const accountLine = listAccount || defaultAccount;
    if (!accountLine) invalid("La cuenta de Imager no utiliza un bloque de usuario compatible con la llave pública.");
    const newline=userData.includes("\r\n")?"\r\n":"\n";
    const indent=accountLine[1]+(listAccount?"  ":"");
    return userData.replace(accountLine[0],()=>accountLine[0].replace(/\r$/,"")+newline+indent+"ssh_authorized_keys:"+newline+indent+"  - "+JSON.stringify(key)+(newline==="\r\n"?"\r":""));
}

function configuredAccount(userData, account) {
    const lines = userData.split(/\r?\n/);
    let userSection = false;
    for (const line of lines) {
        if (/^users?\s*:/.test(line)) { userSection = true; continue; }
        if (/^[^\s#-]/.test(line)) userSection = false;
        if (!userSection) continue;
        const match = line.match(/^\s*(?:-\s*)?name\s*:\s*(?:"([^"\n]+)"|'([^'\n]+)'|([a-z_][a-z0-9_-]*))\s*(?:#.*)?$/);
        if (match && (match[1] ?? match[2] ?? match[3]) === account) return true;
    }
    return false;
}

function readCredential(filename, {acceptedVersions=[version]}={}) {
    const bytes = fs.readFileSync(filename);
    const text = bytes.toString("utf8");
    const values = Object.create(null);
    const allowed = new Set(["DEVICE_ID","GATEWAY_SHARED_SECRET","GATEWAY_ASSIGNED_IP","PORT","GATEWAY_PROVISIONING","GATEWAY_VERSION","NETWORK_MODE","NETWORK_PREFIX","NETWORK_GATEWAY","NETWORK_DNS","API_URL"]);
    for (const line of text.split(/\r?\n/)) {
        if (!line.trim() || line.startsWith("#")) continue;
        const match = line.match(/^([A-Z_][A-Z0-9_]*)=([^\u0000-\u001f]*)$/);
        if (!match || !allowed.has(match[1]) || Object.hasOwn(values, match[1])) invalid("Configuración individual inválida; vuelve a descargarla desde Gateways.");
        values[match[1]] = match[2];
    }
    const valid = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(values.DEVICE_ID ?? "") &&
        /^[a-f0-9]{64}$/i.test(values.GATEWAY_SHARED_SECRET ?? "") &&
        isIPv4(values.GATEWAY_ASSIGNED_IP ?? "") &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(values.GATEWAY_ASSIGNED_IP) &&
        values.GATEWAY_PROVISIONING === "true" && acceptedVersions.includes(values.GATEWAY_VERSION);
    if (!valid) invalid("La configuración no es una credencial administrada válida para esta versión.");
    const port = Number(values.PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) invalid("Puerto de gateway inválido.");
    let url;
    try { url = new URL(values.API_URL); } catch { invalid("URL del backend inválida."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/gateway")) invalid("La URL del backend debe terminar en /gateway, sin credenciales.");
    if (url.hostname === "localhost" || url.hostname === "[::1]" || url.hostname.startsWith("127.")) invalid("La Raspberry necesita la IP o nombre del backend accesible desde la red, no localhost.");
    if (!["dhcp", "static"].includes(values.NETWORK_MODE ?? "dhcp")) invalid("Modo de red inválido.");
    if (values.NETWORK_MODE === "static" && (!isIPv4(values.NETWORK_GATEWAY ?? "") || !isIPv4(values.NETWORK_DNS ?? "") || !/^(?:[89]|1\d|2\d|30)$/.test(values.NETWORK_PREFIX ?? ""))) invalid("Configuración IPv4 fija incompleta.");
    if (values.NETWORK_MODE === "static") {
        const toInt = ip => ip.split(".").reduce((result, part) => result * 256 + Number(part),0) >>> 0;
        const mask = (0xffffffff << (32 - Number(values.NETWORK_PREFIX))) >>> 0;
        const address = toInt(values.GATEWAY_ASSIGNED_IP), gateway = toInt(values.NETWORK_GATEWAY);
        const network = (address & mask) >>> 0, broadcast = (network | (~mask)) >>> 0;
        if (((gateway & mask) >>> 0) !== network || address === gateway || [network,broadcast].includes(address) || [network,broadcast].includes(gateway)) invalid("La IPv4 fija y la puerta de enlace no corresponden a una subred válida.");
    }
    return { bytes, deviceId:values.DEVICE_ID, ip:values.GATEWAY_ASSIGNED_IP, version:values.GATEWAY_VERSION, network:values.NETWORK_MODE ?? "dhcp" };
}

function validateBootfs(directory, allowDirectory = false) {
    const root = fs.realpathSync(directory);
    if (process.platform === "win32" && !allowDirectory) {
        if (!/^[a-z]:\\$/i.test(root) || root.toUpperCase() === `${process.env.SystemDrive || "C:"}\\`.toUpperCase()) invalid("Especifica únicamente la raíz de la microSD bootfs; no se acepta la unidad de sistema.");
    }
    for (const name of ["cmdline.txt", "config.txt", "user-data", "meta-data", "network-config", "issue.txt"]) {
        const filename = path.join(root,name);
        if (!fs.existsSync(filename) || !fs.statSync(filename).isFile()) invalid(`No parece una partición bootfs Trixie: falta ${name}.`);
    }
    const issue = fs.readFileSync(path.join(root,"issue.txt"),"utf8");
    if (!issue.includes("Raspberry Pi reference")) invalid("Imagen Raspberry Pi OS no reconocida.");
    return root;
}

function treeFiles(directory, prefix = "") {
    const result = [];
    for (const item of fs.readdirSync(directory,{withFileTypes:true})) {
        const relative = path.join(prefix,item.name);
        const target = path.join(directory,item.name);
        if (item.isSymbolicLink()) invalid("El paquete contiene un enlace simbólico inesperado.");
        if (item.isDirectory()) result.push(...treeFiles(target,relative));
        else if (item.isFile()) result.push(relative);
        else invalid("El paquete contiene un tipo de archivo no admitido.");
    }
    return result.sort();
}

function equalTree(source, target) {
    const a = treeFiles(source), b = treeFiles(target);
    return JSON.stringify(a) === JSON.stringify(b) && a.every(file => hash(fs.readFileSync(path.join(source,file))) === hash(fs.readFileSync(path.join(target,file))));
}

function verifyRelease(archive) {
    if (hash(fs.readFileSync(archive)) !== archiveHash) invalid("El ZIP no coincide con el paquete revisado para esta versión.");
}

function extractRelease(archive, temporary) {
    verifyRelease(archive);
    const extraction = process.platform === "win32"
        ? spawnSync("tar.exe", ["-xf", path.resolve(archive), "-C", temporary], { encoding: "utf8", timeout: 120000, windowsHide: true })
        : spawnSync("unzip", ["-q", path.resolve(archive), "-d", temporary], { encoding: "utf8", timeout: 120000, windowsHide: true });
    if (extraction.status !== 0) invalid("No se pudo extraer el ZIP de casino-node.");
    const source = path.join(temporary,"casino-node");
    const files = treeFiles(source).map(file => file.split(path.sep).join("/"));
    const manifest = fs.readFileSync(path.join(source, "SHA256SUMS"), "utf8").trimEnd().split("\n").map(line => {
        const match = /^([a-f0-9]{64})  ([\w./-]+)$/.exec(line);
        if (!match || match[2].split("/").some(part => !part || part === ".." || part === ".") || match[2] === ".env") invalid("Manifiesto del paquete inválido.");
        return [match[2], match[1]];
    });
    if (files.length !== release.files || manifest.length + 1 !== files.length || new Set(manifest.map(([file])=>file)).size !== manifest.length || !manifest.every(([file,expected]) => files.includes(file) && hash(fs.readFileSync(path.join(source,file))) === expected) || JSON.parse(fs.readFileSync(path.join(source,"package.json"),"utf8")).version !== version) invalid("El contenido del paquete no coincide con el manifiesto.");
    return source;
}

function enableSshMarker(root) {
    const marker = path.join(root, "ssh");
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, "", {flag:"wx"});
    else if (!fs.lstatSync(marker).isFile()) invalid("El marcador SSH existente no es un archivo regular.");
    return fs.existsSync(marker);
}

function prepareMicrosd({ bootfs, account = "casino", archive = path.join(sourceRoot,`casino-node-v${version}.zip`), config, sshPublicKey, tft = false, apply = false, allowDirectory = false }) {
    if (!validAccount(account)) invalid("Usuario de Raspberry inválido.");
    const root = validateBootfs(bootfs,allowDirectory);
    verifyRelease(archive);
    const userDataFile = path.join(root,"user-data");
    const original = fs.readFileSync(userDataFile,"utf8");
    if (!configuredAccount(original,account)) invalid(`Configura primero el usuario ${account} en Raspberry Pi Imager; no se modificará user-data.`);
    const withKey = sshPublicKey ? addSshPublicKey(original, account, fs.readFileSync(sshPublicKey, "utf8")) : original;
    const updated = appendFirstBoot(enableSshAuthentication(withKey, account), account);
    const statusSource=fs.readFileSync(path.join(__dirname,"casino-ip-estado.sh"),"utf8").replace(/\r\n/g,"\n");
    const statusFile=path.join(root,"casino-ip-estado.sh");
    const oldStatus=fs.existsSync(statusFile)?fs.readFileSync(statusFile,"utf8"):null;
    const replacesStatus=oldStatus!==null && oldStatus!==statusSource;
    if(replacesStatus && hash(Buffer.from(oldStatus.replace(/\r\n/g,"\n")))!=="5e6d02634a43ea41d3bc25ffd4e369945fec7dbddf14abfd2872306b2947f041") invalid("Ya existe otra pantalla de estado IP; no se reemplaza.");
    const progressSource=fs.readFileSync(path.join(__dirname,"casino-instalar-con-estado.sh"),"utf8").replace(/\r\n/g,"\n");
    const progressFile=path.join(root,"casino-instalar-con-estado.sh");
    if(fs.existsSync(progressFile) && fs.readFileSync(progressFile,"utf8")!==progressSource) invalid("Existe otro ayudante de instalación; no se reemplaza.");
    const bootConfigFile=path.join(root,"config.txt");
    const bootConfig=fs.readFileSync(bootConfigFile,"utf8");
    const overlay="dtoverlay=piscreen,drm,rotate=0,speed=16000000";
    let updatedBootConfig=bootConfig;
    if(tft){
        if(!fs.existsSync(path.join(root,"overlays","piscreen.dtbo"))) invalid("La imagen no incluye el controlador piscreen.");
        const active=bootConfig.split(/\r?\n/).filter(line=>/^\s*dtoverlay=(piscreen|ili9486|ads7846)\b/.test(line));
        if(active.length>1 || (active.length===1 && active[0].trim()!==overlay)) invalid("Ya existe otra configuración TFT activa; no se reemplaza.");
        if(!active.length) updatedBootConfig=bootConfig.trimEnd()+`\n\n[all]\n# CasinoWallet TFT GPIO 3.5\n${overlay}\n`;
    }
    const credential = config ? readCredential(config) : null;
    const credentialFile = path.join(root,"casino-node.env");
    if (fs.existsSync(credentialFile) && (!credential || !fs.readFileSync(credentialFile).equals(credential.bytes))) invalid("Ya existe otra configuración individual en la microSD; no se sobrescribirá.");
    const plan = {root,version,account,mode:credential ? "dispositivo" : "maestra-sin-credencial",deviceId:credential?.deviceId ?? null,ip:credential?.ip ?? null,cloudInit:"primer arranque",ssh:true,pantalla:tft?"TFT GPIO piscreen":"configuración original",apply};
    if (!apply) return plan;

    const temporary = fs.mkdtempSync(path.join(os.tmpdir(),"casino-sd-"));
    try {
        const source = extractRelease(archive,temporary);
        const target = path.join(root,"casino-node");
        const template = fs.readFileSync(path.join(source,"scripts","casino-node-firstboot.service"),"utf8");
        const oldUnit = template.replace(/^(ExecStart=\/usr\/bin\/bash \/boot\/firmware\/casino-node\/scripts\/instalar-casino-node\.sh )casino$/m,`$1${account}`);
        if (!oldUnit.includes(`instalar-casino-node.sh ${account}`)) invalid("No se pudo personalizar la unidad de primer arranque.");
        const newUnit=oldUnit.replace("/boot/firmware/casino-node/scripts/instalar-casino-node.sh","/boot/firmware/casino-instalar-con-estado.sh");
        const unitFile = path.join(root,"casino-node-firstboot.service");
        const unit=fs.existsSync(unitFile)?fs.readFileSync(unitFile,"utf8"):newUnit;
        if(unit!==newUnit && unit!==oldUnit) invalid("Existe una unidad de primer arranque diferente; no se reemplazará.");
        if (fs.existsSync(target) && !equalTree(source,target)) invalid("La carpeta casino-node existente es distinta; se conserva intacta.");
        const backup = path.join(root,"user-data.casino-original");
        if (updated !== original && fs.existsSync(backup) && fs.readFileSync(backup,"utf8") !== original) invalid("Existe un respaldo previo distinto de user-data; no se sobrescribirá.");
        const bootBackup=path.join(root,"config.txt.casino-original");
        if(updatedBootConfig!==bootConfig && fs.existsSync(bootBackup) && fs.readFileSync(bootBackup,"utf8")!==bootConfig) invalid("Existe otro respaldo de config.txt; no se sobrescribe.");
        if (!fs.existsSync(target)) {
            const staging = path.join(root,`.casino-node-${randomUUID()}`);
            fs.cpSync(source,staging,{recursive:true,errorOnExist:true,force:false});
            fs.renameSync(staging,target);
        }
        if (!fs.existsSync(unitFile)) fs.writeFileSync(unitFile,unit,{flag:"wx"});
        if (!fs.existsSync(statusFile)) fs.writeFileSync(statusFile,statusSource,{flag:"wx"});
        else if(replacesStatus){
            const statusBackup=statusFile+".antes-loading";
            if(fs.existsSync(statusBackup) && fs.readFileSync(statusBackup,"utf8")!==oldStatus) invalid("Existe otro respaldo de pantalla, no se reemplaza.");
            if(!fs.existsSync(statusBackup)) fs.writeFileSync(statusBackup,oldStatus,{flag:"wx"});
            const staging=statusFile+`.${randomUUID()}.tmp`;
            fs.writeFileSync(staging,statusSource,{flag:"wx"});fs.renameSync(staging,statusFile);
        }
        if(!fs.existsSync(progressFile)) fs.writeFileSync(progressFile,progressSource,{flag:"wx"});
        if (credential && !fs.existsSync(credentialFile)) fs.writeFileSync(credentialFile,credential.bytes,{flag:"wx"});
        if(updatedBootConfig!==bootConfig){
            if(!fs.existsSync(bootBackup)) fs.writeFileSync(bootBackup,bootConfig,{flag:"wx"});
            const file=path.join(root,`config.txt.${randomUUID()}.tmp`);
            fs.writeFileSync(file,updatedBootConfig,{flag:"wx"});
            fs.renameSync(file,bootConfigFile);
        }
        if (updated !== original) {
            if (!fs.existsSync(backup)) fs.writeFileSync(backup,original,{flag:"wx"});
            const file = path.join(root,`user-data.${randomUUID()}.tmp`);
            fs.writeFileSync(file,updated,{flag:"wx"});
            fs.renameSync(file,userDataFile);
        }
        if (!equalTree(source,target) || fs.readFileSync(userDataFile,"utf8") !== updated || fs.readFileSync(unitFile,"utf8") !== unit || fs.readFileSync(statusFile,"utf8")!==statusSource ||fs.readFileSync(progressFile,"utf8")!==progressSource) invalid("No se pudo verificar la preparación de la microSD.");
        if (credential && !fs.readFileSync(credentialFile).equals(credential.bytes)) invalid("La configuración individual no coincide con el archivo descargado.");
        if(fs.readFileSync(bootConfigFile,"utf8")!==updatedBootConfig) invalid("No se pudo verificar config.txt.");
        if (!enableSshMarker(root)) invalid("No se pudo habilitar SSH en bootfs.");
        return {...plan,verified:true,files:treeFiles(target).length};
    } finally {
        // Sólo se elimina la carpeta temporal creada por esta ejecución.
        if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("casino-sd-")) fs.rmSync(temporary,{recursive:true,force:true});
    }
}

if (require.main === module) {
    try {
        const args = process.argv.slice(2), options = {};
        while (args.length) {
            const key = args.shift();
            if (key === "--aplicar") options.apply = true;
            else if (key === "--pantalla-tft") options.tft = true;
            else if (["--bootfs","--usuario","--zip","--config","--llave-ssh"].includes(key)) {
                const value = args.shift();
                if (!value || value.startsWith("--")) invalid(`Falta el valor de ${key}.`);
                options[({"--bootfs":"bootfs","--usuario":"account","--zip":"archive","--config":"config","--llave-ssh":"sshPublicKey"})[key]] = value;
            } else invalid(`Opción desconocida: ${key}`);
        }
        if (!options.bootfs) invalid("Uso: node scripts/preparar-microsd.cjs --bootfs D:\\ [--usuario casino] [--config archivo.env] [--aplicar]");
        console.log(JSON.stringify(prepareMicrosd(options),null,2));
        if (!options.apply) console.log("Simulación solamente. Usa --aplicar después de confirmar la unidad.");
    } catch (error) {
        console.error(error.message);
        process.exitCode=1;
    }
}

module.exports = { appendFirstBoot, configuredAccount, enableSshAuthentication, addSshPublicKey, prepareMicrosd, readCredential, validateBootfs, treeFiles, equalTree, extractRelease, verifyRelease, enableSshMarker, release };
