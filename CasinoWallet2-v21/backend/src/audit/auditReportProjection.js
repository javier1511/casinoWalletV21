import { createHash, createHmac } from "node:crypto";
import { auditError } from "./auditSnapshot.js";

const profileVersion = 2;
const walletSources = ["balance", "promotion", "promotion_locked", "promotion_withdrawable", "courtesy"];
const sourceTotals = walletSources.flatMap((source) => [
    `${source}_used`, `${source}_coin_in_amount`, `${source}_machine_win`, `${source}_winnings`,
    `initial_${source === "balance" ? "" : `${source}_`}balance`,
    `final_${source === "balance" ? "" : `${source}_`}balance`,
]);

const accountingFields = ["verified", "source", "code", "value", "updatedAt"];
const telemetryFields = {
    online: true, sasAddress: true, doorOpen: true, lastSeenAt: true,
    meters: { coinIn: true, coinOut: true, gamesPlayed: true, updatedAt: true },
    meterDelivery: { pending: true },
    accounting: Object.fromEntries(accountingFields.map((field) => [field, true])),
    credit: { verified: true, totalCents: true, cashableCents: true, restrictedCents: true,
        nonrestrictedCents: true, updatedAt: true, source: true },
};
const ruleResultFields = {
    rule_id: true, rule_name: true, matched: true, reason: true,
    window: { startDate: true, endDate: true, creationCutoff: true, basis: true },
    conditions: [{ parameter: true, label: true, actual: true, operator: true, expected: true, second_value: true, matched: true }],
    actions: [{ executed: true, action_type: true, reason: true, old_category: true, new_category: true,
        requested_count: true, claims: [{ id: true, status: true, client_promotion_id: true, activated: true }] }],
};

export function reportCardDigest(uid) {
    const key = process.env.JWT_SECRET;
    if (typeof uid !== "string" || !uid || typeof key !== "string" || key.length < 32) return null;
    return createHmac("sha256", key).update(`CasinoWallet2/audit-card/v1\0${uid}`).digest("hex");
}

function selectJsonFields(value, fields) {
    if (Array.isArray(fields)) {
        return Array.isArray(value) ? value.map((item) => selectJsonFields(item, fields[0])).filter(Boolean) : [];
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const result = {};
    for (const [key, profile] of Object.entries(fields)) {
        const field = value[key];
        if (field === undefined) continue;
        if (profile !== true) {
            result[key] = selectJsonFields(field, profile);
        } else if (field === null || ["number", "boolean", "string"].includes(typeof field)) {
            result[key] = field;
        }
    }
    return result;
}

function projectJson(value, fields) {
    if (!value) return null;
    try {
        return JSON.stringify(selectJsonFields(JSON.parse(value), fields));
    } catch {
        return null;
    }
}

// El tipo SQLite también forma parte del reporte. Por ejemplo, una categoría
// almacenada como texto debe conservar la conversión de sus filtros numéricos.
const profiles = {
    sales: {
        INTEGER: "id user_id client_id business_day_id cashier_session_id cancelled_by_user_id",
        REAL: "fondo efectivo tarjeta dolares reposicion_tarjeta promocion cortesia pago pago_balance pago_promotion_withdrawable pago_courtesy jackpot",
        TEXT: `nombre primer_apellido segundo_apellido card_uid usuario business_date status fecha_real hora_real
            client_register_date client_birth_date client_gender created_date created_time updated_date updated_time
            created_at updated_at cancelled_date cancelled_time cancellation_reason`,
        expressions: { card_uid: "NULL", client_birth_date: "NULL" },
        indexes: ["status, business_date", "client_id, business_date", "user_id, business_date"],
    },
    sale_deposit_breakdown: {
        INTEGER: "sale_id gross_cents base_cents reserve_cents custody_cents credited_cents play_only_cents",
        indexes: ["sale_id"],
    },
    clients: {
        INTEGER: "id",
        REAL: "balance promotion_balance promotion_withdrawable_balance courtesy_balance",
        TEXT: "nombre primer_apellido segundo_apellido curp nacimiento genero registro hora category created_date created_time card_uid card_uid_hash",
        expressions: { curp: "NULL", nacimiento: "NULL", card_uid: "NULL", card_uid_hash: "src.card_uid" },
        transforms: { card_uid_hash: reportCardDigest },
        indexes: ["id", "registro, category", "card_uid_hash"],
    },
    users: {
        INTEGER: "id",
        TEXT: "username cashier_type",
        indexes: ["id"],
    },
    machine_sessions: {
        INTEGER: `id machine_id client_id client_promotion_id sas_denomination_code had_incident promotion_replay_version
            coin_in_start coin_out_start games_played_start coin_in_end coin_out_end games_played_end
            coin_in_delta coin_out_delta games_played_delta observed_coin_in_end observed_coin_out_end
            observed_games_played_end observed_coin_in_delta observed_coin_out_delta observed_games_played_delta`,
        REAL: `${sourceTotals.join(" ")} coin_in_amount coin_out_amount machine_win cashout_amount denomination
            observed_coin_in_amount observed_coin_out_amount observed_machine_win observed_accounting_value administrative_return_amount`,
        TEXT: `card_uid business_date status started_date started_time ended_date ended_time created_date created_time
            updated_date updated_time created_at updated_at cashout_transaction_id observed_metrics_status observed_at
            reconciliation_status resolution_kind incident_started_at incident_resolved_at last_incident_code administrative_resolution_id`,
        expressions: {
            card_uid: "NULL",
            cashout_transaction_id: "CASE WHEN src.cashout_transaction_id IS NOT NULL THEN 'registrado' END",
        },
        indexes: ["id", "business_date, status", "status, business_date", "machine_id, status", "client_id, business_date"],
    },
    client_promotions: {
        INTEGER: "id promotion_id",
        TEXT: "activated_date status",
        REAL: "granted_amount remaining_amount locked_winnings_amount withdrawable_amount",
        indexes: ["id", "promotion_id", "activated_date"],
    },
    promotion_activity: {
        INTEGER: "id promotion_id amount_cents",
        TEXT: "business_date activity_type",
        indexes: ["business_date, promotion_id", "promotion_id, business_date"],
    },
    promotions: {
        INTEGER: "id auto_activate forfeit_winnings_on_expiration reuse_locked_winnings created_by",
        REAL: "amount",
        TEXT: `name description status valid_from_date valid_until_date valid_from_time valid_until_time
            created_date created_time updated_date updated_time delivery_mode created_at`,
        indexes: ["id", "created_date", "status, delivery_mode"],
    },
    promotion_campaign_expirations: {
        INTEGER: "promotion_id",
        TEXT: "business_date reason deadline_date deadline_time detected_at",
        indexes: ["promotion_id"],
    },
    business_days: {
        INTEGER: "id",
        TEXT: "business_date status opening_time created_date created_time",
        indexes: ["business_date, id"],
    },
    rules: {
        INTEGER: "id priority start_sales_id start_assignment_id start_event_id analysis_days max_grants created_by",
        REAL: "threshold_amount",
        TEXT: `name description rule_type event status created_date created_time updated_date updated_time
            created_at updated_at deleted_at analysis_scope recurrence threshold_parameter created_business_date`,
        indexes: ["id", "created_business_date, id"],
    },
    rule_actions: {
        INTEGER: "id rule_id",
        TEXT: "action_type action_value created_at",
        indexes: ["rule_id, id"],
    },
    rule_conditions: {
        INTEGER: "id rule_id",
        TEXT: "parameter operator value second_value created_at",
        indexes: ["rule_id, id"],
    },
    rule_evaluation_audit: {
        INTEGER: "id rule_id client_id",
        TEXT: "event_key business_date result_json created_at",
        json: { result_json: ruleResultFields },
        indexes: ["rule_id, business_date, id"],
    },
    rule_grant_claims: {
        INTEGER: "id promotion_id",
        REAL: "amount",
        TEXT: "status",
        indexes: ["promotion_id, status"],
    },
    machines: {
        INTEGER: "id gateway_id sas_online door_open",
        TEXT: "machine_code name zone status",
        indexes: ["id"],
    },
    gateways: {
        INTEGER: "id",
        TEXT: "connection_status last_seen_at",
        indexes: ["id"],
    },
    session_operating_context: {
        INTEGER: "session_id",
        TEXT: "session_created_at zone accounting_json",
        json: { accounting_json: telemetryFields.accounting },
        indexes: ["session_id, session_created_at"],
    },
    machine_telemetry: {
        INTEGER: "machine_id",
        TEXT: "payload_json received_at",
        json: { payload_json: telemetryFields },
        indexes: ["machine_id"],
    },
    financial_recoveries: {
        INTEGER: "machine_id session_id",
        TEXT: "status last_error session_created_at",
        indexes: ["session_id, session_created_at", "machine_id, status"],
    },
    machine_fund_loads: {
        INTEGER: "id machine_session_id",
        REAL: "requested_amount",
        TEXT: "status",
        indexes: ["status, machine_session_id"],
    },
    session_fund_activity: {
        INTEGER: "id machine_session_id",
        REAL: "amount_returned",
        TEXT: "fund_type",
        indexes: ["machine_session_id, fund_type"],
    },
    promotion_replay_session_activity: {
        INTEGER: "session_id returned_cents",
        TEXT: "status",
        indexes: ["session_id, status"],
    },
    session_resolutions: {
        INTEGER: "session_id approved_by",
        REAL: "residual_recovered_amount",
        TEXT: "id session_created_at mode approved_at status reason last_error",
        indexes: ["session_id, session_created_at"],
    },
    machine_resolution_holds: {
        INTEGER: "session_id",
        TEXT: "resolution_id status created_at released_at",
        indexes: ["session_id, resolution_id"],
    },
    exceptional_compensations: {
        INTEGER: "session_id amount_cents",
        indexes: ["session_id"],
    },
    wallet_transactions: {
        INTEGER: "id machine_session_id",
        REAL: "amount",
        TEXT: "wallet_type transaction_type reference status",
        expressions: { reference: "CASE WHEN src.reference LIKE 'ADMIN_RETURN:%' THEN 'ADMIN_RETURN:' END" },
        where: `WHERE src.status = 'completed' AND src.machine_session_id IS NOT NULL AND (
            src.transaction_type LIKE 'return_%' OR src.reference LIKE 'ADMIN_RETURN:%'
            OR src.transaction_type IN ('balance_winnings', 'promotion_winnings', 'courtesy_winnings', 'promotion_withdrawable_winnings'))`,
        indexes: ["status, machine_session_id"],
    },
    automatic_session_closures: {
        INTEGER: "session_id",
        TEXT: "session_created_at state cause_code",
        indexes: ["session_id, session_created_at"],
    },
    machine_session_events: {
        INTEGER: "id session_id",
        TEXT: "event_type detail_json",
        json: { detail_json: { causeCode: true } },
        where: "WHERE src.event_type = 'cashout_confirmed_source_pending'",
        indexes: ["session_id, event_type, id"],
    },
};

const reportTables = Object.entries(profiles).map(([table, profile]) => {
    const columns = ["INTEGER", "REAL", "TEXT"].flatMap((type) =>
        (profile[type]?.trim().split(/\s+/) ?? []).map((name) => ({ name, type })),
    );
    const sourceColumns = columns.map(({ name }) => `${profile.expressions?.[name] ?? `src."${name}"`} AS "${name}"`);
    const jsonFields = Object.entries(profile.json ?? {});
    const transformations = Object.entries(profile.transforms ?? {});
    return { table, columns, sourceColumns, profile, jsonFields, transformations };
});

export function extractReportProjection(database) {
    const hash = createHash("sha256");
    const tables = reportTables.map(({ table, sourceColumns, profile, jsonFields, transformations }) => {
        // El orden estable permite omitir publicaciones automáticas sin cambios.
        const source = database.prepare(`SELECT ${sourceColumns.join(", ")} FROM "${table}" src ${profile.where ?? ""} ORDER BY src.rowid`);
        const rows = [];
        hash.update(`${table}\n`);
        for (const row of source.iterate()) {
            for (const [name, fields] of jsonFields) {
                row[name] = projectJson(row[name], fields);
            }
            for (const [name, transform] of transformations) {
                row[name] = transform(row[name]);
            }
            const payload = JSON.stringify(row);
            hash.update(`${payload}\n`);
            rows.push(payload);
        }
        return { table, rows };
    });
    return { tables, hash: hash.digest("hex") };
}

function currentReportMetadata(database) {
    const exists = database.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_report_metadata'`).get();
    if (!exists) return null;
    return database.prepare("SELECT profile_version, projection_hash FROM audit_report_metadata WHERE singleton = 1").get();
}

export function reportProjectionIsCurrent(database, projection) {
    const metadata = currentReportMetadata(database);
    return metadata?.profile_version === profileVersion && metadata.projection_hash === projection?.hash;
}

export function stageReportProjection(database, generation, projection) {
    if (!projection) return;
    database.prepare(`INSERT INTO audit_staged_report_metadata (generation, profile_version, projection_hash) VALUES (?, ?, ?)`)
        .run(generation, profileVersion, projection.hash);
    const insert = database.prepare(`
        INSERT INTO audit_staged_report_rows (generation, source_table, ordinal, payload_json) VALUES (?, ?, ?, ?)
    `);
    for (const { table, rows } of projection.tables) {
        for (const [ordinal, row] of rows.entries()) insert.run(generation, table, ordinal, row);
    }
}

export function publishReportProjection(database, generation) {
    const staged = database.prepare(`SELECT profile_version, projection_hash FROM audit_staged_report_metadata WHERE generation = ?`)
        .get(generation);
    const current = currentReportMetadata(database);
    if (staged?.profile_version !== profileVersion) {
        database.exec("DELETE FROM audit_report_metadata");
        return;
    }
    for (const { table, columns, profile } of reportTables) {
        const target = `audit_report_${table}`;
        if (current?.profile_version !== profileVersion) {
            const definition = columns.map(({ name, type }) => `"${name}" ${type}`).join(", ");
            database.exec(`DROP TABLE IF EXISTS ${target}; CREATE TABLE ${target} (${definition}) STRICT`);
            for (const [index, fields] of (profile.indexes ?? []).entries()) {
                database.exec(`CREATE INDEX ${target}_${index} ON ${target} (${fields})`);
            }
        } else {
            database.exec(`DELETE FROM ${target}`);
        }
        const names = columns.map(({ name }) => `"${name}"`).join(", ");
        const values = columns.map(({ name }) => `json_extract(payload_json, '$.${name}')`).join(", ");
        database.prepare(`
            INSERT INTO ${target} (${names}) SELECT ${values} FROM audit_staged_report_rows
            WHERE generation = ? AND source_table = ? ORDER BY ordinal
        `).run(generation, table);
    }
    database.prepare(`
        INSERT INTO audit_report_metadata (singleton, profile_version, projection_hash) VALUES (1, ?, ?)
        ON CONFLICT (singleton) DO UPDATE SET profile_version = excluded.profile_version, projection_hash = excluded.projection_hash
    `).run(profileVersion, staged.projection_hash);
}

export function installReportViews(database) {
    if (currentReportMetadata(database)?.profile_version !== profileVersion) {
        throw auditError(503, "AUDIT_REPORT_PROJECTION_UNAVAILABLE", "Sincroniza la base B para consultar los reportes de producción.");
    }
    const views = reportTables.map(({ table, columns }) => {
        const names = columns.map(({ name }) => `"${name}"`).join(", ");
        return `CREATE TEMP VIEW IF NOT EXISTS "${table}" AS SELECT ${names} FROM main.audit_report_${table};`;
    });
    database.exec(views.join("\n"));
}
