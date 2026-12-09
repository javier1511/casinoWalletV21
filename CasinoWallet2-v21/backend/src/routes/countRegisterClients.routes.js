import { Router } from "express";
const router = Router();
import { countRegisterClientsByDate } from "../controllers/countRegisterClients.controller.js";
import { verifyToken } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
router.get("/", verifyToken, requirePermission("clients_manage", "financial_reports"), countRegisterClientsByDate);
export default router;
