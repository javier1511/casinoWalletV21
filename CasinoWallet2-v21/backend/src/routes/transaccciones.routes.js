import { Router } from "express";
const router = Router();
import { verifyToken } from "../middlewares/auth.middleware.js";
import { getSalesByDate } from "../controllers/transacciones.controller.js";
router.get("/", verifyToken, getSalesByDate);
export default router;
