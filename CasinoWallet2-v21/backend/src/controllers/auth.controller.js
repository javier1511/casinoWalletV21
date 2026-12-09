import {
    createBrowserSession,
    currentSessionTokenHash,
    isSecureCookie,
} from "../security/browserSession.js";
import {
    enforceSingleWebSessionOnSignIn,
    verifyTerminalRequest,
} from "../security/securityCoordination.service.js";
import { jwtSecret } from "../security/sessionAuth.js";
import { isUserDisabled } from "../security/userAccountStatus.js";
import { getEffectivePermissionsForRole } from "../security/rolePermissions.service.js";
import db from "../database/db.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { ROLES, ALL_ROLES, AUDIT_ROLES } from "../config/roles.js";
const getCurrentDateTime = () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Mexico_City",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(now);
    const time = new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/Mexico_City",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
    }).format(now);
    return {
        date,
        time,
    };
};
export const signUp = (req, res) => {
    try {
        const { username, password, role, cashier_type } = req.body;
        if (!username || !password) {
            return res.status(400).json({
                message: "El usuario y la contraseña son requeridos",
            });
        }
        if (
            typeof password !== "string" ||
            password.length < 12 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                message:
                    "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes",
            });
        }
        // Cajero y vendedor son el mismo rol técnico user, con tipo laboral distinto.
        const employment =
            role === "seller"
                ? "vendedor"
                : role === "cashier"
                  ? "caja"
                  : cashier_type;
        const userRole = ["seller", "cashier"].includes(role)
            ? ROLES.USER
            : ALL_ROLES.includes(role)
              ? role
              : ROLES.USER;
        const cashierType =
            userRole === ROLES.USER
                ? employment === "vendedor"
                    ? "vendedor"
                    : "caja"
                : null;
        const hashedPassword = bcrypt.hashSync(password, 10);
        const { date, time } = getCurrentDateTime();
        const query = db.prepare(`
        INSERT INTO
            users (
                username,
                password,
                role,
                cashier_type,
                created_date,
                created_time,
                updated_date,
                updated_time
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const result = query.run(
            username,
            hashedPassword,
            userRole,
            cashierType,
            date,
            time,
            date,
            time,
        );
        return res.status(201).json({
            message: "Usuario creado exitosamente",
            id: result.lastInsertRowid,
        });
    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(400).json({
                message: "El usuario ya existe",
            });
        }
        return res
            .status(error.message === "HTTPS_REQUIRED_FOR_LOGIN" ? 426 : 500)
            .json({
                message: error.message,
            });
    }
};
export const signIn = (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({
                message: "El usuario y la contraseña son requeridos",
            });
        }
        const user = db
            .prepare(
                `
        SELECT
            *
        FROM
            users
        WHERE
            username = ?
        `,
            )
            .get(username);
        if (!user) {
            return res.status(404).json({
                message: "Usuario no encontrado",
            });
        }
        const validPassword = bcrypt.compareSync(password, user.password);
        if (!validPassword) {
            return res.status(401).json({
                message: "Contraseña incorrecta",
            });
        }
        if (isUserDisabled(user.id)) {
            return res.status(403).json({
                ok: false,
                code: "USER_DISABLED",
                message: "Esta cuenta está desactivada. Contacta al administrador.",
            });
        }
        const terminal = verifyTerminalRequest(req, user);
        const sessionControl = enforceSingleWebSessionOnSignIn({
            user,
            req,
            currentTokenHash: currentSessionTokenHash(req),
            transferSession: Boolean(req.body?.transferSession),
            supervisorUsername: req.body?.supervisorUsername,
            supervisorPassword: req.body?.supervisorPassword,
            terminal,
        });
        const browserSession = createBrowserSession(req, res, user, {
            terminal,
            revokeOtherUserSessions: true,
        });
        const token =
            process.env.ALLOW_LEGACY_BEARER === "1" &&
            !AUDIT_ROLES.includes(user.role)
                ? jwt.sign(
                      {
                          id: user.id,
                          role: user.role,
                      },
                      jwtSecret(),
                      {
                          expiresIn: "24h",
                      },
                  )
                : undefined;
        return res.status(200).json({
            message: "Inicio de sesión exitoso",
            ...(token
                ? {
                      token,
                  }
                : {}),
            ...browserSession,
            terminal: {
                authorized: terminal.authorized,
                id: terminal.terminalId,
                label: terminal.terminalLabel,
            },
            sessionControl,
            user: {
                id: user.id,
                username: user.username,
                role: user.role,
                cashier_type: user.cashier_type ?? null,
            },
            permissions: getEffectivePermissionsForRole(user.role),
        });
    } catch (error) {
        const status =
            error.status ||
            (error.message === "HTTPS_REQUIRED_FOR_LOGIN" ? 426 : 500);
        return res.status(status).json({
            ok: false,
            code: error.message,
            message: error.publicMessage || error.message,
        });
    }
};

// Cambiar la clave propia revoca las sesiones anteriores y emite una nueva cookie.
export const changePassword = (req, res) => {
    if (isSecureCookie() && !req.secure) {
        return res.status(426).json({
            ok: false,
            message: "HTTPS_REQUIRED_FOR_LOGIN",
        });
    }
    const { currentPassword, newPassword } = req.body || {};
    const user = db
        .prepare(
            `
        SELECT
            *
        FROM
            users
        WHERE
            id = ?
        `,
        )
        .get(req.user.id);
    if (
        !user ||
        typeof currentPassword !== "string" ||
        !bcrypt.compareSync(currentPassword, user.password)
    ) {
        return res.status(403).json({
            ok: false,
            message: "La contraseña actual no coincide",
        });
    }
    if (
        typeof newPassword !== "string" ||
        newPassword.length < 12 ||
        Buffer.byteLength(newPassword, "utf8") > 72
    ) {
        return res.status(400).json({
            ok: false,
            message:
                "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes",
        });
    }
    if (newPassword === currentPassword) {
        return res.status(400).json({
            ok: false,
            message: "La nueva contraseña debe ser distinta a la contraseña actual",
        });
    }
    const password = bcrypt.hashSync(newPassword, 10);
    const { date, time } = getCurrentDateTime();
    db.transaction(() => {
        db.prepare(
            `
        UPDATE users
        SET
            password = ?,
            updated_date = ?,
            updated_time = ?
        WHERE
            id = ?
        `,
        ).run(password, date, time, user.id);
        db.prepare(
            `
        UPDATE web_sessions
        SET
            revoked_at = ?
        WHERE
            user_id = ?
        `,
        ).run(Date.now(), user.id);
    }).immediate();
    const browserSession = createBrowserSession(req, res, {
        ...user,
        password,
    });
    return res.json({
        ok: true,
        message: "Contraseña actualizada. Se cerraron las otras sesiones.",
        ...browserSession,
        user: {
            id: user.id,
            username: user.username,
            role: user.role,
            cashier_type: user.cashier_type ?? null,
        },
    });
};
