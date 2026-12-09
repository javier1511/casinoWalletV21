-- BASE B | Copia de auditoría de solo lectura para los reportes.
-- Las tablas audit_report_* se generan exclusivamente desde los perfiles
-- de auditReportProjection.js; no se copian tablas ni credenciales de A.
-- Perfil 12: configuración fiscal, política comercial de acreditación, asientos fiscales reales, disminuciones aprobadas y auditoría fiscal.

-- 1. Generación publicada, clientes, registros y ajustes visibles.
CREATE TABLE IF NOT EXISTS audit_metadata (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    generation TEXT NOT NULL,
    source_instance_id TEXT NOT NULL,
    synchronized_at TEXT NOT NULL,
    published_at TEXT NOT NULL,
    schema_version INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_records (
    record_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    client_id INTEGER NOT NULL REFERENCES audit_clients (id),
    business_date TEXT,
    status TEXT,
    dependency_key TEXT NOT NULL,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
    PRIMARY KEY (record_type, record_id)
) STRICT;

CREATE TABLE IF NOT EXISTS audit_adjustments (
    batch_id TEXT NOT NULL,
    record_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (record_type, record_id, batch_id),
    FOREIGN KEY (record_type, record_id) REFERENCES audit_records (record_type, record_id) ON DELETE CASCADE
) STRICT;

-- 2. Candidata de publicación. No es visible hasta confirmar su generación.
CREATE TABLE IF NOT EXISTS audit_staged_metadata (
    generation TEXT PRIMARY KEY,
    base_generation TEXT,
    synchronized_at TEXT NOT NULL,
    schema_version INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_staged_clients (
    generation TEXT NOT NULL REFERENCES audit_staged_metadata (generation) ON DELETE CASCADE,
    id INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (generation, id)
) STRICT;

CREATE TABLE IF NOT EXISTS audit_staged_records (
    generation TEXT NOT NULL,
    record_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    client_id INTEGER NOT NULL,
    business_date TEXT,
    status TEXT,
    dependency_key TEXT NOT NULL,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    PRIMARY KEY (generation, record_type, record_id),
    FOREIGN KEY (generation, client_id) REFERENCES audit_staged_clients (generation, id) ON DELETE CASCADE
) STRICT;

-- 3. Versiones de los perfiles de reportes y filas preparadas para publicar.
CREATE TABLE IF NOT EXISTS audit_report_metadata (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    profile_version INTEGER NOT NULL,
    projection_hash TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_staged_report_metadata (
    generation TEXT PRIMARY KEY REFERENCES audit_staged_metadata (generation) ON DELETE CASCADE,
    profile_version INTEGER NOT NULL,
    projection_hash TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_staged_report_rows (
    generation TEXT NOT NULL REFERENCES audit_staged_report_metadata (generation) ON DELETE CASCADE,
    source_table TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
    PRIMARY KEY (generation, source_table, ordinal)
) STRICT;

-- 4. Índices de consulta. Los índices de las proyecciones se generan con
-- su versión de perfil dentro de la publicación atómica.
CREATE INDEX IF NOT EXISTS audit_records_by_period
ON audit_records (visible, business_date, record_type, client_id, record_id);

CREATE INDEX IF NOT EXISTS audit_records_by_client
ON audit_records (client_id, business_date, record_type, record_id);

CREATE INDEX IF NOT EXISTS audit_records_by_dependency
ON audit_records (client_id, dependency_key, business_date);

CREATE INDEX IF NOT EXISTS audit_staged_records_by_client
ON audit_staged_records (generation, client_id);
