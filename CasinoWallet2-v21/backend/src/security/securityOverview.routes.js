import { Router } from "express";
import { ROLES } from "../config/roles.js";
import { allowRoles, reauthenticate, verifyAccountToken } from "./sessionAuth.js";
import {
    TERMINAL_COOKIE_NAME,
    getSecurityOverview,
    registerTerminal,
    revokeEmployeeSessionByPrefix,
    revokeTerminal,
    updateSecurityPolicy,
} from "./securityCoordination.service.js";

const router = Router();
const guard = [verifyAccountToken, allowRoles(ROLES.ADMIN, ROLES.SUPERADMIN)];

router.get("/overview", ...guard, (_req, res) => {
    return res.status(200).json({
        ok: true,
        data: getSecurityOverview(),
    });
});

router.post("/sessions/:sessionId/revoke", ...guard, reauthenticate, (req, res) => {
    try {
        const revoked = revokeEmployeeSessionByPrefix(
            req.params.sessionId,
            req.user?.id,
            req.body?.reason,
        );
        return res.status(200).json({ ok: true, data: revoked });
    } catch (error) {
        return res.status(error.status || 400).json({
            ok: false,
            message: error.message,
        });
    }
});

router.post("/terminals", ...guard, reauthenticate, (req, res) => {
    try {
        const result = registerTerminal(
            {
                label: req.body?.label,
                type: req.body?.type,
                allowedRoles: req.body?.allowedRoles,
            },
            req.user?.id,
        );
        if (req.body?.bindCurrentBrowser !== false) {
            const secure =
                process.env.COOKIE_SECURE === "1" ||
                (process.env.COOKIE_SECURE !== "0" &&
                    process.env.NODE_ENV === "production");
            res.cookie(TERMINAL_COOKIE_NAME, result.token, {
                httpOnly: true,
                sameSite: "lax",
                secure,
                path: "/",
                maxAge: 365 * 24 * 60 * 60 * 1000,
            });
        }
        return res.status(201).json({
            ok: true,
            data: {
                terminal: result.terminal,
                boundCurrentBrowser: req.body?.bindCurrentBrowser !== false,
            },
        });
    } catch (error) {
        return res.status(error.status || 400).json({
            ok: false,
            message: error.message,
        });
    }
});

router.post("/terminals/:terminalId/revoke", ...guard, reauthenticate, (req, res) => {
    try {
        const terminal = revokeTerminal(
            req.params.terminalId,
            req.user?.id,
            req.body?.reason,
        );
        return res.status(200).json({ ok: true, data: terminal });
    } catch (error) {
        return res.status(error.status || 400).json({
            ok: false,
            message: error.message,
        });
    }
});

router.put("/policy", ...guard, reauthenticate, (req, res) => {
    try {
        const policy = updateSecurityPolicy(req.body?.policy ?? req.body, req.user?.id);
        return res.status(200).json({ ok: true, data: policy });
    } catch (error) {
        return res.status(error.status || 400).json({
            ok: false,
            message: error.message,
        });
    }
});

export default router;
