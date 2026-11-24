import {
    getCreatedRulesReport,
    getRuleReportDetails,
    getRuleExecutionReport,
} from "../services/rulesReport.service.js";
const reportError = (res, error) => {
    if (!error.status) {
        console.error(error);
    }
    return res.status(error.status || 500).json({
        message: error.status
            ? error.message
            : "No se pudo consultar el reporte de reglas.",
    });
};
export const createdRulesReport = (req, res) => {
    try {
        return res.status(200).json(getCreatedRulesReport(req.query));
    } catch (error) {
        return reportError(res, error);
    }
};
export const ruleReportDetails = (req, res) => {
    try {
        return res.status(200).json(getRuleReportDetails(req.params.ruleId));
    } catch (error) {
        return reportError(res, error);
    }
};
export const ruleExecutionReport = (req, res) => {
    try {
        return res
            .status(200)
            .json(getRuleExecutionReport(req.params.ruleId, req.query));
    } catch (error) {
        return reportError(res, error);
    }
};
