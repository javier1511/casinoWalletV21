import { Router } from "express";
import { ROLES } from "../config/roles.js";
import {
    allowRoles,
    limitRequests,
    reauthenticate,
    verifyAccountToken,
} from "../security/sessionAuth.js";
import {
    createUser,
    getUser,
    getUsers,
    resetUserPassword,
    revokeUserSessions,
    updateUser,
    updateUserStatus,
} from "../controllers/users.controller.js";

const router = Router();
const adminGuard = [verifyAccountToken, allowRoles(ROLES.ADMIN)];

router.get("/", ...adminGuard, getUsers);
router.get("/:id", ...adminGuard, getUser);
router.post("/", ...adminGuard, createUser);
router.put("/:id", ...adminGuard, reauthenticate, updateUser);
router.post(
    "/:id/password",
    ...adminGuard,
    limitRequests("adminPasswordReset", 15),
    reauthenticate,
    resetUserPassword,
);
router.patch("/:id/status", ...adminGuard, reauthenticate, updateUserStatus);
router.post("/:id/revoke-sessions", ...adminGuard, reauthenticate, revokeUserSessions);

export default router;
