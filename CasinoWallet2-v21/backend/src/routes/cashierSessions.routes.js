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
router.get("/reportByDate", verifyToken, cashierDailyReportByDate);
router.post("/open", verifyToken, createCashierSession);
router.post("/close", verifyToken, closeCashierSession);
router.get("/currentSession", verifyToken, getOpenCashierSession);
router.get("/allSessionsPerDay", verifyToken, getCashiersAllSessionsPerDay);
router.get("/cashBalance", verifyToken, cashBalanceByDate);
router.get("/countOpenSessions", verifyToken, countCashierOpenSessionsByDate);
router.get(
    "/countClosedSessions",
    verifyToken,
    countCashierClosedSessionsByDate,
);
export default router;
