import { Router } from "express";
const router = Router();
import {
    createOpenBusinessDay,
    getBusinessDays,
    getOperationalDate,
    reopenBusinessDay,
    closeBusinessDay,
    getCurrentBusinessDay,
} from "../controllers/businessDays.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { reauthenticate, limitRequests } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
const manageDay = [verifyToken, requirePermission("cashier_days"), limitRequests("businessDayAuthorization", 20), reauthenticate];
const readOperationalDate = [
    verifyToken,
    requirePermission(
        "cashier_sessions",
        "cashier_sales",
        "cashier_days",
        "marketing_campaigns",
        "room_indicators",
        "sas_recovery",
        "crm_rules",
        "financial_reports",
    ),
];
router.get("/", verifyToken, requirePermission("cashier_days", "cashier_sessions"), getBusinessDays);
router.get("/current", ...readOperationalDate, getCurrentBusinessDay);
router.post("/open", ...manageDay, createOpenBusinessDay);
router.get("/operationDate", ...readOperationalDate, getOperationalDate);
router.post("/reopen", ...manageDay, reopenBusinessDay);
router.post("/close", ...manageDay, closeBusinessDay);
export default router;
