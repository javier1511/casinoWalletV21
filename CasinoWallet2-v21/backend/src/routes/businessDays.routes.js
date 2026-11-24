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
router.get("/", verifyToken, getBusinessDays);
router.get("/current", verifyToken, getCurrentBusinessDay);
router.post("/open", verifyToken, createOpenBusinessDay);
router.get("/operationDate", verifyToken, getOperationalDate);
router.post("/reopen", verifyToken, reopenBusinessDay);
router.post("/close", verifyToken, closeBusinessDay);
export default router;
