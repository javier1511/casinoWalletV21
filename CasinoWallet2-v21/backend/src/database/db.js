import { databasePath, allowDatabaseCreation } from "../config/databasePath.js";
import { initializeDatabase } from "./initializeDatabase.js";
import { initializeGatewayRegistry } from "./gatewayRegistry.js";
import Database from "better-sqlite3";

/* Abre exclusivamente una base v20 o un archivo vacío autorizado.
   El inicializador rechaza una base anterior sin transformarla. */
const db = new Database(databasePath, {
    fileMustExist: !allowDatabaseCreation,
});
try {
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
    if (databasePath !== ":memory:") {
        db.pragma("journal_mode = WAL");
    }
    initializeDatabase(db);
    initializeGatewayRegistry(db);
} catch (error) {
    db.close();
    throw error;
}
export default db;
