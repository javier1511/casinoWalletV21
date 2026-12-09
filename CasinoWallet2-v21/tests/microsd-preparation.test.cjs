"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { appendFirstBoot, configuredAccount, prepareMicrosd, readCredential, enableSshAuthentication, addSshPublicKey, release } = require("../scripts/preparar-microsd.cjs");
const { updateIpStatus } = require("../scripts/actualizar-estado-ip.cjs");
const { updateMicrosd } = require("../scripts/actualizar-microsd.cjs");
const { updateLockVersion } = require("../scripts/versionar-casino-node.cjs");

const bash = process.platform === "win32" ? path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe") : "/bin/bash";

test("versionar cambia solo la metadata y nunca modifica la integridad de una dependencia",()=>{
    const old={name:"casino-node-gateway",version:"2.0.0-rc.8",packages:{"":{version:"2.0.0-rc.8"},"node_modules/fixture":{version:"1.0.0",integrity:"sha512-exampleRC8SVBQU0w=="}}};
    const next=updateLockVersion(old,"2.0.0-rc.10");
    assert.equal(next.version,"2.0.0-rc.10");
    assert.equal(next.packages[""].version,"2.0.0-rc.10");
    assert.deepEqual(next.packages["node_modules/fixture"],old.packages["node_modules/fixture"]);
    assert.equal(old.version,"2.0.0-rc.8");
});

test("estado IP conserva la ventana hasta calibracion o kiosco realmente autorizado", {skip:!fs.existsSync(bash)}, () => {
    const result=spawnSync(bash,["-c",`
source scripts/casino-ip-estado.sh
installed=scripts/casino-ip-estado.sh
propiedad() { printf active; }
calibrando() { return 1; }
kiosco_abierto() { return 0; }
autorizacion() { printf MACHINE_ASSIGNMENT_REQUIRED; }
if ceder_pantalla; then exit 1; fi
estado_instalacion
autorizacion() { printf HEARTBEAT_UNAVAILABLE; }
if ceder_pantalla; then exit 2; fi
estado_instalacion
autorizacion() { printf AUTHORIZATION_EXPIRED; }
estado_instalacion
autorizacion() { printf AUTHORIZED; }
kiosco_abierto() { return 1; }
if ceder_pantalla; then exit 3; fi
kiosco_abierto() { return 0; }
ceder_pantalla || exit 4
autorizacion() { printf WAITING_FOR_AUTHORIZATION; }
calibrando() { return 0; }
ceder_pantalla || exit 5
ip() { printf '2: eth0    inet 192.168.1.68/24 scope global eth0\\n3: wlan0    inet 192.168.100.10/24 scope global wlan0\\n'; }
direcciones_ip
`],{cwd:path.join(__dirname,".."),encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/PENDIENTE DE ASIGNACION/);
    assert.match(result.stdout,/SIN CONEXION CON EL BACKEND/);
    assert.match(result.stdout,/SIN AUTORIZACION VIGENTE/);
    assert.match(result.stdout,/eth0: 192\.168\.1\.68/);
    assert.match(result.stdout,/wlan0: 192\.168\.100\.10/);
});

const source = "#cloud-config\nhostname: test-pi\nuser:\n  name: casino\n  passwd: '$6$fixture-only$not-a-real-password'\nruncmd:\n - [ systemctl, enable, ssh ]\nwrite_files:\n - path: /etc/example\n   content: existing\n";
const credential = (deviceId = "raspberry-test-003") => [
    `DEVICE_ID=${deviceId}`,
    `GATEWAY_SHARED_SECRET=${"a".repeat(64)}`,
    "GATEWAY_ASSIGNED_IP=192.168.50.120", "PORT=3001", "GATEWAY_PROVISIONING=true", `GATEWAY_VERSION=${release.version}`, "NETWORK_MODE=dhcp", "API_URL=http://192.168.50.10:3000/gateway", "",
].join("\n");

test("preserva personalización Imager y agrega comandos al final de runcmd", () => {
    const result = appendFirstBoot(source,"casino");
    assert.equal(configuredAccount(source,"casino"),true);
    assert.equal(configuredAccount(source,"otro"),false);
    assert.ok(result.includes("passwd: '$6$fixture-only$not-a-real-password'"));
    assert.ok(result.indexOf("[ systemctl, enable, ssh ]") < result.indexOf("BEGIN CASINOWALLET"));
    assert.ok(result.indexOf("END CASINOWALLET") < result.indexOf("write_files:"));
    assert.match(result,/SUDO_USER=casino/);
    assert.match(result,/casino-ip-estado\.sh","--instalar/);
    assert.match(result,/systemctl","enable","--now","ssh\.service/);
    assert.equal(appendFirstBoot(result,"casino"),result);
    const previous=result.split("\n").filter(line=>!line.includes("casino-ip-estado.sh")).join("\n");
    assert.equal(appendFirstBoot(previous,"casino"),previous);
    assert.throws(()=>appendFirstBoot(result,"otro"),/otro usuario/);
});

test("habilita acceso SSH con contraseña existente en una tarjeta nueva y conserva autenticación por llave", () => {
    const password = source + "ssh_pwauth: false\n";
    assert.match(enableSshAuthentication(password,"casino"),/^ssh_pwauth: true$/m);
    const key = password + "ssh_authorized_keys:\n  - ssh-ed25519 fixture-test-key\n";
    assert.equal(enableSshAuthentication(key,"casino"),key);
    const noPassword = source.replace(/^.*passwd:.*\n/m,"") + "ssh_pwauth: false\n";
    assert.equal(enableSshAuthentication(noPassword,"casino"),noPassword);
});

test("añade una llave pública únicamente a la cuenta local sin cambiar contraseña e identidad",()=>{
    const image="#cloud-config\nusers:\n  - name: casino\n    passwd: '$6$demo$not-real'\nssh_pwauth: true\n";
    const key="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestOnlyExample laptop-fixture";
    const updated=addSshPublicKey(image,"casino",key);
    assert.match(updated,/  - name: casino\n    ssh_authorized_keys:\n      - "ssh-ed25519 /);
    assert.match(updated,/passwd: '\$6\$demo\$not-real'/);
    assert.match(updated,/ssh_pwauth: true/);
    assert.equal(addSshPublicKey(updated,"casino",key),updated);
    assert.throws(()=>addSshPublicKey(updated,"casino",key+"-different"),/otra llave/);
    assert.throws(()=>addSshPublicKey(image,"casino","private key"),/válida/);
    const imager="#cloud-config\nuser:\n  name: \"casino\"\n  passwd: '$6$demo$not-real'\nssh_pwauth: true\n";
    assert.match(addSshPublicKey(imager,"casino",key),/  name: "casino"\n  ssh_authorized_keys:\n    - "ssh-ed25519 /);
});

test("agrega runcmd ausente y soporta lista YAML sin sangría", () => {
    const plain="#cloud-config\nuser:\n name: casino\n";
    assert.match(appendFirstBoot(plain,"casino"),/\nruncmd:\n  # BEGIN/);
    const indentless=plain+"runcmd:\n- echo primero\nfinal_message: listo\n";
    const output=appendFirstBoot(indentless,"casino");
    assert.match(output,/runcmd:\n- echo primero\n# BEGIN/);
    assert.match(output,/END CASINOWALLET FIRSTBOOT\nfinal_message: listo/);
    assert.match(appendFirstBoot(plain+"runcmd: []\n","casino"),/runcmd:\s*\n  # BEGIN/);
    assert.throws(()=>appendFirstBoot(plain+"runcmd: [[echo, hello]]\n","casino"),/lista YAML/);
});

test("prepara una tarjeta simulada, permite añadir credencial después y no sobrescribe otra", () => {
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),"casino-sd-test-"));
    try {
        const boot=path.join(directory,"bootfs");fs.mkdirSync(boot);
        for (const name of ["cmdline.txt","config.txt","meta-data","network-config"]) fs.writeFileSync(path.join(boot,name),"fixture\n");
        fs.writeFileSync(path.join(boot,"issue.txt"),"Raspberry Pi reference fixture\n");
        fs.writeFileSync(path.join(boot,"user-data"),source);
        fs.mkdirSync(path.join(boot,"overlays"));
        fs.writeFileSync(path.join(boot,"overlays","piscreen.dtbo"),"fixture");
        const options={bootfs:boot,allowDirectory:true,account:"casino",tft:true};
        const preview=prepareMicrosd(options);
        assert.equal(preview.mode,"maestra-sin-credencial");
        assert.equal(fs.existsSync(path.join(boot,"casino-node")),false);
        const result=prepareMicrosd({...options,apply:true});
        assert.equal(result.verified,true);
        assert.equal(result.files,release.files);
        assert.equal(fs.readFileSync(path.join(boot,"ssh"),"utf8"),"");
        assert.match(fs.readFileSync(path.join(boot,"user-data"),"utf8"),/ssh_pwauth: true/);
        assert.ok(fs.existsSync(path.join(boot,"casino-node","display","LoyaltyScreen.js")));
        assert.ok(fs.existsSync(path.join(boot,"casino-node","gateway","display","loyaltyDisplay.service.js")));
        assert.equal(fs.existsSync(path.join(boot,"casino-node.env")),false);
        assert.match(fs.readFileSync(path.join(boot,"config.txt"),"utf8"),/dtoverlay=piscreen,drm,rotate=0,speed=16000000/);
        assert.equal(fs.readFileSync(path.join(boot,"config.txt.casino-original"),"utf8"),"fixture\n");
        assert.equal(fs.readFileSync(path.join(boot,"user-data.casino-original"),"utf8"),source);
        assert.ok(fs.existsSync(path.join(boot,"casino-node","scripts","instalar-casino-node.sh")));
        assert.ok(fs.existsSync(path.join(boot,"casino-node","scripts","actualizar-casino-node.sh")));
        assert.ok(fs.existsSync(path.join(boot,"casino-node","SHA256SUMS")));
        assert.equal(fs.existsSync(path.join(boot,"casino-node",".env")),false);
        assert.ok(fs.existsSync(path.join(boot,"casino-ip-estado.sh")));
        assert.match(fs.readFileSync(path.join(boot,"casino-ip-estado.sh"),"utf8"),/Sin limite de tiempo/);
        assert.ok(fs.existsSync(path.join(boot,"casino-instalar-con-estado.sh")));
        assert.match(fs.readFileSync(path.join(boot,"casino-node-firstboot.service"),"utf8"),/ExecStart=.*casino-instalar-con-estado\.sh casino/);
        assert.match(fs.readFileSync(path.join(boot,"casino-ip-estado.sh"),"utf8"),/ERROR DE INSTALACION/);
        const file=path.join(directory,"individual.env");fs.writeFileSync(file,credential());
        assert.equal(readCredential(file).deviceId,"raspberry-test-003");
        fs.writeFileSync(file,credential().replace("NETWORK_MODE=dhcp","NETWORK_MODE=static\nNETWORK_PREFIX=24\nNETWORK_GATEWAY=192.168.50.1\nNETWORK_DNS=192.168.50.1"));
        assert.equal(readCredential(file).network,"static");
        fs.writeFileSync(file,fs.readFileSync(file,"utf8").replace("NETWORK_GATEWAY=192.168.50.1","NETWORK_GATEWAY=192.168.51.1"));
        assert.throws(()=>readCredential(file),/subred válida/);
        fs.writeFileSync(file,credential().replace("192.168.50.10:3000","localhost:3000"));
        assert.throws(()=>readCredential(file),/no localhost/);
        fs.writeFileSync(file,credential()+"JWT_SECRET=not-a-real-secret\n");
        assert.throws(()=>readCredential(file),/individual inválida/);
        fs.writeFileSync(file,credential());
        const ready=prepareMicrosd({...options,config:file,apply:true});
        assert.equal(ready.mode,"dispositivo");
        assert.equal(ready.verified,true);
        assert.equal(fs.readFileSync(path.join(boot,"casino-node.env"),"utf8"),credential());
        assert.equal(prepareMicrosd({...options,config:file,apply:true}).verified,true);
        fs.writeFileSync(file,credential("otra-raspberry"));
        assert.throws(()=>prepareMicrosd({...options,config:file,apply:true}),/otra configuración/);
        assert.equal(fs.readFileSync(path.join(boot,"casino-node.env"),"utf8"),credential());
    } finally {fs.rmSync(directory,{recursive:true,force:true});}
});

test("actualiza una tarjeta instalada con versión integral y guarda carpetas históricas sin alterar identidad", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "casino-sd-upgrade-test-"));
    try {
        for (const name of ["cmdline.txt","config.txt","meta-data","network-config"]) fs.writeFileSync(path.join(directory,name),"fixture\n");
        fs.writeFileSync(path.join(directory,"issue.txt"),"Raspberry Pi reference fixture\n");
        fs.writeFileSync(path.join(directory,"user-data"),source+"ssh_pwauth: false\n");
        const oldCredential = credential().replace(release.version,"2.0.0-rc.4");
        fs.writeFileSync(path.join(directory,"casino-node.env"),oldCredential);
        const previous = path.join(directory,"casino-node");
        fs.mkdirSync(previous);
        fs.writeFileSync(path.join(previous,"package.json"),JSON.stringify({version:"2.0.0-rc.4"}));
        fs.writeFileSync(path.join(previous,".env"),"NOT_A_REAL_SECRET=legacy\n");
        fs.mkdirSync(path.join(directory,"casino-parche-puntos"));
        fs.writeFileSync(path.join(directory,"casino-ip-estado.sh"),"old script\n");
        const options = {bootfs:directory,allowDirectory:true};
        assert.equal(updateMicrosd(options).previousVersion,"2.0.0-rc.4");
        assert.equal(fs.existsSync(path.join(directory,"ssh")),false);
        const result=updateMicrosd({...options,apply:true});
        assert.equal(result.verified,true);
        assert.equal(result.legacyFolders,1);
        assert.equal(fs.existsSync(path.join(directory,"casino-parche-puntos")),false);
        assert.ok(fs.existsSync(path.join(directory,result.backup,"casino-parche-puntos")));
        assert.ok(fs.existsSync(path.join(directory,result.backup,"casino-node",".env")));
        assert.equal(fs.existsSync(path.join(previous,".env")),false);
        assert.equal(JSON.parse(fs.readFileSync(path.join(previous,"package.json"),"utf8")).version,release.version);
        assert.equal(fs.readFileSync(path.join(directory,"casino-node.env"),"utf8"),oldCredential);
        assert.equal(fs.readFileSync(path.join(directory,"user-data"),"utf8"),source+"ssh_pwauth: false\n");
        assert.equal(fs.readFileSync(path.join(directory,"ssh"),"utf8"),"");
        assert.equal(updateMicrosd({...options,apply:true}).already,true);
    } finally {fs.rmSync(directory,{recursive:true,force:true});}
});

test("reprovisiona una credencial de la misma tarjeta de forma explícita, verificada y reversible", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "casino-sd-reprovision-test-"));
    try {
        const boot = path.join(directory, "bootfs");
        fs.mkdirSync(boot);
        const protectedFiles = ["cmdline.txt", "config.txt", "meta-data", "network-config", "user-data"];
        for (const name of protectedFiles) fs.writeFileSync(path.join(boot, name), name === "user-data" ? source : `${name}\n`);
        fs.writeFileSync(path.join(boot, "issue.txt"), "Raspberry Pi reference fixture\n");
        const configuration = path.join(boot, "casino-node.env");
        const oldCredential = credential().replace(release.version, "2.0.0-rc.4");
        fs.writeFileSync(configuration, oldCredential);
        fs.mkdirSync(path.join(boot, "casino-node"));
        fs.writeFileSync(path.join(boot, "casino-node", "package.json"), JSON.stringify({version:"2.0.0-rc.4"}));
        const options = {bootfs:boot,allowDirectory:true};
        updateMicrosd({...options,apply:true});
        assert.equal(fs.readFileSync(configuration,"utf8"),oldCredential);

        const newFile = path.join(directory, "casino-node (1).env");
        const newCredential = credential().replace("a".repeat(64), "b".repeat(64))
            .replace("192.168.50.120", "192.168.50.121").replace("192.168.50.10:3000", "192.168.50.12:4000");
        const explicit = {...options,config:newFile,reprovision:true};
        fs.writeFileSync(newFile, newCredential);
        const entries = fs.readdirSync(boot).sort();
        const preview = updateMicrosd(explicit);
        assert.equal(preview.credential.deviceId, "raspberry-test-003");
        assert.equal(preview.credential.previousIp, "192.168.50.120");
        assert.equal(preview.credential.ip, "192.168.50.121");
        assert.equal(preview.credential.changed, true);
        assert.equal(preview.preservesSystemConfiguration, true);
        assert.equal(preview.requiresLinuxReprovision, true);
        assert.match(preview.linuxCommand, /actualizar-casino-node\.sh casino --reprovisionar$/);
        assert.doesNotMatch(JSON.stringify(preview), /GATEWAY_SHARED_SECRET|a{64}|b{64}/);
        assert.deepEqual(fs.readdirSync(boot).sort(), entries);
        assert.equal(fs.readFileSync(configuration,"utf8"),oldCredential);
        assert.throws(() => updateMicrosd({...options,config:newFile}), /--reprovisionar/);
        assert.throws(() => updateMicrosd({...options,reprovision:true}), /--config/);

        fs.writeFileSync(newFile, newCredential.replace(release.version, "2.0.0-rc.4"));
        assert.equal(updateMicrosd(explicit).credential.version, "2.0.0-rc.4");
        fs.writeFileSync(newFile, newCredential.replace(release.version, release.version.replace(/\d+$/, rc => String(Number(rc) + 1))));
        assert.throws(() => updateMicrosd({...explicit,apply:true}), /credencial administrada válida/);
        fs.writeFileSync(newFile, newCredential.replace("raspberry-test-003", "otra-raspberry"));
        assert.throws(() => updateMicrosd({...explicit,apply:true}), /otro Device ID/);
        fs.writeFileSync(newFile, newCredential + "JWT_SECRET=fixture\n");
        assert.throws(() => updateMicrosd({...explicit,apply:true}), /individual inválida/);
        fs.writeFileSync(newFile, newCredential);
        const originalCopy = path.join(directory, "original.env");
        fs.renameSync(configuration, originalCopy);
        assert.throws(() => updateMicrosd({...explicit,apply:true}), /Restaura su copia original/);
        fs.renameSync(originalCopy, configuration);
        assert.deepEqual(fs.readdirSync(boot).sort(), entries);

        // Un fallo en la fase final restaura también la credencial anterior.
        const marker = path.join(boot, "ssh");
        fs.unlinkSync(marker);
        fs.mkdirSync(marker);
        assert.throws(() => updateMicrosd({...explicit,apply:true}), /marcador SSH/);
        assert.equal(fs.readFileSync(configuration, "utf8"), oldCredential);
        assert.equal(JSON.parse(fs.readFileSync(path.join(boot, "casino-node", "package.json"), "utf8")).version, release.version);
        for (const folder of fs.readdirSync(boot).filter(name => name.startsWith(".casino-version-"))) {
            assert.equal(fs.existsSync(path.join(boot, folder, "casino-node.env")), false);
        }
        fs.rmdirSync(marker);
        fs.writeFileSync(marker, "");

        const result = updateMicrosd({...explicit,apply:true});
        assert.equal(result.verified,true);
        assert.equal(fs.readFileSync(configuration,"utf8"),newCredential);
        assert.equal(fs.readFileSync(path.join(boot,result.backup,"casino-node.env"),"utf8"),oldCredential);
        for (const name of protectedFiles) assert.equal(fs.readFileSync(path.join(boot,name),"utf8"),name === "user-data" ? source : `${name}\n`);
        assert.equal(updateMicrosd({...explicit,apply:true}).already,true);
        assert.equal(fs.readFileSync(configuration,"utf8"),newCredential);
    } finally {fs.rmSync(directory,{recursive:true,force:true});}
});

test("reactiva una tarjeta de laboratorio ya arrancada sin credencial, conservando los respaldos",()=>{
    const directory=fs.mkdtempSync(path.join(os.tmpdir(),"casino-sd-ip-test-"));
    try{
        for(const name of ["cmdline.txt","config.txt","network-config"]) fs.writeFileSync(path.join(directory,name),"fixture\n");
        fs.writeFileSync(path.join(directory,"issue.txt"),"Raspberry Pi reference fixture\n");
        const meta="instance_id: iid-original\nlocal-hostname: fixture\n";
        fs.writeFileSync(path.join(directory,"meta-data"),meta);
        fs.writeFileSync(path.join(directory,"user-data"),source);
        const options={bootfs:directory,allowDirectory:true,account:"casino"};
        prepareMicrosd({...options,apply:true});
        const old=fs.readFileSync(path.join(directory,"user-data"),"utf8").split("\n").filter(line=>!line.includes("casino-ip-estado.sh")).join("\n");
        fs.writeFileSync(path.join(directory,"user-data"),old);
        fs.unlinkSync(path.join(directory,"casino-ip-estado.sh"));
        assert.equal(updateIpStatus(options).reactivateCloudInit,true);
        assert.equal(fs.readFileSync(path.join(directory,"meta-data"),"utf8"),meta);
        assert.equal(updateIpStatus({...options,apply:true}).updated,true);
        assert.equal(fs.readFileSync(path.join(directory,"meta-data.antes-estado-ip"),"utf8"),meta);
        assert.equal(fs.readFileSync(path.join(directory,"user-data.antes-estado-ip"),"utf8"),old);
        assert.match(fs.readFileSync(path.join(directory,"meta-data"),"utf8"),/^instance_id: casino-ip-estado-[a-f0-9-]+\nlocal-hostname: fixture\n$/);
        assert.match(fs.readFileSync(path.join(directory,"user-data"),"utf8"),/casino-ip-estado\.sh","--instalar/);
        assert.equal(updateIpStatus({...options,apply:true}).already,true);
        fs.writeFileSync(path.join(directory,"casino-node.env"),credential());
        assert.throws(()=>updateIpStatus({...options,apply:true}),/configuración individual/);
    }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
