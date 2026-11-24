import { Router } from "express";
const router = Router();
import { countRegisterClientsByDate } from "../controllers/countRegisterClients.controller.js";
import { verifyToken } from "../security/sessionAuth.js";
router.get("/", verifyToken, countRegisterClientsByDate);
export default router;
