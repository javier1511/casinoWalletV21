"use strict";

// Prepara una copia operativa de una pareja HISTORICA; no cambia el selector,
// no ejecuta el backend y no liquida sesiones, saldos ni movimientos SAS.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");

const backend = path.resolve(__dirname, "..");
const dataRoot = path.resolve(backend, "../data");
const inside = (root, file) => file.startsWith(root + path.sep);

async function prepareRecoveryPair({ sourcePath, targetDirectory }) {
    const root = fs.realpathSync(dataRoot);
    const source = fs.realpathSync(path.resolve(sourcePath));
    const auditSource = fs.realpathSync(source + ".audit.sqlite");
    const directory = path.resolve(targetDirectory);
    if (!inside(root, source) || !inside(root, auditSource) || path.dirname(directory) !== root) {
        throw new Error("La pareja de origen y el destino nuevo deben permanecer dentro del directorio data del proyecto.");
    }
    const selectionPath = path.join(backend, "database.config.json");
    const selection = fs.readFileSync(selectionPath, "utf8");
    const selected = fs.realpathSync(path.resolve(backend, JSON.parse(selection).path));
    if (selected === source) throw new Error("La recuperación requiere una pareja histórica no seleccionada.");
    if (fs.existsSync(directory)) throw new Error("El destino ya existe. No se sobrescribe ninguna pareja.");
    const target = path.join(directory, "casino_v20.sqlite");
    const auditTarget = `${target}.audit.sqlite`;
    const incomplete = path.join(directory, "PREPARACION_INCOMPLETA.txt");
    const { migrateRecoveryRoomRiskRevision } = await import(pathToFileURL(path.join(backend, "src/database/migrations/recoveryRoomRiskRevision.js")));
    let a, b, copyA, copyB;
    try {
        a = new Database(source, {readonly:true, fileMustExist:true});
        b = new Database(auditSource, {readonly:true, fileMustExist:true});
        const instance = a.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get();
        const auditInstance = b.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get();
        if (!instance || instance !== auditInstance) throw new Error("A y B no pertenecen a la misma instancia histórica.");
        const versions = [a,b].map(db => db.pragma("data_version",{simple:true}));
        fs.mkdirSync(directory, {mode:0o700});
        fs.writeFileSync(incomplete, "Copia no aprobada. No seleccionar ni utilizar hasta que exista el informe de preparación.\n", {flag:"wx",mode:0o600});
        await a.backup(target);
        await b.backup(auditTarget);
        if ([a,b].some((db,i) => db.pragma("data_version",{simple:true}) !== versions[i])) {
            throw new Error("La pareja histórica cambió durante la copia. No se aprobará este destino.");
        }
        a.close(); a = null; b.close(); b = null;
        copyA = new Database(target,{fileMustExist:true});
        copyB = new Database(auditTarget,{fileMustExist:true});
        const result = migrateRecoveryRoomRiskRevision(copyA,copyB);
        if (copyA.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get() !== instance ||
            copyB.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get() !== instance) {
            throw new Error("La migración no conservó la identidad de la pareja.");
        }
        if (fs.readFileSync(selectionPath,"utf8") !== selection) throw new Error("El selector cambió durante la preparación.");
        const report = {
            estado: "PREPARADA_NO_ACTIVADA",
            generatedAt: new Date().toISOString(),
            source, auditSource, target, auditTarget, instance,
            migration: result,
            activeSelectionUnchanged: true,
            note: "No concilia operaciones ni confirma crédito físico. La pareja de origen y la actual se conservan; no ejecutar dos backends contra la misma máquina."
        };
        copyA.close(); copyA = null; copyB.close(); copyB = null;
        fs.writeFileSync(path.join(directory,"preparacion.json"),JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
        fs.unlinkSync(incomplete);
        return report;
    } finally {
        for (const db of [copyA,copyB,a,b]) if (db?.open) db.close();
    }
}

if (require.main === module) {
    const [sourcePath,targetDirectory,...extra] = process.argv.slice(2);
    if (!sourcePath || !targetDirectory || extra.length) {
        console.error("Uso: node backend/scripts/preparar_pareja_recuperacion.cjs ORIGEN.sqlite DIRECTORIO_NUEVO_EN_DATA");
        process.exitCode = 1;
    } else {
        prepareRecoveryPair({sourcePath,targetDirectory}).then(report => {
            console.log(JSON.stringify(report,null,2));
        }).catch(error => {
            console.error("PREPARACIÓN NO APROBADA:",error.message);
            process.exitCode = 1;
        });
    }
}
module.exports = {prepareRecoveryPair};
