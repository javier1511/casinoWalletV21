import fs from "node:fs";
import { randomUUID } from "node:crypto";
export const SCHEMA_VERSION = 20;

const createSaleDepositBreakdown = (database) => {
    const schema = fs.readFileSync(
        new URL("./saleDepositBreakdown.sql", import.meta.url),
        "utf8",
    );
    database.exec(schema);
};

const createGatewayProvisioning = (database) => {
    database.exec(fs.readFileSync(new URL("./gatewayProvisioning.sql", import.meta.url), "utf8"));
    if (!database.pragma("table_info(gateway_provisioning)").some(({name})=>name==="recalibration_requested_at")) {
        database.exec("ALTER TABLE gateway_provisioning ADD COLUMN recalibration_requested_at INTEGER");
    }
};

const hasCardReplacementAmount = (database) => {
    return database.pragma("table_info(sales)").some(({ name }) => name === "reposicion_tarjeta");
};

const hasDepositColumn = (database, column) => {
    return database.pragma("table_info(sale_deposit_breakdown)").some(({ name }) => name === column);
};

/* Crea tablas, índices y disparadores en UNA transacción sobre una base vacía.
   Una base existente de otra versión se rechaza antes de cualquier escritura.
   Las bases v20 anteriores incorporan el desglose y la reposición sin recalcular ventas. */
export const initializeDatabase = (database) => {
    const version = database.pragma("user_version", {
        simple: true,
    });
    const objectCount = database
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            sqlite_master
        WHERE
            name NOT LIKE 'sqlite_%'
        `,
        )
        .get().total;
    if (objectCount > 0 || version !== 0) {
        if (version !== SCHEMA_VERSION) {
            throw new Error(
                "BASE_ANTERIOR_NO_COMPATIBLE: v20 necesita una base nueva. Ejecuta npm run setup:database. La base anterior no fue migrada.",
            );
        }
        const signature = database
            .prepare(
                `
        SELECT
            value
        FROM
            security_metadata
        WHERE
            key = 'schema_family'
        `,
            )
            .get();
        if (signature?.value !== "CasinoWallet2/v20") {
            throw new Error("BASE_V20_NO_RECONOCIDA");
        }
        const depositTable = database.prepare(`
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table' AND name = 'sale_deposit_breakdown'
        `).get();
        if (!depositTable || !hasDepositColumn(database, "credited_cents") ||
            !hasDepositColumn(database, "play_only_cents") || !hasCardReplacementAmount(database)) {
            database.transaction(() => {
                if (!depositTable) {
                    createSaleDepositBreakdown(database);
                }
                if (!hasDepositColumn(database, "credited_cents")) {
                    database.exec(`
                        ALTER TABLE sale_deposit_breakdown ADD COLUMN credited_cents INTEGER
                        CHECK (credited_cents = gross_cents - reserve_cents)
                    `);
                }
                if (!hasDepositColumn(database, "play_only_cents")) {
                    database.exec(`
                        ALTER TABLE sale_deposit_breakdown ADD COLUMN play_only_cents INTEGER
                        CHECK (play_only_cents IS NULL OR (
                            credited_cents IS NOT NULL AND play_only_cents = gross_cents - base_cents
                        ))
                    `);
                }
                if (!hasCardReplacementAmount(database)) {
                    database.exec(`
                        ALTER TABLE sales ADD COLUMN reposicion_tarjeta REAL NOT NULL DEFAULT 0
                        CHECK (reposicion_tarjeta >= 0)
                    `);
                }
            }).immediate();
        }
        createGatewayProvisioning(database);
        return;
    }
    const schema = fs.readFileSync(
        new URL("./schema.sql", import.meta.url),
        "utf8",
    );
    const activity = fs.readFileSync(
        new URL("./promotionActivity.sql", import.meta.url),
        "utf8",
    );
    database
        .transaction(() => {
            database.exec(schema);
            database.exec(activity);
            createSaleDepositBreakdown(database);
            createGatewayProvisioning(database);
            database
                .prepare(
                    `
        INSERT INTO
            security_metadata (key, value)
        VALUES
            (?, ?)
        `,
                )
                .run("instance_id", randomUUID());
            database
                .prepare(
                    `
        INSERT INTO
            security_metadata (key, value)
        VALUES
            (?, ?)
        `,
                )
                .run("schema_family", "CasinoWallet2/v20");
            database
                .prepare(
                    `
        INSERT INTO
            promotion_automation_state (id, last_client_id)
        VALUES
            (1, 0)
        `,
                )
                .run();
            database.pragma("user_version = 20");
        })
        .immediate();
};
