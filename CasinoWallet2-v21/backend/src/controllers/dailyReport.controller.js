import { getDailyReport } from "../services/dailyReport.service.js";
import { createDailyReportPdf } from "../services/dailyReportPdf.service.js";
import { reportDates } from "../utils/reportQuery.js";

export const DailyReportByDate = (req, res) => {
    try {
        const range = reportDates(req.query);
        return res.status(200).json(getDailyReport(range));
    } catch (error) {
        if (error.status === 400) {
            return res.status(400).json({ message: error.message });
        }
        console.error("[DAILY REPORT BY DATE ERROR]", error);
        return res.status(500).json({
            message: "No se pudo consultar el reporte diario.",
        });
    }
};

export const DailyReportPdfByDate = async (req, res) => {
    try {
        const range = reportDates(req.query);
        const pdf = await createDailyReportPdf(range, getDailyReport(range));
        const filename = `reporte-diario-${range.startDate}-${range.endDate}.pdf`;
        res.type("application/pdf");
        res.set("Cache-Control", "private, no-store");
        res.set("Content-Disposition", `inline; filename="${filename}"`);
        return res.send(pdf);
    } catch (error) {
        if (error.status === 400) {
            return res.status(400).json({ message: error.message });
        }
        console.error("[DAILY REPORT PDF ERROR]", error);
        return res.status(500).json({ message: "No se pudo generar el PDF del reporte diario." });
    }
};
