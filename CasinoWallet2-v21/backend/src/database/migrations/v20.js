import { schemaObjects } from "../schemaDefinition.js";
import { migrateAuditPublicationQueue } from "./auditPublicationQueue.js";

// Compatibilidad congelada para las instalaciones v20 que ya existían antes
// de consolidar schema.sql. Las bases nuevas ejecutan sólo el esquema canónico.
const addedTables = new Set([
    "audit_exclusion_batches", "audit_exclusion_items", "audit_exclusion_events",
    "audit_publication_queue", "audit_exclusion_permissions", "audit_permission_events",
    "balance_wagering_rules", "sale_balance_wagering", "sale_withdrawal_breakdown",
    "sale_deposit_breakdown", "cashier_fund_movements", "gateway_credentials",
    "gateway_provisioning", "gateway_provisioning_transfers", "promotion_activity",
    "promotion_management_audit", "marketing_campaigns", "crm_segments", "crm_segment_members",
    "marketing_campaign_segments", "marketing_campaign_rules", "marketing_campaign_promotions",
    "marketing_messages", "marketing_activities", "marketing_activity_participants",
    "loyalty_settings", "loyalty_accrual_rules", "loyalty_events", "loyalty_movements",
    "loyalty_rewards", "loyalty_redemptions", "loyalty_redemption_allocations", "loyalty_player_access",
]);

const addedColumns = {
    sales: { reposicion_tarjeta: "REAL NOT NULL DEFAULT 0 CHECK (reposicion_tarjeta >= 0)" },
    sale_deposit_breakdown: {
        credited_cents: "INTEGER CHECK (credited_cents = gross_cents - reserve_cents)",
        play_only_cents: "INTEGER CHECK (play_only_cents IS NULL OR (credited_cents IS NOT NULL AND play_only_cents = gross_cents - base_cents))",
    },
    gateway_provisioning: { recalibration_requested_at: "INTEGER" },
    balance_wagering_rules: {
        sales_cutoff_id: "INTEGER CHECK (sales_cutoff_id IS NULL OR sales_cutoff_id >= 0)",
        session_event_cutoff_id: "INTEGER CHECK (session_event_cutoff_id IS NULL OR session_event_cutoff_id >= 0)",
    },
    sale_balance_wagering: {
        reset_cycle: "INTEGER NOT NULL DEFAULT 0 CHECK (reset_cycle IN (0, 1))",
        basis_cents: "INTEGER CHECK (basis_cents IS NULL OR basis_cents >= 0)",
    },
    sale_withdrawal_breakdown: {
        origin_gross_cents: "INTEGER CHECK (origin_gross_cents IS NULL OR origin_gross_cents >= 0)",
        origin_redeemable_cents: "INTEGER CHECK (origin_redeemable_cents IS NULL OR origin_redeemable_cents >= 0)",
        origin_deposits_json: "TEXT CHECK (origin_deposits_json IS NULL OR json_valid(origin_deposits_json))",
        cycle_after_sale_id: "INTEGER REFERENCES sales(id)",
        balance_after_cents: "INTEGER CHECK (balance_after_cents IS NULL OR balance_after_cents >= 0)",
        withdrawal_kind: "TEXT CHECK (withdrawal_kind IS NULL OR withdrawal_kind IN ('full','prize_only'))",
        cycle_after_session_id: "INTEGER REFERENCES machine_sessions(id)",
        ...Object.fromEntries(["available_prize_cents", "remaining_capital_cents", "prior_refund_cents", "prior_prize_cents", "prior_federal_cents", "prior_state_cents", "prior_net_paid_cents", "origin_reference_gross_cents", "origin_reference_redeemable_cents"]
            .map(name => [name, `INTEGER CHECK (${name} IS NULL OR ${name} >= 0)`])),
    },
    marketing_messages: { rule_id: "INTEGER REFERENCES rules(id)" },
    loyalty_events: {
        attempts: "INTEGER NOT NULL DEFAULT 0",
        next_attempt_ms: "INTEGER NOT NULL DEFAULT 0",
        deposit_gross_cents: "INTEGER CHECK (deposit_gross_cents IS NULL OR deposit_gross_cents > 0)",
    },
    rules: { campaign_managed: "INTEGER NOT NULL DEFAULT 0 CHECK (campaign_managed IN (0, 1))" },
};

export function needsV20Migration(database) {
    const objects = schemaObjects();
    const exists = database.prepare("SELECT sql FROM sqlite_master WHERE type = ? AND name = ?");
    for (const object of objects.filter(item => item.type === "table")) {
        if (!exists.get(object.type, object.name)) return true;
    }
    for (const [table, definitions] of Object.entries(addedColumns)) {
        const current = new Set(database.pragma(`table_info(${table})`).map(column => column.name));
        for (const name of Object.keys(definitions)) {
            if (!current.has(name)) return true;
        }
    }
    if (database.pragma("table_info(audit_publication_queue)").some(column => column.name === "actor_id" && column.notnull)) {
        return true;
    }
    for (const object of objects.filter(item => item.type !== "table")) {
        const present = exists.get(object.type, object.name);
        if (!present) return true;
        if (object.name === "loyalty_event_deposit" && !present.sql.includes("deposit_gross_cents")) return true;
    }
    if (database.prepare("SELECT 1 FROM rules WHERE campaign_managed=0 AND id IN (SELECT rule_id FROM marketing_campaign_rules) LIMIT 1").get()) {
        return true;
    }
    return false;
}

export function migrateV20(database) {
    const objects = schemaObjects();
    const exists = database.prepare("SELECT sql FROM sqlite_master WHERE type = ? AND name = ?");
    database.transaction(() => {
        for (const object of objects.filter(item => item.type === "table")) {
            if (exists.get(object.type, object.name)) continue;
            if (!addedTables.has(object.name)) throw new Error(`BASE_V20_INCOMPLETA: ${object.name}`);
            database.exec(object.sql);
        }
        for (const [table, definitions] of Object.entries(addedColumns)) {
            const current = new Set(database.pragma(`table_info(${table})`).map(column => column.name));
            for (const [name, definition] of Object.entries(definitions)) {
                if (!current.has(name)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
            }
        }
        migrateAuditPublicationQueue(database);
        for (const object of objects.filter(item => item.type !== "table")) {
            const present = exists.get(object.type, object.name);
            if (object.name === "loyalty_event_deposit" && present && !present.sql.includes("deposit_gross_cents")) {
                database.exec("DROP TRIGGER loyalty_event_deposit");
                database.exec(object.sql);
            } else if (!present) {
                database.exec(object.sql);
            }
        }
        // Las reglas históricas ya vinculadas conservan su naturaleza de campaña.
        database.exec("UPDATE rules SET campaign_managed=1 WHERE campaign_managed=0 AND id IN (SELECT rule_id FROM marketing_campaign_rules)");
    }).immediate();
}
