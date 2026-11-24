import { Router } from "express";
const router = Router();
import { verifyToken } from "../middlewares/auth.middleware.js";
import { DailyReportByDate, DailyReportPdfByDate } from "../controllers/dailyReport.controller.js";
router.get("/", verifyToken, DailyReportByDate);
router.get("/pdf", verifyToken, DailyReportPdfByDate);
export default router;
