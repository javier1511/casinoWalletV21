import {
    findCreatedRules,
    findRuleReportDetails,
    findRuleExecutions,
} from "../repositories/rulesReport.repository.js";
import {
    reportDates,
    reportInteger,
    invalidReport,
} from "../utils/reportQuery.js";
import { findRuleEvent } from "../rules/ruleEvents.js";
const pagination = (query) => {
    const page = reportInteger(query.page, 1, 1000000);
    const pageSize = reportInteger(query.pageSize, 25, 100);
    return {
        page,
        pageSize,
        offset: (page - 1) * pageSize,
    };
};
export const getCreatedRulesReport = (query) => {
    const dates = reportDates(query, 366);
    const search = query.search ?? "";
    const event = query.event ?? "";
    const status = query.status ?? "";
    if (
        typeof search !== "string" ||
        search.length > 100 ||
        !["", "active", "inactive", "archived"].includes(status) ||
        (event !== "" && !findRuleEvent(event))
    ) {
        throw invalidReport("Revisa los filtros de nombre, evento y estado.");
    }
    return findCreatedRules({
        ...dates,
        ...pagination(query),
        search: search.trim(),
        event,
        status,
        campaignId: reportInteger(query.campaignId, null),
    });
};
export const getRuleReportDetails = (id) => {
    const rule = findRuleReportDetails(reportInteger(id, null));
    if (!rule) {
        throw Object.assign(new Error("Regla no encontrada."), {
            status: 404,
        });
    }
    return rule;
};
export const getRuleExecutionReport = (id, query) => {
    const rule = getRuleReportDetails(id);
    return findRuleExecutions({
        ruleId: rule.id,
        ...reportDates(query, 366),
        ...pagination(query),
    });
};
