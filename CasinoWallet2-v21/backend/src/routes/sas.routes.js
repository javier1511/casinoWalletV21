import { verifyToken } from "../security/sessionAuth.js";
import { Router } from "express";
import { getSasStatus } from "../controllers/sas.controller.js";
const router = Router();
router.get("/status", verifyToken, getSasStatus);
export default router;
