import {
    findMonthlySales,
    saleReportFields,
} from "../repositories/salesReport.repository.js";

export const salesChartByDate = (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha inicial y final son requeridas",
            });
        }
        for (const value of [startDate, endDate]) {
            const date = new Date(`${value}T12:00:00Z`);
            if (
                !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
                !Number.isFinite(date.getTime()) ||
                date.toISOString().slice(0, 10) !== value
            ) {
                return res.status(400).json({
                    message:
                        "Selecciona fechas operativas válidas en formato AAAA-MM-DD.",
                });
            }
        }
        const start = new Date(startDate);
        const end = new Date(endDate);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
            return res.status(400).json({
                message: "Las fechas no son válidas",
            });
        }
        if (start > end) {
            return res.status(400).json({
                message:
                    "La fecha inicial no puede ser mayor que la fecha final",
            });
        }
        const months =
            (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            (end.getUTCMonth() - start.getUTCMonth()) +
            1;
        if (months > 12) {
            return res.status(400).json({
                message: "El reporte está limitado a un máximo de 12 meses",
            });
        }

        const result = findMonthlySales({ startDate, endDate });
        const total = { month: "TOTAL" };
        for (const field of saleReportFields) {
            total[field] = result.reduce((sum, row) => sum + row[field], 0);
        }
        result.push(total);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[SALES CHART BY DATE ERROR]", error);
        return res.status(500).json({
            message: error.message,
        });
    }
};
