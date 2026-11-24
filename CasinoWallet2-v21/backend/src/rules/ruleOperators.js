export const allowedRuleOperators = [
    "=",
    "!=",
    ">",
    ">=",
    "<",
    "<=",
    "between",
    "in",
    "not_in",
];
export const operatorsByType = {
    number: ["=", "!=", ">", ">=", "<", "<=", "between", "in", "not_in"],
    date: ["=", "!=", ">", ">=", "<", "<=", "between"],
    time: ["=", "!=", ">", ">=", "<", "<=", "between"],
    text: ["=", "!=", "in", "not_in"],
};
export const isOperatorAllowedForType = (operator, type) => {
    const operators = operatorsByType[type];
    if (!operators) {
        return false;
    }
    return operators.includes(operator);
};
