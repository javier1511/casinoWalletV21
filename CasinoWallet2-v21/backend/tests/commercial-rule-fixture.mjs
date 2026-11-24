/* Traduce únicamente las antiguas matrices de prueba a condiciones explícitas.
   Producción rechaza estos campos de campaña. La comparación esperada sigue
   calculándose independientemente en cada matriz. */
import { evaluatePromotion as campaignEligibility } from "../src/promotions/promotionEligibility.service.js";
import { evaluateRule } from "../src/rules/ruleEvaluator.js";
import {
    daysBetweenBusinessDates,
    businessWeekday,
} from "../src/utils/businessDate.js";
export const evaluatePromotion = ({
    promotion,
    client,
    currentDate,
    currentTime,
}) => {
    const campaign = campaignEligibility({
        promotion,
        client,
        currentDate,
        currentTime,
    });
    if (!campaign.eligible) return campaign;
    const conditions = [];
    let registrationDays;
    try {
        registrationDays = daysBetweenBusinessDates(
            client.registro,
            currentDate,
        );
    } catch {
        registrationDays = null;
    }
    const checks = [];
    const list = (raw, parameter, invalid, rejected) => {
        if (raw == null) return;
        try {
            const values = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (!Array.isArray(values)) throw Error();
            checks.push({
                condition: { parameter, operator: "in", value: values },
                reason: rejected,
            });
        } catch {
            checks.push({ invalid });
        }
    };
    if (promotion.valid_from_time && promotion.valid_until_time)
        checks.push({
            condition: {
                parameter: "event_time",
                operator: "between",
                value: promotion.valid_from_time,
                second_value: promotion.valid_until_time,
            },
            reason: "OUTSIDE_PROMOTION_TIME",
        });
    else if (promotion.valid_from_time)
        checks.push({
            condition: {
                parameter: "event_time",
                operator: ">=",
                value: promotion.valid_from_time,
            },
            reason: "OUTSIDE_PROMOTION_TIME",
        });
    else if (promotion.valid_until_time)
        checks.push({
            condition: {
                parameter: "event_time",
                operator: "<=",
                value: promotion.valid_until_time,
            },
            reason: "OUTSIDE_PROMOTION_TIME",
        });
    list(
        promotion.valid_weekdays,
        "event_weekday",
        "INVALID_PROMOTION_WEEKDAYS",
        "INVALID_WEEKDAY",
    );
    list(
        promotion.allowed_categories,
        "current_category",
        "INVALID_PROMOTION_CATEGORIES",
        "CLIENT_CATEGORY_NOT_ALLOWED",
    );
    if (promotion.new_clients_only) {
        if (promotion.new_client_days == null)
            return {
                eligible: false,
                reason: "NEW_CLIENT_DAYS_NOT_CONFIGURED",
            };
        if (!Number.isInteger(Number(promotion.new_client_days)))
            return { eligible: false, reason: "INVALID_NEW_CLIENT_DAYS" };
        if (registrationDays == null || registrationDays < 0)
            return {
                eligible: false,
                reason: "INVALID_CLIENT_REGISTRATION_DATE",
            };
        checks.push({
            condition: {
                parameter: "registration_days",
                operator: "between",
                value: 0,
                second_value: Number(promotion.new_client_days),
            },
            reason: "CLIENT_NOT_NEW",
        });
    }
    const profile = {
        current_category:
            client.category == null ? null : Number(client.category),
        registration_days: registrationDays,
        event_time: currentTime,
        event_weekday: businessWeekday(currentDate),
    };
    for (const check of checks) {
        if (check.invalid) return { eligible: false, reason: check.invalid };
        if (!evaluateRule({ conditions: [check.condition], profile }))
            return { eligible: false, reason: check.reason };
    }
    return { eligible: true, reason: null };
};
