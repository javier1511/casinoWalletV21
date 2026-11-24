"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");

/* Instalación inicial: nunca borra, copia ni transforma una base anterior. */
(async () => {
    const backend = path.resolve(__dirname, "..");
    const target = path.resolve(backend, process.argv[2] || "../data/casino_v20.sqlite");
    const { initializeDatabase } = await import(pathToFileURL(path.join(backend, "src/database/initializeDatabase.js")));
    const selection = path.join(backend, "database.config.json");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const db = new Database(target);
    try {
        initializeDatabase(db);
        if (db.pragma("integrity_check", { simple: true }) !== "ok") {
            throw new Error("La comprobación de integridad no pasó.");
        }
    } finally {
        db.close();
    }
    const configuration = { schemaVersion: 20, path: path.relative(backend, target).split(path.sep).join("/") };
    if (fs.existsSync(selection)) {
        const prior = JSON.parse(fs.readFileSync(selection, "utf8"));
        if (path.resolve(backend, prior.path) !== target || prior.schemaVersion !== 20) {
            const backup = selection + "." + new Date().toISOString().replace(/[:.]/g, "-") + ".bak";
            fs.copyFileSync(selection, backup, fs.constants.COPYFILE_EXCL);
            console.log("Configuración anterior conservada:", backup);
        }
    }
    fs.writeFileSync(selection, JSON.stringify(configuration, null, 4) + "\n");
    console.log("Base v20 preparada y seleccionada:", target);
    console.log("No se importaron datos anteriores. .env se conserva. Siguiente paso: npm --prefix backend run setup:admin");
})().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
