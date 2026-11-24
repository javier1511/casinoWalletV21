CREATE TABLE IF NOT EXISTS audit_exclusion_batches (
    id TEXT PRIMARY KEY,
    source_instance_id TEXT NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    client_ids_json TEXT NOT NULL CHECK (json_valid(client_ids_json)),
    search_start_date TEXT NOT NULL,
    search_end_date TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    closed_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS audit_exclusion_items (
    batch_id TEXT NOT NULL REFERENCES audit_exclusion_batches (id),
    record_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    client_id INTEGER NOT NULL,
    client_name TEXT NOT NULL,
    business_date TEXT NOT NULL,
    record_status TEXT,
    dependency_key TEXT NOT NULL,
    snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
    snapshot_hash TEXT NOT NULL,
    archived_at TEXT NOT NULL,
    archived_date TEXT NOT NULL,
    source_generation TEXT NOT NULL,
    restored_at TEXT,
    PRIMARY KEY (batch_id, record_type, record_id)
) STRICT;

CREATE INDEX IF NOT EXISTS audit_exclusion_items_scope
ON audit_exclusion_items (client_id, business_date, record_type, record_id);

CREATE TABLE IF NOT EXISTS audit_exclusion_events (
    id INTEGER PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES audit_exclusion_batches (id),
    operation TEXT NOT NULL CHECK (operation IN ('excluded', 'synchronized', 'restored')),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    details_json TEXT NOT NULL CHECK (json_valid(details_json)),
    created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS audit_publication_queue (
    id TEXT PRIMARY KEY,
    operation TEXT NOT NULL CHECK (operation IN ('sync', 'exclude', 'restore')),
    actor_id INTEGER REFERENCES users (id),
    request_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    batch_id TEXT REFERENCES audit_exclusion_batches (id),
    base_generation TEXT,
    source_instance_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    published_at TEXT,
    CHECK (actor_id IS NOT NULL OR operation = 'sync'),
    UNIQUE (operation, actor_id, request_key)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS audit_only_one_pending_publication
ON audit_publication_queue ((1)) WHERE published_at IS NULL;
