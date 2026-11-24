import { getPromotionActivityReport } from "./promotionReport.service.js";
export const promotionReportByDate = (req, res) => {
    try {
        return res.status(200).json(getPromotionActivityReport(req.query));
    } catch (error) {
        if (!error.status) {
            console.error(error);
        }
        return res.status(error.status || 500).json({
            message: error.status
                ? error.message
                : "No se pudo consultar el reporte de promociones.",
        });
    }
};
