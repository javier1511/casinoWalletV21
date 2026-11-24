-- CasinoWallet2 v17. Esquema inicial para una base NUEVA.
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
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
    created_business_date TEXT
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
