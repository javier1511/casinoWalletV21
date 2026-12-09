import { Router } from "express";
import { verifyAccountToken, allowRoles } from "../security/sessionAuth.js";
import {
    getBalanceWagering,
    updateBalanceWagering,
} from "../controllers/balanceWagering.controller.js";

const router = Router();
router.use(verifyAccountToken, allowRoles("superadmin"));

router.get("/", getBalanceWagering);
router.put("/", updateBalanceWagering);

export default router;
