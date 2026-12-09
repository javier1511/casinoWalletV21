import { schemaStatement } from "../schemaDefinition.js";

export function migrateAuditPublicationQueue(database) {
    // Las primeras versiones exigían un usuario incluso para el trabajo
    // automático de sincronización. Conserva los trabajos ya registrados.
    const actorIsRequired = () => database.pragma("table_info(audit_publication_queue)")
        .some(column => column.name === "actor_id" && column.notnull);
    if (!actorIsRequired()) return;
    const migrate = () => {
        if (!actorIsRequired()) return;
        database.exec(`
            ALTER TABLE audit_publication_queue RENAME TO audit_legacy_publication_queue;
            DROP INDEX IF EXISTS audit_only_one_pending_publication;
        `);
        database.exec(schemaStatement("audit_publication_queue"));
        database.exec(schemaStatement("audit_only_one_pending_publication", "index"));
        database.exec(`
            INSERT INTO audit_publication_queue
                (id, operation, actor_id, request_key, request_hash, batch_id, base_generation,
                 source_instance_id, created_at, published_at)
            SELECT id, operation, actor_id, request_key, request_hash, batch_id, base_generation,
                source_instance_id, created_at, published_at
            FROM audit_legacy_publication_queue;
            DROP TABLE audit_legacy_publication_queue;
        `);
    };
    if (database.inTransaction) migrate();
    else database.transaction(migrate).immediate();
}
