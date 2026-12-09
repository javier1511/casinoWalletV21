import { Router } from "express";
const router = Router();
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { DailyReportByDate, DailyReportPdfByDate } from "../controllers/dailyReport.controller.js";
router.get("/", verifyToken, requirePermission("financial_reports"), DailyReportByDate);
router.get("/pdf", verifyToken, requirePermission("financial_reports"), DailyReportPdfByDate);
export default router;
