import { getOpenBusinessDate } from "../promotions/promotionValidity.service.js";
import db from "../database/db.js";
import { getCampaignState } from "../promotions/promotionCampaign.service.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const findById = (id, database = db) => {
    const rule = database
        .prepare(
            `
        SELECT
            *
        FROM
            rules
        WHERE
            id = ?
        `,
        )
        .get(id);
    if (!rule) {
        return null;
    }
    rule.conditions = database
        .prepare(
            `
        SELECT
            *
        FROM
            rule_conditions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
        )
        .all(id);
    rule.actions = database
        .prepare(
            `
        SELECT
            *
        FROM
            rule_actions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
        )
        .all(id);
    return rule;
};
const findAll = () => {
    const rules = db
        .prepare(
            `
        SELECT
            *
        FROM
            rules
        WHERE
            deleted_at IS NULL
        ORDER BY
            priority DESC,
            id ASC
        `,
        )
        .all();
    for (const rule of rules) {
        rule.conditions = db
            .prepare(
                `
        SELECT
            *
        FROM
            rule_conditions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
            )
            .all(rule.id);
        rule.actions = db
            .prepare(
                `
        SELECT
            *
        FROM
            rule_actions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
            )
            .all(rule.id);
    }
    return rules;
};
const findActiveByEvent = (event) => {
    const rules = db
        .prepare(
            `
        SELECT
            *
        FROM
            rules
        WHERE
            status = 'active'
            AND event = ?
        ORDER BY
            priority DESC,
            id ASC
        `,
        )
        .all(event);
    for (const rule of rules) {
        rule.conditions = db
            .prepare(
                `
        SELECT
            *
        FROM
            rule_conditions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
            )
            .all(rule.id);
        rule.actions = db
            .prepare(
                `
        SELECT
            *
        FROM
            rule_actions
        WHERE
            rule_id = ?
        ORDER BY
            id ASC
        `,
            )
            .all(rule.id);
    }
    return rules;
};
const create = ({
    name,
    description,
    rule_type,
    event,
    created_by = null,
    analysis_scope,
    analysis_days,
    recurrence = "per_event",
    max_grants = null,
    threshold_parameter = null,
    threshold_amount = null,
    priority,
    conditions,
    actions,
}) => {
    const { date, time } = getCurrentDateTime();
    const insertRule = db.prepare(`
        INSERT INTO
            rules (
                name,
                description,
                rule_type,
                event,
                created_by,
                created_business_date,
                analysis_scope,
                analysis_days,
                recurrence,
                max_grants,
                threshold_parameter,
                threshold_amount,
                priority,
                status,
                created_date,
                created_time,
                updated_date,
                updated_time
            )
        VALUES
            (
                @name,
                @description,
                @rule_type,
                @event,
                @created_by,
                @created_business_date,
                @analysis_scope,
                @analysis_days,
                @recurrence,
                @max_grants,
                @threshold_parameter,
                @threshold_amount,
                @priority,
                'active',
                @created_date,
                @created_time,
                @updated_date,
                @updated_time
            )
        `);
    const insertCondition = db.prepare(`
        INSERT INTO
            rule_conditions (rule_id, parameter, operator, value, second_value)
        VALUES
            (@rule_id, @parameter, @operator, @value, @second_value)
        `);
    const insertAction = db.prepare(`
        INSERT INTO
            rule_actions (rule_id, action_type, action_value)
        VALUES
            (@rule_id, @action_type, @action_value)
        `);
    const transaction = db.transaction(() => {
        const result = insertRule.run({
            name,
            description: description ?? null,
            rule_type,
            event,
            created_by,
            created_business_date: getOpenBusinessDate(db),
            analysis_scope: analysis_scope || "history",
            analysis_days: analysis_days ?? null,
            recurrence,
            max_grants,
            threshold_parameter,
            threshold_amount,
            priority: priority ?? 1,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
        });
        const ruleId = Number(result.lastInsertRowid);
        for (const condition of conditions) {
            insertCondition.run({
                rule_id: ruleId,
                parameter: condition.parameter,
                operator: condition.operator,
                value:
                    condition.value === undefined
                        ? null
                        : String(condition.value),
                second_value:
                    condition.second_value === undefined
                        ? null
                        : String(condition.second_value),
            });
        }
        for (const action of actions) {
            if (action.action_type === "assign_promotion") {
                const campaign = db
                    .prepare(
                        `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
                    )
                    .get(Number(action.action_value));
                if (campaign?.delivery_mode === "operator") {
                    throw Object.assign(
                        new Error(
                            "La campaña seleccionada se entrega por operador; elige una campaña por regla",
                        ),
                        {
                            status: 400,
                        },
                    );
                }
                if (
                    !campaign ||
                    campaign.status !== "active" ||
                    getCampaignState(campaign).expired
                ) {
                    throw Object.assign(
                        new Error("La promoción seleccionada no está vigente"),
                        {
                            status: 400,
                        },
                    );
                }
            }
            insertAction.run({
                rule_id: ruleId,
                action_type: action.action_type,
                action_value:
                    action.action_value === undefined
                        ? null
                        : String(action.action_value),
            });
        }
        db.prepare(
            `
        UPDATE rules
        SET
            created_at = ?,
            start_sales_id = (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    sales
            ),
            start_assignment_id = (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    client_promotions
            ),
            start_event_id = (
                SELECT
                    COALESCE(MAX(id), 0)
                FROM
                    rule_event_outbox
            )
        WHERE
            id = ?
        `,
        ).run(new Date().toISOString(), ruleId);
        return ruleId;
    });
    const ruleId = transaction();
    return findById(ruleId);
};
const updateStatus = ({ id, status }) => {
    const { date, time } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE rules
        SET
            status = @status,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = CURRENT_TIMESTAMP
        WHERE
            id = @id
            AND deleted_at IS NULL
        `,
        )
        .run({
            id,
            status,
            updated_date: date,
            updated_time: time,
        });
};
/* Archivar conserva las condiciones y acciones que justificaron beneficios anteriores. */
const remove = (id) => {
    return db
        .prepare(
            `
        UPDATE rules
        SET
            status = 'inactive',
            deleted_at = ?
        WHERE
            id = ?
            AND deleted_at IS NULL
        `,
        )
        .run(new Date().toISOString(), id);
};
export default {
    create,
    findById,
    findAll,
    findActiveByEvent,
    updateStatus,
    remove,
};
