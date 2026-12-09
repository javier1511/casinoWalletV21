import { Router } from "express";
const router = Router();
import { searchClients } from "../controllers/clients.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
router.get("/", verifyToken, requirePermission("clients_manage", "crm_rules"), searchClients);
export default router;
