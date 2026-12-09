import bcrypt from "bcryptjs";
import db from "../database/db.js";
import { ALL_ROLES, ROLES } from "../config/roles.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { createBrowserSession, isSecureCookie } from "../security/browserSession.js";
import { logSecurityIncident } from "../security/securityCoordination.service.js";
import {
    getDisabledUsersMap,
    getUserAccountStatus,
    saveUserAccountStatus,
} from "../security/userAccountStatus.js";

const httpError = (status, message, code = null) => {
    const error = new Error(message);
    error.status = status;
    if (code) error.code = code;
    return error;
};

export const USER_ROLE_LABELS = Object.freeze({
    cashier: "Cajero",
    seller: "Vendedor",
    user: "Cajero",
    moderator: "Supervisor",
    admin: "Administrador",
    marketing: "Marketing",
    systems: "Sistemas",
    auditor: "Auditor",
    superadmin: "Superadministrador",
});

export const roleKeyForUser = (role, cashierType = null) => {
    if (role === ROLES.USER) {
        return cashierType === "vendedor" ? "seller" : "cashier";
    }
    return role;
};

export const roleLabelForUser = (role, cashierType = null) => {
    const key = roleKeyForUser(role, cashierType);
    return USER_ROLE_LABELS[key] || role;
};

export const normalizeRoleAssignment = (role, cashierTypeInput) => {
    const rawRole = String(role || "").trim();
    if (!rawRole) {
        throw httpError(400, "Selecciona un rol válido");
    }
    if (!ALL_ROLES.includes(rawRole) && !["cashier", "seller"].includes(rawRole)) {
        throw httpError(400, "El rol seleccionado no existe");
    }
    const employment =
        rawRole === "seller"
            ? "vendedor"
            : rawRole === "cashier"
              ? "caja"
              : cashierTypeInput;
    const resolvedRole = ["seller", "cashier"].includes(rawRole)
        ? ROLES.USER
        : rawRole;
    const resolvedCashierType =
        resolvedRole === ROLES.USER
            ? employment === "vendedor"
                ? "vendedor"
                : "caja"
            : null;
    return {
        role: resolvedRole,
        cashier_type: resolvedCashierType,
    };
};

export const normalizeUsername = (username) => {
    const clean = typeof username === "string" ? username.trim() : "";
    if (clean.length < 2 || clean.length > 64) {
        throw httpError(400, "El nombre de usuario debe tener entre 2 y 64 caracteres");
    }
    if (/[\r\n\t]/.test(clean)) {
        throw httpError(400, "El nombre de usuario contiene caracteres no permitidos");
    }
    return clean;
};

export const validatePasswordPolicy = (password) => {
    if (
        typeof password !== "string" ||
        password.length < 12 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw httpError(
            400,
            "Usa una contraseña de al menos 12 caracteres y hasta 72 bytes",
        );
    }
    return password;
};

const parseUserId = (value) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw httpError(400, "Identificador de usuario inválido");
    }
    return id;
};

const activeSessionCountsByUser = () => {
    const now = Date.now();
    const rows = db
        .prepare(
            `
            SELECT user_id, COUNT(*) AS active_sessions, MAX(last_seen_at) AS last_seen_at
            FROM web_sessions
            WHERE revoked_at IS NULL
              AND expires_at > ?
              AND idle_expires_at > ?
            GROUP BY user_id
            `,
        )
        .all(now, now);
    const map = new Map();
    for (const row of rows) {
        map.set(Number(row.user_id), {
            active_sessions: Number(row.active_sessions || 0),
            last_seen_at: row.last_seen_at ?? null,
        });
    }
    return map;
};

const formatUserRow = (row, disabledMap, sessionMap) => {
    const disabled = disabledMap[String(row.id)];
    const isActive = !(disabled && disabled.active === false);
    const session = sessionMap.get(Number(row.id)) || {
        active_sessions: 0,
        last_seen_at: null,
    };
    const roleKey = roleKeyForUser(row.role, row.cashier_type);
    return {
        id: Number(row.id),
        username: row.username,
        role: row.role,
        cashier_type: row.cashier_type ?? null,
        role_key: roleKey,
        role_label: roleLabelForUser(row.role, row.cashier_type),
        active: isActive,
        status: isActive ? "active" : "disabled",
        disabled_at: isActive ? null : (disabled.disabledAt ?? null),
        disabled_by: isActive ? null : (disabled.disabledBy ?? null),
        disabled_reason: isActive ? null : (disabled.reason ?? null),
        active_sessions: session.active_sessions,
        last_seen_at: session.last_seen_at,
        created_date: row.created_date,
        created_time: row.created_time,
        updated_date: row.updated_date,
        updated_time: row.updated_time,
    };
};

const countActiveAdmins = (excludeUserId = null) => {
    const admins = db
        .prepare("SELECT id FROM users WHERE role = ?")
        .all(ROLES.ADMIN);
    const disabledMap = getDisabledUsersMap();
    return admins.filter((row) => {
        if (excludeUserId !== null && Number(row.id) === Number(excludeUserId)) {
            return false;
        }
        const entry = disabledMap[String(row.id)];
        return !(entry && entry.active === false);
    }).length;
};

export const listUsers = ({ search = "", role = "", status = "all" } = {}) => {
    const rows = db
        .prepare(
            `
            SELECT
                id,
                username,
                role,
                cashier_type,
                created_date,
                created_time,
                updated_date,
                updated_time
            FROM users
            ORDER BY id ASC
            `,
        )
        .all();
    const disabledMap = getDisabledUsersMap();
    const sessionMap = activeSessionCountsByUser();
    const allUsers = rows.map((row) => formatUserRow(row, disabledMap, sessionMap));

    const summary = {
        total: allUsers.length,
        active: allUsers.filter((item) => item.active).length,
        disabled: allUsers.filter((item) => !item.active).length,
        withActiveSession: allUsers.filter((item) => item.active_sessions > 0).length,
    };

    const needle = String(search || "").trim().toLowerCase();
    const roleFilter = String(role || "").trim();
    const statusFilter = String(status || "all").trim();

    const filtered = allUsers.filter((item) => {
        if (needle) {
            const haystack = `${item.id} ${item.username} ${item.role} ${item.role_label}`.toLowerCase();
            if (!haystack.includes(needle)) return false;
        }
        if (roleFilter && roleFilter !== "all") {
            if (item.role_key !== roleFilter && item.role !== roleFilter) {
                return false;
            }
        }
        if (statusFilter === "active" && !item.active) return false;
        if (statusFilter === "disabled" && item.active) return false;
        return true;
    });

    return {
        rows: filtered,
        summary,
    };
};

export const getUserById = (rawId) => {
    const userId = parseUserId(rawId);
    const row = db
        .prepare(
            `
            SELECT
                id,
                username,
                role,
                cashier_type,
                created_date,
                created_time,
                updated_date,
                updated_time
            FROM users
            WHERE id = ?
            `,
        )
        .get(userId);
    if (!row) {
        throw httpError(404, "Usuario no encontrado");
    }
    return formatUserRow(row, getDisabledUsersMap(), activeSessionCountsByUser());
};

export const createUserAccount = ({ username, password, role, cashier_type }, actorId) => {
    const cleanUsername = normalizeUsername(username);
    validatePasswordPolicy(password);
    const assigned = normalizeRoleAssignment(role, cashier_type);

    const duplicate = db
        .prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)")
        .get(cleanUsername);
    if (duplicate) {
        throw httpError(400, "El usuario ya existe");
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const { date, time } = getCurrentDateTime();
    let createdId = null;

    db.transaction(() => {
        const result = db
            .prepare(
                `
                INSERT INTO users (
                    username,
                    password,
                    role,
                    cashier_type,
                    created_date,
                    created_time,
                    updated_date,
                    updated_time
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                `,
            )
            .run(
                cleanUsername,
                hashedPassword,
                assigned.role,
                assigned.cashier_type,
                date,
                time,
                date,
                time,
            );
        createdId = Number(result.lastInsertRowid);
        logSecurityIncident({
            eventType: "user_created",
            actorId,
            detail: {
                targetUserId: createdId,
                username: cleanUsername,
                role: assigned.role,
                cashier_type: assigned.cashier_type,
            },
        });
    }).immediate();

    return getUserById(createdId);
};

export const updateUserAccount = (rawId, { username, role, cashier_type }, actorId) => {
    const userId = parseUserId(rawId);
    const existing = db
        .prepare(
            `
            SELECT id, username, role, cashier_type
            FROM users
            WHERE id = ?
            `,
        )
        .get(userId);
    if (!existing) {
        throw httpError(404, "Usuario no encontrado");
    }

    const nextUsername =
        username !== undefined ? normalizeUsername(username) : existing.username;
    const assigned =
        role !== undefined
            ? normalizeRoleAssignment(role, cashier_type)
            : {
                  role: existing.role,
                  cashier_type:
                      existing.role === ROLES.USER && cashier_type !== undefined
                          ? cashier_type === "vendedor"
                              ? "vendedor"
                              : "caja"
                          : existing.cashier_type,
              };

    const duplicate = db
        .prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id <> ?")
        .get(nextUsername, userId);
    if (duplicate) {
        throw httpError(400, "Ya existe otro usuario con ese nombre");
    }

    const isSelf = Number(actorId) === userId;
    if (isSelf && existing.role === ROLES.ADMIN && assigned.role !== ROLES.ADMIN) {
        throw httpError(400, "No puedes cambiar tu propio rol de administrador");
    }
    if (
        existing.role === ROLES.ADMIN &&
        assigned.role !== ROLES.ADMIN &&
        countActiveAdmins(userId) < 1
    ) {
        throw httpError(400, "Debe permanecer al menos un administrador activo");
    }

    const roleChanged =
        existing.role !== assigned.role ||
        (existing.cashier_type ?? null) !== (assigned.cashier_type ?? null);
    const { date, time } = getCurrentDateTime();
    let revokedSessions = 0;

    db.transaction(() => {
        db.prepare(
            `
            UPDATE users
            SET
                username = ?,
                role = ?,
                cashier_type = ?,
                updated_date = ?,
                updated_time = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            `,
        ).run(
            nextUsername,
            assigned.role,
            assigned.cashier_type,
            date,
            time,
            userId,
        );

        if (roleChanged && !isSelf) {
            const revoked = db
                .prepare(
                    `
                    UPDATE web_sessions
                    SET revoked_at = ?
                    WHERE user_id = ? AND revoked_at IS NULL
                    `,
                )
                .run(Date.now(), userId);
            revokedSessions = Number(revoked.changes || 0);
        }

        logSecurityIncident({
            eventType: "user_updated",
            actorId,
            detail: {
                targetUserId: userId,
                before: {
                    username: existing.username,
                    role: existing.role,
                    cashier_type: existing.cashier_type ?? null,
                },
                after: {
                    username: nextUsername,
                    role: assigned.role,
                    cashier_type: assigned.cashier_type ?? null,
                },
                revokedSessions,
            },
        });
    }).immediate();

    return {
        user: getUserById(userId),
        revokedSessions,
    };
};

export const resetUserPasswordByAdmin = (rawId, newPassword, actorId, req, res) => {
    if (isSecureCookie() && !req.secure) {
        throw httpError(426, "HTTPS_REQUIRED_FOR_LOGIN");
    }
    const userId = parseUserId(rawId);
    validatePasswordPolicy(newPassword);

    const target = db
        .prepare("SELECT * FROM users WHERE id = ?")
        .get(userId);
    if (!target) {
        throw httpError(404, "Usuario no encontrado");
    }

    const hashedPassword = bcrypt.hashSync(newPassword, 10);
    const { date, time } = getCurrentDateTime();
    let revokedSessions = 0;

    db.transaction(() => {
        db.prepare(
            `
            UPDATE users
            SET
                password = ?,
                updated_date = ?,
                updated_time = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            `,
        ).run(hashedPassword, date, time, userId);

        const revoked = db
            .prepare(
                `
                UPDATE web_sessions
                SET revoked_at = ?
                WHERE user_id = ? AND revoked_at IS NULL
                `,
            )
            .run(Date.now(), userId);
        revokedSessions = Number(revoked.changes || 0);

        logSecurityIncident({
            eventType: "user_password_reset_by_admin",
            actorId,
            detail: {
                targetUserId: userId,
                targetUsername: target.username,
                targetRole: target.role,
                selfReset: Number(actorId) === userId,
                revokedSessions,
            },
        });
    }).immediate();

    let browserSession = null;
    if (Number(actorId) === userId && req && res) {
        browserSession = createBrowserSession(req, res, {
            ...target,
            password: hashedPassword,
        });
    }

    return {
        user: getUserById(userId),
        revokedSessions,
        selfUpdated: Number(actorId) === userId,
        ...(browserSession || {}),
    };
};

export const setUserActiveStatus = (rawId, active, reason, actorId) => {
    const userId = parseUserId(rawId);
    if (typeof active !== "boolean") {
        throw httpError(400, "Indica si el usuario debe quedar activo o desactivado");
    }
    const target = db
        .prepare("SELECT id, username, role FROM users WHERE id = ?")
        .get(userId);
    if (!target) {
        throw httpError(404, "Usuario no encontrado");
    }

    const isSelf = Number(actorId) === userId;
    if (!active && isSelf) {
        throw httpError(400, "No puedes desactivar tu propia cuenta");
    }
    if (!active && target.role === ROLES.ADMIN && countActiveAdmins(userId) < 1) {
        throw httpError(400, "Debe permanecer al menos un administrador activo");
    }

    const currentStatus = getUserAccountStatus(userId);
    let revokedSessions = 0;

    db.transaction(() => {
        saveUserAccountStatus(userId, active, { actorId, reason });
        if (!active) {
            const revoked = db
                .prepare(
                    `
                    UPDATE web_sessions
                    SET revoked_at = ?
                    WHERE user_id = ? AND revoked_at IS NULL
                    `,
                )
                .run(Date.now(), userId);
            revokedSessions = Number(revoked.changes || 0);
        }
        if (currentStatus.active !== active) {
            logSecurityIncident({
                eventType: active ? "user_enabled" : "user_disabled",
                actorId,
                detail: {
                    targetUserId: userId,
                    targetUsername: target.username,
                    targetRole: target.role,
                    reason: reason ? String(reason).trim().slice(0, 200) : null,
                    revokedSessions,
                },
            });
        }
    }).immediate();

    return {
        user: getUserById(userId),
        revokedSessions,
    };
};

export const revokeAllUserSessions = (rawId, reason, actorId) => {
    const userId = parseUserId(rawId);
    const target = db
        .prepare("SELECT id, username, role FROM users WHERE id = ?")
        .get(userId);
    if (!target) {
        throw httpError(404, "Usuario no encontrado");
    }
    if (Number(actorId) === userId) {
        throw httpError(400, "Usa Cerrar sesión para finalizar tu propia sesión");
    }

    let revokedSessions = 0;
    db.transaction(() => {
        const result = db
            .prepare(
                `
                UPDATE web_sessions
                SET revoked_at = ?
                WHERE user_id = ? AND revoked_at IS NULL
                `,
            )
            .run(Date.now(), userId);
        revokedSessions = Number(result.changes || 0);
        logSecurityIncident({
            eventType: "user_sessions_revoked_by_admin",
            actorId,
            detail: {
                targetUserId: userId,
                targetUsername: target.username,
                targetRole: target.role,
                revokedSessions,
                reason: reason ? String(reason).trim().slice(0, 200) : "Cierre administrativo",
            },
        });
    }).immediate();

    return {
        user: getUserById(userId),
        revokedSessions,
    };
};
