import {
    getBalanceWageringRule,
    setBalanceWageringRule,
} from "../services/balanceWagering.service.js";

const response = (rule) => ({
    enabled: Boolean(rule.enabled),
    multiplier: rule.multiplier_tenths / 10,
});

export const getBalanceWagering = (req, res) => {
    return res.json(response(getBalanceWageringRule()));
};

export const updateBalanceWagering = (req, res) => {
    try {
        return res.json(response(setBalanceWageringRule({
            ...req.body,
            userId: req.user.id,
        })));
    } catch (error) {
        if (error.message === "INVALID_BALANCE_WAGERING_RULE") {
            return res.status(400).json({
                message: "Elige un multiplicador de 0.5 a 3.0, en incrementos de 0.1",
            });
        }
        throw error;
    }
};
