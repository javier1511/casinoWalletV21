"use strict";

// Prepara una instalación DEMO NUEVA, NO seleccionada. No borra/transfiere el
// historial de una instalación, no modifica la pareja origen y no habilita
// gateways. Exclusivo para datos de prueba de una demo identificada como tal.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");

const backend = path.resolve(__dirname, "..");
const check = (condition, message) => { if (!condition) throw new Error(message); };
const meta = (db, key) => db.prepare("SELECT value FROM security_metadata WHERE key=?").pluck().get(key);
const count = (db, table, predicate = "1=1") => db.prepare(`SELECT COUNT(*) FROM ${table} WHERE ${predicate}`).pluck().get();
const intact = db => db.pragma("integrity_check", { simple: true }) === "ok" && db.pragma("foreign_key_check").length === 0;
const inside = (root, filename) => {
    const relative = path.relative(root, filename);
    return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const registeredDemo = value => typeof value === "string" && value.startsWith("demo-clean:") && Number.isFinite(Date.parse(value.slice("demo-clean:".length)));

const timestamps = ["created_date", "created_time", "updated_date", "updated_time", "created_at", "updated_at"];
// Lista cerrada: las columnas omitidas reciben los valores iniciales del
// esquema. Nunca se copian saldos, estados de caja, ventas ni permisos activos.
const catalog = {
    users: ["id", "username", "password", "role", "cashier_type", ...timestamps],
    clients: ["id", "nombre", "primer_apellido", "segundo_apellido", "celular", "direccion_1", "direccion_2", "direccion_3", "curp", "nacimiento", "genero", "registro", "hora", "card_uid", "category", ...timestamps],
    client_card_security: ["client_id", "card_uid", "status", "pin_hash", "pin_salt", "failed_attempts", "locked_until", "updated_by", "updated_at"],
    gateways: ["id", "device_id", "name", "role", "hostname", "ip", "mac", "architecture", "operating_system", "version", "firmware_version", "serial_number", "authorization_status", "heartbeat_interval", "rejected_at", "disabled_at", "disabled_reason", ...timestamps],
    gateway_credentials: ["device_id", "secret_encrypted", "assigned_ip", "assigned_port", "created_at"],
    gateway_provisioning: ["gateway_id", "secret_encrypted", "assigned_ip", "assigned_port", "created_at"],
    machines: ["id", "gateway_id", "machine_code", "name", "zone", "manufacturer", "model", "serial_number", "sas_denomination_code", "denomination", "status", "protocol", "connection_type", "connection_version", "connection_config", "sas_address", ...timestamps],
};

function copyCatalogTable(source, target, table) {
    const fields = catalog[table];
    const rows = source.prepare(`SELECT ${fields.join(",")} FROM ${table}`).iterate();
    const insert = target.prepare(`INSERT INTO ${table} (${fields.join(",")}) VALUES (${fields.map(field => `@${field}`).join(",")})`);
    for (const row of rows) {
        if (table === "gateways" && !["disabled", "rejected"].includes(row.authorization_status)) row.authorization_status = "pending";
        if (table === "machines" && !["disabled", "maintenance", "not_configured"].includes(row.status)) row.status = "disconnected";
        insert.run(row);
    }
}

function assertUnsettledMachineWork(source) {
    const pending = {
        machineSessions: count(source, "machine_sessions", "status='active' OR reconciliation_status NOT IN ('none','resolved')"),
        machineLoads: count(source, "machine_fund_loads", "status IN ('pending','processing')"),
        gatewayCommands: count(source, "gateway_commands", "status IN ('pending','processing')"),
        recoveries: count(source, "financial_recoveries", "status<>'completed'"),
        transfers: count(source, "gateway_provisioning_transfers", "completed_at IS NULL"),
        holds: count(source, "machine_resolution_holds", "status='held'"),
        resolutions: count(source, "session_resolutions", "status<>'settled'"),
    };
    check(Object.values(pending).every(n => n === 0), "La demo de origen conserva sesiones, cargas, comandos, traslados, recuperaciones o retenciones pendientes. Concilia antes de preparar otra pareja.");
}

async function prepareNewDemoPair({ sourcePath, demoRoot, targetDirectory }) {
    const root = fs.realpathSync(demoRoot);
    const source = fs.realpathSync(sourcePath);
    const sourceB = fs.realpathSync(sourcePath + ".audit.sqlite");
    check(inside(root, source) && inside(root, sourceB) && sourceB === source + ".audit.sqlite", "La pareja de origen debe estar dentro de la raíz de demos.");
    const directory = path.resolve(targetDirectory);
    check(path.dirname(directory) === root && path.basename(directory).startsWith("demo-reset-"), "Indica un directorio demo-reset-... dentro de data.");
    check(!fs.existsSync(directory), "El destino debe ser nuevo; nunca se sobrescriben bases.");
    const { initializeDatabase, SCHEMA_VERSION } = await import(pathToFileURL(path.join(backend, "src/database/initializeDatabase.js")));
    const { readSchema, readAuditSchema, schemaRevision } = await import(pathToFileURL(path.join(backend, "src/database/schemaDefinition.js")));
    const expectedA = schemaRevision(readSchema()), expectedB = schemaRevision(readAuditSchema());
    const target = path.join(directory, `casino_v${SCHEMA_VERSION}.sqlite`);
    const targetB = target + ".audit.sqlite";
    let a, b, newA, newB;
    try {
        a = new Database(source, { readonly: true, fileMustExist: true });
        b = new Database(sourceB, { readonly: true, fileMustExist: true });
        // WAL permite mantener una instantánea consistente de cada base sin
        // detener los heartbeats del origen. No se hace checkpoint ni se
        // escriben tablas de origen. B puede estar en un corte anterior.
        for (const db of [a, b]) {
            db.pragma("query_only = ON");
            db.pragma("busy_timeout = 5000");
            db.exec("BEGIN");
        }
        check(registeredDemo(meta(a, "gateway_registry_imported")), "Origen no identificado como demo de prueba. No se prepara ninguna pareja.");
        const sourceSnapshotAt = new Date().toISOString();
        check(a.pragma("user_version", { simple: true }) === SCHEMA_VERSION && meta(a, "schema_family") === `CasinoWallet2/v${SCHEMA_VERSION}` && meta(a, "schema_revision") === expectedA && meta(a, "audit_schema_revision") === expectedB, "La revisión de origen no coincide con el esquema canónico. Requiere revisión explícita.");
        const previousInstance = meta(a, "instance_id");
        const auditCut = b.prepare("SELECT source_instance_id,synchronized_at FROM audit_metadata WHERE singleton=1").get();
        check(Boolean(previousInstance) && auditCut?.source_instance_id === previousInstance, "La pareja anterior no tiene una publicación coherente A/B.");
        check(intact(a) && intact(b), "La pareja de origen no supera la comprobación de integridad.");
        assertUnsettledMachineWork(a);
        check(count(a, "users", "role IN ('admin','superadmin')") > 0, "La demo requiere al menos un usuario administrador.");
        const sourceCounts = Object.fromEntries(Object.keys(catalog).map(table => [table, count(a, table)]));
        const sourceNotice = {
            openBusinessDays: count(a, "business_days", "status='open'"),
            openCashiers: count(a, "cashier_sessions", "status='open'"),
            clientsWithBalance: count(a, "clients", "balance<>0 OR promotion_balance<>0 OR promotion_withdrawable_balance<>0 OR courtesy_balance<>0"),
            recordedSales: count(a, "sales"),
            recordedSessions: count(a, "machine_sessions"),
        };

        fs.mkdirSync(directory);
        const incomplete = path.join(directory, "PREPARACION_INCOMPLETA.txt");
        fs.writeFileSync(incomplete, "No seleccionar. Preparación demo incompleta.\n", { flag: "wx" });
        newA = new Database(target);
        newA.pragma("foreign_keys = ON");
        initializeDatabase(newA);
        const nextInstance = meta(newA, "instance_id");
        check(nextInstance !== previousInstance, "La nueva demo debe tener identidad propia.");
        newA.transaction(() => {
            for (const table of Object.keys(catalog)) copyCatalogTable(a, newA, table);
            // La importación de un cliente existente no es un nuevo registro ni
            // debe otorgar puntos/promociones. Sólo se descartan eventos que el
            // trigger acaba de crear en la instalación de prueba todavía vacía.
            newA.prepare("DELETE FROM loyalty_events WHERE kind='registration' AND status='pending'").run();
            newA.prepare("UPDATE promotion_automation_state SET last_client_id=(SELECT COALESCE(MAX(id),0) FROM clients) WHERE id=1").run();
            // Mantener ventana de protección contra reproducción de mensajes
            // todavía vigentes al reutilizar credenciales de dispositivos.
            const nonces = a.prepare("SELECT device_id,nonce,expires_at FROM gateway_request_nonces WHERE expires_at>?").iterate(Date.now());
            const nonceInsert = newA.prepare("INSERT INTO gateway_request_nonces(device_id,nonce,expires_at) VALUES(@device_id,@nonce,@expires_at)");
            for (const nonce of nonces) nonceInsert.run(nonce);
            newA.prepare("INSERT INTO security_metadata(key,value) VALUES('gateway_registry_imported',?)").run(`demo-clean:${new Date().toISOString()}`);
            newA.prepare("INSERT INTO security_metadata(key,value) VALUES('demo_reset_origin',?)").run(JSON.stringify({ source: path.relative(root, source), previousInstance, recordedAt: new Date().toISOString(), usage: "demo-test-only" }));
        }).immediate();

        check(Object.entries(sourceCounts).every(([table, n]) => count(newA, table) === n), "Los catálogos importados no coinciden con el origen.");
        check(count(newA, "clients", "balance<>0 OR promotion_balance<>0 OR promotion_withdrawable_balance<>0 OR courtesy_balance<>0") === 0, "El destino no debe tener saldos heredados.");
        check(count(newA, "gateways", "authorization_status='authorized' OR connection_status='online'") === 0 && count(newA, "machines", "sas_online<>0") === 0, "No se heredan autorizaciones ni conexiones físicas.");
        const permitted = new Set([...Object.keys(catalog), "security_metadata", "gateway_request_nonces", "promotion_automation_state"]);
        const tables = newA.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all();
        check(tables.filter(table => !permitted.has(table)).every(table => count(newA, table) === 0), "La nueva demo contiene registros que no pertenecen al catálogo permitido.");
        check(intact(newA), "La nueva base A tiene referencias inconsistentes.");
        // B nace desde su esquema estático. Sus reportes se publicarán con la
        // sincronización normal de la nueva A, nunca se construyen alterando B.
        newB = new Database(targetB);
        newB.pragma("foreign_keys = ON");
        newB.transaction(() => newB.exec(readAuditSchema())).immediate();
        check(intact(newB), "La nueva base B no supera la integridad.");
        newA.close(); newA = null;
        newB.close(); newB = null;
        a.close(); a = null;
        b.close(); b = null;
        const report = {
            estado: "DEMO_PREPARADA_NO_ACTIVADA", createdAt: new Date().toISOString(),
            source: { path: source, auditPath: sourceB, readOnly: true, preserved: true, instance: previousInstance, snapshotAt: sourceSnapshotAt, auditCutoff: auditCut.synchronized_at, mayContinueChanging: true },
            target, targetB, instance: nextInstance, usage: "demo-test-only", sourceNotice,
            preservedCatalogCounts: sourceCounts,
            firstAuditPublicationPending: true,
            gatewayDiagnosticsAndAuthorizationRequired: true,
            schemaVersion: SCHEMA_VERSION, schemaRevision: expectedA, auditSchemaRevision: expectedB,
        };
        fs.writeFileSync(path.join(directory, "preparacion.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
        fs.unlinkSync(incomplete);
        return report;
    } finally {
        for (const db of [a, b, newA, newB]) if (db?.open) db.close();
    }
}

module.exports = { prepareNewDemoPair };

if (require.main === module) {
    const [confirm, directory, ...extra] = process.argv.slice(2);
    if (confirm !== "--confirm-demo-test" || !directory || extra.length) {
        console.error("Uso, sólo para pruebas (origen en lectura, destino sin seleccionar): node backend/scripts/preparar_pareja_demo.cjs --confirm-demo-test data/demo-reset-...");
        process.exitCode = 1;
    } else (async () => {
        const selection = path.join(backend, "database.config.json");
        const original = fs.readFileSync(selection, "utf8");
        const config = JSON.parse(original);
        check(config.schemaVersion === 20 && typeof config.path === "string", "Selector de origen no reconocido.");
        const report = await prepareNewDemoPair({ sourcePath: path.resolve(backend, config.path), demoRoot: path.resolve(backend, "../data"), targetDirectory: directory });
        check(fs.readFileSync(selection, "utf8") === original, "Cambió la selección durante la preparación. No activar.");
        console.log(JSON.stringify(report, null, 2));
        console.log("Origen intacto; no se alteró el selector. Primera sincronización B y diagnóstico/autorización de gateways pendientes de realizar por los procesos normales.");
    })().catch(error => { console.error("DEMO NO APROBADA:", error.message); process.exitCode = 1; });
}
