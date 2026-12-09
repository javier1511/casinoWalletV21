-- CasinoWallet2 v20. Esquema canónico completo para una base NUEVA (A).
-- No contiene ALTER, conversiones ni importación de datos anteriores.
-- Los importes del movimiento promocional se guardan en centavos enteros.
-- automatic_session_closures
CREATE TABLE automatic_session_closures (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    state TEXT NOT NULL,
    cause_code TEXT,
    attempts INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    retry_at INTEGER NOT NULL
);

-- business_days
CREATE TABLE business_days (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    business_date TEXT NOT NULL UNIQUE,
    opening_time TEXT NOT NULL,
    closing_time TEXT,
    status TEXT NOT NULL,
    closed_by_user_id INTEGER,
    opened_by_user_id INTEGER,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (closed_by_user_id) REFERENCES users (id),
    FOREIGN KEY (opened_by_user_id) REFERENCES users (id)
);

-- card_authorizations
CREATE TABLE card_authorizations (
    id TEXT PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients (id),
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    gateway_id INTEGER NOT NULL REFERENCES gateways (id),
    card_uid TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('open', 'close')),
    session_id INTEGER,
    authorized_by INTEGER NOT NULL REFERENCES users (id),
    expires_at INTEGER NOT NULL,
    consumed_at TEXT
);

-- cashier_sessions
CREATE TABLE cashier_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    business_day_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    opening_time TEXT NOT NULL,
    closing_time TEXT,
    status TEXT NOT NULL,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_day_id) REFERENCES business_days (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
);

-- client_card_security
CREATE TABLE client_card_security (
    client_id INTEGER PRIMARY KEY REFERENCES clients (id),
    card_uid TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('enabled', 'revoked')),
    pin_hash TEXT NOT NULL,
    pin_salt TEXT NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER,
    updated_by INTEGER NOT NULL REFERENCES users (id),
    updated_at TEXT NOT NULL
);

-- client_promotions
CREATE TABLE client_promotions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    promotion_id INTEGER NOT NULL,
    granted_amount REAL NOT NULL CHECK (granted_amount > 0),
    remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
    wagered_amount REAL NOT NULL DEFAULT 0 CHECK (wagered_amount >= 0),
    withdrawable_amount REAL NOT NULL DEFAULT 0 CHECK (withdrawable_amount >= 0),
    gross_winnings_amount REAL NOT NULL DEFAULT 0 CHECK (gross_winnings_amount >= 0),
    locked_winnings_amount REAL NOT NULL DEFAULT 0 CHECK (locked_winnings_amount >= 0),
    released_winnings_amount REAL NOT NULL DEFAULT 0 CHECK (released_winnings_amount >= 0),
    forfeited_winnings_amount REAL NOT NULL DEFAULT 0 CHECK (forfeited_winnings_amount >= 0),
    winnings_status TEXT NOT NULL DEFAULT 'locked' CHECK (winnings_status IN ('locked', 'released', 'forfeited')),
    winnings_released_date TEXT,
    winnings_released_time TEXT,
    expired_remaining_amount REAL NOT NULL DEFAULT 0 CHECK (expired_remaining_amount >= 0),
    expired_withdrawable_amount REAL NOT NULL DEFAULT 0 CHECK (expired_withdrawable_amount >= 0),
    status TEXT NOT NULL CHECK (
        status IN (
            'available',
            'active',
            'completed',
            'expired',
            'cancelled'
        )
    ),
    assignment_type TEXT NOT NULL DEFAULT 'manual' CHECK (assignment_type IN ('automatic', 'manual')),
    assigned_by_user_id INTEGER,
    assigned_date TEXT NOT NULL,
    assigned_time TEXT NOT NULL,
    valid_from_date TEXT NOT NULL,
    valid_from_time TEXT NOT NULL,
    valid_until_date TEXT,
    valid_until_time TEXT,
    activated_date TEXT,
    activated_time TEXT,
    deactivated_date TEXT,
    deactivated_time TEXT,
    completed_date TEXT,
    completed_time TEXT,
    expired_date TEXT,
    expired_time TEXT,
    cancelled_date TEXT,
    cancelled_time TEXT,
    cancellation_reason TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    "reuse_locked_winnings" INTEGER NOT NULL DEFAULT 1 CHECK (reuse_locked_winnings IN (0, 1)),
    "replay_policy_version" INTEGER NOT NULL DEFAULT 1,
    "replay_enabled_at" TEXT,
    "replay_enabled_by" INTEGER,
    "replayed_winnings_amount" REAL NOT NULL DEFAULT 0 CHECK (replayed_winnings_amount >= 0),
    "grant_event_key" TEXT,
    "grant_rule_id" INTEGER,
    "grant_source" TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT,
    grant_origin_event_key TEXT,
    FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT,
    FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE RESTRICT,
    FOREIGN KEY (assigned_by_user_id) REFERENCES users (id) ON DELETE RESTRICT
);

-- clients
CREATE TABLE clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    primer_apellido TEXT,
    segundo_apellido TEXT,
    celular TEXT NOT NULL UNIQUE,
    direccion_1 TEXT,
    direccion_2 TEXT,
    direccion_3 TEXT,
    curp TEXT NOT NULL UNIQUE,
    nacimiento TEXT NOT NULL,
    genero TEXT NOT NULL,
    registro TEXT NOT NULL,
    hora TEXT NOT NULL,
    card_uid TEXT UNIQUE,
    category TEXT,
    balance REAL NOT NULL DEFAULT 0 CHECK (balance >= 0),
    promotion_balance REAL NOT NULL DEFAULT 0 CHECK (promotion_balance >= 0),
    promotion_withdrawable_balance REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_balance >= 0),
    courtesy_balance REAL NOT NULL DEFAULT 0 CHECK (courtesy_balance >= 0),
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    email TEXT
);

-- digital_receipts
CREATE TABLE digital_receipts (
    sale_id INTEGER PRIMARY KEY REFERENCES sales (id),
    folio TEXT NOT NULL UNIQUE,
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- exceptional_aft_reviews
CREATE TABLE exceptional_aft_reviews (
    id TEXT PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    client_id INTEGER NOT NULL REFERENCES clients (id),
    transaction_id TEXT NOT NULL,
    load_id INTEGER NOT NULL REFERENCES machine_fund_loads (id),
    status TEXT NOT NULL CHECK (status IN ('pending_second_review', 'reviewed')),
    assessment TEXT NOT NULL CHECK (
        assessment IN (
            'unknown',
            'evidence_suggests_sent',
            'evidence_suggests_not_sent'
        )
    ),
    evidence_json TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    reviewed_by INTEGER REFERENCES users (id),
    reviewed_at TEXT,
    reviewer_notes TEXT,
    UNIQUE (session_id, load_id)
);

-- exceptional_compensations
CREATE TABLE exceptional_compensations (
    resolution_id TEXT PRIMARY KEY REFERENCES exceptional_resolutions (id),
    session_id INTEGER NOT NULL UNIQUE REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    business_date TEXT NOT NULL,
    machine_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    load_id INTEGER NOT NULL,
    command_id INTEGER NOT NULL,
    original_transaction_id TEXT NOT NULL,
    wallet_transaction_id INTEGER NOT NULL UNIQUE REFERENCES wallet_transactions (id),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    concept TEXT NOT NULL,
    outcome TEXT NOT NULL,
    balance_before_cents INTEGER NOT NULL,
    balance_after_cents INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users (id),
    approved_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL
);

-- exceptional_resolution_events
CREATE TABLE exceptional_resolution_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resolution_id TEXT NOT NULL REFERENCES exceptional_resolutions (id),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    event_type TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- exceptional_resolutions
CREATE TABLE exceptional_resolutions (
    id TEXT PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    load_id INTEGER NOT NULL REFERENCES machine_fund_loads (id),
    command_id INTEGER NOT NULL REFERENCES gateway_commands (id),
    transaction_id TEXT NOT NULL,
    case_code TEXT NOT NULL,
    status TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    snapshot_hash TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT,
    quarantine_json TEXT,
    result_json TEXT,
    last_error TEXT,
    lease_token TEXT,
    lease_until INTEGER,
    UNIQUE (session_id, session_created_at)
);

-- financial_recoveries
CREATE TABLE financial_recoveries (
    id TEXT PRIMARY KEY,
    session_id INTEGER NOT NULL UNIQUE REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    client_id INTEGER NOT NULL REFERENCES clients (id),
    business_date TEXT,
    status TEXT NOT NULL CHECK (
        status IN (
            'queued',
            'running',
            'waiting_gateway',
            'needs_review',
            'completed'
        )
    ),
    requested_by INTEGER NOT NULL REFERENCES users (id),
    reason TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    lease_until INTEGER,
    last_error TEXT,
    result_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- financial_recovery_batch_items
CREATE TABLE financial_recovery_batch_items (
    batch_id TEXT NOT NULL REFERENCES financial_recovery_batches (id),
    recovery_id TEXT NOT NULL REFERENCES financial_recoveries (id),
    PRIMARY KEY (batch_id, recovery_id)
);

-- financial_recovery_batches
CREATE TABLE financial_recovery_batches (
    id TEXT PRIMARY KEY,
    requested_by INTEGER NOT NULL REFERENCES users (id),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- financial_recovery_events
CREATE TABLE financial_recovery_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recovery_id TEXT NOT NULL REFERENCES financial_recoveries (id),
    event_type TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- financial_session_diagnostics
CREATE TABLE financial_session_diagnostics (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    diagnosis_json TEXT NOT NULL,
    checked_at TEXT NOT NULL
);

-- gateway_command_dispatches
CREATE TABLE gateway_command_dispatches (
    command_id INTEGER PRIMARY KEY REFERENCES gateway_commands (id),
    gateway_id INTEGER NOT NULL REFERENCES gateways (id),
    store_id TEXT NOT NULL,
    identity_json TEXT NOT NULL,
    phase TEXT NOT NULL,
    receipt_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- gateway_commands
CREATE TABLE gateway_commands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gateway_id INTEGER NOT NULL,
    command TEXT NOT NULL,
    payload TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'processing', 'completed', 'failed')
    ),
    result TEXT,
    error_message TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    started_date TEXT,
    started_time TEXT,
    completed_date TEXT,
    completed_time TEXT,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (gateway_id) REFERENCES gateways (id) ON DELETE CASCADE
);

-- gateway_events
CREATE TABLE gateway_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gateway_id INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    description TEXT,
    user_id INTEGER,
    event_date TEXT NOT NULL,
    event_time TEXT NOT NULL,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (gateway_id) REFERENCES gateways (id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users (id)
);

-- gateway_request_nonces
CREATE TABLE gateway_request_nonces (
    device_id TEXT NOT NULL,
    nonce TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (device_id, nonce)
);

-- gateways
CREATE TABLE gateways (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'gateway',
    hostname TEXT,
    ip TEXT,
    mac TEXT UNIQUE,
    architecture TEXT,
    operating_system TEXT,
    version TEXT,
    firmware_version TEXT,
    serial_number TEXT,
    authorization_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        authorization_status IN ('pending', 'authorized', 'rejected', 'disabled')
    ),
    connection_status TEXT NOT NULL DEFAULT 'offline' CHECK (connection_status IN ('online', 'offline')),
    heartbeat_interval INTEGER NOT NULL DEFAULT 30,
    last_seen_at TEXT,
    last_ip TEXT,
    last_version TEXT,
    uptime INTEGER,
    temperature REAL,
    authorized_at TEXT,
    authorized_by INTEGER,
    rejected_at TEXT,
    disabled_at TEXT,
    disabled_reason TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (authorized_by) REFERENCES users (id)
);

-- machine_fund_loads
CREATE TABLE machine_fund_loads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_session_id INTEGER NOT NULL,
    machine_id INTEGER NOT NULL,
    gateway_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    requested_amount REAL NOT NULL CHECK (requested_amount > 0),
    balance_amount REAL NOT NULL DEFAULT 0 CHECK (balance_amount >= 0),
    promotion_amount REAL NOT NULL DEFAULT 0 CHECK (promotion_amount >= 0),
    promotion_withdrawable_amount REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_amount >= 0),
    courtesy_amount REAL NOT NULL DEFAULT 0 CHECK (courtesy_amount >= 0),
    wallet_mode TEXT CHECK (
        wallet_mode IS NULL
        OR wallet_mode IN ('promotion', 'courtesy')
    ),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'processing',
            'completed',
            'failed',
            'cancelled'
        )
    ),
    gateway_command_id INTEGER,
    machine_reference TEXT,
    error_message TEXT,
    requested_date TEXT NOT NULL,
    requested_time TEXT NOT NULL,
    processing_date TEXT,
    processing_time TEXT,
    completed_date TEXT,
    completed_time TEXT,
    failed_date TEXT,
    failed_time TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "promotion_locked_amount" REAL NOT NULL DEFAULT 0 CHECK (promotion_locked_amount >= 0),
    FOREIGN KEY (machine_session_id) REFERENCES machine_sessions (id) ON DELETE RESTRICT,
    FOREIGN KEY (machine_id) REFERENCES machines (id) ON DELETE RESTRICT,
    FOREIGN KEY (gateway_id) REFERENCES gateways (id) ON DELETE RESTRICT,
    FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT,
    FOREIGN KEY (gateway_command_id) REFERENCES gateway_commands (id) ON DELETE SET NULL
);

-- machine_meter_frames
CREATE TABLE machine_meter_frames (
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    store_id TEXT NOT NULL,
    sequence_id INTEGER NOT NULL,
    observed_at TEXT NOT NULL,
    raw_hex TEXT NOT NULL,
    received_at TEXT NOT NULL,
    PRIMARY KEY (machine_id, store_id, sequence_id)
);

-- machine_meters
CREATE TABLE machine_meters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_id INTEGER NOT NULL,
    coin_in INTEGER,
    coin_out INTEGER,
    games_played INTEGER,
    meter_16 INTEGER,
    meter_17 INTEGER,
    extended_19 TEXT,
    recorded_date TEXT NOT NULL,
    recorded_time TEXT NOT NULL,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (machine_id) REFERENCES machines (id) ON DELETE CASCADE
);

-- machine_resolution_holds
CREATE TABLE machine_resolution_holds (
    machine_id INTEGER PRIMARY KEY REFERENCES machines (id),
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    resolution_id TEXT NOT NULL REFERENCES session_resolutions (id),
    status TEXT NOT NULL CHECK (status IN ('held', 'released')),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    released_at TEXT,
    release_evidence_json TEXT
);

-- machine_session_events
CREATE TABLE machine_session_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    event_type TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- machine_session_meter_observations
CREATE TABLE machine_session_meter_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    observed_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    meters_json TEXT NOT NULL,
    accounting_json TEXT,
    credit_json TEXT,
    UNIQUE (session_id, observed_at)
);

-- machine_sessions
CREATE TABLE machine_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    client_promotion_id INTEGER,
    card_uid TEXT,
    business_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    balance_used REAL NOT NULL DEFAULT 0 CHECK (balance_used >= 0),
    promotion_used REAL NOT NULL DEFAULT 0 CHECK (promotion_used >= 0),
    promotion_withdrawable_used REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_used >= 0),
    courtesy_used REAL NOT NULL DEFAULT 0 CHECK (courtesy_used >= 0),
    balance_coin_in_amount REAL NOT NULL DEFAULT 0 CHECK (balance_coin_in_amount >= 0),
    balance_machine_win REAL NOT NULL DEFAULT 0 CHECK (balance_machine_win >= 0),
    balance_winnings REAL NOT NULL DEFAULT 0 CHECK (balance_winnings >= 0),
    promotion_coin_in_amount REAL NOT NULL DEFAULT 0 CHECK (promotion_coin_in_amount >= 0),
    promotion_machine_win REAL NOT NULL DEFAULT 0 CHECK (promotion_machine_win >= 0),
    promotion_winnings REAL NOT NULL DEFAULT 0 CHECK (promotion_winnings >= 0),
    promotion_withdrawable_coin_in_amount REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_coin_in_amount >= 0),
    promotion_withdrawable_machine_win REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_machine_win >= 0),
    promotion_withdrawable_winnings REAL NOT NULL DEFAULT 0 CHECK (promotion_withdrawable_winnings >= 0),
    courtesy_coin_in_amount REAL NOT NULL DEFAULT 0 CHECK (courtesy_coin_in_amount >= 0),
    courtesy_machine_win REAL NOT NULL DEFAULT 0 CHECK (courtesy_machine_win >= 0),
    courtesy_winnings REAL NOT NULL DEFAULT 0 CHECK (courtesy_winnings >= 0),
    coin_in_amount REAL NOT NULL DEFAULT 0 CHECK (coin_in_amount >= 0),
    coin_out_amount REAL NOT NULL DEFAULT 0 CHECK (coin_out_amount >= 0),
    machine_win REAL NOT NULL DEFAULT 0,
    initial_balance REAL NOT NULL DEFAULT 0 CHECK (initial_balance >= 0),
    initial_promotion_balance REAL NOT NULL DEFAULT 0 CHECK (initial_promotion_balance >= 0),
    initial_promotion_withdrawable_balance REAL NOT NULL DEFAULT 0 CHECK (initial_promotion_withdrawable_balance >= 0),
    initial_courtesy_balance REAL NOT NULL DEFAULT 0 CHECK (initial_courtesy_balance >= 0),
    final_balance REAL CHECK (
        final_balance IS NULL
        OR final_balance >= 0
    ),
    final_promotion_balance REAL CHECK (
        final_promotion_balance IS NULL
        OR final_promotion_balance >= 0
    ),
    final_promotion_withdrawable_balance REAL CHECK (
        final_promotion_withdrawable_balance IS NULL
        OR final_promotion_withdrawable_balance >= 0
    ),
    final_courtesy_balance REAL CHECK (
        final_courtesy_balance IS NULL
        OR final_courtesy_balance >= 0
    ),
    cashout_amount REAL CHECK (
        cashout_amount IS NULL
        OR cashout_amount >= 0
    ),
    cashout_transaction_id TEXT,
    denomination REAL NOT NULL CHECK (denomination > 0),
    sas_denomination_code INTEGER,
    coin_in_start INTEGER,
    coin_out_start INTEGER,
    games_played_start INTEGER,
    coin_in_end INTEGER,
    coin_out_end INTEGER,
    games_played_end INTEGER,
    coin_in_delta INTEGER CHECK (
        coin_in_delta IS NULL
        OR coin_in_delta >= 0
    ),
    coin_out_delta INTEGER CHECK (
        coin_out_delta IS NULL
        OR coin_out_delta >= 0
    ),
    games_played_delta INTEGER CHECK (
        games_played_delta IS NULL
        OR games_played_delta >= 0
    ),
    started_date TEXT NOT NULL,
    started_time TEXT NOT NULL,
    ended_date TEXT,
    ended_time TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    observed_coin_in_end INTEGER,
    observed_coin_out_end INTEGER,
    observed_games_played_end INTEGER,
    observed_coin_in_delta INTEGER,
    observed_coin_out_delta INTEGER,
    observed_games_played_delta INTEGER,
    observed_coin_in_amount REAL,
    observed_coin_out_amount REAL,
    observed_machine_win REAL,
    observed_accounting_value REAL,
    observed_metrics_status TEXT,
    observed_at TEXT,
    had_incident INTEGER NOT NULL DEFAULT 0 CHECK (had_incident IN (0, 1)),
    reconciliation_status TEXT NOT NULL DEFAULT 'none',
    resolution_kind TEXT NOT NULL DEFAULT 'normal',
    incident_started_at TEXT,
    incident_resolved_at TEXT,
    last_incident_code TEXT,
    administrative_return_amount REAL NOT NULL DEFAULT 0 CHECK (administrative_return_amount >= 0),
    administrative_resolution_id TEXT,
    "promotion_replay_version" INTEGER NOT NULL DEFAULT 0,
    "promotion_locked_used" REAL NOT NULL DEFAULT 0 CHECK (promotion_locked_used >= 0),
    "promotion_locked_coin_in_amount" REAL NOT NULL DEFAULT 0 CHECK (promotion_locked_coin_in_amount >= 0),
    "promotion_locked_machine_win" REAL NOT NULL DEFAULT 0 CHECK (promotion_locked_machine_win >= 0),
    "promotion_locked_winnings" REAL NOT NULL DEFAULT 0 CHECK (promotion_locked_winnings >= 0),
    "initial_promotion_locked_balance" REAL NOT NULL DEFAULT 0 CHECK (initial_promotion_locked_balance >= 0),
    "final_promotion_locked_balance" REAL CHECK (
        final_promotion_locked_balance IS NULL
        OR final_promotion_locked_balance >= 0
    ),
    FOREIGN KEY (machine_id) REFERENCES machines (id) ON DELETE RESTRICT,
    FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT,
    FOREIGN KEY (client_promotion_id) REFERENCES client_promotions (id) ON DELETE RESTRICT
);

-- machine_telemetry
CREATE TABLE machine_telemetry (
    machine_id INTEGER PRIMARY KEY REFERENCES machines (id),
    payload_json TEXT NOT NULL,
    observed_at TEXT,
    received_at TEXT NOT NULL
);

-- machine_telemetry_history
CREATE TABLE machine_telemetry_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    observed_at TEXT NOT NULL,
    received_at TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    UNIQUE (machine_id, observed_at)
);

-- machines
CREATE TABLE machines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gateway_id INTEGER UNIQUE,
    machine_code TEXT NOT NULL UNIQUE,
    name TEXT,
    zone TEXT,
    manufacturer TEXT,
    model TEXT,
    serial_number TEXT,
    sas_denomination_code INTEGER,
    denomination REAL CHECK (
        denomination IS NULL
        OR denomination > 0
    ),
    status TEXT NOT NULL DEFAULT 'not_configured' CHECK (
        status IN (
            'not_configured',
            'connected',
            'disconnected',
            'maintenance',
            'error',
            'disabled'
        )
    ),
    protocol TEXT NOT NULL DEFAULT 'SAS',
    connection_type TEXT DEFAULT 'serial',
    connection_version TEXT,
    connection_config TEXT,
    sas_online INTEGER NOT NULL DEFAULT 0 CHECK (sas_online IN (0, 1)),
    sas_address INTEGER,
    door_open INTEGER CHECK (
        door_open IS NULL
        OR door_open IN (0, 1)
    ),
    sas_last_event_code TEXT,
    sas_last_event_name TEXT,
    sas_last_event_at TEXT,
    sas_last_seen_at TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (gateway_id) REFERENCES gateways (id) ON DELETE SET NULL
);

-- promotion_automation_state
CREATE TABLE promotion_automation_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_client_id INTEGER NOT NULL DEFAULT 0,
    last_run_at TEXT,
    last_error TEXT
);

-- promotion_campaign_expirations
CREATE TABLE promotion_campaign_expirations (
    promotion_id INTEGER PRIMARY KEY REFERENCES promotions (id) ON DELETE RESTRICT,
    business_date TEXT NOT NULL,
    reason TEXT NOT NULL,
    deadline_date TEXT,
    deadline_time TEXT,
    detected_at TEXT NOT NULL
);

-- promotion_cancellation_audit
CREATE TABLE promotion_cancellation_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_promotion_id INTEGER NOT NULL UNIQUE,
    client_id INTEGER NOT NULL,
    actor_id INTEGER,
    reason TEXT NOT NULL,
    before_json TEXT NOT NULL,
    after_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- promotion_locked_loads
CREATE TABLE promotion_locked_loads (
    fund_load_id INTEGER PRIMARY KEY REFERENCES machine_fund_loads (id) ON DELETE RESTRICT,
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id) ON DELETE RESTRICT,
    client_promotion_id INTEGER NOT NULL REFERENCES client_promotions (id) ON DELETE RESTRICT,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    state TEXT NOT NULL CHECK (
        state IN ('reserved', 'loaded', 'settled', 'cancelled')
    ),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- promotion_replay_events
CREATE TABLE promotion_replay_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_key TEXT NOT NULL UNIQUE,
    client_promotion_id INTEGER NOT NULL REFERENCES client_promotions (id) ON DELETE RESTRICT,
    session_id INTEGER REFERENCES machine_sessions (id) ON DELETE RESTRICT,
    fund_load_id INTEGER REFERENCES machine_fund_loads (id) ON DELETE RESTRICT,
    event_type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
    locked_before_cents INTEGER NOT NULL CHECK (locked_before_cents >= 0),
    locked_after_cents INTEGER NOT NULL CHECK (locked_after_cents >= 0),
    actor_id INTEGER REFERENCES users (id) ON DELETE RESTRICT,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- promotion_replay_session_activity
CREATE TABLE promotion_replay_session_activity (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id) ON DELETE RESTRICT,
    client_promotion_id INTEGER NOT NULL REFERENCES client_promotions (id) ON DELETE RESTRICT,
    session_created_at TEXT NOT NULL,
    policy_version INTEGER NOT NULL CHECK (policy_version = 1),
    loaded_cents INTEGER NOT NULL DEFAULT 0 CHECK (loaded_cents >= 0),
    wagered_cents INTEGER NOT NULL DEFAULT 0 CHECK (wagered_cents >= 0),
    won_cents INTEGER NOT NULL DEFAULT 0 CHECK (won_cents >= 0),
    returned_cents INTEGER NOT NULL DEFAULT 0 CHECK (returned_cents >= 0),
    principal_wagered_cents INTEGER NOT NULL DEFAULT 0 CHECK (principal_wagered_cents >= 0),
    principal_won_cents INTEGER NOT NULL DEFAULT 0 CHECK (principal_won_cents >= 0),
    locked_generated_cents INTEGER NOT NULL DEFAULT 0 CHECK (locked_generated_cents >= 0),
    locked_replayed_cents INTEGER NOT NULL DEFAULT 0 CHECK (locked_replayed_cents >= 0),
    released_cents INTEGER NOT NULL DEFAULT 0 CHECK (released_cents >= 0),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled')),
    source_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- promotion_wager_session_progress
CREATE TABLE promotion_wager_session_progress (
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    client_promotion_id INTEGER NOT NULL REFERENCES client_promotions (id),
    session_created_at TEXT NOT NULL,
    attributed_cents INTEGER NOT NULL DEFAULT 0 CHECK (attributed_cents >= 0),
    applied_cents INTEGER NOT NULL DEFAULT 0 CHECK (applied_cents >= 0),
    coin_in_end INTEGER,
    accounting_value REAL,
    evidence_source TEXT NOT NULL,
    confirmed_at TEXT NOT NULL,
    "principal_attributed_cents" INTEGER NOT NULL DEFAULT 0 CHECK (principal_attributed_cents >= 0),
    "locked_attributed_cents" INTEGER NOT NULL DEFAULT 0 CHECK (locked_attributed_cents >= 0),
    "replay_policy_version" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, client_promotion_id)
);

-- promotions
CREATE TABLE promotions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    amount REAL NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'inactive', 'cancelled')),
    valid_from_date TEXT NOT NULL,
    valid_until_date TEXT NOT NULL,
    valid_from_time TEXT,
    valid_until_time TEXT,
    auto_activate INTEGER NOT NULL CHECK (auto_activate IN (0, 1)),
    forfeit_winnings_on_expiration INTEGER NOT NULL DEFAULT 1 CHECK (forfeit_winnings_on_expiration IN (0, 1)),
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    "reuse_locked_winnings" INTEGER NOT NULL DEFAULT 1 CHECK (reuse_locked_winnings IN (0, 1)),
    delivery_mode TEXT NOT NULL DEFAULT 'operator' CHECK (
        delivery_mode IN ('operator', 'rule_manual', 'rule_automatic')
    ),
    created_by INTEGER REFERENCES users (id),
    created_at TEXT
);

-- rule_actions
CREATE TABLE rule_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    action_type TEXT NOT NULL,
    action_value TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (rule_id) REFERENCES rules (id) ON DELETE CASCADE
);

-- rule_category_effects
CREATE TABLE rule_category_effects (
    root_event_key TEXT NOT NULL,
    client_id INTEGER NOT NULL,
    rule_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    PRIMARY KEY (root_event_key, client_id, rule_id)
);

-- rule_conditions
CREATE TABLE rule_conditions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    parameter TEXT NOT NULL,
    operator TEXT NOT NULL,
    value TEXT,
    second_value TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (rule_id) REFERENCES rules (id) ON DELETE CASCADE
);

-- rule_evaluation_audit
CREATE TABLE rule_evaluation_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT,
    rule_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    business_date TEXT,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- rule_evaluation_snapshots
CREATE TABLE rule_evaluation_snapshots (
    event_key TEXT NOT NULL,
    rule_id INTEGER NOT NULL,
    profile_json TEXT NOT NULL,
    window_json TEXT NOT NULL,
    PRIMARY KEY (event_key, rule_id)
);

-- rule_event_execution_context
CREATE TABLE rule_event_execution_context (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    event_key TEXT NOT NULL,
    promotion_chain TEXT NOT NULL DEFAULT '[]'
);

-- rule_event_outbox
CREATE TABLE rule_event_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT NOT NULL UNIQUE,
    event_name TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    business_date TEXT,
    context_json TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_ms INTEGER NOT NULL DEFAULT 0,
    processed_at TEXT,
    last_error TEXT,
    result_json TEXT
);

-- rule_grant_claims
CREATE TABLE rule_grant_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients (id),
    promotion_id INTEGER NOT NULL REFERENCES promotions (id),
    rule_id INTEGER NOT NULL,
    event_key TEXT NOT NULL,
    grant_key TEXT NOT NULL UNIQUE,
    business_date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    status TEXT NOT NULL CHECK (
        status IN ('pending', 'assigned', 'cancelled', 'expired')
    ),
    client_promotion_id INTEGER REFERENCES client_promotions (id),
    approved_by INTEGER REFERENCES users (id),
    evidence_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    approved_at TEXT
);

-- rules
CREATE TABLE rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    rule_type TEXT NOT NULL CHECK (rule_type IN ('category', 'sms')),
    event TEXT,
    priority INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    start_sales_id INTEGER NOT NULL DEFAULT 0,
    start_assignment_id INTEGER NOT NULL DEFAULT 0,
    start_event_id INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT,
    analysis_scope TEXT NOT NULL DEFAULT 'history',
    analysis_days INTEGER,
    recurrence TEXT NOT NULL DEFAULT 'per_event',
    max_grants INTEGER,
    threshold_parameter TEXT,
    threshold_amount REAL,
    created_by INTEGER REFERENCES users (id),
    created_business_date TEXT,
    campaign_managed INTEGER NOT NULL DEFAULT 0 CHECK (campaign_managed IN (0, 1))
);

-- sale_requests
CREATE TABLE sale_requests (
    user_id INTEGER NOT NULL REFERENCES users (id),
    request_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    sale_id INTEGER NOT NULL REFERENCES sales (id),
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, request_key)
);

-- sales
CREATE TABLE sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    business_day_id INTEGER NOT NULL,
    cashier_session_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL,
    nombre TEXT NOT NULL,
    primer_apellido TEXT,
    segundo_apellido TEXT,
    card_uid TEXT NOT NULL,
    business_date TEXT NOT NULL,
    client_register_date TEXT NOT NULL,
    client_birth_date TEXT NOT NULL,
    client_gender TEXT NOT NULL,
    usuario TEXT NOT NULL,
    fecha_real TEXT NOT NULL,
    hora_real TEXT NOT NULL,
    fondo REAL NOT NULL DEFAULT 0,
    efectivo REAL NOT NULL DEFAULT 0,
    tarjeta REAL NOT NULL DEFAULT 0,
    dolares REAL NOT NULL DEFAULT 0,
    reposicion_tarjeta REAL NOT NULL DEFAULT 0 CHECK (reposicion_tarjeta >= 0),
    promocion REAL NOT NULL DEFAULT 0,
    cortesia REAL NOT NULL DEFAULT 0,
    pago REAL NOT NULL DEFAULT 0 CHECK (pago >= 0),
    pago_balance REAL NOT NULL DEFAULT 0 CHECK (pago_balance >= 0),
    pago_promotion_withdrawable REAL NOT NULL DEFAULT 0 CHECK (pago_promotion_withdrawable >= 0),
    pago_courtesy REAL NOT NULL DEFAULT 0 CHECK (pago_courtesy >= 0),
    jackpot REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    cancelled_date TEXT,
    cancelled_time TEXT,
    cancelled_by_user_id INTEGER,
    cancellation_reason TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (business_day_id) REFERENCES business_days (id),
    FOREIGN KEY (cashier_session_id) REFERENCES cashier_sessions (id),
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (client_id) REFERENCES clients (id),
    FOREIGN KEY (cancelled_by_user_id) REFERENCES users (id)
);

-- sas_cashout_dispatch_audit
CREATE TABLE sas_cashout_dispatch_audit (
    transaction_id TEXT PRIMARY KEY,
    machine_session_id INTEGER NOT NULL,
    machine_id INTEGER NOT NULL,
    state TEXT NOT NULL,
    response_json TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- sas_events
CREATE TABLE sas_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_id INTEGER NOT NULL,
    gateway_id INTEGER,
    device_id TEXT,
    sas_address INTEGER,
    event_code TEXT NOT NULL,
    event_name TEXT NOT NULL,
    event_date TEXT NOT NULL,
    event_time TEXT NOT NULL,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (machine_id) REFERENCES machines (id) ON DELETE CASCADE,
    FOREIGN KEY (gateway_id) REFERENCES gateways (id) ON DELETE SET NULL
);

-- sas_fund_load_confirmation_audit
CREATE TABLE sas_fund_load_confirmation_audit (
    command_id INTEGER PRIMARY KEY REFERENCES gateway_commands (id),
    machine_session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    transaction_id TEXT NOT NULL,
    raw_response_hex TEXT NOT NULL,
    state TEXT NOT NULL,
    error_code TEXT,
    attempts INTEGER NOT NULL DEFAULT 1,
    first_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- security_events
CREATE TABLE security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    event_type TEXT NOT NULL,
    client_id INTEGER,
    machine_id INTEGER,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- security_metadata
CREATE TABLE security_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Alertas de operación de sala. Cada episodio conserva su evidencia inicial
-- y un historial de atención/resolución; nunca modifica movimientos de dinero.
CREATE TABLE room_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    condition_key TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'condition' CHECK (kind IN ('condition', 'event')),
    machine_id INTEGER REFERENCES machines(id) ON DELETE SET NULL,
    machine_name TEXT,
    zone TEXT,
    code TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'info')),
    message TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'attended', 'resolved')),
    first_detected_at TEXT NOT NULL,
    last_detected_at TEXT NOT NULL,
    details_json TEXT NOT NULL CHECK (json_valid(details_json) AND json_type(details_json) = 'object'),
    attended_by_user_id INTEGER REFERENCES users(id),
    attended_by TEXT,
    attended_at TEXT,
    note TEXT,
    resolved_at TEXT,
    CHECK (last_detected_at >= first_detected_at),
    CHECK ((status = 'resolved') = (resolved_at IS NOT NULL)),
    CHECK (status <> 'open' OR attended_at IS NULL),
    CHECK (status <> 'attended' OR attended_at IS NOT NULL),
    CHECK (kind <> 'event' OR status <> 'resolved'),
    CHECK ((attended_by_user_id IS NULL AND attended_by IS NULL AND attended_at IS NULL AND note IS NULL)
        OR (attended_by_user_id IS NOT NULL AND attended_by IS NOT NULL AND attended_at IS NOT NULL AND note IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX room_alerts_active_condition ON room_alerts(condition_key)
    WHERE status IN ('open', 'attended');
CREATE INDEX room_alerts_status_date ON room_alerts(status, last_detected_at);
CREATE INDEX room_alerts_machine_status ON room_alerts(machine_id, status);
CREATE INDEX room_alerts_kind_status ON room_alerts(kind, status);
CREATE INDEX room_alert_security_events_created ON security_events(event_type, created_at);

CREATE TABLE room_alert_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES room_alerts(id),
    event_type TEXT NOT NULL CHECK (event_type IN ('detected', 'attended', 'resolved')),
    actor_user_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    details_json TEXT NOT NULL CHECK (json_valid(details_json) AND json_type(details_json) = 'object'),
    note TEXT,
    CHECK ((event_type = 'attended') = (actor_user_id IS NOT NULL)),
    CHECK ((event_type = 'attended') = (note IS NOT NULL)),
    UNIQUE (alert_id, event_type)
) STRICT;
CREATE INDEX room_alert_events_by_alert ON room_alert_events(alert_id, id);
CREATE TRIGGER room_alert_events_no_update BEFORE UPDATE ON room_alert_events BEGIN
    SELECT RAISE(ABORT, 'ROOM_ALERT_EVENT_IMMUTABLE');
END;
CREATE TRIGGER room_alert_events_no_delete BEFORE DELETE ON room_alert_events BEGIN
    SELECT RAISE(ABORT, 'ROOM_ALERT_EVENT_IMMUTABLE');
END;

CREATE TABLE room_alert_scan_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    scanned_at TEXT NOT NULL
) STRICT;

-- session_cashout_snapshots
CREATE TABLE session_cashout_snapshots (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    meters_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- session_closing_leases
CREATE TABLE session_closing_leases (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id),
    token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);

-- session_fund_activity
CREATE TABLE session_fund_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_session_id INTEGER NOT NULL,
    fund_type TEXT NOT NULL CHECK (
        fund_type IN (
            'balance',
            'promotion',
            'promotion_withdrawable',
            'courtesy'
        )
    ),
    amount_loaded REAL NOT NULL DEFAULT 0 CHECK (amount_loaded >= 0),
    amount_wagered REAL NOT NULL DEFAULT 0 CHECK (amount_wagered >= 0),
    amount_won REAL NOT NULL DEFAULT 0 CHECK (amount_won >= 0),
    amount_returned REAL NOT NULL DEFAULT 0 CHECK (amount_returned >= 0),
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (machine_session_id) REFERENCES machine_sessions (id) ON DELETE CASCADE,
    UNIQUE (machine_session_id, fund_type)
);

-- session_operating_context
CREATE TABLE session_operating_context (
    session_id INTEGER PRIMARY KEY REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    zone TEXT,
    accounting_json TEXT,
    captured_at TEXT NOT NULL
);

-- session_resolution_events
CREATE TABLE session_resolution_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resolution_id TEXT NOT NULL REFERENCES session_resolutions (id),
    session_id INTEGER NOT NULL REFERENCES machine_sessions (id),
    actor_id INTEGER REFERENCES users (id),
    event_type TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- session_resolutions
CREATE TABLE session_resolutions (
    id TEXT PRIMARY KEY,
    session_id INTEGER NOT NULL UNIQUE REFERENCES machine_sessions (id),
    session_created_at TEXT NOT NULL,
    machine_id INTEGER NOT NULL REFERENCES machines (id),
    client_id INTEGER NOT NULL REFERENCES clients (id),
    business_date TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('sas', 'administrative_credit')),
    status TEXT NOT NULL CHECK (
        status IN (
            'proposed',
            'approved',
            'running',
            'needs_review',
            'settled',
            'settled_retained'
        )
    ),
    snapshot_hash TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    proposed_by INTEGER NOT NULL REFERENCES users (id),
    approved_by INTEGER REFERENCES users (id),
    reason TEXT NOT NULL,
    approved_at TEXT,
    lease_token TEXT,
    lease_until INTEGER,
    last_error TEXT,
    residual_transaction_id TEXT,
    residual_recovered_amount REAL,
    result_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- users
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    cashier_type TEXT CHECK (
        cashier_type IS NULL
        OR cashier_type IN ('vendedor', 'caja')
    ),
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- wallet_transactions
CREATE TABLE wallet_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL,
    machine_id INTEGER,
    machine_session_id INTEGER,
    client_promotion_id INTEGER,
    transaction_type TEXT NOT NULL CHECK (
        transaction_type IN (
            'deposit',
            'withdrawal',
            'promotion_grant',
            'promotion_expiration',
            'promotion_winnings',
            'promotion_withdrawable_winnings',
            'promotion_winnings_expiration',
            'balance_winnings',
            'courtesy_winnings',
            'load_balance_to_machine',
            'load_promotion_to_machine',
            'load_promotion_withdrawable_to_machine',
            'load_courtesy_to_machine',
            'return_balance_from_machine',
            'return_promotion_from_machine',
            'return_promotion_withdrawable_from_machine',
            'return_courtesy_from_machine',
            'adjustment_credit',
            'adjustment_debit'
        )
    ),
    wallet_type TEXT NOT NULL CHECK (
        wallet_type IN (
            'balance',
            'promotion',
            'promotion_withdrawable',
            'courtesy'
        )
    ),
    amount REAL NOT NULL CHECK (amount > 0),
    balance_before REAL NOT NULL CHECK (balance_before >= 0),
    promotion_balance_before REAL NOT NULL CHECK (promotion_balance_before >= 0),
    promotion_withdrawable_balance_before REAL NOT NULL CHECK (promotion_withdrawable_balance_before >= 0),
    courtesy_balance_before REAL NOT NULL CHECK (courtesy_balance_before >= 0),
    balance_after REAL NOT NULL CHECK (balance_after >= 0),
    promotion_balance_after REAL NOT NULL CHECK (promotion_balance_after >= 0),
    promotion_withdrawable_balance_after REAL NOT NULL CHECK (promotion_withdrawable_balance_after >= 0),
    courtesy_balance_after REAL NOT NULL CHECK (courtesy_balance_after >= 0),
    status TEXT NOT NULL DEFAULT 'completed' CHECK (
        status IN ('pending', 'completed', 'failed', 'cancelled')
    ),
    reference TEXT,
    description TEXT,
    created_date TEXT NOT NULL,
    created_time TEXT NOT NULL,
    updated_date TEXT NOT NULL,
    updated_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients (id),
    FOREIGN KEY (machine_id) REFERENCES machines (id),
    FOREIGN KEY (machine_session_id) REFERENCES machine_sessions (id),
    FOREIGN KEY (client_promotion_id) REFERENCES client_promotions (id) ON DELETE RESTRICT
);

-- web_sessions
CREATE TABLE web_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id),
    csrf_token TEXT NOT NULL,
    password_fingerprint TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    idle_expires_at INTEGER NOT NULL,
    reauthenticated_at INTEGER,
    revoked_at INTEGER
);

-- =========================================================
-- Caja, depósitos, wagering y liquidaciones fiscales
-- =========================================================
-- Los comprobantes guardan los importes en centavos y el origen fiscal confirmado.
-- El fondo de caja se conserva separado de las ventas de los clientes.
-- sale_deposit_breakdown
CREATE TABLE sale_deposit_breakdown (
    sale_id INTEGER PRIMARY KEY REFERENCES sales (id) ON DELETE RESTRICT,
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    base_cents INTEGER NOT NULL CHECK (base_cents BETWEEN 0 AND gross_cents),
    reserve_cents INTEGER NOT NULL CHECK (reserve_cents BETWEEN 0 AND base_cents),
    custody_cents INTEGER NOT NULL CHECK (custody_cents = base_cents - reserve_cents),
    credited_cents INTEGER CHECK (credited_cents = gross_cents - reserve_cents - fiscal_withheld_cents),
    play_only_cents INTEGER CHECK ( play_only_cents IS NULL OR ( credited_cents IS NOT NULL AND play_only_cents = gross_cents - base_cents ) ),
    fiscal_withheld_cents INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_withheld_cents >= 0 AND reserve_cents + fiscal_withheld_cents <= gross_cents),
    fiscal_profile_id INTEGER REFERENCES fiscal_profiles (id) ON DELETE RESTRICT,
    commercial_policy_id INTEGER REFERENCES commercial_deposit_policies (id) ON DELETE RESTRICT,
    commercial_policy_version INTEGER CHECK (commercial_policy_version IS NULL OR commercial_policy_version >= 1)
) STRICT;

-- balance_wagering_rules
CREATE TABLE balance_wagering_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    multiplier_tenths INTEGER NOT NULL CHECK (multiplier_tenths BETWEEN 5 AND 30),
    user_id INTEGER NOT NULL REFERENCES users(id),
    sales_cutoff_id INTEGER CHECK (sales_cutoff_id IS NULL OR sales_cutoff_id >= 0),
    session_event_cutoff_id INTEGER CHECK (session_event_cutoff_id IS NULL OR session_event_cutoff_id >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- sale_balance_wagering
CREATE TABLE sale_balance_wagering (
    sale_id INTEGER PRIMARY KEY REFERENCES sales(id),
    rule_id INTEGER NOT NULL REFERENCES balance_wagering_rules(id),
    required_cents INTEGER NOT NULL CHECK (required_cents >= 0),
    reset_cycle INTEGER NOT NULL CHECK (reset_cycle IN (0, 1)),
    basis_cents INTEGER CHECK (basis_cents IS NULL OR basis_cents >= 0)
) STRICT;

-- sale_withdrawal_breakdown
CREATE TABLE sale_withdrawal_breakdown (
    sale_id INTEGER PRIMARY KEY REFERENCES sales(id),
    full_withdrawal INTEGER NOT NULL CHECK (full_withdrawal IN (0, 1)),
    gross_cents INTEGER NOT NULL CHECK (gross_cents > 0),
    refund_cents INTEGER NOT NULL CHECK (refund_cents >= 0),
    prize_cents INTEGER NOT NULL CHECK (prize_cents >= 0),
    federal_cents INTEGER NOT NULL CHECK (federal_cents >= 0),
    state_cents INTEGER NOT NULL CHECK (state_cents >= 0),
    unclassified_cents INTEGER NOT NULL CHECK (unclassified_cents >= 0),
    origin_gross_cents INTEGER CHECK (origin_gross_cents IS NULL OR origin_gross_cents >= 0),
    origin_redeemable_cents INTEGER CHECK (origin_redeemable_cents IS NULL OR origin_redeemable_cents >= 0),
    origin_deposits_json TEXT CHECK (origin_deposits_json IS NULL OR json_valid(origin_deposits_json)),
    cycle_after_sale_id INTEGER REFERENCES sales(id),
    balance_after_cents INTEGER CHECK (balance_after_cents IS NULL OR balance_after_cents >= 0),
    withdrawal_kind TEXT CHECK (withdrawal_kind IS NULL OR withdrawal_kind IN ('full','prize_only')),
    cycle_after_session_id INTEGER REFERENCES machine_sessions(id),
    available_prize_cents INTEGER CHECK (available_prize_cents IS NULL OR available_prize_cents >= 0),
    remaining_capital_cents INTEGER CHECK (remaining_capital_cents IS NULL OR remaining_capital_cents >= 0),
    prior_refund_cents INTEGER CHECK (prior_refund_cents IS NULL OR prior_refund_cents >= 0),
    prior_prize_cents INTEGER CHECK (prior_prize_cents IS NULL OR prior_prize_cents >= 0),
    prior_federal_cents INTEGER CHECK (prior_federal_cents IS NULL OR prior_federal_cents >= 0),
    prior_state_cents INTEGER CHECK (prior_state_cents IS NULL OR prior_state_cents >= 0),
    prior_net_paid_cents INTEGER CHECK (prior_net_paid_cents IS NULL OR prior_net_paid_cents >= 0),
    origin_reference_gross_cents INTEGER CHECK (origin_reference_gross_cents IS NULL OR origin_reference_gross_cents >= 0),
    origin_reference_redeemable_cents INTEGER CHECK (origin_reference_redeemable_cents IS NULL OR origin_reference_redeemable_cents >= 0),
    other_tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (other_tax_cents >= 0),
    assumed_tax_cents INTEGER NOT NULL DEFAULT 0 CHECK (assumed_tax_cents >= 0),
    fiscal_profile_id INTEGER REFERENCES fiscal_profiles (id) ON DELETE RESTRICT,
    CHECK (refund_cents + prize_cents + unclassified_cents = gross_cents),
    CHECK (federal_cents + state_cents + other_tax_cents <= prize_cents)
) STRICT;

-- cashier_fund_movements
CREATE TABLE cashier_fund_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    business_day_id INTEGER NOT NULL REFERENCES business_days(id),
    cashier_session_id INTEGER NOT NULL REFERENCES cashier_sessions(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    business_date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    request_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, request_key)
) STRICT;

-- =========================================================
-- Configuración fiscal centralizada y asientos fiscales reales
-- =========================================================
-- Conserva versiones inmutables de perfiles, conceptos de impuestos del
-- participante y del operador, disminuciones legalmente documentadas y
-- asientos fiscales reales (con compensaciones inmutables por anulación).
-- fiscal_profiles
CREATE TABLE fiscal_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    entity_code TEXT NOT NULL,
    entity_name TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version >= 1),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    valid_from_date TEXT NOT NULL,
    valid_until_date TEXT,
    currency TEXT NOT NULL DEFAULT 'MXN' CHECK (currency = 'MXN'),
    rounding_mode TEXT NOT NULL DEFAULT 'half_up_per_line' CHECK (rounding_mode IN ('half_up_per_line')),
    withdrawal_rule_mode TEXT NOT NULL DEFAULT 'full_or_prize_only' CHECK (withdrawal_rule_mode IN ('full_only', 'full_or_prize_only')),
    fiscal_validated INTEGER NOT NULL DEFAULT 0 CHECK (fiscal_validated IN (0, 1)),
    validation_reference TEXT,
    validation_notes TEXT,
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT,
    approval_reason TEXT,
    archived_by INTEGER REFERENCES users (id),
    archived_at TEXT,
    archive_reason TEXT,
    created_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    updated_by INTEGER NOT NULL REFERENCES users (id),
    updated_at TEXT NOT NULL,
    UNIQUE (entity_code, version),
    CHECK (valid_until_date IS NULL OR valid_until_date >= valid_from_date),
    CHECK (status <> 'active' OR (fiscal_validated = 1 AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND LENGTH(TRIM(COALESCE(approval_reason, ''))) > 0)),
    CHECK (status <> 'archived' OR (archived_by IS NOT NULL AND archived_at IS NOT NULL AND LENGTH(TRIM(COALESCE(archive_reason, ''))) > 0))
) STRICT;

-- fiscal_tax_concepts
CREATE TABLE fiscal_tax_concepts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fiscal_profile_id INTEGER NOT NULL REFERENCES fiscal_profiles (id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal', 'state', 'municipal')),
    taxpayer_role TEXT NOT NULL CHECK (taxpayer_role IN ('participant', 'operator')),
    event_type TEXT NOT NULL CHECK (event_type IN ('deposit', 'prize', 'period_operator')),
    taxable_base_type TEXT NOT NULL CHECK (
        taxable_base_type IN (
            'gross_deposit',
            'prize_amount',
            'operator_gross_deposits',
            'operator_net_gaming_revenue',
            'operator_coin_in',
            'operator_machine_win',
            'operator_prizes_paid'
        )
    ),
    rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    settlement_mode TEXT NOT NULL CHECK (
        settlement_mode IN ('withheld_from_client', 'assumed_by_operator', 'operator_obligation')
    ),
    causation_moment TEXT NOT NULL CHECK (
        causation_moment IN ('deposit_receipt', 'prize_payment', 'period_close')
    ),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    display_order INTEGER NOT NULL DEFAULT 0,
    legal_reference TEXT NOT NULL DEFAULT '',
    validation_note TEXT NOT NULL DEFAULT '',
    UNIQUE (fiscal_profile_id, code),
    CHECK (
        (taxpayer_role = 'participant' AND event_type IN ('deposit', 'prize') AND settlement_mode IN ('withheld_from_client', 'assumed_by_operator'))
        OR (taxpayer_role = 'operator' AND event_type = 'period_operator' AND settlement_mode = 'operator_obligation')
    ),
    CHECK (
        (event_type = 'deposit' AND taxable_base_type = 'gross_deposit' AND causation_moment = 'deposit_receipt')
        OR (event_type = 'prize' AND taxable_base_type = 'prize_amount' AND causation_moment = 'prize_payment')
        OR (event_type = 'period_operator' AND taxable_base_type IN ('operator_gross_deposits', 'operator_net_gaming_revenue', 'operator_coin_in', 'operator_machine_win', 'operator_prizes_paid') AND causation_moment = 'period_close')
    )
) STRICT;

-- fiscal_deductions
CREATE TABLE fiscal_deductions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fiscal_profile_id INTEGER NOT NULL REFERENCES fiscal_profiles (id) ON DELETE RESTRICT,
    concept_code TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('acreditamiento', 'deduccion_autorizada', 'compensacion_legal')),
    business_date TEXT NOT NULL,
    period_start_date TEXT NOT NULL,
    period_end_date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    applies_to TEXT NOT NULL CHECK (applies_to IN ('tax_base', 'tax_due')),
    legal_basis TEXT NOT NULL CHECK (LENGTH(TRIM(legal_basis)) > 0),
    document_reference TEXT NOT NULL CHECK (LENGTH(TRIM(document_reference)) > 0),
    description TEXT NOT NULL CHECK (LENGTH(TRIM(description)) > 0),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'revoked')),
    created_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT,
    approval_reason TEXT,
    revoked_by INTEGER REFERENCES users (id),
    revoked_at TEXT,
    revocation_reason TEXT,
    CHECK (period_end_date >= period_start_date),
    CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND LENGTH(TRIM(COALESCE(approval_reason, ''))) > 0)),
    CHECK (status <> 'revoked' OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL AND LENGTH(TRIM(COALESCE(revocation_reason, ''))) > 0))
) STRICT;

-- commercial_deposit_policies
-- Política comercial independiente de impuestos legales: configura la reserva
-- comercial real aplicada a recargas (incluida reserva 0%) sin alterar impuestos.
CREATE TABLE commercial_deposit_policies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    version INTEGER NOT NULL UNIQUE CHECK (version >= 1),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    valid_from_date TEXT NOT NULL,
    valid_until_date TEXT,
    base_percent_bps INTEGER NOT NULL CHECK (base_percent_bps BETWEEN 0 AND 10000),
    reserve_percent_bps INTEGER NOT NULL CHECK (reserve_percent_bps BETWEEN 0 AND 10000),
    notes TEXT NOT NULL DEFAULT '',
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT,
    approval_reason TEXT,
    archived_by INTEGER REFERENCES users (id),
    archived_at TEXT,
    archive_reason TEXT,
    created_by INTEGER NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    updated_by INTEGER NOT NULL REFERENCES users (id),
    updated_at TEXT NOT NULL,
    CHECK (valid_until_date IS NULL OR valid_until_date >= valid_from_date),
    CHECK (status <> 'active' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND LENGTH(TRIM(COALESCE(approval_reason, ''))) > 0)),
    CHECK (status <> 'archived' OR (archived_by IS NOT NULL AND archived_at IS NOT NULL AND LENGTH(TRIM(COALESCE(archive_reason, ''))) > 0))
) STRICT;

-- fiscal_configuration_audit
CREATE TABLE fiscal_configuration_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('profile', 'deduction', 'commercial_policy')),
    entity_id INTEGER NOT NULL,
    action TEXT NOT NULL CHECK (
        action IN (
            'created',
            'updated',
            'validated',
            'activated',
            'validity_closed',
            'archived',
            'deleted_draft',
            'deduction_created',
            'deduction_updated',
            'deduction_approved',
            'deduction_revoked',
            'deduction_deleted_draft',
            'commercial_policy_created',
            'commercial_policy_updated',
            'commercial_policy_activated',
            'commercial_policy_validity_closed',
            'commercial_policy_archived',
            'commercial_policy_deleted_draft'
        )
    ),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    valid_from_date TEXT,
    valid_until_date TEXT,
    previous_status TEXT,
    new_status TEXT,
    before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
    after_json TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
    created_at TEXT NOT NULL
) STRICT;

-- sale_fiscal_assessments
CREATE TABLE sale_fiscal_assessments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL REFERENCES sales (id) ON DELETE RESTRICT,
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('original', 'cancellation_reversal')),
    reverses_assessment_id INTEGER REFERENCES sale_fiscal_assessments (id) ON DELETE RESTRICT,
    operation_type TEXT NOT NULL CHECK (operation_type IN ('deposit', 'withdrawal')),
    business_date TEXT NOT NULL,
    fiscal_profile_id INTEGER NOT NULL REFERENCES fiscal_profiles (id) ON DELETE RESTRICT,
    fiscal_profile_version INTEGER NOT NULL CHECK (fiscal_profile_version >= 1),
    fiscal_profile_name TEXT NOT NULL,
    entity_code TEXT NOT NULL,
    entity_name TEXT NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    gross_cents INTEGER NOT NULL,
    taxable_base_cents INTEGER NOT NULL,
    refund_cents INTEGER NOT NULL DEFAULT 0,
    prize_cents INTEGER NOT NULL DEFAULT 0,
    caused_tax_cents INTEGER NOT NULL,
    withheld_tax_cents INTEGER NOT NULL,
    assumed_by_operator_cents INTEGER NOT NULL,
    client_net_cents INTEGER NOT NULL,
    payment_method_summary TEXT NOT NULL DEFAULT '',
    reason TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (sale_id, operation_type, entry_kind),
    CHECK (
        (entry_kind = 'original' AND reverses_assessment_id IS NULL AND gross_cents > 0 AND taxable_base_cents >= 0 AND caused_tax_cents >= 0 AND withheld_tax_cents >= 0 AND assumed_by_operator_cents >= 0 AND client_net_cents >= 0)
        OR (entry_kind = 'cancellation_reversal' AND reverses_assessment_id IS NOT NULL AND gross_cents < 0 AND taxable_base_cents <= 0 AND caused_tax_cents <= 0 AND withheld_tax_cents <= 0 AND assumed_by_operator_cents <= 0 AND client_net_cents <= 0)
    ),
    CHECK (caused_tax_cents = withheld_tax_cents + assumed_by_operator_cents),
    CHECK (client_net_cents = gross_cents - withheld_tax_cents)
) STRICT;

-- sale_fiscal_tax_lines
CREATE TABLE sale_fiscal_tax_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assessment_id INTEGER NOT NULL REFERENCES sale_fiscal_assessments (id) ON DELETE RESTRICT,
    sale_id INTEGER NOT NULL REFERENCES sales (id) ON DELETE RESTRICT,
    entry_kind TEXT NOT NULL CHECK (entry_kind IN ('original', 'cancellation_reversal')),
    concept_code TEXT NOT NULL,
    concept_name TEXT NOT NULL,
    jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal', 'state', 'municipal')),
    taxpayer_role TEXT NOT NULL CHECK (taxpayer_role IN ('participant', 'operator')),
    event_type TEXT NOT NULL CHECK (event_type IN ('deposit', 'prize')),
    taxable_base_type TEXT NOT NULL,
    causation_moment TEXT NOT NULL,
    settlement_mode TEXT NOT NULL CHECK (settlement_mode IN ('withheld_from_client', 'assumed_by_operator')),
    rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    taxable_base_cents INTEGER NOT NULL,
    caused_cents INTEGER NOT NULL,
    withheld_cents INTEGER NOT NULL,
    assumed_by_operator_cents INTEGER NOT NULL,
    legal_reference TEXT NOT NULL DEFAULT '',
    CHECK (caused_cents = withheld_cents + assumed_by_operator_cents)
) STRICT;

CREATE INDEX idx_fiscal_profiles_entity_status ON fiscal_profiles (entity_code, status, valid_from_date, valid_until_date);
CREATE INDEX idx_fiscal_profiles_status_dates ON fiscal_profiles (status, valid_from_date, valid_until_date);
CREATE INDEX idx_fiscal_tax_concepts_profile ON fiscal_tax_concepts (fiscal_profile_id, display_order, id);
CREATE INDEX idx_fiscal_deductions_period ON fiscal_deductions (status, period_start_date, period_end_date, fiscal_profile_id);
CREATE INDEX idx_commercial_deposit_policies_status_dates ON commercial_deposit_policies (status, valid_from_date, valid_until_date);
CREATE INDEX idx_fiscal_config_audit_entity ON fiscal_configuration_audit (entity_type, entity_id, id);
CREATE INDEX idx_sale_fiscal_assessments_date ON sale_fiscal_assessments (business_date, operation_type, entry_kind);
CREATE INDEX idx_sale_fiscal_assessments_profile ON sale_fiscal_assessments (fiscal_profile_id, business_date);
CREATE INDEX idx_sale_fiscal_assessments_sale ON sale_fiscal_assessments (sale_id, operation_type, entry_kind);
CREATE INDEX idx_sale_fiscal_tax_lines_assessment ON sale_fiscal_tax_lines (assessment_id, id);
CREATE INDEX idx_sale_fiscal_tax_lines_sale ON sale_fiscal_tax_lines (sale_id, concept_code);

-- =========================================================
-- Actividad promocional y administración de campañas
-- =========================================================
-- Movimientos reconocidos por día operativo, separados del saldo actual.
-- Se generan en la MISMA transacción que modifica la asignación o reserva.
-- Un reintento sin cambio de contador no crea un nuevo movimiento.
-- Las diferencias se calculan entre centavos enteros, nunca sumando floats.
-- promotion_activity
CREATE TABLE promotion_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT UNIQUE,
    promotion_id INTEGER NOT NULL REFERENCES promotions (id),
    client_id INTEGER NOT NULL REFERENCES clients (id),
    client_promotion_id INTEGER REFERENCES client_promotions (id),
    rule_id INTEGER REFERENCES rules (id),
    claim_id INTEGER REFERENCES rule_grant_claims (id),
    business_date TEXT NOT NULL,
    activity_type TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    before_cents INTEGER,
    after_cents INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- promotion_management_audit
CREATE TABLE promotion_management_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    promotion_id INTEGER NOT NULL,
    administrator_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    prior_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =========================================================
-- Marketing, segmentos CRM y lealtad
-- =========================================================
-- crm_segments
CREATE TABLE crm_segments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- crm_segment_members
CREATE TABLE crm_segment_members (
    segment_id INTEGER NOT NULL REFERENCES crm_segments(id),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    PRIMARY KEY (segment_id, client_id)
) STRICT;

-- marketing_campaigns
CREATE TABLE marketing_campaigns (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    objective TEXT NOT NULL,
    starts_on TEXT NOT NULL,
    ends_on TEXT NOT NULL,
    starts_time TEXT,
    ends_time TEXT,
    promotion_delivery_mode TEXT CHECK (promotion_delivery_mode IN ('rule_manual','rule_automatic')),
    promotion_auto_activate INTEGER CHECK (promotion_auto_activate IN (0,1)),
    promotion_forfeit_winnings INTEGER CHECK (promotion_forfeit_winnings IN (0,1)),
    budget_cents INTEGER CHECK (budget_cents >= 0),
    status TEXT NOT NULL CHECK (status IN ('draft','active','inactive')),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- marketing_campaign_segments
CREATE TABLE marketing_campaign_segments (
    campaign_id INTEGER NOT NULL REFERENCES marketing_campaigns(id),
    segment_id INTEGER NOT NULL REFERENCES crm_segments(id),
    PRIMARY KEY (campaign_id, segment_id)
) STRICT;

-- marketing_campaign_rules
CREATE TABLE marketing_campaign_rules (
    campaign_id INTEGER NOT NULL REFERENCES marketing_campaigns(id),
    rule_id INTEGER NOT NULL REFERENCES rules(id),
    PRIMARY KEY (campaign_id, rule_id)
) STRICT;

-- marketing_campaign_promotions
CREATE TABLE marketing_campaign_promotions (
    campaign_id INTEGER NOT NULL REFERENCES marketing_campaigns(id),
    promotion_id INTEGER NOT NULL REFERENCES promotions(id),
    PRIMARY KEY (campaign_id, promotion_id)
) STRICT;

-- Automatic raffle configuration and immutable issued tickets.
CREATE TABLE campaign_raffles (
    campaign_id INTEGER PRIMARY KEY REFERENCES marketing_campaigns(id),
    rule_id INTEGER NOT NULL REFERENCES rules(id),
    basis TEXT NOT NULL CHECK (basis IN ('coin_in','machine_win','total_deposits')),
    threshold_cents INTEGER NOT NULL CHECK (threshold_cents > 0),
    max_folios INTEGER CHECK (max_folios > 0),
    claim_until TEXT NOT NULL,
    configured_at TEXT NOT NULL,
    terms TEXT NOT NULL DEFAULT '',
    eligibility_text TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE campaign_raffle_draws (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES campaign_raffles(campaign_id),
    draw_at TEXT NOT NULL,
    prize_cents INTEGER NOT NULL CHECK (prize_cents > 0),
    UNIQUE (campaign_id, draw_at)
) STRICT;

CREATE TABLE campaign_raffle_events (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES campaign_raffles(campaign_id),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    event_key TEXT NOT NULL,
    subject_type TEXT NOT NULL CHECK (subject_type IN ('sale','machine_session')),
    subject_id INTEGER NOT NULL,
    business_date TEXT NOT NULL,
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    occurred_at TEXT NOT NULL,
    reversed_at TEXT,
    UNIQUE (campaign_id, event_key)
) STRICT;

CREATE TABLE campaign_raffle_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaign_raffles(campaign_id),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    raffle_event_id INTEGER NOT NULL REFERENCES campaign_raffle_events(id),
    business_date TEXT NOT NULL,
    issued_at TEXT NOT NULL,
    snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json))
) STRICT;

CREATE TABLE campaign_raffle_folios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES campaign_raffle_tickets(id),
    voided_at TEXT
) STRICT;

CREATE INDEX idx_raffle_events_client ON campaign_raffle_events(campaign_id,client_id);
CREATE INDEX idx_raffle_events_subject ON campaign_raffle_events(subject_type,subject_id);
CREATE INDEX idx_raffle_tickets_client ON campaign_raffle_tickets(campaign_id,client_id);
CREATE INDEX idx_raffle_folios_ticket ON campaign_raffle_folios(ticket_id);

-- marketing_messages
CREATE TABLE marketing_messages (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES marketing_campaigns(id),
    rule_id INTEGER REFERENCES rules(id),
    channel TEXT NOT NULL CHECK (channel IN ('internal','sms','email')),
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready','archived')),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- marketing_activities
CREATE TABLE marketing_activities (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES marketing_campaigns(id),
    kind TEXT NOT NULL CHECK(kind IN ('event','raffle')),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    scheduled_on TEXT NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- marketing_activity_participants
CREATE TABLE marketing_activity_participants (
    activity_id INTEGER NOT NULL REFERENCES marketing_activities(id),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    registered_by INTEGER NOT NULL REFERENCES users(id),
    business_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(activity_id,client_id)
) STRICT;

-- loyalty_settings
CREATE TABLE loyalty_settings (
    id INTEGER PRIMARY KEY,
    allow_multiple INTEGER NOT NULL CHECK (allow_multiple IN (0,1)),
    expiration_days INTEGER NOT NULL CHECK (expiration_days >= 0),
    courtesy_enabled INTEGER NOT NULL CHECK(courtesy_enabled IN (0,1)),
    courtesy_points INTEGER NOT NULL CHECK(courtesy_points > 0),
    courtesy_cents INTEGER NOT NULL CHECK(courtesy_cents > 0),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- loyalty_accrual_rules
CREATE TABLE loyalty_accrual_rules (
    id INTEGER PRIMARY KEY,
    setting_id INTEGER NOT NULL REFERENCES loyalty_settings(id),
    source TEXT NOT NULL CHECK(source IN ('deposit','coin_in','coin_out','win','visit','registration','birthday','event','manual')),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
    points INTEGER NOT NULL CHECK(points > 0),
    start_event_id INTEGER NOT NULL,
    UNIQUE(setting_id,source)
) STRICT;

-- loyalty_events
CREATE TABLE loyalty_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK(kind IN ('deposit','session','registration')),
    subject_id INTEGER NOT NULL,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    business_date TEXT NOT NULL,
    deposit_gross_cents INTEGER CHECK(deposit_gross_cents IS NULL OR deposit_gross_cents > 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processed')),
    last_error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- loyalty_movements
CREATE TABLE loyalty_movements (
    id INTEGER PRIMARY KEY,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    event_key TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    points_units INTEGER NOT NULL CHECK(points_units <> 0),
    remaining_units INTEGER NOT NULL DEFAULT 0 CHECK(remaining_units >= 0 AND remaining_units <= MAX(points_units,0)),
    amount_cents INTEGER NOT NULL DEFAULT 0 CHECK(amount_cents >= 0),
    campaign_id INTEGER REFERENCES marketing_campaigns(id),
    rule_id INTEGER REFERENCES rules(id),
    actor_id INTEGER REFERENCES users(id),
    source_sale_id INTEGER REFERENCES sales(id),
    business_date TEXT NOT NULL,
    expires_on TEXT,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- loyalty_rewards
CREATE TABLE loyalty_rewards (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    image_data TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('product','service')),
    points INTEGER NOT NULL CHECK(points > 0),
    stock INTEGER NOT NULL CHECK(stock >= 0),
    starts_on TEXT,
    ends_on TEXT,
    active INTEGER NOT NULL CHECK(active IN (0,1)),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

-- loyalty_redemptions
CREATE TABLE loyalty_redemptions (
    id INTEGER PRIMARY KEY,
    folio TEXT NOT NULL UNIQUE,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    request_key TEXT NOT NULL,
    reward_id INTEGER REFERENCES loyalty_rewards(id),
    reward_name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('product','service','courtesy')),
    points_units INTEGER NOT NULL CHECK(points_units > 0),
    courtesy_cents INTEGER NOT NULL CHECK(courtesy_cents >= 0),
    status TEXT NOT NULL CHECK(status IN ('pending','delivered')),
    business_date TEXT NOT NULL,
    gateway_id INTEGER REFERENCES gateways(id),
    delivered_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at TEXT,
    UNIQUE(client_id,request_key)
) STRICT;

-- loyalty_redemption_allocations
CREATE TABLE loyalty_redemption_allocations (
    redemption_id INTEGER NOT NULL REFERENCES loyalty_redemptions(id),
    movement_id INTEGER NOT NULL REFERENCES loyalty_movements(id),
    points_units INTEGER NOT NULL CHECK(points_units > 0),
    PRIMARY KEY(redemption_id,movement_id)
) STRICT;

-- loyalty_player_access
CREATE TABLE loyalty_player_access (
    token_hash TEXT PRIMARY KEY,
    gateway_id INTEGER NOT NULL REFERENCES gateways(id),
    client_id INTEGER NOT NULL REFERENCES clients(id),
    card_uid TEXT NOT NULL,
    expires_ms INTEGER NOT NULL
) STRICT;

-- =========================================================
-- Identidad y aprovisionamiento técnico de gateways
-- =========================================================
-- Registro técnico cifrado dentro de A; B sigue dedicada a auditoría.
-- gateway_credentials
CREATE TABLE gateway_credentials (
    device_id TEXT PRIMARY KEY,
    secret_encrypted TEXT NOT NULL,
    assigned_ip TEXT NOT NULL UNIQUE,
    assigned_port INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- gateway_provisioning
CREATE TABLE gateway_provisioning (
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

-- gateway_provisioning_transfers
CREATE TABLE gateway_provisioning_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    gateway_id INTEGER NOT NULL REFERENCES gateways (id),
    previous_binding_json TEXT NOT NULL,
    target_serial TEXT NOT NULL,
    reason TEXT NOT NULL,
    approved_by INTEGER REFERENCES users (id),
    approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
);

-- =========================================================
-- Auditoría de producción en A
-- =========================================================
-- La publicación a B conserva su cola y su autorización de exclusiones en A.
-- audit_exclusion_batches
CREATE TABLE audit_exclusion_batches (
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

-- audit_exclusion_items
CREATE TABLE audit_exclusion_items (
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

-- audit_exclusion_events
CREATE TABLE audit_exclusion_events (
    id INTEGER PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES audit_exclusion_batches (id),
    operation TEXT NOT NULL CHECK (operation IN ('excluded', 'synchronized', 'restored')),
    actor_id INTEGER NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    reason TEXT NOT NULL,
    details_json TEXT NOT NULL CHECK (json_valid(details_json)),
    created_at TEXT NOT NULL
) STRICT;

-- audit_publication_queue
CREATE TABLE audit_publication_queue (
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

-- audit_exclusion_permissions
CREATE TABLE audit_exclusion_permissions (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    can_exclude INTEGER NOT NULL CHECK (can_exclude IN (0, 1)),
    changed_by INTEGER NOT NULL REFERENCES users(id),
    changed_at TEXT NOT NULL
) STRICT;

-- audit_permission_events
CREATE TABLE audit_permission_events (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    can_exclude INTEGER NOT NULL CHECK (can_exclude IN (0, 1)),
    changed_by INTEGER NOT NULL REFERENCES users(id),
    changed_at TEXT NOT NULL
) STRICT;

-- =========================================================
-- Índices de consulta e integridad
-- =========================================================
-- idx_authorizations_pending
CREATE INDEX idx_authorizations_pending ON card_authorizations (client_id, machine_id, expires_at);

-- idx_cashout_audit_session
CREATE INDEX idx_cashout_audit_session ON sas_cashout_dispatch_audit (machine_session_id);

-- idx_client_promotions_client
CREATE INDEX idx_client_promotions_client ON client_promotions (client_id);

-- idx_client_promotions_client_id
CREATE INDEX idx_client_promotions_client_id ON client_promotions (client_id);

-- idx_client_promotions_client_promotion
CREATE INDEX idx_client_promotions_client_promotion ON client_promotions (client_id, promotion_id);

-- idx_client_promotions_one_active
CREATE UNIQUE INDEX idx_client_promotions_one_active ON client_promotions (client_id)
WHERE
    status = 'active';

-- idx_client_promotions_promotion
CREATE INDEX idx_client_promotions_promotion ON client_promotions (promotion_id);

-- idx_client_promotions_promotion_id
CREATE INDEX idx_client_promotions_promotion_id ON client_promotions (promotion_id);

-- idx_client_promotions_status
CREATE INDEX idx_client_promotions_status ON client_promotions (status);

-- idx_client_promotions_valid_until
CREATE INDEX idx_client_promotions_valid_until ON client_promotions (valid_until_date, valid_until_time);

-- idx_clients_category
CREATE INDEX idx_clients_category ON clients (category);

-- idx_clients_celular
CREATE INDEX idx_clients_celular ON clients (celular);

-- idx_clients_nombre
CREATE INDEX idx_clients_nombre ON clients (nombre);

-- idx_clients_registration_real
CREATE INDEX idx_clients_registration_real ON clients (created_date);

-- idx_clients_registro
CREATE INDEX idx_clients_registro ON clients (registro);

-- idx_exceptional_aft_session
CREATE INDEX idx_exceptional_aft_session ON exceptional_aft_reviews (session_id, status);

-- idx_exceptional_compensations_date
CREATE INDEX idx_exceptional_compensations_date ON exceptional_compensations (business_date, created_at);

-- idx_gateway_events_event_date
CREATE INDEX idx_gateway_events_event_date ON gateway_events (event_date);

-- idx_gateway_events_gateway_id
CREATE INDEX idx_gateway_events_gateway_id ON gateway_events (gateway_id);

-- idx_gateway_events_time
CREATE INDEX idx_gateway_events_time ON gateway_events (gateway_id, created_at);

-- idx_gateways_authorization_status
CREATE INDEX idx_gateways_authorization_status ON gateways (authorization_status);

-- idx_gateways_connection_status
CREATE INDEX idx_gateways_connection_status ON gateways (connection_status);

-- idx_gateways_created_date
CREATE INDEX idx_gateways_created_date ON gateways (created_date);

-- idx_load_confirmation_session
CREATE INDEX idx_load_confirmation_session ON sas_fund_load_confirmation_audit (machine_session_id);

-- idx_machine_fund_loads_client_id
CREATE INDEX idx_machine_fund_loads_client_id ON machine_fund_loads (client_id);

-- idx_machine_fund_loads_created_date
CREATE INDEX idx_machine_fund_loads_created_date ON machine_fund_loads (created_date);

-- idx_machine_fund_loads_machine_id
CREATE INDEX idx_machine_fund_loads_machine_id ON machine_fund_loads (machine_id);

-- idx_machine_fund_loads_session_id
CREATE INDEX idx_machine_fund_loads_session_id ON machine_fund_loads (machine_session_id);

-- idx_machine_fund_loads_status
CREATE INDEX idx_machine_fund_loads_status ON machine_fund_loads (status);

-- idx_machine_meters_machine_id
CREATE INDEX idx_machine_meters_machine_id ON machine_meters (machine_id);

-- idx_machine_meters_recorded_date
CREATE INDEX idx_machine_meters_recorded_date ON machine_meters (recorded_date);

-- idx_machine_meters_recorded_date_time
CREATE INDEX idx_machine_meters_recorded_date_time ON machine_meters (recorded_date, recorded_time);

-- idx_machine_sessions_business_date
CREATE INDEX idx_machine_sessions_business_date ON machine_sessions (business_date);

-- idx_machine_sessions_client_id
CREATE INDEX idx_machine_sessions_client_id ON machine_sessions (client_id);

-- idx_machine_sessions_client_promotion_id
CREATE INDEX idx_machine_sessions_client_promotion_id ON machine_sessions (client_promotion_id);

-- idx_machine_sessions_machine_id
CREATE INDEX idx_machine_sessions_machine_id ON machine_sessions (machine_id);

-- idx_machine_sessions_one_active_client
CREATE UNIQUE INDEX idx_machine_sessions_one_active_client ON machine_sessions (client_id)
WHERE
    status = 'active';

-- idx_machine_sessions_one_active_machine
CREATE UNIQUE INDEX idx_machine_sessions_one_active_machine ON machine_sessions (machine_id)
WHERE
    status = 'active';

-- idx_machine_sessions_started_date
CREATE INDEX idx_machine_sessions_started_date ON machine_sessions (started_date);

-- idx_machine_sessions_status
CREATE INDEX idx_machine_sessions_status ON machine_sessions (status);

-- idx_machines_created_date
CREATE INDEX idx_machines_created_date ON machines (created_date);

-- idx_machines_gateway_id
CREATE INDEX idx_machines_gateway_id ON machines (gateway_id);

-- idx_machines_sas_online
CREATE INDEX idx_machines_sas_online ON machines (sas_online);

-- idx_machines_status
CREATE INDEX idx_machines_status ON machines (status);

-- idx_meter_frames_time
CREATE INDEX idx_meter_frames_time ON machine_meter_frames (machine_id, observed_at);

-- idx_meter_machine_time
CREATE INDEX idx_meter_machine_time ON machine_meters (machine_id, created_at);

-- idx_promotion_grant_event
CREATE UNIQUE INDEX idx_promotion_grant_event ON client_promotions (client_id, promotion_id, grant_event_key)
WHERE
    grant_event_key IS NOT NULL;

-- idx_promotion_locked_loads_state
CREATE INDEX idx_promotion_locked_loads_state ON promotion_locked_loads (client_promotion_id, state);

-- idx_promotion_replay_events_promotion
CREATE INDEX idx_promotion_replay_events_promotion ON promotion_replay_events (client_promotion_id, id);

-- idx_promotion_wager_progress_promotion
CREATE INDEX idx_promotion_wager_progress_promotion ON promotion_wager_session_progress (client_promotion_id, session_id);

-- idx_recoveries_status
CREATE INDEX idx_recoveries_status ON financial_recoveries (status, updated_at);

-- idx_recovery_events_id
CREATE INDEX idx_recovery_events_id ON financial_recovery_events (recovery_id, id);

-- idx_resolution_business_date
CREATE INDEX idx_resolution_business_date ON session_resolutions (business_date, status);

-- idx_resolution_events_session
CREATE INDEX idx_resolution_events_session ON session_resolution_events (session_id, id);

-- idx_rule_actions_rule_id
CREATE INDEX idx_rule_actions_rule_id ON rule_actions (rule_id);

-- idx_rule_claim_client_campaign
CREATE INDEX idx_rule_claim_client_campaign ON rule_grant_claims (client_id, promotion_id, business_date);

-- idx_rule_conditions_rule_id
CREATE INDEX idx_rule_conditions_rule_id ON rule_conditions (rule_id);

-- idx_rule_event_outbox_client_pending
CREATE INDEX idx_rule_event_outbox_client_pending ON rule_event_outbox (client_id, status, id);

-- idx_rule_event_outbox_pending
CREATE INDEX idx_rule_event_outbox_pending ON rule_event_outbox (status, next_attempt_ms, id);

-- idx_rules_type_status_event_priority
CREATE INDEX idx_rules_type_status_event_priority ON rules (rule_type, status, event, priority);

-- idx_sales_business_date
CREATE INDEX idx_sales_business_date ON sales (business_date);

-- idx_sales_client_business_date
CREATE INDEX idx_sales_client_business_date ON sales (client_id, business_date);

-- idx_sales_client_date_status
CREATE INDEX idx_sales_client_date_status ON sales (client_id, business_date, status);

-- idx_sales_client_id
CREATE INDEX idx_sales_client_id ON sales (client_id);

-- idx_sas_events_event_code
CREATE INDEX idx_sas_events_event_code ON sas_events (event_code);

-- idx_sas_events_event_date
CREATE INDEX idx_sas_events_event_date ON sas_events (event_date);

-- idx_sas_events_gateway_id
CREATE INDEX idx_sas_events_gateway_id ON sas_events (gateway_id);

-- idx_sas_events_machine_id
CREATE INDEX idx_sas_events_machine_id ON sas_events (machine_id);

-- idx_sas_machine_time
CREATE INDEX idx_sas_machine_time ON sas_events (machine_id, created_at);

-- idx_session_events_time
CREATE INDEX idx_session_events_time ON machine_session_events (session_id, id);

-- idx_session_fund_activity_created_date
CREATE INDEX idx_session_fund_activity_created_date ON session_fund_activity (created_date);

-- idx_session_fund_activity_fund_type
CREATE INDEX idx_session_fund_activity_fund_type ON session_fund_activity (fund_type);

-- idx_session_fund_activity_session_id
CREATE INDEX idx_session_fund_activity_session_id ON session_fund_activity (machine_session_id);

-- idx_session_incident_status
CREATE INDEX idx_session_incident_status ON machine_sessions (had_incident, reconciliation_status);

-- idx_session_meter_observations
CREATE INDEX idx_session_meter_observations ON machine_session_meter_observations (session_id, observed_at);

-- idx_sessions_business_status
CREATE INDEX idx_sessions_business_status ON machine_sessions (business_date, status);

-- idx_telemetry_machine_time
CREATE INDEX idx_telemetry_machine_time ON machine_telemetry_history (machine_id, observed_at);

-- idx_wallet_admin_compensation_reference
CREATE UNIQUE INDEX idx_wallet_admin_compensation_reference ON wallet_transactions (reference)
WHERE
    reference LIKE 'ADMIN_COMPENSATION:%';

-- idx_wallet_transactions_client_id
CREATE INDEX idx_wallet_transactions_client_id ON wallet_transactions (client_id);

-- idx_wallet_transactions_client_promotion_id
CREATE INDEX idx_wallet_transactions_client_promotion_id ON wallet_transactions (client_promotion_id);

-- idx_wallet_transactions_created_date
CREATE INDEX idx_wallet_transactions_created_date ON wallet_transactions (created_date);

-- idx_wallet_transactions_machine_id
CREATE INDEX idx_wallet_transactions_machine_id ON wallet_transactions (machine_id);

-- idx_wallet_transactions_session_id
CREATE INDEX idx_wallet_transactions_session_id ON wallet_transactions (machine_session_id);

-- idx_wallet_transactions_type
CREATE INDEX idx_wallet_transactions_type ON wallet_transactions (transaction_type);

-- idx_wallet_transactions_wallet_type
CREATE INDEX idx_wallet_transactions_wallet_type ON wallet_transactions (wallet_type);

-- idx_web_sessions_user
CREATE INDEX idx_web_sessions_user ON web_sessions (user_id, expires_at);

-- ux_fund_gateway_command
CREATE UNIQUE INDEX ux_fund_gateway_command ON machine_fund_loads (gateway_command_id)
WHERE
    gateway_command_id IS NOT NULL;

-- ux_wallet_fund_reference
CREATE UNIQUE INDEX ux_wallet_fund_reference ON wallet_transactions (reference)
WHERE
    reference GLOB 'FUND_LOAD:*';

-- idx_promotion_activity_day
CREATE INDEX idx_promotion_activity_day ON promotion_activity (business_date, promotion_id, activity_type);

-- idx_promotion_activity_assignment
CREATE INDEX idx_promotion_activity_assignment ON promotion_activity (client_promotion_id, id);

-- cashier_fund_movements_business_user
CREATE INDEX cashier_fund_movements_business_user ON cashier_fund_movements(business_date, user_id);

-- cashier_fund_movements_session
CREATE INDEX cashier_fund_movements_session ON cashier_fund_movements(cashier_session_id);

-- loyalty_movements_client
CREATE INDEX loyalty_movements_client ON loyalty_movements(client_id, expires_on, id);

-- loyalty_event_status
CREATE INDEX loyalty_event_status ON loyalty_events(status,id);

-- audit_exclusion_items_scope
CREATE INDEX audit_exclusion_items_scope
ON audit_exclusion_items (client_id, business_date, record_type, record_id);

-- audit_only_one_pending_publication
CREATE UNIQUE INDEX audit_only_one_pending_publication
ON audit_publication_queue ((1)) WHERE published_at IS NULL;

-- =========================================================
-- Disparadores operativos
-- =========================================================
-- recovery_incident_history
CREATE TRIGGER recovery_incident_history AFTER INSERT ON financial_recovery_events WHEN NEW.event_type = 'attempt_blocked' BEGIN
UPDATE machine_sessions
SET
    had_incident = 1,
    reconciliation_status = CASE
        WHEN status = 'active' THEN 'incident'
        ELSE reconciliation_status
    END,
    incident_started_at = COALESCE(incident_started_at, NEW.created_at),
    last_incident_code = json_extract(NEW.detail_json, '$.code')
WHERE
    id = (
        SELECT
            session_id
        FROM
            financial_recoveries
        WHERE
            id = NEW.recovery_id
    );

END;

-- resolved_recovery_history
CREATE TRIGGER resolved_recovery_history AFTER
UPDATE OF status ON financial_recoveries WHEN NEW.status = 'completed'
AND OLD.status <> 'completed' BEGIN
UPDATE machine_sessions
SET
    reconciliation_status = CASE
        WHEN EXISTS (
            SELECT
                1
            FROM
                machine_resolution_holds h
            WHERE
                h.session_id = NEW.session_id
                AND h.status = 'held'
        ) THEN 'resolved_retained'
        ELSE 'resolved'
    END,
    incident_resolved_at = COALESCE(incident_resolved_at, NEW.updated_at),
    resolution_kind = CASE
        WHEN resolution_kind = 'normal' THEN 'sas_recovery'
        ELSE resolution_kind
    END
WHERE
    id = NEW.session_id
    AND had_incident = 1;

END;

-- rule_event_category_changed
CREATE TRIGGER rule_event_category_changed AFTER
UPDATE ON clients WHEN (OLD.category IS NOT NEW.category)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'category_changed'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'category_changed:' || NEW.id || ':' || lower(hex(randomblob(16))),
        'category_changed',
        'client',
        NEW.id,
        NEW.id,
        (
            SELECT
                business_date
            FROM
                business_days
            WHERE
                status = 'open'
            ORDER BY
                id DESC
            LIMIT
                1
        ),
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'category_changed'
                )
            ),
            'old_category',
            OLD.category,
            'new_category',
            NEW.category,
            'business_date',
            (
                SELECT
                    business_date
                FROM
                    business_days
                WHERE
                    status = 'open'
                ORDER BY
                    id DESC
                LIMIT
                    1
            ),
            'root_event_key',
            (
                SELECT
                    event_key
                FROM
                    rule_event_execution_context
                WHERE
                    id = 1
            ),
            'promotion_chain',
            json(
                COALESCE(
                    (
                        SELECT
                            promotion_chain
                        FROM
                            rule_event_execution_context
                        WHERE
                            id = 1
                    ),
                    '[]'
                )
            )
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_client_registered
CREATE TRIGGER rule_event_client_registered AFTER INSERT ON clients WHEN (1)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'client_registered'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'client_registered:' || NEW.id,
        'client_registered',
        'client',
        NEW.id,
        NEW.id,
        NEW.registro,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'client_registered'
                )
            ),
            'registered_client_id',
            NEW.id,
            'business_date',
            NEW.registro,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_deposit_created
CREATE TRIGGER rule_event_deposit_created AFTER INSERT ON sales WHEN (
    NEW.status = 'active'
    AND NEW.efectivo + NEW.tarjeta + NEW.dolares > 0
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'deposit_created:' || NEW.id,
        'deposit_created',
        'sale',
        NEW.id,
        NEW.client_id,
        NEW.business_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'deposit_created'
                )
            ),
            'sale_id',
            NEW.id,
            'deposit_amount',
            ROUND(NEW.efectivo + NEW.tarjeta + NEW.dolares, 2),
            'deposit_cash',
            NEW.efectivo,
            'deposit_card',
            NEW.tarjeta,
            'deposit_dollars',
            NEW.dolares,
            'deposit_time',
            NEW.hora_real,
            'deposit_weekday',
            CASE strftime('%w', NEW.business_date)
                WHEN '0' THEN 7
                ELSE CAST(strftime('%w', NEW.business_date) AS INTEGER)
            END,
            'business_date',
            NEW.business_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_jackpot_won
CREATE TRIGGER rule_event_jackpot_won AFTER INSERT ON sales WHEN (
    NEW.status = 'active'
    AND NEW.jackpot > 0
)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'jackpot_won'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'jackpot_won:' || NEW.id,
        'jackpot_won',
        'sale',
        NEW.id,
        NEW.client_id,
        NEW.business_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'jackpot_won'
                )
            ),
            'sale_id',
            NEW.id,
            'jackpot_amount',
            NEW.jackpot,
            'business_date',
            NEW.business_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_machine_session_completed
CREATE TRIGGER rule_event_machine_session_completed AFTER
UPDATE OF status ON machine_sessions WHEN (
    OLD.status = 'active'
    AND NEW.status = 'completed'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'machine_session_completed:' || NEW.id || ':' || NEW.created_at,
        'machine_session_completed',
        'machine_session',
        NEW.id,
        NEW.client_id,
        NEW.business_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'machine_session_completed'
                )
            ),
            'machine_session_id',
            NEW.id,
            'machine_id',
            NEW.machine_id,
            'session_created_at',
            NEW.created_at,
            'business_date',
            NEW.business_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_machine_session_started
CREATE TRIGGER rule_event_machine_session_started AFTER INSERT ON machine_sessions WHEN (NEW.status = 'active')
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'machine_session_started'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'machine_session_started:' || NEW.id || ':' || NEW.created_at,
        'machine_session_started',
        'machine_session',
        NEW.id,
        NEW.client_id,
        NEW.business_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'machine_session_started'
                )
            ),
            'machine_session_id',
            NEW.id,
            'machine_id',
            NEW.machine_id,
            'session_created_at',
            NEW.created_at,
            'business_date',
            NEW.business_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_machine_session_updated
CREATE TRIGGER rule_event_machine_session_updated AFTER
UPDATE OF coin_in_amount,
coin_out_amount,
games_played_delta ON machine_sessions WHEN (
    NEW.status = 'active'
    AND (
        OLD.coin_in_amount IS NOT NEW.coin_in_amount
        OR OLD.coin_out_amount IS NOT NEW.coin_out_amount
        OR OLD.games_played_delta IS NOT NEW.games_played_delta
    )
)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'machine_session_updated'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'machine_session_updated:' || NEW.id || ':' || lower(hex(randomblob(16))),
        'machine_session_updated',
        'machine_session',
        NEW.id,
        NEW.client_id,
        NEW.business_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'machine_session_updated'
                )
            ),
            'machine_session_id',
            NEW.id,
            'machine_id',
            NEW.machine_id,
            'session_created_at',
            NEW.created_at,
            'business_date',
            NEW.business_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_promotion_activated
CREATE TRIGGER rule_event_promotion_activated AFTER
UPDATE OF status ON client_promotions WHEN (
    OLD.status = 'available'
    AND NEW.status = 'active'
)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'promotion_activated'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'promotion_activated:' || NEW.id,
        'promotion_activated',
        'client_promotion',
        NEW.id,
        NEW.client_id,
        NEW.activated_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'promotion_activated'
                )
            ),
            'client_promotion_id',
            NEW.id,
            'promotion_id',
            NEW.promotion_id,
            'promotion_name',
            (
                SELECT
                    name
                FROM
                    promotions
                WHERE
                    id = NEW.promotion_id
            ),
            'promotion_amount',
            NEW.granted_amount,
            'promotion_status',
            NEW.status,
            'promotion_assignment_type',
            NEW.assignment_type,
            'business_date',
            NEW.activated_date,
            'root_event_key',
            (
                SELECT
                    event_key
                FROM
                    rule_event_execution_context
                WHERE
                    id = 1
            ),
            'promotion_chain',
            json(
                COALESCE(
                    (
                        SELECT
                            promotion_chain
                        FROM
                            rule_event_execution_context
                        WHERE
                            id = 1
                    ),
                    '[]'
                )
            )
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_promotion_assigned
CREATE TRIGGER rule_event_promotion_assigned AFTER INSERT ON client_promotions WHEN (1)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'promotion_assigned'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'promotion_assigned:' || NEW.id,
        'promotion_assigned',
        'client_promotion',
        NEW.id,
        NEW.client_id,
        NEW.assigned_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'promotion_assigned'
                )
            ),
            'client_promotion_id',
            NEW.id,
            'promotion_id',
            NEW.promotion_id,
            'promotion_name',
            (
                SELECT
                    name
                FROM
                    promotions
                WHERE
                    id = NEW.promotion_id
            ),
            'promotion_amount',
            NEW.granted_amount,
            'promotion_status',
            NEW.status,
            'promotion_assignment_type',
            NEW.assignment_type,
            'business_date',
            NEW.assigned_date,
            'root_event_key',
            (
                SELECT
                    event_key
                FROM
                    rule_event_execution_context
                WHERE
                    id = 1
            ),
            'promotion_chain',
            json(
                COALESCE(
                    (
                        SELECT
                            promotion_chain
                        FROM
                            rule_event_execution_context
                        WHERE
                            id = 1
                    ),
                    '[]'
                )
            )
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_promotion_canceled
CREATE TRIGGER rule_event_promotion_canceled AFTER
UPDATE OF status ON client_promotions WHEN (
    OLD.status IN ('active', 'available')
    AND NEW.status = 'cancelled'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'promotion_canceled:' || NEW.id,
        'promotion_canceled',
        'client_promotion',
        NEW.id,
        NEW.client_id,
        NEW.cancelled_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'promotion_canceled'
                )
            ),
            'client_promotion_id',
            NEW.id,
            'promotion_id',
            NEW.promotion_id,
            'promotion_name',
            (
                SELECT
                    name
                FROM
                    promotions
                WHERE
                    id = NEW.promotion_id
            ),
            'promotion_amount',
            NEW.granted_amount,
            'promotion_status',
            NEW.status,
            'promotion_assignment_type',
            NEW.assignment_type,
            'business_date',
            NEW.cancelled_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_promotion_completed
CREATE TRIGGER rule_event_promotion_completed AFTER
UPDATE OF status ON client_promotions WHEN (
    OLD.status = 'active'
    AND NEW.status = 'completed'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'promotion_completed:' || NEW.id,
        'promotion_completed',
        'client_promotion',
        NEW.id,
        NEW.client_id,
        NEW.completed_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'promotion_completed'
                )
            ),
            'client_promotion_id',
            NEW.id,
            'promotion_id',
            NEW.promotion_id,
            'promotion_name',
            (
                SELECT
                    name
                FROM
                    promotions
                WHERE
                    id = NEW.promotion_id
            ),
            'promotion_amount',
            NEW.granted_amount,
            'promotion_status',
            NEW.status,
            'promotion_assignment_type',
            NEW.assignment_type,
            'business_date',
            NEW.completed_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- rule_event_promotion_expired
CREATE TRIGGER rule_event_promotion_expired AFTER
UPDATE OF status ON client_promotions WHEN (
    OLD.status IN ('active', 'available', 'completed')
    AND NEW.status = 'expired'
)
AND EXISTS (
    SELECT
        1
    FROM
        rules
    WHERE
        status = 'active'
        AND event = 'promotion_expired'
) BEGIN
INSERT INTO
    rule_event_outbox (
        event_key,
        event_name,
        subject_type,
        subject_id,
        client_id,
        business_date,
        context_json,
        occurred_at
    )
VALUES
    (
        'promotion_expired:' || NEW.id,
        'promotion_expired',
        'client_promotion',
        NEW.id,
        NEW.client_id,
        NEW.expired_date,
        json_object(
            'sales_cutoff_id',
            (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            'rule_ids',
            json(
                (
                    SELECT
                        json_group_array(id)
                    FROM
                        rules
                    WHERE
                        status = 'active'
                        AND event = 'promotion_expired'
                )
            ),
            'client_promotion_id',
            NEW.id,
            'promotion_id',
            NEW.promotion_id,
            'promotion_name',
            (
                SELECT
                    name
                FROM
                    promotions
                WHERE
                    id = NEW.promotion_id
            ),
            'promotion_amount',
            NEW.granted_amount,
            'promotion_status',
            NEW.status,
            'promotion_assignment_type',
            NEW.assignment_type,
            'business_date',
            NEW.expired_date,
            'promotion_chain',
            json('[]')
        ),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    )
ON CONFLICT (event_key) DO NOTHING;

END;

-- Actividad de promociones por asignación y reclamación
-- Reservar, asignar y activar son etapas de un mismo beneficio: NO se suman.
CREATE TRIGGER promotion_activity_reserved AFTER INSERT ON rule_grant_claims BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        rule_id,
        claim_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'CLAIM:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.rule_id,
        NEW.id,
        NEW.business_date,
        'reserved',
        CAST(ROUND(NEW.amount * 100) AS INTEGER)
    );

END;

CREATE TRIGGER promotion_activity_assigned AFTER INSERT ON client_promotions BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'ASSIGN:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.assigned_date,
        'assigned',
        CAST(ROUND(NEW.granted_amount * 100) AS INTEGER)
    );

END;

CREATE TRIGGER promotion_activity_activated AFTER
UPDATE OF activated_date ON client_promotions WHEN OLD.activated_date IS NULL
AND NEW.activated_date IS NOT NULL BEGIN
INSERT OR IGNORE INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'ACTIVATE:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.activated_date,
        'activated',
        CAST(ROUND(NEW.granted_amount * 100) AS INTEGER)
    );

END;

-- wagered_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_wagered AFTER
UPDATE OF wagered_amount ON client_promotions WHEN CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER) != CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'wagered',
        CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER) - CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.wagered_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.wagered_amount * 100) AS INTEGER)
    );

END;

-- replayed_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_replayed AFTER
UPDATE OF replayed_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'replayed',
        CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.replayed_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.replayed_winnings_amount * 100) AS INTEGER)
    );

END;

-- gross_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_won AFTER
UPDATE OF gross_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'won',
        CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.gross_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.gross_winnings_amount * 100) AS INTEGER)
    );

END;

-- released_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_released AFTER
UPDATE OF released_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'released',
        CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.released_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.released_winnings_amount * 100) AS INTEGER)
    );

END;

-- expired_remaining_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_capital_expired AFTER
UPDATE OF expired_remaining_amount ON client_promotions WHEN CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER) != CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'capital_expired',
        CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER) - CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.expired_remaining_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.expired_remaining_amount * 100) AS INTEGER)
    );

END;

-- expired_withdrawable_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_withdrawable_expired AFTER
UPDATE OF expired_withdrawable_amount ON client_promotions WHEN CAST(
    ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
) != CAST(
    ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'withdrawable_expired',
        CAST(
            ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
        ) - CAST(
            ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
        ),
        CAST(
            ROUND(OLD.expired_withdrawable_amount * 100) AS INTEGER
        ),
        CAST(
            ROUND(NEW.expired_withdrawable_amount * 100) AS INTEGER
        )
    );

END;

-- forfeited_winnings_amount: diferencia reconocida en el día operativo del movimiento.
CREATE TRIGGER promotion_activity_winnings_forfeited AFTER
UPDATE OF forfeited_winnings_amount ON client_promotions WHEN CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER) != CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER) BEGIN
INSERT INTO
    promotion_activity (
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents,
        before_cents,
        after_cents
    )
VALUES
    (
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'winnings_forfeited',
        CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER) - CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(OLD.forfeited_winnings_amount * 100) AS INTEGER),
        CAST(ROUND(NEW.forfeited_winnings_amount * 100) AS INTEGER)
    );

END;

-- Cancelación administrativa: conserva el principal que se retiró,
-- aunque la asignación todavía no hubiera sido activada.
CREATE TRIGGER promotion_activity_cancelled AFTER
UPDATE OF status ON client_promotions WHEN NEW.status = 'cancelled'
AND OLD.status != 'cancelled' BEGIN
INSERT INTO
    promotion_activity (
        event_key,
        promotion_id,
        client_id,
        client_promotion_id,
        rule_id,
        business_date,
        activity_type,
        amount_cents
    )
VALUES
    (
        'CANCEL:' || NEW.id,
        NEW.promotion_id,
        NEW.client_id,
        NEW.id,
        NEW.grant_rule_id,
        NEW.updated_date,
        'cancelled',
        CAST(ROUND(OLD.remaining_amount * 100) AS INTEGER)
    );

END;

-- Lealtad: eventos persistidos con el depósito bruto original
-- loyalty_event_session
CREATE TRIGGER loyalty_event_session AFTER UPDATE OF status ON machine_sessions WHEN OLD.status='active' AND NEW.status='completed' BEGIN
    INSERT OR IGNORE INTO loyalty_events(event_key,kind,subject_id,client_id,business_date)
        VALUES('session:'||NEW.id,'session',NEW.id,NEW.client_id,NEW.business_date);
END;

-- loyalty_event_registration
CREATE TRIGGER loyalty_event_registration AFTER INSERT ON clients BEGIN
    INSERT OR IGNORE INTO loyalty_events(event_key,kind,subject_id,client_id,business_date)
        VALUES('registration:'||NEW.id,'registration',NEW.id,NEW.id,NEW.registro);
END;

-- loyalty_event_deposit
CREATE TRIGGER loyalty_event_deposit AFTER INSERT ON sales
WHEN NEW.status='active' AND NEW.efectivo+NEW.tarjeta+NEW.dolares>0 BEGIN
    INSERT OR IGNORE INTO loyalty_events(event_key,kind,subject_id,client_id,business_date,deposit_gross_cents)
        VALUES('deposit:'||NEW.id,'deposit',NEW.id,NEW.client_id,NEW.business_date,
            CAST(ROUND(NEW.efectivo*100) AS INTEGER) + CAST(ROUND(NEW.tarjeta*100) AS INTEGER) + CAST(ROUND(NEW.dolares*100) AS INTEGER));
END;

-- Protege las nuevas altas y ediciones incluso fuera de Gateways. No elimina
-- ni renombra registros históricos si una base anterior contiene duplicados.
CREATE TRIGGER machines_unique_identity_insert
BEFORE INSERT ON machines
BEGIN
    SELECT RAISE(ABORT, 'MACHINE_NAME_DUPLICATE') WHERE NEW.name IS NOT NULL AND TRIM(NEW.name) <> ''
      AND EXISTS (SELECT 1 FROM machines WHERE TRIM(name) = TRIM(NEW.name) COLLATE NOCASE);
    SELECT RAISE(ABORT, 'MACHINE_SERIAL_DUPLICATE') WHERE NEW.serial_number IS NOT NULL AND TRIM(NEW.serial_number) <> ''
      AND EXISTS (SELECT 1 FROM machines WHERE TRIM(serial_number) = TRIM(NEW.serial_number) COLLATE NOCASE);
END;

CREATE TRIGGER machines_unique_identity_update
BEFORE UPDATE OF name, serial_number ON machines
BEGIN
    SELECT RAISE(ABORT, 'MACHINE_NAME_DUPLICATE') WHERE NEW.name IS NOT NULL AND TRIM(NEW.name) <> ''
      AND COALESCE(TRIM(OLD.name), '') <> TRIM(NEW.name) COLLATE NOCASE
      AND EXISTS (SELECT 1 FROM machines WHERE id <> OLD.id AND TRIM(name) = TRIM(NEW.name) COLLATE NOCASE);
    SELECT RAISE(ABORT, 'MACHINE_SERIAL_DUPLICATE') WHERE NEW.serial_number IS NOT NULL AND TRIM(NEW.serial_number) <> ''
      AND COALESCE(TRIM(OLD.serial_number), '') <> TRIM(NEW.serial_number) COLLATE NOCASE
      AND EXISTS (SELECT 1 FROM machines WHERE id <> OLD.id AND TRIM(serial_number) = TRIM(NEW.serial_number) COLLATE NOCASE);
END;

-- Integridad e inmutabilidad del módulo de configuración fiscal.
CREATE TRIGGER fiscal_profiles_no_overlap_active_insert
BEFORE INSERT ON fiscal_profiles
WHEN NEW.status = 'active'
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_OVERLAP_ACTIVE')
    WHERE EXISTS (
        SELECT 1 FROM fiscal_profiles p
        WHERE p.status = 'active'
          AND p.entity_code = NEW.entity_code
          AND (NEW.valid_until_date IS NULL OR p.valid_from_date <= NEW.valid_until_date)
          AND (p.valid_until_date IS NULL OR NEW.valid_from_date <= p.valid_until_date)
    );
END;

CREATE TRIGGER fiscal_profiles_no_overlap_active_update
BEFORE UPDATE OF status, entity_code, valid_from_date, valid_until_date ON fiscal_profiles
WHEN NEW.status = 'active'
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_OVERLAP_ACTIVE')
    WHERE EXISTS (
        SELECT 1 FROM fiscal_profiles p
        WHERE p.id <> NEW.id
          AND p.status = 'active'
          AND p.entity_code = NEW.entity_code
          AND (NEW.valid_until_date IS NULL OR p.valid_from_date <= NEW.valid_until_date)
          AND (p.valid_until_date IS NULL OR NEW.valid_from_date <= p.valid_until_date)
    );
END;

CREATE TRIGGER fiscal_profiles_freeze_non_draft_update
BEFORE UPDATE ON fiscal_profiles
WHEN OLD.status <> 'draft'
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_ARCHIVED_IMMUTABLE')
    WHERE OLD.status = 'archived';
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_ACTIVE_IMMUTABLE')
    WHERE OLD.status = 'active'
      AND (
          NEW.status NOT IN ('active', 'archived')
          OR NEW.code <> OLD.code
          OR NEW.name <> OLD.name
          OR NEW.entity_code <> OLD.entity_code
          OR NEW.entity_name <> OLD.entity_name
          OR NEW.version <> OLD.version
          OR NEW.valid_from_date <> OLD.valid_from_date
          OR NEW.currency <> OLD.currency
          OR NEW.rounding_mode <> OLD.rounding_mode
          OR NEW.withdrawal_rule_mode <> OLD.withdrawal_rule_mode
          OR NEW.fiscal_validated <> OLD.fiscal_validated
          OR COALESCE(NEW.approved_by, -1) <> COALESCE(OLD.approved_by, -1)
          OR COALESCE(NEW.approved_at, '') <> COALESCE(OLD.approved_at, '')
          OR COALESCE(NEW.approval_reason, '') <> COALESCE(OLD.approval_reason, '')
      );
END;

CREATE TRIGGER fiscal_profiles_delete_only_unused_draft
BEFORE DELETE ON fiscal_profiles
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_NOT_DELETABLE')
    WHERE OLD.status <> 'draft'
       OR EXISTS (SELECT 1 FROM sale_fiscal_assessments WHERE fiscal_profile_id = OLD.id)
       OR EXISTS (SELECT 1 FROM fiscal_deductions WHERE fiscal_profile_id = OLD.id);
END;

CREATE TRIGGER fiscal_tax_concepts_freeze_non_draft_insert
BEFORE INSERT ON fiscal_tax_concepts
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_CONCEPTS_IMMUTABLE')
    WHERE EXISTS (SELECT 1 FROM fiscal_profiles WHERE id = NEW.fiscal_profile_id AND status <> 'draft');
END;

CREATE TRIGGER fiscal_tax_concepts_freeze_non_draft_update
BEFORE UPDATE ON fiscal_tax_concepts
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_CONCEPTS_IMMUTABLE')
    WHERE EXISTS (SELECT 1 FROM fiscal_profiles WHERE id = OLD.fiscal_profile_id AND status <> 'draft')
       OR EXISTS (SELECT 1 FROM fiscal_profiles WHERE id = NEW.fiscal_profile_id AND status <> 'draft');
END;

CREATE TRIGGER fiscal_tax_concepts_freeze_non_draft_delete
BEFORE DELETE ON fiscal_tax_concepts
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_PROFILE_CONCEPTS_IMMUTABLE')
    WHERE EXISTS (SELECT 1 FROM fiscal_profiles WHERE id = OLD.fiscal_profile_id AND status <> 'draft');
END;

CREATE TRIGGER fiscal_deductions_freeze_non_draft_update
BEFORE UPDATE ON fiscal_deductions
WHEN OLD.status <> 'draft'
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_DEDUCTION_IMMUTABLE')
    WHERE OLD.status = 'revoked'
       OR (
           OLD.status = 'approved'
           AND (
               NEW.status <> 'revoked'
               OR NEW.fiscal_profile_id <> OLD.fiscal_profile_id
               OR NEW.concept_code <> OLD.concept_code
               OR NEW.kind <> OLD.kind
               OR NEW.business_date <> OLD.business_date
               OR NEW.period_start_date <> OLD.period_start_date
               OR NEW.period_end_date <> OLD.period_end_date
               OR NEW.amount_cents <> OLD.amount_cents
               OR NEW.applies_to <> OLD.applies_to
               OR NEW.legal_basis <> OLD.legal_basis
               OR NEW.document_reference <> OLD.document_reference
               OR NEW.description <> OLD.description
               OR COALESCE(NEW.approved_by, -1) <> COALESCE(OLD.approved_by, -1)
               OR COALESCE(NEW.approved_at, '') <> COALESCE(OLD.approved_at, '')
               OR COALESCE(NEW.approval_reason, '') <> COALESCE(OLD.approval_reason, '')
           )
       );
END;

CREATE TRIGGER fiscal_deductions_delete_only_draft
BEFORE DELETE ON fiscal_deductions
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_DEDUCTION_NOT_DELETABLE')
    WHERE OLD.status <> 'draft';
END;

CREATE TRIGGER fiscal_configuration_audit_no_update
BEFORE UPDATE ON fiscal_configuration_audit
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_AUDIT_IMMUTABLE');
END;

CREATE TRIGGER fiscal_configuration_audit_no_delete
BEFORE DELETE ON fiscal_configuration_audit
BEGIN
    SELECT RAISE(ABORT, 'FISCAL_AUDIT_IMMUTABLE');
END;

CREATE TRIGGER sale_fiscal_assessments_no_update
BEFORE UPDATE ON sale_fiscal_assessments
BEGIN
    SELECT RAISE(ABORT, 'SALE_FISCAL_ASSESSMENT_IMMUTABLE');
END;

CREATE TRIGGER sale_fiscal_assessments_no_delete
BEFORE DELETE ON sale_fiscal_assessments
BEGIN
    SELECT RAISE(ABORT, 'SALE_FISCAL_ASSESSMENT_IMMUTABLE');
END;

CREATE TRIGGER sale_fiscal_tax_lines_no_update
BEFORE UPDATE ON sale_fiscal_tax_lines
BEGIN
    SELECT RAISE(ABORT, 'SALE_FISCAL_TAX_LINE_IMMUTABLE');
END;

CREATE TRIGGER sale_fiscal_tax_lines_no_delete
BEFORE DELETE ON sale_fiscal_tax_lines
BEGIN
    SELECT RAISE(ABORT, 'SALE_FISCAL_TAX_LINE_IMMUTABLE');
END;

CREATE TRIGGER commercial_deposit_policies_no_overlap_active_insert
BEFORE INSERT ON commercial_deposit_policies
WHEN NEW.status = 'active'
BEGIN
    SELECT RAISE(ABORT, 'COMMERCIAL_POLICY_OVERLAP_ACTIVE')
    WHERE EXISTS (
        SELECT 1 FROM commercial_deposit_policies p
        WHERE p.status = 'active'
          AND (NEW.valid_until_date IS NULL OR p.valid_from_date <= NEW.valid_until_date)
          AND (p.valid_until_date IS NULL OR NEW.valid_from_date <= p.valid_until_date)
    );
END;

CREATE TRIGGER commercial_deposit_policies_no_overlap_active_update
BEFORE UPDATE OF status, valid_from_date, valid_until_date ON commercial_deposit_policies
WHEN NEW.status = 'active'
BEGIN
    SELECT RAISE(ABORT, 'COMMERCIAL_POLICY_OVERLAP_ACTIVE')
    WHERE EXISTS (
        SELECT 1 FROM commercial_deposit_policies p
        WHERE p.id <> NEW.id
          AND p.status = 'active'
          AND (NEW.valid_until_date IS NULL OR p.valid_from_date <= NEW.valid_until_date)
          AND (p.valid_until_date IS NULL OR NEW.valid_from_date <= p.valid_until_date)
    );
END;

CREATE TRIGGER commercial_deposit_policies_freeze_non_draft_update
BEFORE UPDATE ON commercial_deposit_policies
WHEN OLD.status <> 'draft'
BEGIN
    SELECT RAISE(ABORT, 'COMMERCIAL_POLICY_ARCHIVED_IMMUTABLE')
    WHERE OLD.status = 'archived';
    SELECT RAISE(ABORT, 'COMMERCIAL_POLICY_ACTIVE_IMMUTABLE')
    WHERE OLD.status = 'active'
      AND (
          NEW.status NOT IN ('active', 'archived')
          OR NEW.code <> OLD.code
          OR NEW.name <> OLD.name
          OR NEW.version <> OLD.version
          OR NEW.valid_from_date <> OLD.valid_from_date
          OR NEW.base_percent_bps <> OLD.base_percent_bps
          OR NEW.reserve_percent_bps <> OLD.reserve_percent_bps
          OR COALESCE(NEW.approved_by, -1) <> COALESCE(OLD.approved_by, -1)
          OR COALESCE(NEW.approved_at, '') <> COALESCE(OLD.approved_at, '')
          OR COALESCE(NEW.approval_reason, '') <> COALESCE(OLD.approval_reason, '')
      );
END;

CREATE TRIGGER commercial_deposit_policies_delete_only_unused_draft
BEFORE DELETE ON commercial_deposit_policies
BEGIN
    SELECT RAISE(ABORT, 'COMMERCIAL_POLICY_NOT_DELETABLE')
    WHERE OLD.status <> 'draft';
END;

-- Editor versionado de comprobantes; revisi?n 2026-12-03.
-- Las plantillas describen únicamente la presentación de textos complementarios.
CREATE TABLE receipt_template_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target TEXT NOT NULL CHECK (target IN ('A', 'B')),
    kind TEXT NOT NULL CHECK (kind IN ('deposit', 'refund', 'prize')),
    version INTEGER NOT NULL CHECK (version > 0),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    layout_json TEXT NOT NULL CHECK (json_valid(layout_json) AND json_type(layout_json) = 'object'),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_by INTEGER NOT NULL REFERENCES users(id),
    updated_at TEXT NOT NULL,
    activated_by INTEGER REFERENCES users(id),
    activated_at TEXT,
    archived_by INTEGER REFERENCES users(id),
    archived_at TEXT,
    UNIQUE (target, kind, version),
    CHECK (
        (status = 'draft' AND activated_by IS NULL AND activated_at IS NULL AND archived_by IS NULL AND archived_at IS NULL)
        OR (status = 'active' AND activated_by IS NOT NULL AND activated_at IS NOT NULL AND archived_by IS NULL AND archived_at IS NULL)
        OR (status = 'archived' AND activated_by IS NOT NULL AND activated_at IS NOT NULL AND archived_by IS NOT NULL AND archived_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX ux_receipt_template_active ON receipt_template_versions(target, kind) WHERE status = 'active';

CREATE TABLE receipt_template_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER NOT NULL CHECK (template_id > 0),
    target TEXT NOT NULL CHECK (target IN ('A', 'B')),
    kind TEXT NOT NULL CHECK (kind IN ('deposit', 'refund', 'prize')),
    version INTEGER NOT NULL CHECK (version > 0),
    action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'activate', 'archive')),
    actor_id INTEGER NOT NULL REFERENCES users(id),
    actor_username TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 240),
    before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
    after_json TEXT CHECK (after_json IS NULL OR json_valid(after_json)),
    created_at TEXT NOT NULL
);

CREATE INDEX ix_receipt_template_audit_target_kind ON receipt_template_audit(target, kind, id DESC);

CREATE TRIGGER receipt_template_identity_immutable
BEFORE UPDATE ON receipt_template_versions
WHEN NEW.id IS NOT OLD.id OR NEW.target IS NOT OLD.target
    OR NEW.kind IS NOT OLD.kind OR NEW.version IS NOT OLD.version
    OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_IDENTITY_IMMUTABLE');
END;

CREATE TRIGGER receipt_template_draft_transition_only
BEFORE UPDATE ON receipt_template_versions
WHEN OLD.status = 'draft' AND NEW.status NOT IN ('draft', 'active')
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_STATUS_INVALID');
END;

CREATE TRIGGER receipt_template_freeze_non_draft
BEFORE UPDATE ON receipt_template_versions
WHEN OLD.status = 'archived' OR (OLD.status = 'active' AND (
    NEW.status <> 'archived' OR NEW.layout_json IS NOT OLD.layout_json
    OR NEW.activated_by IS NOT OLD.activated_by OR NEW.activated_at IS NOT OLD.activated_at
))
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_IMMUTABLE');
END;

CREATE TRIGGER receipt_template_delete_only_draft
BEFORE DELETE ON receipt_template_versions WHEN OLD.status <> 'draft'
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_IMMUTABLE');
END;

CREATE TRIGGER receipt_template_audit_no_update
BEFORE UPDATE ON receipt_template_audit
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_AUDIT_IMMUTABLE');
END;

CREATE TRIGGER receipt_template_audit_no_delete
BEFORE DELETE ON receipt_template_audit
BEGIN
    SELECT RAISE(ABORT, 'RECEIPT_TEMPLATE_AUDIT_IMMUTABLE');
END;
