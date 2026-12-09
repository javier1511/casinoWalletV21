import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { fromBackend } from "../config/paths.js";
import { databasePath } from "../config/databasePath.js";

/* Compatibilidad con instalaciones previas. No crea ni vincula una tercera
   SQLite; únicamente importa las credenciales cifradas a A, si existen. */
export const initializeGatewayRegistry = (database) => {
    if (process.env.CASINO_FINANCIAL_TEST === "1") {
        return;
    }
    const filename = fromBackend(process.env.GATEWAY_REGISTRY_PATH || "../data/gateway-registry.sqlite");
    if (!fs.existsSync(filename) || path.resolve(filename) === path.resolve(databasePath)) {
        return;
    }
    if (database.prepare("SELECT 1 FROM security_metadata WHERE key='gateway_registry_imported'").get()) {
        return;
    }
    const legacy = new Database(filename, { readonly: true, fileMustExist: true });
    try {
        const rows = legacy.prepare("SELECT device_id,secret_encrypted,assigned_ip,assigned_port,created_at FROM credentials").all();
        database.transaction(() => {
            const find = database.prepare("SELECT * FROM gateway_credentials WHERE device_id=?");
            const insert = database.prepare("INSERT INTO gateway_credentials(device_id,secret_encrypted,assigned_ip,assigned_port,created_at) VALUES (@device_id,@secret_encrypted,@assigned_ip,@assigned_port,@created_at)");
            for (const row of rows) {
                const existing = find.get(row.device_id);
                if (existing) {
                    if (
                        existing.secret_encrypted !== row.secret_encrypted ||
                        existing.assigned_ip !== row.assigned_ip ||
                        existing.assigned_port !== row.assigned_port
                    ) {
                        throw Error("GATEWAY_REGISTRY_CONFLICT");
                    }
                } else {
                    insert.run(row);
                }
            }
            database.prepare("INSERT INTO security_metadata(key,value) VALUES('gateway_registry_imported',?)").run(new Date().toISOString());
        }).immediate();
    } finally {
        legacy.close();
    }
};
