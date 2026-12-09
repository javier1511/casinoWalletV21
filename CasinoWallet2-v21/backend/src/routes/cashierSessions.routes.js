import { Router } from "express";
const router = Router();
import {
    cashierDailyReportByDate,
    createCashierSession,
    closeCashierSession,
    getOpenCashierSession,
    getCashiersAllSessionsPerDay,
    cashBalanceByDate,
    countCashierOpenSessionsByDate,
    countCashierClosedSessionsByDate,
} from "../controllers/cashierSessions.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { createFund, getFunds } from "../controllers/cashierFunds.controller.js";
router.post("/funds", verifyToken, requirePermission("cashier_sales"), createFund);
router.get("/funds", verifyToken, requirePermission("cashier_sales"), getFunds);
router.get("/reportByDate", verifyToken, requirePermission("financial_reports"), cashierDailyReportByDate);
router.post("/open", verifyToken, requirePermission("cashier_sessions"), createCashierSession);
router.post("/close", verifyToken, requirePermission("cashier_sessions"), closeCashierSession);
router.get("/currentSession", verifyToken, requirePermission("cashier_sessions", "cashier_sales"), getOpenCashierSession);
router.get("/allSessionsPerDay", verifyToken, requirePermission("cashier_sessions", "financial_reports"), getCashiersAllSessionsPerDay);
router.get("/cashBalance", verifyToken, requirePermission("cashier_sessions", "financial_reports"), cashBalanceByDate);
router.get("/countOpenSessions", verifyToken, requirePermission("cashier_sessions", "financial_reports"), countCashierOpenSessionsByDate);
router.get(
    "/countClosedSessions",
    verifyToken,
    requirePermission("cashier_sessions", "financial_reports"),
    countCashierClosedSessionsByDate,
);
export default router;
