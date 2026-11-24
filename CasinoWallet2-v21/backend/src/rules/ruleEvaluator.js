import { findRuleParameter } from "./ruleParameters.js";
import { isOperatorAllowedForType } from "./ruleOperators.js";
const normalizeValue = (value, type) => {
    if (value === null || value === undefined) {
        return null;
    }
    if (type === "number") {
        const number =
            typeof value === "string" && value.trim() === ""
                ? NaN
                : Number(value);
        if (Number.isFinite(number)) {
            return number;
        } else {
            return null;
        }
    }
    const text = String(value).trim();
    if (type === "date") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
            return null;
        }
        const parsed = new Date(`${text}T12:00:00Z`);
        if (
            !Number.isNaN(parsed.getTime()) &&
            parsed.toISOString().slice(0, 10) === text
        ) {
            return text;
        } else {
            return null;
        }
    }
    if (type === "time") {
        if (/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(text)) {
            if (text.length === 5) {
                return `${text}:00`;
            } else {
                return text;
            }
        } else {
            return null;
        }
    }
    return text;
};
const normalizeList = (value, type) => {
    if (Array.isArray(value)) {
        return value.map((item) => {
            return normalizeValue(item, type);
        });
    }
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) {
                return parsed.map((item) => {
                    return normalizeValue(item, type);
                });
            }
        } catch (error) {
            return value.split(",").map((item) => {
                return normalizeValue(item.trim(), type);
            });
        }
    }
    return [normalizeValue(value, type)];
};
export const evaluateCondition = ({ condition, profile }) => {
    const parameter = findRuleParameter(condition.parameter);
    if (!parameter) {
        return false;
    }
    if (!isOperatorAllowedForType(condition.operator, parameter.type)) {
        return false;
    }
    const currentValue = normalizeValue(
        profile?.[condition.parameter],
        parameter.type,
    );
    const value = normalizeValue(condition.value, parameter.type);
    const secondValue = normalizeValue(condition.second_value, parameter.type);
    if (currentValue === null) {
        return false;
    }
    if (!["in", "not_in"].includes(condition.operator) && value === null) {
        return false;
    }
    switch (condition.operator) {
        case "=":
            return currentValue === value;
        case "!=":
            return currentValue !== value;
        case ">":
            return currentValue > value;
        case ">=":
            return currentValue >= value;
        case "<":
            return currentValue < value;
        case "<=":
            return currentValue <= value;
        case "between":
            if (secondValue === null) {
                return false;
            }
            // Horarios como 22:00–02:00 cruzan medianoche.
            if (parameter.type === "time" && value > secondValue) {
                return currentValue >= value || currentValue <= secondValue;
            }
            if (value > secondValue) {
                return false;
            }
            return currentValue >= value && currentValue <= secondValue;
        case "in": {
            const values = normalizeList(condition.value, parameter.type);
            return (
                values.length > 0 &&
                values.every((v) => {
                    return v !== null;
                }) &&
                values.includes(currentValue)
            );
        }
        case "not_in": {
            const values = normalizeList(condition.value, parameter.type);
            return (
                values.length > 0 &&
                values.every((v) => {
                    return v !== null;
                }) &&
                !values.includes(currentValue)
            );
        }
        default:
            return false;
    }
};
export const evaluateRule = ({ conditions, profile }) => {
    if (!Array.isArray(conditions) || conditions.length === 0) {
        return false;
    }
    return conditions.every((condition) => {
        return evaluateCondition({
            condition,
            profile,
        });
    });
};
