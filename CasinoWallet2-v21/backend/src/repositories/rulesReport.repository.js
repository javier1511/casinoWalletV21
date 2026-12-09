import db from "../audit/auditReportContext.js";
import rulesRepository from "./rules.repository.js";

/* Fechas de CREACIÓN. La actividad ejecutada se consulta por separado. */
export const findCreatedRules = (filters) => {
    const where = `
        r.created_business_date BETWEEN @startDate AND @endDate
        AND (@search = '' OR instr(lower(r.name), lower(@search)) > 0 OR CAST(r.id AS TEXT) = @search)
        AND (@event = '' OR r.event = @event)
        AND (@status = '' OR
            (@status = 'archived' AND r.deleted_at IS NOT NULL) OR
            (@status != 'archived' AND r.deleted_at IS NULL AND r.status = @status))
        AND (@campaignId IS NULL OR EXISTS (
            SELECT 1 FROM marketing_campaign_rules mr JOIN marketing_campaign_promotions mp ON mp.campaign_id=mr.campaign_id
            WHERE mr.rule_id=r.id AND mp.promotion_id=@campaignId
        ) OR (r.campaign_managed=0 AND EXISTS (
            SELECT 1 FROM rule_actions a
            WHERE a.rule_id = r.id AND a.action_type = 'assign_promotion'
                AND CAST(a.action_value AS INTEGER) = @campaignId
        )))
    `;
    const total = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            rules r
        WHERE
            ${where}
        `,
        )
        .get(filters).total;
    const rows = db
        .prepare(
            `
        SELECT
            r.*,
            u.username AS creator_name
        FROM
            rules r
            LEFT JOIN users u ON u.id = r.created_by
        WHERE
            ${where}
        ORDER BY
            r.created_business_date DESC,
            r.id DESC
        LIMIT
            @pageSize
        OFFSET
            @offset
        `,
        )
        .all(filters);
    return {
        rows,
        total,
        page: filters.page,
        pageSize: filters.pageSize,
    };
};
export const findRuleReportDetails = (ruleId) => {
    const rule = rulesRepository.findById(ruleId, db);
    if (!rule) {
        return null;
    }
    rule.creator_name =
        db
            .prepare(
                `
        SELECT
            username
        FROM
            users
        WHERE
            id = ?
        `,
            )
            .get(rule.created_by)?.username || null;
    rule.campaigns = db
        .prepare(
            `
        SELECT
            p.id,
            p.name,
            p.amount,
            p.status,
            p.delivery_mode,
            p.auto_activate,
            p.valid_from_date,
            p.valid_until_date,
            p.valid_from_time,
            p.valid_until_time,
            p.forfeit_winnings_on_expiration
        FROM
            promotions p
        WHERE
            p.id IN (
                SELECT mp.promotion_id FROM marketing_campaign_rules mr JOIN marketing_campaign_promotions mp ON mp.campaign_id=mr.campaign_id WHERE mr.rule_id=@ruleId
                UNION
                SELECT CAST(action_value AS INTEGER) FROM rule_actions
                WHERE rule_id=@ruleId AND action_type='assign_promotion' AND @managed=0
            )
        ORDER BY
            p.id
        `,
        )
        .all({ ruleId, managed: rule.campaign_managed });
    rule.marketingCampaigns = db.prepare(`SELECT c.id,c.name,c.status,c.starts_on,c.ends_on FROM marketing_campaigns c JOIN marketing_campaign_rules r ON r.campaign_id=c.id WHERE r.rule_id=? ORDER BY c.id`).all(ruleId);
    return rule;
};

/* Fechas de EJECUCIÓN. Se conserva cada resultado evaluado, sin inferir
   que una condición cumplida equivale a un beneficio acreditado. */
export const findRuleExecutions = ({
    ruleId,
    startDate,
    endDate,
    page,
    pageSize,
    offset,
}) => {
    const parameters = {
        ruleId,
        startDate,
        endDate,
        pageSize,
        offset,
    };
    const total = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            rule_evaluation_audit
        WHERE
            rule_id = @ruleId
            AND business_date BETWEEN @startDate AND @endDate
        `,
        )
        .get(parameters).total;
    const rows = db
        .prepare(
            `
        SELECT
            id,
            event_key,
            client_id,
            business_date,
            result_json,
            created_at
        FROM
            rule_evaluation_audit
        WHERE
            rule_id = @ruleId
            AND business_date BETWEEN @startDate AND @endDate
        ORDER BY
            id DESC
        LIMIT
            @pageSize
        OFFSET
            @offset
        `,
        )
        .all(parameters)
        .map((row) => {
            const result = JSON.parse(row.result_json);
            const { result_json, ...entry } = row;
            return {
                ...entry,
                result,
            };
        });
    return {
        rows,
        total,
        page,
        pageSize,
        startDate,
        endDate,
    };
};
