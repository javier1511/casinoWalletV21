import { Router } from "express";
const router = Router();
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { getSalesByDate } from "../controllers/transacciones.controller.js";
router.get("/", verifyToken, requirePermission("cashier_transactions"), getSalesByDate);
export default router;
