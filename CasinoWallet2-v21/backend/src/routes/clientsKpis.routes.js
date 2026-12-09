import { Router } from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import {
    clientsKpisByDate,
    clientsDailyKpisByDate,
} from "../controllers/clientsKpis.controller.js";
const router = Router();
router.get("/", verifyToken, requirePermission("financial_reports"), clientsKpisByDate);
router.get("/daily", verifyToken, requirePermission("financial_reports"), clientsDailyKpisByDate);
export default router;
