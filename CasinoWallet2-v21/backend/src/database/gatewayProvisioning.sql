CREATE TABLE IF NOT EXISTS gateway_provisioning (
    gateway_id INTEGER PRIMARY KEY REFERENCES gateways (id),
    secret_encrypted TEXT NOT NULL,
    assigned_ip TEXT NOT NULL UNIQUE,
    assigned_port INTEGER NOT NULL DEFAULT 3001,
    report_json TEXT,
    reported_at INTEGER,
    diagnostic_requested_at INTEGER,
    recalibration_requested_at INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS gateway_provisioning_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gateway_id INTEGER NOT NULL REFERENCES gateways (id),
    previous_binding_json TEXT NOT NULL,
    target_serial TEXT NOT NULL,
    reason TEXT NOT NULL,
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
);
