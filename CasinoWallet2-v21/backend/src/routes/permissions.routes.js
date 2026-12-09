import { Router } from "express";
import { ROLES } from "../config/roles.js";
import {
    allowRoles,
    reauthenticate,
    verifyAccountToken,
} from "../security/sessionAuth.js";
import {
    getPermissions,
    restoreDefaultPermissions,
    saveRolePermissions,
} from "../controllers/permissions.controller.js";

const router = Router();
const adminGuard = [verifyAccountToken, allowRoles(ROLES.ADMIN)];

router.get("/", ...adminGuard, getPermissions);
router.put("/:role", ...adminGuard, reauthenticate, saveRolePermissions);
router.post("/reset", ...adminGuard, reauthenticate, restoreDefaultPermissions);

export default router;
