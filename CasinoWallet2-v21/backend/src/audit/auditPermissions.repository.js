import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import { ROLES } from "../config/roles.js";
import { invalidReport, reportInteger } from "../utils/reportQuery.js";

const permissionsExist = () => {
    return Boolean(db.prepare(`
        SELECT 1
        FROM sqlite_master
        WHERE type = 'table' AND name = 'audit_exclusion_permissions'
    `).get());
};

export const canApplyAuditExclusion = (userId) => {
    if (!permissionsExist()) {
        return false;
    }
    return db.prepare(`
        SELECT can_exclude
        FROM audit_exclusion_permissions
        WHERE user_id = ?
    `).get(userId)?.can_exclude === 1;
};

export const listAuditPermissions = (query) => {
    const limit = reportInteger(query.limit, 50, 200);
    const offset = query.offset === "0" || query.offset === 0
        ? 0
        : reportInteger(query.offset, 0, 1000000);
    const search = query.search ?? "";
    if (typeof search !== "string" || search.length > 100) {
        throw invalidReport("La búsqueda de usuarios no es válida.");
    }
    // La tabla de permisos se crea al guardar el primer cambio.
    const hasPermissions = permissionsExist();
    const effectivePermission = hasPermissions ? "COALESCE(p.can_exclude, 0)" : "0";
    const join = hasPermissions
        ? "LEFT JOIN audit_exclusion_permissions p ON p.user_id = u.id"
        : "";
    const rows = db.prepare(`
        SELECT u.id, u.username, ${effectivePermission} AS canExclude
        FROM users u
        ${join}
        WHERE u.role = ? AND instr(lower(u.username), lower(?)) > 0
        ORDER BY u.username, u.id
        LIMIT ? OFFSET ?
    `).all(ROLES.AUDITOR, search, limit, offset);
    const { total } = db.prepare(`
        SELECT COUNT(*) AS total
        FROM users
        WHERE role = ? AND instr(lower(username), lower(?)) > 0
    `).get(ROLES.AUDITOR, search);
    return {
        rows: rows.map((row) => ({ ...row, canExclude: Boolean(row.canExclude) })),
        total,
        limit,
        offset,
    };
};

export const setAuditPermission = (id, canExclude, actorId) => {
    const userId = reportInteger(id, undefined);
    if (typeof canExclude !== "boolean") {
        throw invalidReport("Indica si el auditor puede confirmar exclusiones.");
    }
    return runWriteTransaction(() => {
        if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = ?")
            .get(userId, ROLES.AUDITOR)) {
            throw Object.assign(new Error("Auditor no encontrado."), { status: 404 });
        }
        db.exec(`
            CREATE TABLE IF NOT EXISTS audit_exclusion_permissions (
                user_id INTEGER PRIMARY KEY REFERENCES users(id),
                can_exclude INTEGER NOT NULL CHECK (can_exclude IN (0, 1)),
                changed_by INTEGER NOT NULL REFERENCES users(id),
                changed_at TEXT NOT NULL
            ) STRICT;
            CREATE TABLE IF NOT EXISTS audit_permission_events (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id),
                can_exclude INTEGER NOT NULL CHECK (can_exclude IN (0, 1)),
                changed_by INTEGER NOT NULL REFERENCES users(id),
                changed_at TEXT NOT NULL
            ) STRICT;
        `);
        if (canApplyAuditExclusion(userId) !== canExclude) {
            const change = [userId, Number(canExclude), actorId, new Date().toISOString()];
            db.prepare(`
                INSERT INTO audit_exclusion_permissions (user_id, can_exclude, changed_by, changed_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    can_exclude = excluded.can_exclude,
                    changed_by = excluded.changed_by,
                    changed_at = excluded.changed_at
            `).run(...change);
            db.prepare(`
                INSERT INTO audit_permission_events (user_id, can_exclude, changed_by, changed_at)
                VALUES (?, ?, ?, ?)
            `).run(...change);
        }
        return { id: userId, canExclude };
    });
};
