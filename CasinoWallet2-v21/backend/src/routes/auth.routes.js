import { revokeBrowserSession } from "../security/browserSession.js";
import { reauthenticate, verifyAccountToken } from "../security/sessionAuth.js";
import { limitRequests } from "../security/sessionAuth.js";
import { getEffectivePermissionsForRole } from "../security/rolePermissions.service.js";
import { Router } from "express";
const router = Router();
import {
    signIn,
    signUp,
    changePassword,
} from "../controllers/auth.controller.js";
import {
    checkDuplicateUsername,
    checkRolesExisted,
} from "../middlewares/verifySignup.js";
import { allowRoles } from "../middlewares/auth.middleware.js";
import { ROLES } from "../config/roles.js";
router.post("/signin", limitRequests("signin", 10), signIn);
router.post(
    "/signup",
    verifyAccountToken,
    allowRoles(ROLES.ADMIN),
    checkRolesExisted,
    checkDuplicateUsername,
    signUp,
);
router.get("/session", verifyAccountToken, (req, res) => {
    return res.json({
        ok: true,
        user: req.user,
        permissions: getEffectivePermissionsForRole(req.user?.role),
        csrfToken: req.browserSession?.csrfToken,
        expiresAt: req.browserSession?.expiresAt,
        idleExpiresAt: req.browserSession?.idleExpiresAt,
        reauthenticatedUntil: req.browserSession?.reauthenticatedAt
            ? req.browserSession.reauthenticatedAt + 300000
            : 0,
    });
});
router.post(
    "/reauthenticate",
    verifyAccountToken,
    limitRequests("reauthenticate", 5),
    reauthenticate,
    (req, res) => {
        return res.json({
            ok: true,
            reauthenticatedUntil: Date.now() + 300000,
        });
    },
);
router.post("/signout", verifyAccountToken, (req, res) => {
    revokeBrowserSession(req, res);
    res.json({
        ok: true,
    });
});
router.post(
    "/password",
    verifyAccountToken,
    limitRequests("passwordChange", 5),
    changePassword,
);
export default router;
