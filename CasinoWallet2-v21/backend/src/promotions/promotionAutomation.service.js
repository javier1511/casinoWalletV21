import { processClientPromotionExpirations } from "./promotionExpiration.service.js";
import {
    getCampaignState,
    recordCampaignExpiration,
} from "./promotionCampaign.service.js";
import db from "../database/db.js";
import { autoAssignPromotions } from "./promotionAssignment.service.js";
import { evaluatePromotion } from "./promotionEligibility.service.js";
import { getPromotionClock } from "./promotionValidity.service.js";
let running = false;
let timer = null;

// Reutiliza asignación/activación transaccional existente. Nunca acredita por SQL directo.
export async function runPromotionAutomationBatch(batchSize = 25) {
    if (running) {
        return {
            skipped: "already_running",
        };
    }
    running = true;
    try {
        // Cerrar el día no detiene la detección/conciliación de vencimientos.
        let hasOpenDay = true;
        try {
            getPromotionClock(db);
        } catch (error) {
            if (error.message !== "BUSINESS_DAY_NOT_OPEN") {
                throw error;
            }
            hasOpenDay = false;
        }
        for (const campaign of db
            .prepare(
                `
        SELECT
            *
        FROM
            promotions
        WHERE
            status IN ('active', 'inactive')
        `,
            )
            .all()) {
            recordCampaignExpiration(campaign);
        }
        const state = db
            .prepare(
                `
        SELECT
            *
        FROM
            promotion_automation_state
        WHERE
            id = 1
        `,
            )
            .get();
        let clients = db
            .prepare(
                `
        SELECT
            id
        FROM
            clients
        WHERE
            id > ?
        ORDER BY
            id
        LIMIT
            ?
        `,
            )
            .all(state.last_client_id, batchSize);
        if (!clients.length) {
            clients = db
                .prepare(
                    `
        SELECT
            id
        FROM
            clients
        ORDER BY
            id
        LIMIT
            ?
        `,
                )
                .all(batchSize);
        }
        let lastError = null;
        let changed = 0;
        for (const client of clients) {
            try {
                const expiration = processClientPromotionExpirations(
                    client.id,
                    {
                        autoActivate: false,
                    },
                );
                changed +=
                    expiration.expiredAvailableCount +
                    Number(Boolean(expiration.expiredActive?.expired));
                if (expiration.expirationDeferred) {
                    lastError =
                        "PROMOTION_EXPIRATION_AWAITING_MACHINE_SETTLEMENT";
                }
                if (hasOpenDay) {
                    const result = autoAssignPromotions(client.id);
                    changed += result.assignedCount || 0;
                    if (result.automaticActivation?.changed) {
                        changed++;
                    }
                }
            } catch (error) {
                lastError = error.message;
            }
            // Cede el event loop entre clientes; no bloquea un lote completo de operación.
            await new Promise((resolve) => {
                return setImmediate(resolve);
            });
        }
        db.prepare(
            `
        UPDATE promotion_automation_state
        SET
            last_client_id = ?,
            last_run_at = ?,
            last_error = ?
        WHERE
            id = 1
        `,
        ).run(clients.at(-1)?.id || 0, new Date().toISOString(), lastError);
        return {
            checked: clients.length,
            changed,
            lastError,
        };
    } catch (error) {
        db.prepare(
            `
        UPDATE promotion_automation_state
        SET
            last_run_at = ?,
            last_error = ?
        WHERE
            id = 1
        `,
        ).run(new Date().toISOString(), error.message);
        return {
            checked: 0,
            lastError: error.message,
        };
    } finally {
        running = false;
    }
}
export function startPromotionAutomation() {
    if (timer || process.env.PROMOTION_AUTOMATION_ENABLED === "0") {
        return;
    }
    timer = setInterval(() => {
        return runPromotionAutomationBatch();
    }, 30000);
    timer.unref();
    runPromotionAutomationBatch();
}
export function stopPromotionAutomation() {
    if (timer) {
        clearInterval(timer);
    }
    timer = null;
}
export function promotionActivationReport(clientId = null) {
    let clock;
    try {
        clock = getPromotionClock(db);
    } catch {
        clock = null;
    }
    const rows = db
        .prepare(
            `
        SELECT
            cp.*,
            p.name,
            p.auto_activate,
            c.nombre,
            c.primer_apellido,
            c.category,
            c.registro,
            (
                SELECT
                    id
                FROM
                    machine_sessions s
                WHERE
                    s.client_id = cp.client_id
                    AND s.status = 'active'
                ORDER BY
                    id DESC
                LIMIT
                    1
            ) AS active_session,
            (
                SELECT
                    id
                FROM
                    client_promotions a
                WHERE
                    a.client_id = cp.client_id
                    AND a.status = 'active'
                LIMIT
                    1
            ) AS active_promotion
        FROM
            client_promotions cp
            JOIN promotions p ON p.id = cp.promotion_id
            JOIN clients c ON c.id = cp.client_id
        WHERE
            cp.status IN ('available', 'active') ${clientId ? "AND cp.client_id=?" : ""}
        ORDER BY
            cp.id DESC
        LIMIT
            501
        `,
        )
        .all(...(clientId ? [clientId] : []));
    const campaigns = new Map(
        db
            .prepare(
                `
        SELECT
            *
        FROM
            promotions
        `,
            )
            .all()
            .map((row) => {
                return [row.id, row];
            }),
    );
    return {
        rows: rows.slice(0, 500).map((row) => {
            let code = "READY";
            let message =
                "Asignada y elegible; el planificador la evaluará en su siguiente recorrido.";
            const eligibility = clock
                ? evaluatePromotion({
                      promotion: campaigns.get(row.promotion_id),
                      client: row,
                      currentDate: clock.businessDate,
                      currentTime: clock.time,
                  })
                : null;
            const expiration = getCampaignState(
                campaigns.get(row.promotion_id),
            );
            if (expiration.expired) {
                code = "CAMPAIGN_EXPIRED_PENDING_SETTLEMENT";
                message = row.active_session
                    ? "Campaña vencida: nuevas cargas bloqueadas; espera conciliación de la sesión en máquina."
                    : "Campaña vencida: el planificador procesará la liquidación pendiente.";
            } else if (row.status === "active") {
                code = "ACTIVE";
                message =
                    "Activa. El saldo promocional ya fue acreditado una sola vez.";
            } else if (!clock) {
                code = "BUSINESS_DAY_NOT_OPEN";
                message = "No hay día operativo abierto.";
            } else if (!eligibility.eligible) {
                code = eligibility.reason;
                message =
                    "La campaña no cumple la regla indicada: " +
                    eligibility.reason;
            } else if (!row.auto_activate) {
                code = "MANUAL_ACTIVATION";
                message = "Espera activación manual, según la campaña.";
            } else if (row.active_session) {
                code = "ACTIVE_MACHINE_SESSION";
                message = `Espera el cierre de la sesión ${row.active_session}.`;
            } else if (row.active_promotion) {
                code = "OTHER_ACTIVE_PROMOTION";
                message =
                    "Hay otra promoción activa. Se conserva la prioridad existente.";
            }
            return {
                ...row,
                valid_until_date: campaigns.get(row.promotion_id)
                    ?.valid_until_date,
                valid_until_time: campaigns.get(row.promotion_id)
                    ?.valid_until_time,
                activation_code: code,
                activation_message: message,
            };
        }),
        hasMore: rows.length > 500,
        automation: db
            .prepare(
                `
        SELECT
            *
        FROM
            promotion_automation_state
        WHERE
            id = 1
        `,
            )
            .get(),
        note: "La asignación no suma dinero a la cartera. La activación sí. Se revisan hasta 25 clientes cada 30 segundos; el cursor persiste entre reinicios.",
    };
}
