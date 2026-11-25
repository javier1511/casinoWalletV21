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
    initializeDatabase(db);
    initializeGatewayRegistry(db);
    db.pragma("busy_timeout = 5000");
    db.pragma("foreign_keys = ON");
} catch (error) {
    db.close();
    throw error;
}
export default db;
