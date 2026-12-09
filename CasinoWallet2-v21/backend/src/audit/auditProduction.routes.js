import { Router } from "express";
import { AUDIT_ROLES, ROLES } from "../config/roles.js";
import { verifyAccountToken, allowRoles } from "../security/sessionAuth.js";
import { DailyReportByDate, DailyReportPdfByDate } from "../controllers/dailyReport.controller.js";
import { salesChartByDate } from "../controllers/reporteMensual.controller.js";
import { cashierDailyReportByDate } from "../controllers/cashierSessions.controller.js";
import { clientsKpisByDate, clientsDailyKpisByDate } from "../controllers/clientsKpis.controller.js";
import { machineSessionsReportByDate } from "../gateway/machine.dailyReportByDate.js";
import { machineSessionsReportByMonth } from "../gateway/machines.reporteMensual.js";
import { analyticsReportHandlers } from "../operations/operations.routes.js";
import { promotionReportByDate } from "../promotions/clientePromotionReportByDate.controller.js";
import { getAllPromotionByDate } from "../promotions/promotions.controller.js";
import { getRuleCatalog } from "../controllers/rules.controller.js";
import { createdRulesReport, ruleReportDetails, ruleExecutionReport } from "../controllers/rulesReport.controller.js";
import { getSalesByDate } from "../controllers/transacciones.controller.js";
import { getSalesAuditByDate } from "../controllers/sales.controller.js";
import { listReceipts } from "../services/digitalReceipts.service.js";
import { sendSaleReceiptPdf } from "../routes/sales.routes.js";
import { findAuditTicketInSnapshot } from "./auditReports.service.js";
import { auditError, openSnapshot, snapshotStatus } from "./auditSnapshot.js";
import { installReportViews } from "./auditReportProjection.js";
import { withReportDatabase } from "./auditReportContext.js";
import { loyaltyReport } from "../loyalty/loyaltyReport.service.js";
import {
    fiscalReportHandler,
    fiscalReportPdfHandler,
    fiscalReportXlsxHandler,
} from "../fiscal/fiscal.routes.js";

const router = Router();
router.use(verifyAccountToken, allowRoles(...AUDIT_ROLES));

function readReport(handler) {
    return async (req, res, next) => {
        const database = openSnapshot();
        const close = () => {
            if (database.open) database.close();
        };
        res.once("finish", close);
        res.once("close", close);
        try {
            database.exec("BEGIN");
            const status = snapshotStatus(database);
            if (!status) {
                throw auditError(503, "AUDIT_SNAPSHOT_UNAVAILABLE", "La base B requiere una primera sincronización.");
            }
            installReportViews(database);
            database.pragma("query_only = ON");
            res.set({
                "Cache-Control": "no-store",
                "X-Audit-Generation": status.generation,
                "X-Audit-Cutoff": status.synchronizedAt,
            });
            await withReportDatabase(database, () => handler(req, res, next, database, status));
        } catch (error) {
            close();
            throw error;
        }
    };
}

const reports = {
    "/loyalty/reports": (req,res) => res.json({ok:true,data:loyaltyReport(req.query.startDate,req.query.endDate)}),
    "/dailyReport": DailyReportByDate,
    "/dailyReport/pdf": DailyReportPdfByDate,
    "/reporteMensual": salesChartByDate,
    "/cashier/reportByDate": cashierDailyReportByDate,
    "/kpis": clientsKpisByDate,
    "/kpis/daily": clientsDailyKpisByDate,
    "/machine-sessions/dailyReport": machineSessionsReportByDate,
    "/machine-sessions/monthlyReport": machineSessionsReportByMonth,
    "/promotions/clients/reportByDate": promotionReportByDate,
    "/promotions/allPromotions": getAllPromotionByDate,
    "/rules/catalog": getRuleCatalog,
    "/rules/created-report": createdRulesReport,
    "/rules/created-report/:ruleId": ruleReportDetails,
    "/rules/created-report/:ruleId/executions": ruleExecutionReport,
    "/transacciones": getSalesByDate,
    "/sales/audit": getSalesAuditByDate,
    "/fiscal/report": fiscalReportHandler,
    "/fiscal/report/pdf": fiscalReportPdfHandler,
    "/fiscal/report/xlsx": fiscalReportXlsxHandler,
};

const receiptReports = {
    "/sales/receipts": (req, res) => res.json({ ok: true, data: listReceipts(req.user, req.query, { allUsers: true }) }),
    "/sales/:id/receipt": (req, res, next, database, status) => {
        const { receipt } = findAuditTicketInSnapshot(database, status, req.params.id);
        return res.json({ ok: true, data: receipt });
    },
    "/sales/:id/receipt/pdf": (req, res, next, database, status) => {
        const { receipt } = findAuditTicketInSnapshot(database, status, req.params.id);
        return sendSaleReceiptPdf(req, res, next, receipt);
    },
};

for (const [path, handler] of Object.entries(reports)) router.get(path, readReport(handler));
const onlySuperadmin = allowRoles(ROLES.SUPERADMIN);
for (const [path, handler] of Object.entries(receiptReports)) {
    router.get(path, onlySuperadmin, readReport(handler));
}
for (const [path, handler] of Object.entries(analyticsReportHandlers)) {
    router.get(`/analytics/${path}`, readReport(handler));
}

router.use((_req, res) => {
    res.status(404).json({ ok: false, code: "AUDIT_REPORT_NOT_FOUND", message: "Reporte no disponible." });
});

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || 500;
    if (status >= 500) console.error("[AUDIT PRODUCTION REPORT]", error);
    const message = status === 500 || (status >= 500 && req.user?.role === ROLES.AUDITOR)
        ? "El reporte no está disponible por el momento."
        : error.message;
    return res.status(status).json({
        ok: false,
        code: error.code || "AUDIT_REPORT_FAILED",
        message,
    });
});

export default router;
