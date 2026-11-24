import { Router } from "express";
const router = Router();
import { searchClients } from "../controllers/clients.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
router.get("/", verifyToken, searchClients);
export default router;
