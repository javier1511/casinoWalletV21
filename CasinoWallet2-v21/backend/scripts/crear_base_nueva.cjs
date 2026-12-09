"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");

/* Instalación inicial: conserva la base anterior; sólo puede trasladar las
   credenciales técnicas cifradas a la nueva A, nunca datos operativos. */
(async () => {
    const backend = path.resolve(__dirname, "..");
    const { initializeDatabase, SCHEMA_VERSION } = await import(pathToFileURL(path.join(backend, "src/database/initializeDatabase.js")));
    const args = process.argv.slice(2);
    const demo = args.includes("--demo");
    const prepare = args.includes("--prepare");
    const paths = args.filter(arg => !["--demo", "--prepare"].includes(arg));
    if (paths.length > 1 || paths.some(arg => arg.startsWith("--"))) throw new Error("Uso: setup:database [--demo] [--prepare] [ruta.sqlite]");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const defaultPath = demo ? `../data/demo-${stamp}/casino_v${SCHEMA_VERSION}.sqlite` : `../data/casino_v${SCHEMA_VERSION}.sqlite`;
    const target = path.resolve(backend, paths[0] || defaultPath);
    const auditTarget = `${target}.audit.sqlite`;
    const selection = path.join(backend, "database.config.json");
    const prior=fs.existsSync(selection)?JSON.parse(fs.readFileSync(selection,"utf8")):null;
    const previous=prior?.schemaVersion===SCHEMA_VERSION?path.resolve(backend,prior.path):null;
    const fresh=!fs.existsSync(target);
    if (demo && (!fresh || fs.existsSync(auditTarget))) throw new Error("El demo requiere un destino nuevo para ambas bases. Se conservaron los archivos existentes.");
    if (fresh && fs.existsSync(auditTarget)) throw new Error("Ya existe una B en ese destino. Selecciona una ruta nueva para la pareja.");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const db = new Database(target);
    try {
        initializeDatabase(db);
        if (fresh && demo) {
            db.prepare("INSERT INTO security_metadata(key,value) VALUES('gateway_registry_imported',?)").run(`demo-clean:${new Date().toISOString()}`);
        }
        if(fresh && !demo && previous && previous!==target && fs.existsSync(previous)) {
            const source=new Database(previous,{readonly:true,fileMustExist:true});
            try {
                if(source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gateway_credentials'").get()) {
                    const credentials=source.prepare("SELECT device_id,secret_encrypted,assigned_ip,assigned_port,created_at FROM gateway_credentials").all();
                    const insert=db.prepare("INSERT INTO gateway_credentials(device_id,secret_encrypted,assigned_ip,assigned_port,created_at) VALUES (@device_id,@secret_encrypted,@assigned_ip,@assigned_port,@created_at)");
                    db.transaction(()=>{for(const credential of credentials)insert.run(credential);}) .immediate();
                    console.log(`Credenciales técnicas conservadas: ${credentials.length}; ninguna autorización trasladada.`);
                }
            }finally{source.close();}
        }
        if (db.pragma("integrity_check", { simple: true }) !== "ok") {
            throw new Error("La comprobación de integridad no pasó.");
        }
    } finally {
        db.close();
    }
    if (!fs.existsSync(auditTarget)) {
        const audit = new Database(auditTarget);
        try {
            const schemaAudit = fs.readFileSync(path.join(backend, "src/database/schemaAudit.sql"), "utf8");
            audit.transaction(() => audit.exec(schemaAudit)).immediate();
            if (audit.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("La comprobación de integridad de B no pasó.");
        } finally { audit.close(); }
    }
    console.log("Base A preparada:", target);
    console.log("Base B preparada:", auditTarget);
    if (prepare) {
        console.log("Pareja preparada sin cambiar database.config.json.");
        return;
    }
    const configuration = { schemaVersion: SCHEMA_VERSION, path: path.relative(backend, target).split(path.sep).join("/") };
    if (fs.existsSync(selection)) {
        if (path.resolve(backend, prior.path) !== target || prior.schemaVersion !== SCHEMA_VERSION) {
            const backup = selection + "." + new Date().toISOString().replace(/[:.]/g, "-") + ".bak";
            fs.copyFileSync(selection, backup, fs.constants.COPYFILE_EXCL);
            console.log("Configuración anterior conservada:", backup);
        }
    }
    fs.writeFileSync(selection, JSON.stringify(configuration, null, 4) + "\n");
    console.log(`Pareja v${SCHEMA_VERSION} seleccionada. .env se conserva.`);
    console.log("Siguiente paso: npm --prefix backend run setup:admin y primera sincronización de auditoría.");
})().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
