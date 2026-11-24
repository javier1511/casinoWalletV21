import { Router } from "express";
import { verifyToken, allowRoles } from "../middlewares/auth.middleware.js";
import {
    clientsKpisByDate,
    clientsDailyKpisByDate,
} from "../controllers/clientsKpis.controller.js";
const router = Router();
router.get("/", verifyToken, clientsKpisByDate);
router.get("/daily", verifyToken, clientsDailyKpisByDate);
export default router;
