import { verifyToken } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { Router } from "express";
import { getSasStatus } from "../controllers/sas.controller.js";
const router = Router();
router.get(
    "/status",
    verifyToken,
    requirePermission("machines_view", "machines_admin", "gateways_view", "sas_recovery"),
    getSasStatus,
);
export default router;
