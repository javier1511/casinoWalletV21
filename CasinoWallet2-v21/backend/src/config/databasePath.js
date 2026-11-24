import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fromBackend } from "./paths.js";

/* setup:database selecciona una base nueva en un archivo local.
   Permite conservar .env intacto, incluso si apunta a la base anterior.
   Las pruebas ignoran esa selección y exigen un archivo temporal explícito. */
const financialTest = process.env.CASINO_FINANCIAL_TEST === "1";
const selectionFile = fromBackend("database.config.json");
let selectedPath = null;
if (!financialTest && fs.existsSync(selectionFile)) {
    const configuration = JSON.parse(fs.readFileSync(selectionFile, "utf8"));
    if (
        configuration.schemaVersion !== 20 ||
        typeof configuration.path !== "string" ||
        !configuration.path.trim()
    ) {
        throw new Error(
            "Configuración de base inválida. Ejecuta npm run setup:database.",
        );
    }
    selectedPath = configuration.path;
}
export const databasePath = fromBackend(
    selectedPath || process.env.CASINO_DB_PATH || "../data/casino_v20.sqlite",
);
export const allowDatabaseCreation =
    financialTest || process.env.CASINO_ALLOW_CREATE_DB === "1";
if (financialTest) {
    const temporaryDirectory = path.resolve(os.tmpdir()) + path.sep;
    if (
        !process.env.CASINO_DB_PATH ||
        !path.resolve(databasePath).startsWith(temporaryDirectory)
    ) {
        throw new Error("FINANCIAL_TEST_REQUIRES_ISOLATED_SQLITE");
    }
}
if (
    process.env.NODE_ENV === "production" &&
    !selectedPath &&
    !process.env.CASINO_DB_PATH
) {
    throw new Error(
        "Ejecuta npm run setup:database antes de iniciar en producción.",
    );
}
