import db from "../database/db.js";
export const countRegisterClientsByDate = (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        if (!startDate || !endDate) {
            return res.status(400).json({
                message: "La fecha inicial y final son requeridas",
            });
        }
        const start = new Date(startDate);
        const end = new Date(endDate);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
            return res.status(400).json({
                message: "Las fechas no tienen un formato válido",
            });
        }
        if (start > end) {
            return res.status(400).json({
                message:
                    "La fecha inicial no puede ser mayor que la fecha final.",
            });
        }
        const days = (end - start) / (1000 * 60 * 60 * 24);
        if (days > 31) {
            return res.status(400).json({
                message:
                    "Por rendimiento, el reporte está limitado a un máximo de 31 días.",
            });
        }
        const query = db.prepare(`
        SELECT
            registro,
            COUNT(*) AS totalClientes
        FROM
            clients
        WHERE
            registro >= ?
            AND registro <= ?
        GROUP BY
            registro
        ORDER BY
            registro ASC
        `);
        const result = query.all(startDate, endDate);
        let totalClientes = 0;
        result.forEach((item) => {
            totalClientes = totalClientes + item.totalClientes;
        });
        result.push({
            registro: "TOTAL",
            totalClientes,
        });
        return res.status(200).json(result);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};
