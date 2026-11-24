import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import db from "../database/db.js";
const COOKIE_NAME = "cw_session";
const hash = (value) => {
    return createHash("sha256").update(value).digest("hex");
};
const hours = (value) => {
    if (Number.isFinite(Number(value)) && Number(value) > 0) {
        return Number(value);
    } else {
        return 12;
    }
};
const absoluteMs = () => {
    return Math.min(24, hours(process.env.SESSION_HOURS)) * 3600000;
};
const idleMs = () => {
    return (
        Math.min(
            120,
            Math.max(5, Number(process.env.SESSION_IDLE_MINUTES) || 30),
        ) * 60000
    );
};
export function isSecureCookie() {
    return (
        process.env.NODE_ENV === "production" ||
        process.env.SESSION_COOKIE_SECURE === "1"
    );
}
function cookieOptions() {
    return {
        httpOnly: true,
        secure: isSecureCookie(),
        sameSite: "lax",
        path: "/",
        maxAge: absoluteMs(),
    };
}
function tokenFromRequest(req) {
    const match = (req.headers.cookie || "")
        .split(";")
        .map((v) => {
            return v.trim();
        })
        .find((v) => {
            return v.startsWith(COOKIE_NAME + "=");
        });
    const value = match?.slice(COOKIE_NAME.length + 1);
    if (/^[a-f0-9]{64}$/.test(value || "")) {
        return value;
    } else {
        return null;
    }
}
export function revokeBrowserSession(req, res) {
    const token = tokenFromRequest(req);
    if (token) {
        db.prepare(
            `
        UPDATE web_sessions
        SET
            revoked_at = ?
        WHERE
            token_hash = ?
        `,
        ).run(Date.now(), hash(token));
    }
    res.clearCookie(COOKIE_NAME, {
        ...cookieOptions(),
        maxAge: undefined,
    });
}
export function createBrowserSession(req, res, user) {
    if (isSecureCookie() && !req.secure) {
        throw new Error("HTTPS_REQUIRED_FOR_LOGIN");
    }
    revokeBrowserSession(req, res);
    const token = randomBytes(32).toString("hex");
    const csrfToken = randomBytes(32).toString("hex");
    const now = Date.now();
    const expiresAt = now + absoluteMs();
    db.transaction(() => {
        db.prepare(
            `
        DELETE FROM web_sessions
        WHERE
            expires_at < ?
            OR revoked_at IS NOT NULL
        `,
        ).run(now);
        db.prepare(
            `
        INSERT INTO
            web_sessions (
                token_hash,
                user_id,
                csrf_token,
                password_fingerprint,
                created_at,
                last_seen_at,
                expires_at,
                idle_expires_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        ).run(
            hash(token),
            user.id,
            csrfToken,
            hash(user.password),
            now,
            now,
            expiresAt,
            Math.min(expiresAt, now + idleMs()),
        );
    }).immediate();
    res.cookie(COOKIE_NAME, token, cookieOptions());
    res.set("Cache-Control", "no-store");
    return {
        csrfToken,
        expiresAt,
        idleExpiresAt: Math.min(expiresAt, now + idleMs()),
    };
}
export function readBrowserSession(req) {
    const token = tokenFromRequest(req);
    if (!token) {
        return null;
    }
    const row = db
        .prepare(
            `
        SELECT
            s.*,
            u.username,
            u.role,
            u.password
        FROM
            web_sessions s
            JOIN users u ON u.id = s.user_id
        WHERE
            s.token_hash = ?
        `,
        )
        .get(hash(token));
    const now = Date.now();
    if (
        !row ||
        row.revoked_at ||
        row.expires_at <= now ||
        row.idle_expires_at <= now ||
        row.password_fingerprint !== hash(row.password)
    ) {
        return null;
    }
    // Las consultas de alertas no prolongan indefinidamente una sesión abandonada.
    const activeRequest =
        !["GET", "HEAD", "OPTIONS"].includes(req.method) ||
        req.path === "/session";
    const idleUntil = activeRequest
        ? Math.min(row.expires_at, now + idleMs())
        : row.idle_expires_at;
    if (activeRequest) {
        db.prepare(
            `
        UPDATE web_sessions
        SET
            last_seen_at = ?,
            idle_expires_at = ?
        WHERE
            token_hash = ?
        `,
        ).run(now, idleUntil, row.token_hash);
    }
    return {
        id: row.token_hash,
        user: {
            id: row.user_id,
            username: row.username,
            role: row.role,
        },
        csrfToken: row.csrf_token,
        expiresAt: row.expires_at,
        idleExpiresAt: idleUntil,
        reauthenticatedAt: row.reauthenticated_at,
    };
}
export function validCsrf(req, session) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        return true;
    }
    const sent = req.get("x-csrf-token") || "";
    return (
        /^[a-f0-9]{64}$/.test(sent) &&
        timingSafeEqual(Buffer.from(sent), Buffer.from(session.csrfToken))
    );
}
export function markReauthenticated(sessionId) {
    db.prepare(
        `
        UPDATE web_sessions
        SET
            reauthenticated_at = ?
        WHERE
            token_hash = ?
        `,
    ).run(Date.now(), sessionId);
}
export function originGuard(req, res, next) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        return next();
    }
    const origin = req.get("origin");
    if (!origin) {
        return next();
    } // Postman no usa Origin; la cookie todavía exige CSRF.
    const allowed = new Set(
        (process.env.WEB_ORIGINS || "")
            .split(",")
            .map((v) => {
                return v.trim();
            })
            .filter(Boolean),
    );
    allowed.add(`${req.protocol}://${req.get("host")}`);
    if (!allowed.has(origin)) {
        return res.status(403).json({
            ok: false,
            code: "ORIGIN_NOT_ALLOWED",
            message: "Origen no autorizado",
        });
    }
    next();
}
