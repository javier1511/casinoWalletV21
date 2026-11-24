import { Router } from "express";
const router = Router();
import { salesChartByDate } from "../controllers/reporteMensual.controller.js";
import { verifyToken, allowRoles } from "../middlewares/auth.middleware.js";
router.get("/", verifyToken, salesChartByDate);
export default router;
