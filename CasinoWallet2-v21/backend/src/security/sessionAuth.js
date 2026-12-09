import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import db from "../database/db.js";
import { AUDIT_ROLES, ROLES, hasRole } from "../config/roles.js";
import {
    readBrowserSession,
    validCsrf,
    markReauthenticated,
} from "./browserSession.js";
import { isUserDisabled } from "./userAccountStatus.js";
export function jwtSecret() {
    const value = process.env.JWT_SECRET;
    if (
        typeof value !== "string" ||
        value.length < 32 ||
        value === "diamantewallet"
    ) {
        throw new Error("JWT_SECRET_MUST_HAVE_32_CHARACTERS");
    }
    return value;
}
export function verifyAccountToken(req, res, next) {
    if (req.user && req.authenticated) {
        return next();
    }
    try {
        const session = readBrowserSession(req);
        if (session) {
            if (!validCsrf(req, session)) {
                return res.status(403).json({
                    ok: false,
                    code: "CSRF_INVALID",
                    message: "Actualiza la sesión antes de continuar",
                });
            }
            req.user = session.user;
            req.browserSession = session;
        } else {
            // Compatibilidad explícita para integraciones antiguas. El frontend no usa JWT.
            if (process.env.ALLOW_LEGACY_BEARER !== "1") {
                throw new Error("SESSION_REQUIRED");
            }
            const token =
                req.get("x-access-token") ||
                (req.get("authorization") || "").replace(/^Bearer /i, "");
            const payload = jwt.verify(token, jwtSecret(), {
                algorithms: ["HS256"],
            });
            const user = db
                .prepare(
                    `
        SELECT
            id,
            username,
            role
        FROM
            users
        WHERE
            id = ?
        `,
                )
                .get(payload.id);
            if (!user || AUDIT_ROLES.includes(user.role) || isUserDisabled(user.id)) {
                throw new Error("USER_NOT_FOUND");
            }
            req.user = user;
        }
        req.authenticated = true;
        res.set("Cache-Control", "no-store");
        next();
    } catch {
        res.status(401).json({
            ok: false,
            code: "SESSION_EXPIRED",
            message: "Inicia sesión para continuar",
        });
    }
}
export function verifyToken(req, res, next) {
    return verifyAccountToken(req, res, () => {
        if (AUDIT_ROLES.includes(req.user.role)) {
            return res.status(403).json({
                ok: false,
                code: "AUDIT_ROLE_RESTRICTED",
                message: req.user.role === ROLES.SUPERADMIN
                    ? "Esta cuenta tiene acceso a Auditoría y sus reportes."
                    : "Esta cuenta tiene acceso de consulta a los reportes.",
            });
        }
        return next();
    });
}
export const allowRoles = (...roles) => {
    return (req, res, next) => {
        if (hasRole(req.user?.role, roles)) {
            return next();
        } else {
            return res.status(403).json({
                ok: false,
                message: "No tienes permisos para esta acción",
            });
        }
    };
};
export function reauthenticate(req, res, next) {
    // Autorización reciente en el navegador: cinco minutos, nunca un PIN de jugador.
    if (
        req.browserSession?.reauthenticatedAt &&
        Date.now() - req.browserSession.reauthenticatedAt < 300000
    ) {
        return next();
    }
    const password = req.body?.adminPassword;
    const row = db
        .prepare(
            `
        SELECT
            password
        FROM
            users
        WHERE
            id = ?
        `,
        )
        .get(req.user?.id);
    if (
        typeof password !== "string" ||
        !row ||
        !bcrypt.compareSync(password, row.password)
    ) {
        return res.status(403).json({
            ok: false,
            code: "REAUTH_REQUIRED",
            message: "Confirma tu contraseña para autorizar",
        });
    }
    if (req.browserSession) {
        markReauthenticated(req.browserSession.id);
    }
    next();
}
const attempts = new Map();
export const limitRequests = (name, max = 20, windowMs = 60000) => {
    return (req, res, next) => {
        const now = Date.now(),
            key = `${name}:${req.user?.id || req.ip}`;
        if (attempts.size > 5000) {
            for (const [k, v] of attempts) {
                if (v.until < now) {
                    attempts.delete(k);
                }
            }
        }
        const value = attempts.get(key);
        if (!value || value.until < now) {
            attempts.set(key, {
                count: 1,
                until: now + windowMs,
            });
        } else if (++value.count > max) {
            return res.status(429).json({
                ok: false,
                message:
                    "Demasiados intentos. Espera antes de volver a intentar",
            });
        }
        next();
    };
};
