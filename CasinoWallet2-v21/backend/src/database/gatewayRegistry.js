import fs from "node:fs";
import path from "node:path";
import { fromBackend } from "../config/paths.js";
import { databasePath } from "../config/databasePath.js";

/* Registro técnico independiente de la base contable. Una base nueva no
   hereda autorizaciones, pero reconoce las credenciales de las Raspberry. */
export const gatewayRegistryPath = process.env.CASINO_FINANCIAL_TEST === "1"
        ? path.join(path.dirname(databasePath), "gateway-registry.sqlite")
        : fromBackend(process.env.GATEWAY_REGISTRY_PATH || "../data/gateway-registry.sqlite");
export const initializeGatewayRegistry = (database) => {
    const filename = gatewayRegistryPath;
    if (path.resolve(filename) === path.resolve(databasePath)) throw new Error("GATEWAY_REGISTRY_MUST_BE_SEPARATE");
    fs.mkdirSync(path.dirname(filename), {recursive:true,mode:0o700});
    database.prepare("ATTACH DATABASE ? AS gateway_registry").run(filename);
    database.exec(`
        CREATE TABLE IF NOT EXISTS gateway_registry.credentials (
            device_id TEXT PRIMARY KEY,
            secret_encrypted TEXT NOT NULL,
            assigned_ip TEXT NOT NULL UNIQUE,
            assigned_port INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);
    if (process.platform !== "win32") fs.chmodSync(filename,0o600);
};
