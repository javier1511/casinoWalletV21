"use strict";

// Migración aditiva por copia para incorporar clients.email sin alterar la pareja origen.
// Requiere que CasinoWallet2 esté detenido.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");
const backend = path.resolve(__dirname, "..");
const dataRoot = fs.realpathSync(path.resolve(backend, "../data"));
const selection = path.join(backend, "database.config.json");
const check = (ok, message) => { if (!ok) throw new Error(message); };
const hash = (filename) => fs.existsSync(filename) ? createHash("sha256").update(fs.readFileSync(filename)).digest("hex") : null;
const signatures = (a, b) => [a, a + "-wal", b, b + "-wal"].map(hash);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const within = (file) => { const rel = path.relative(dataRoot, file); return rel && !rel.startsWith("..") && !path.isAbsolute(rel); };
const meta = (db, key) => db.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(key);
const integrity = (db) => db.pragma("integrity_check", { simple: true }) === "ok" && !db.pragma("foreign_key_check").length;
const imported = (filename) => import(pathToFileURL(path.join(backend, "src/database", filename)).href);

function selected() {
    const raw = fs.readFileSync(selection, "utf8"), config = JSON.parse(raw);
    check(config.schemaVersion === 20 && typeof config.path === "string", "Selector inválido");
    const file = fs.realpathSync(path.resolve(backend, config.path)), audit = fs.realpathSync(file + ".audit.sqlite");
    check(within(file) && within(audit) && audit === file + ".audit.sqlite", "Pareja origen fuera de data");
    return { raw, file, audit };
}
function targetDirectory(argument) {
    const directory = path.resolve(argument);
    check(path.dirname(directory) === dataRoot && path.basename(directory).startsWith("migracion-email-"), "El destino debe ser un directorio migracion-email-... dentro de data");
    return directory;
}
async function validateTarget(target, auditTarget, instance, revision) {
    const a = new Database(target, { readonly: true, fileMustExist: true });
    const b = new Database(auditTarget, { readonly: true, fileMustExist: true });
    try {
        check(integrity(a) && integrity(b), "Copia no íntegra");
        check(meta(a, "instance_id") === instance && meta(a, "schema_revision") === revision.schemaRevision && meta(a, "audit_schema_revision") === revision.auditSchemaRevision, "Identidad/revisión A distinta");
        check(b.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get() === instance, "Identidad B distinta");
        const { initializeDatabase } = await imported("initializeDatabase.js");
        initializeDatabase(a);
    } finally { a.close(); b.close(); }
}
async function prepare(directory) {
    directory = targetDirectory(directory); check(!fs.existsSync(directory), "Destino existente; no se sobrescribe");
    const source = selected(), sourceHashes = signatures(source.file, source.audit);
    const target = path.join(directory, "casino_v20.sqlite"), auditTarget = target + ".audit.sqlite";
    let a, b, c, d;
    try {
        a = new Database(source.file, { readonly: true, fileMustExist: true });
        b = new Database(source.audit, { readonly: true, fileMustExist: true });
        check(integrity(a) && integrity(b), "Pareja origen no íntegra");
        const instance = meta(a, "instance_id");
        check(instance && b.prepare("SELECT source_instance_id FROM audit_metadata WHERE singleton=1").pluck().get() === instance, "A/B no son pareja");
        const versions = [a, b].map((db) => db.pragma("data_version", { simple: true }));
        fs.mkdirSync(directory, { mode: 0o700 });
        const incomplete = path.join(directory, "PREPARACION_INCOMPLETA.txt");
        fs.writeFileSync(incomplete, "No seleccionar: migración no verificada.\n", { flag: "wx" });
        await a.backup(target); await b.backup(auditTarget);
        check([a, b].every((db, i) => db.pragma("data_version", { simple: true }) === versions[i]), "Origen cambió mientras se copiaba; detén el servidor");
        a.close(); a = null; b.close(); b = null;
        c = new Database(target, { fileMustExist: true }); d = new Database(auditTarget, { readonly: true, fileMustExist: true });
        const { migrateClientEmailRevision } = await imported("migrations/clientEmailRevision.js");
        const migration = migrateClientEmailRevision(c, d);
        c.close(); c = null; d.close(); d = null;
        await validateTarget(target, auditTarget, instance, migration.to);
        check(selected().raw === source.raw && equal(signatures(source.file, source.audit), sourceHashes), "Origen o selector cambió; no activar");
        const report = { estado: "PREPARADA_NO_ACTIVADA", createdAt: new Date().toISOString(), source: { ...source, hashes: sourceHashes }, target, auditTarget, instance, migration, targetHashes: signatures(target, auditTarget) };
        fs.writeFileSync(path.join(directory, "preparacion.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
        fs.unlinkSync(incomplete);
        return { estado: report.estado, target, auditTarget, migration };
    } finally { for (const db of [a, b, c, d]) if (db?.open) db.close(); }
}
async function activate(directory) {
    directory = targetDirectory(directory); check(!fs.existsSync(path.join(directory, "PREPARACION_INCOMPLETA.txt")), "Preparación incompleta");
    const report = JSON.parse(fs.readFileSync(path.join(directory, "preparacion.json"), "utf8"));
    const source = selected(), target = fs.realpathSync(path.join(directory, "casino_v20.sqlite")), auditTarget = fs.realpathSync(target + ".audit.sqlite");
    check(report.estado === "PREPARADA_NO_ACTIVADA" && source.raw === report.source.raw && source.file === report.source.file && source.audit === report.source.audit && equal(signatures(source.file, source.audit), report.source.hashes), "Origen o selector cambió después de preparar; no activar");
    check(report.target === target && report.auditTarget === auditTarget && equal(signatures(target, auditTarget), report.targetHashes), "Copia preparada cambió");
    await validateTarget(target, auditTarget, report.instance, report.migration.to);
    check(equal(signatures(source.file, source.audit), report.source.hashes), "El origen cambió durante la validación");
    const backup = selection + "." + new Date().toISOString().replace(/[:.]/g, "-") + ".bak";
    fs.copyFileSync(selection, backup, fs.constants.COPYFILE_EXCL);
    const next = { schemaVersion: 20, path: path.relative(backend, target).split(path.sep).join("/") };
    const temp = selection + ".email-next";
    fs.writeFileSync(temp, JSON.stringify(next, null, 4) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, selection);
    const result = { estado: "ACTIVADA", target, auditTarget, instance: report.instance, selectorAnterior: backup, sourcePreserved: true };
    fs.writeFileSync(path.join(directory, "activacion.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
    return result;
}
const [action, directory, ...extra] = process.argv.slice(2);
if (!directory || extra.length || !["--prepare", "--activate"].includes(action)) {
    console.error("Uso: node backend/scripts/migrar_pareja_email.cjs --prepare|--activate data/migracion-email-AAAAMMDD-HHMMSS");
    process.exit(1);
}
(action === "--prepare" ? prepare : activate)(directory)
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => { console.error(error.message); process.exit(1); });
