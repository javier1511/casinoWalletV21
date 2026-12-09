import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import rulesService, {
    prepareRuleEventProfiles,
} from "../services/rules.service.js";
import { sendSms } from "../services/sms.service.js";

export const extractQueuedRuleSmsJobs = (outcome) => {
    const jobs = [];
    const ruleResults = outcome?.result?.results;
    if (!Array.isArray(ruleResults)) return jobs;
    for (const ruleResult of ruleResults) {
        if (!Array.isArray(ruleResult?.actions)) continue;
        for (const action of ruleResult.actions) {
            if (action?.action_type === "send_sms" && action?.queued && action?.sms_job?.phone && action?.sms_job?.msg) {
                jobs.push(action.sms_job);
            }
        }
    }
    return jobs;
};

export const dispatchQueuedRuleSms = async (outcome, { env = process.env, fetchImpl = fetch } = {}) => {
    const jobs = extractQueuedRuleSmsJobs(outcome);
    if (jobs.length === 0) return [];
    const settled = await Promise.allSettled(
        jobs.map((job) =>
            sendSms({
                phone: job.phone,
                msg: job.msg,
                id: job.externalId,
                env,
                fetchImpl,
            }),
        ),
    );
    return settled.map((item, idx) => {
        if (item.status === "fulfilled") {
            return { ok: true, job: jobs[idx], result: item.value };
        }
        console.error(
            `[RULE SMS CONTACTA] Falló envío para cliente ${jobs[idx].clientId}: ${item.reason?.message || item.reason}`,
        );
        return { ok: false, job: jobs[idx], error: item.reason?.message || String(item.reason) };
    });
};
let timer = null;
let running = false;

/* =========================================================
   DESPACHAR EVENTOS DESPUÉS DEL COMMIT FINANCIERO

   Recibe límite por lote y filtro opcional de cliente. Devuelve
   el resultado de cada evento intentado. Nunca llama a SAS.

   Categoría, asignaciones automáticas y marca processed forman
   una transacción. Dos procesos compiten por el bloqueo SQLite
   antes de leer; sólo uno procesa el mismo evento.

   Si una regla falla, se revierte ese intento y se conserva el
   evento pendiente con error y próxima fecha de reintento. Un
   fallo aquí NO revierte un retiro o cierre ya contabilizado.
========================================================= */
export const dispatchPendingRuleEvents = ({
    limit = 25,
    clientId = null,
} = {}) => {
    if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        (clientId !== null &&
            (!Number.isSafeInteger(clientId) || clientId <= 0))
    ) {
        throw new Error("RULE_EVENT_BATCH_INVALID");
    }
    if (db.inTransaction) {
        return {
            skipped: "financial_transaction_open",
            results: [],
        };
    }
    if (running) {
        return {
            skipped: "already_running",
            results: [],
        };
    }
    running = true;
    const results = [];
    try {
        // Los sucesores de un cliente en espera no consumen todo el lote.
        // Así una incidencia con muchos eventos no posterga a otros clientes.
        const pending = db
            .prepare(
                `
        SELECT
            id
        FROM
            rule_event_outbox
        WHERE
            status = 'pending'
            AND next_attempt_ms <= ?
            AND (
                ? IS NULL
                OR client_id = ?
            )
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    rule_event_outbox AS earlier
                WHERE
                    earlier.client_id = rule_event_outbox.client_id
                    AND earlier.id < rule_event_outbox.id
                    AND earlier.status = 'pending'
                    AND earlier.next_attempt_ms > ?
            )
        ORDER BY
            id ASC
        LIMIT
            ?
        `,
            )
            .all(Date.now(), clientId, clientId, Date.now(), limit);
        for (const { id } of pending) {
            try {
                runWriteTransaction(() => {
                    const event = db
                        .prepare(
                            `
        SELECT
            *
        FROM
            rule_event_outbox
        WHERE
            id = ?
            AND status = 'pending'
            AND next_attempt_ms <= ?
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    rule_event_outbox AS earlier
                WHERE
                    earlier.client_id = rule_event_outbox.client_id
                    AND earlier.id < rule_event_outbox.id
                    AND earlier.status = 'pending'
            )
        `,
                        )
                        .get(id, Date.now());
                    if (event) {
                        prepareRuleEventProfiles(event);
                    }
                });
                const outcome = runWriteTransaction(() => {
                    const event = db
                        .prepare(
                            `
        SELECT
            *
        FROM
            rule_event_outbox
        WHERE
            id = ?
            AND status = 'pending'
            AND next_attempt_ms <= ?
            AND NOT EXISTS (
                SELECT
                    1
                FROM
                    rule_event_outbox AS earlier
                WHERE
                    earlier.client_id = rule_event_outbox.client_id
                    AND earlier.id < rule_event_outbox.id
                    AND earlier.status = 'pending'
            )
        `,
                        )
                        .get(id, Date.now());
                    // Otro proceso pudo terminarlo mientras esperábamos. Tampoco
                    // adelantamos eventos del mismo cliente si uno anterior falló.
                    if (!event) {
                        return null;
                    }
                    const eventContext = JSON.parse(event.context_json);
                    db.prepare(
                        `
        INSERT INTO
            rule_event_execution_context (id, event_key, promotion_chain)
        VALUES
            (1, ?, ?)
        ON CONFLICT (id) DO UPDATE
        SET
            event_key = excluded.event_key,
            promotion_chain = excluded.promotion_chain
        `,
                    ).run(
                        eventContext.root_event_key || event.event_key,
                        JSON.stringify(eventContext.promotion_chain || []),
                    );
                    const sale =
                        event.subject_type === "sale"
                            ? db
                                  .prepare(
                                      `
        SELECT
            status
        FROM
            sales
        WHERE
            id = ?
            AND client_id = ?
        `,
                                  )
                                  .get(event.subject_id, event.client_id)
                            : null;
                    const invalidSale =
                        event.subject_type === "sale" &&
                        sale?.status !== "active";
                    const result = invalidSale
                        ? {
                              event: event.event_name,
                              evaluated_rules: 0,
                              reason: "SOURCE_SALE_CANCELLED_OR_MISSING",
                              results: [],
                          }
                        : rulesService.processEvent({
                              event: event.event_name,
                              clientId: event.client_id,
                              context: eventContext,
                              sourceEvent: event,
                              strict: true,
                          });
                    db.prepare(
                        `
        DELETE FROM rule_event_execution_context
        WHERE
            id = 1
        `,
                    ).run();
                    db.prepare(
                        `
        UPDATE rule_event_outbox
        SET
            status = 'processed',
            attempts = attempts + 1,
            processed_at = ?,
            last_error = NULL,
            result_json = ?
        WHERE
            id = ?
            AND status = 'pending'
        `,
                    ).run(new Date().toISOString(), JSON.stringify(result), id);
                    return {
                        id,
                        event: event.event_name,
                        subjectId: event.subject_id,
                        status: "processed",
                        result,
                    };
                });
                if (outcome) {
                    results.push(outcome);
                    if (extractQueuedRuleSmsJobs(outcome).length > 0) {
                        void dispatchQueuedRuleSms(outcome);
                    }
                }
            } catch (error) {
                // Esta escritura ocurre después del rollback del intento.
                // Incluso si SQLite continúa ocupada, el evento original
                // permanece pendiente y será visto en el siguiente lote.
                try {
                    runWriteTransaction(() => {
                        const current = db
                            .prepare(
                                `
        SELECT
            attempts
        FROM
            rule_event_outbox
        WHERE
            id = ?
            AND status = 'pending'
        `,
                            )
                            .get(id);
                        if (!current) {
                            return;
                        }
                        const delay = Math.min(
                            60000,
                            1000 * 2 ** Math.min(current.attempts, 6),
                        );
                        db.prepare(
                            `
        UPDATE rule_event_outbox
        SET
            attempts = attempts + 1,
            last_error = ?,
            next_attempt_ms = ?
        WHERE
            id = ?
            AND status = 'pending'
        `,
                        ).run(
                            String(error.message).slice(0, 1000),
                            Date.now() + delay,
                            id,
                        );
                    });
                } catch (auditError) {
                    console.error("[RULE EVENT AUDIT PENDING]", {
                        id,
                        code: auditError.code,
                    });
                }
                results.push({
                    id,
                    status: "pending",
                    error: error.message,
                });
            }
        }
    } catch (error) {
        // Una consulta del lote puede fallar sin cambiar hechos financieros.
        results.push({
            status: "pending",
            error: error.message,
        });
    } finally {
        running = false;
    }
    return {
        results,
    };
};

/* Recupera pendientes después de reinicios. El temporizador no crea
   nuevos eventos ni reinterpreta sesiones anteriores a la migración. */
export const startRuleEventDispatcher = () => {
    if (timer) {
        return;
    }
    dispatchPendingRuleEvents();
    timer = setInterval(() => {
        return dispatchPendingRuleEvents();
    }, 5000);
    timer.unref();
};

/* Utilizado por el cierre del proceso y por pruebas aisladas. */
export const stopRuleEventDispatcher = () => {
    if (timer) {
        clearInterval(timer);
    }
    timer = null;
};
