import { Router } from "express";
const router = Router();
import { salesChartByDate } from "../controllers/reporteMensual.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
router.get("/", verifyToken, requirePermission("financial_reports"), salesChartByDate);
export default router;
