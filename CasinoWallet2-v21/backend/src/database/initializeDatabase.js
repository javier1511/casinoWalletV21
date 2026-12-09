import { randomUUID } from "node:crypto";
import { readSchema, readAuditSchema, schemaRevision } from "./schemaDefinition.js";
import { migrateV20, needsV20Migration } from "./migrations/v20.js";

export const SCHEMA_VERSION = 20;
const schemaFamily = `CasinoWallet2/v${SCHEMA_VERSION}`;

/* Una instalación nueva ejecuta exclusivamente el esquema definitivo.
   Las bases anteriores de la misma familia reciben su compatibilidad histórica. */
export const initializeDatabase = (database) => {
    const schema = readSchema();
    const revision = schemaRevision(schema);
    const auditRevision = schemaRevision(readAuditSchema());
    const version = database.pragma("user_version", { simple: true });
    const objectCount = database.prepare(`
        SELECT COUNT(*) AS total
        FROM sqlite_master
        WHERE name NOT LIKE 'sqlite_%'
    `).get().total;

    if (objectCount > 0 || version !== 0) {
        if (version !== SCHEMA_VERSION) {
            throw new Error(`BASE_ANTERIOR_NO_COMPATIBLE: v${SCHEMA_VERSION} necesita una base nueva. Ejecuta npm run setup:database. La base anterior no fue migrada.`);
        }
        const signature = database.prepare("SELECT value FROM security_metadata WHERE key = 'schema_family'").get();
        if (signature?.value !== schemaFamily) throw new Error("BASE_V20_NO_RECONOCIDA");
        const installedRevision = database.prepare("SELECT value FROM security_metadata WHERE key = 'schema_revision'").get()?.value;
        const installedAuditRevision = database.prepare("SELECT value FROM security_metadata WHERE key = 'audit_schema_revision'").get()?.value;
        if ((installedRevision && installedRevision !== revision) || (installedAuditRevision && installedAuditRevision !== auditRevision)) {
            throw new Error("BASE_SCHEMA_REQUIERE_NUEVA_PAREJA: El esquema definitivo cambió. Ejecuta npm run setup:demo o prepara una migración explícita de versión.");
        }
        if (installedRevision === revision && installedAuditRevision === auditRevision && !needsV20Migration(database)) {
            return;
        }
        database.transaction(() => {
            migrateV20(database);
            if (!installedRevision) database.prepare("INSERT INTO security_metadata(key, value) VALUES('schema_revision', ?)").run(revision);
            if (!installedAuditRevision) database.prepare("INSERT INTO security_metadata(key, value) VALUES('audit_schema_revision', ?)").run(auditRevision);
        }).immediate();
        return;
    }

    database.transaction(() => {
        database.exec(schema);
        const metadata = database.prepare("INSERT INTO security_metadata (key, value) VALUES (?, ?)");
        metadata.run("instance_id", randomUUID());
        metadata.run("schema_family", schemaFamily);
        metadata.run("schema_revision", revision);
        metadata.run("audit_schema_revision", auditRevision);
        database.prepare("INSERT INTO promotion_automation_state (id, last_client_id) VALUES (1, 0)").run();
        database.pragma(`user_version = ${SCHEMA_VERSION}`);
    }).immediate();
};
