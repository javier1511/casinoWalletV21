import { registerCashierFund, listCashierFunds } from "../services/cashierFunds.service.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";

export const createFund = (req, res, next) => {
    try {
        return res.status(201).json({ ok: true, data: registerCashierFund(req.user.id, req.body), message: "Fondo de caja registrado." });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        return error.status ? res.status(error.status).json({ ok: false, message: error.message }) : next(error);
    }
};

export const getFunds = (req, res, next) => {
    try {
        return res.json({ ok: true, data: listCashierFunds(req.user.id, Number(req.query.cashierSessionId)) });
    } catch (error) {
        return error.status ? res.status(error.status).json({ ok: false, message: error.message }) : next(error);
    }
};
