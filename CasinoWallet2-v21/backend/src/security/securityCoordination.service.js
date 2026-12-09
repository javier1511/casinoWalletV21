import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import db from "../database/db.js";
import { AUDIT_ROLES, ROLES } from "../config/roles.js";
import { isUserDisabled } from "./userAccountStatus.js";

export const TERMINAL_COOKIE_NAME = "cw_terminal";
const POLICY_KEY = "security_policy_v1";
const TERMINALS_KEY = "authorized_terminals_v1";
const SESSION_META_KEY = "web_session_meta_v1";

const DEFAULT_POLICY = Object.freeze({
    vpn_required_perimeter: true,
    two_factor_enabled: false,
    single_web_session_mode: "replace_and_audit",
    terminal_authorization_mode: "audit",
    simultaneous_rfid_window_ms: 5000,
    block_cashier_deposits_during_active_session: false,
});

const ALLOWED_SESSION_MODES = new Set([
    "replace_and_audit",
    "block_until_transfer",
]);
const ALLOWED_TERMINAL_MODES = new Set(["audit", "enforce"]);
const ALLOWED_TERMINAL_TYPES = new Set(["caja", "admin", "sala", "auditoria"]);

const hashValue = (value) =>
    createHash("sha256").update(String(value)).digest("hex");

const readMetadataJson = (key, fallback) => {
    const row = db
        .prepare("SELECT value FROM security_metadata WHERE key = ?")
        .get(key);
    if (!row?.value) {
        return fallback;
    }
    try {
        return JSON.parse(row.value);
    } catch {
        return fallback;
    }
};

const writeMetadataJson = (key, value) => {
    db.prepare(
        `
        INSERT INTO security_metadata (key, value)
        VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value
        `,
    ).run(key, JSON.stringify(value));
};

export const logSecurityIncident = ({
    eventType,
    actorId = null,
    clientId = null,
    machineId = null,
    detail = {},
}) => {
    db.prepare(
        `
        INSERT INTO security_events (
            actor_id,
            event_type,
            client_id,
            machine_id,
            detail_json,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
        `,
    ).run(
        actorId ?? null,
        String(eventType),
        clientId ?? null,
        machineId ?? null,
        JSON.stringify(detail ?? {}),
        new Date().toISOString(),
    );
};

export const getSecurityPolicy = () => {
    const stored = readMetadataJson(POLICY_KEY, {});
    const envStrictSession = process.env.CASINO_SECURITY_STRICT_SESSION === "1";
    const envStrictTerminal = process.env.CASINO_SECURITY_STRICT_TERMINAL === "1";
    return {
        ...DEFAULT_POLICY,
        ...(stored && typeof stored === "object" ? stored : {}),
        two_factor_enabled: false,
        ...(envStrictSession ? { single_web_session_mode: "block_until_transfer" } : {}),
        ...(envStrictTerminal ? { terminal_authorization_mode: "enforce" } : {}),
    };
};

export const updateSecurityPolicy = (patch, actorId) => {
    if (!patch || typeof patch !== "object") {
        throw Object.assign(new Error("Política de seguridad inválida"), { status: 400 });
    }
    const current = getSecurityPolicy();
    const next = { ...current };
    if (patch.single_web_session_mode !== undefined) {
        if (!ALLOWED_SESSION_MODES.has(patch.single_web_session_mode)) {
            throw Object.assign(new Error("Modo de sesión web inválido"), { status: 400 });
        }
        next.single_web_session_mode = patch.single_web_session_mode;
    }
    if (patch.terminal_authorization_mode !== undefined) {
        if (!ALLOWED_TERMINAL_MODES.has(patch.terminal_authorization_mode)) {
            throw Object.assign(new Error("Modo de terminales autorizadas inválido"), { status: 400 });
        }
        next.terminal_authorization_mode = patch.terminal_authorization_mode;
    }
    if (patch.simultaneous_rfid_window_ms !== undefined) {
        const ms = Number(patch.simultaneous_rfid_window_ms);
        if (!Number.isInteger(ms) || ms < 500 || ms > 60000) {
            throw Object.assign(new Error("Ventana RFID simultánea inválida (500 a 60000 ms)"), { status: 400 });
        }
        next.simultaneous_rfid_window_ms = ms;
    }
    if (patch.block_cashier_deposits_during_active_session !== undefined) {
        next.block_cashier_deposits_during_active_session = Boolean(
            patch.block_cashier_deposits_during_active_session,
        );
    }
    next.two_factor_enabled = false;
    next.vpn_required_perimeter = true;
    writeMetadataJson(POLICY_KEY, next);
    logSecurityIncident({
        eventType: "security_policy_updated",
        actorId,
        detail: { policy: next },
    });
    return next;
};

/* =========================================================
   TERMINALES AUTORIZADAS (identidad de equipo independiente de IP)
========================================================= */

const parseCookies = (header = "") => {
    const out = {};
    for (const part of String(header).split(";")) {
        const idx = part.indexOf("=");
        if (idx <= 0) continue;
        const name = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (name) out[name] = decodeURIComponent(val);
    }
    return out;
};

export const terminalTokenFromRequest = (req) => {
    const headerToken = String(req.headers?.["x-terminal-id"] || "").trim();
    if (/^[a-f0-9]{64}$/.test(headerToken)) {
        return headerToken;
    }
    const cookies = parseCookies(req.headers?.cookie || "");
    const cookieToken = String(cookies[TERMINAL_COOKIE_NAME] || "").trim();
    if (/^[a-f0-9]{64}$/.test(cookieToken)) {
        return cookieToken;
    }
    return null;
};

export const clientIpFromRequest = (req) => {
    return String(req.ip || req.socket?.remoteAddress || "").slice(0, 64) || null;
};

export const listTerminals = () => {
    const list = readMetadataJson(TERMINALS_KEY, []);
    return Array.isArray(list) ? list : [];
};

export const registerTerminal = ({ label, type = "caja", allowedRoles = [] }, actorId) => {
    const cleanLabel = String(label || "").trim();
    if (!cleanLabel || cleanLabel.length > 80) {
        throw Object.assign(new Error("Nombre de terminal inválido (1 a 80 caracteres)"), { status: 400 });
    }
    if (!ALLOWED_TERMINAL_TYPES.has(type)) {
        throw Object.assign(new Error("Tipo de terminal inválido"), { status: 400 });
    }
    const validRoles = Array.isArray(allowedRoles)
        ? allowedRoles.filter((role) => typeof role === "string" && role.trim().length > 0)
        : [];
    const token = randomBytes(32).toString("hex");
    const tokenHash = hashValue(token);
    const terminalId = `TERM-${tokenHash.slice(0, 10).toUpperCase()}`;
    const record = {
        id: terminalId,
        token_hash: tokenHash,
        label: cleanLabel,
        type,
        status: "authorized",
        allowed_roles: validRoles,
        created_by: actorId ?? null,
        created_at: new Date().toISOString(),
        revoked_at: null,
        revoked_by: null,
        last_seen_at: null,
        last_ip: null,
    };
    const terminals = listTerminals();
    terminals.unshift(record);
    writeMetadataJson(TERMINALS_KEY, terminals.slice(0, 500));
    logSecurityIncident({
        eventType: "terminal_registered",
        actorId,
        detail: { terminalId, label: cleanLabel, type, allowedRoles: validRoles },
    });
    return {
        terminal: { ...record, token_hash: undefined },
        token,
    };
};

export const revokeTerminal = (terminalId, actorId, reason = "Revocación administrativa") => {
    const terminals = listTerminals();
    const target = terminals.find((item) => item.id === terminalId);
    if (!target) {
        throw Object.assign(new Error("Terminal no encontrada"), { status: 404 });
    }
    target.status = "revoked";
    target.revoked_at = new Date().toISOString();
    target.revoked_by = actorId ?? null;
    writeMetadataJson(TERMINALS_KEY, terminals);
    logSecurityIncident({
        eventType: "terminal_revoked",
        actorId,
        detail: { terminalId, label: target.label, reason: String(reason || "").slice(0, 200) },
    });
    return { ...target, token_hash: undefined };
};

export const verifyTerminalRequest = (req, user) => {
    const policy = getSecurityPolicy();
    const token = terminalTokenFromRequest(req);
    const terminals = listTerminals();
    const ip = clientIpFromRequest(req);
    let matched = null;
    if (token) {
        const hashed = hashValue(token);
        matched = terminals.find((item) => item.token_hash === hashed) || null;
    }
    const roleAllowed =
        !matched ||
        !matched.allowed_roles?.length ||
        matched.allowed_roles.includes(user.role);
    const authorized = Boolean(matched && matched.status === "authorized" && roleAllowed);
    if (matched && authorized) {
        matched.last_seen_at = new Date().toISOString();
        matched.last_ip = ip;
        writeMetadataJson(TERMINALS_KEY, terminals);
    }
    if (policy.terminal_authorization_mode === "enforce" && !authorized) {
        logSecurityIncident({
            eventType: "terminal_access_denied",
            actorId: user.id,
            detail: {
                username: user.username,
                role: user.role,
                terminalId: matched?.id ?? null,
                terminalStatus: matched?.status ?? "unregistered",
                roleAllowed,
                ip,
            },
        });
        const error = new Error("TERMINAL_NOT_AUTHORIZED");
        error.status = 403;
        error.publicMessage =
            "Este equipo no está autorizado como terminal para iniciar sesión con este rol.";
        throw error;
    }
    return {
        authorized,
        terminalId: matched?.id ?? null,
        terminalLabel: matched?.label ?? null,
        terminalType: matched?.type ?? null,
        ip,
    };
};

/* =========================================================
   UNA SESIÓN WEB ACTIVA POR EMPLEADO Y METADATOS DE SESIÓN
========================================================= */

const readSessionMetaMap = () => {
    const raw = readMetadataJson(SESSION_META_KEY, {});
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
};

export const recordWebSessionMeta = (tokenHash, meta) => {
    const map = readSessionMetaMap();
    const activeHashes = new Set(
        db
            .prepare("SELECT token_hash FROM web_sessions WHERE revoked_at IS NULL AND expires_at > ?")
            .pluck()
            .all(Date.now()),
    );
    for (const key of Object.keys(map)) {
        if (!activeHashes.has(key) && key !== tokenHash) {
            delete map[key];
        }
    }
    map[tokenHash] = {
        terminal_id: meta?.terminalId ?? null,
        terminal_label: meta?.terminalLabel ?? null,
        ip: meta?.ip ?? null,
        user_agent: String(meta?.userAgent || "").slice(0, 140) || null,
        updated_at: new Date().toISOString(),
    };
    writeMetadataJson(SESSION_META_KEY, map);
};

export const findActiveEmployeeSessions = (userId, excludeTokenHash = null) => {
    const now = Date.now();
    return db
        .prepare(
            `
            SELECT token_hash, user_id, created_at, last_seen_at, expires_at, idle_expires_at
            FROM web_sessions
            WHERE user_id = ?
              AND revoked_at IS NULL
              AND expires_at > ?
              AND idle_expires_at > ?
              AND (? IS NULL OR token_hash <> ?)
            ORDER BY last_seen_at DESC
            `,
        )
        .all(userId, now, now, excludeTokenHash, excludeTokenHash);
};

const verifySupervisorForTransfer = ({ user, supervisorUsername, supervisorPassword }) => {
    const cleanSupervisor = String(supervisorUsername || "").trim();
    const cleanPassword = String(supervisorPassword || "");
    if (!cleanSupervisor || !cleanPassword) {
        return null;
    }
    const supervisor = db
        .prepare("SELECT id, username, role, password FROM users WHERE username = ?")
        .get(cleanSupervisor);
    if (!supervisor || isUserDisabled(supervisor.id)) return null;
    const isSupervisorRole =
        supervisor.role === ROLES.ADMIN || supervisor.role === ROLES.SUPERADMIN;
    if (!isSupervisorRole) return null;
    if (!bcrypt.compareSync(cleanPassword, supervisor.password)) {
        return null;
    }
    return { id: supervisor.id, username: supervisor.username, role: supervisor.role };
};

export const enforceSingleWebSessionOnSignIn = ({
    user,
    req,
    currentTokenHash = null,
    transferSession = false,
    supervisorUsername = null,
    supervisorPassword = null,
    terminal = null,
}) => {
    const policy = getSecurityPolicy();
    const activeOthers = findActiveEmployeeSessions(user.id, currentTokenHash);
    if (!activeOthers.length) {
        return { replacedCount: 0, mode: policy.single_web_session_mode };
    }
    const ip = clientIpFromRequest(req);
    if (policy.single_web_session_mode === "block_until_transfer") {
        if (!transferSession) {
            logSecurityIncident({
                eventType: "web_session_conflict",
                actorId: user.id,
                detail: {
                    username: user.username,
                    role: user.role,
                    activeCount: activeOthers.length,
                    terminalId: terminal?.terminalId ?? null,
                    ip,
                },
            });
            const error = new Error("ACTIVE_SESSION_EXISTS");
            error.status = 409;
            error.publicMessage =
                "El empleado ya tiene una sesión web activa en otro equipo. Cierra la sesión previa o solicita traslado autorizado por supervisor.";
            throw error;
        }
        const supervisor = verifySupervisorForTransfer({
            user,
            supervisorUsername,
            supervisorPassword,
        });
        if (!supervisor) {
            logSecurityIncident({
                eventType: "web_session_transfer_denied",
                actorId: user.id,
                detail: {
                    username: user.username,
                    attemptedSupervisor: String(supervisorUsername || "").slice(0, 60) || null,
                    ip,
                },
            });
            const error = new Error("SUPERVISOR_AUTHORIZATION_REQUIRED");
            error.status = 403;
            error.publicMessage =
                "Se requiere autorización válida de un administrador o supervisor para trasladar la sesión activa.";
            throw error;
        }
        logSecurityIncident({
            eventType: "web_session_transferred",
            actorId: supervisor.id,
            detail: {
                targetUserId: user.id,
                targetUsername: user.username,
                authorizedBy: supervisor.username,
                revokedSessions: activeOthers.length,
                terminalId: terminal?.terminalId ?? null,
                ip,
            },
        });
        return {
            replacedCount: activeOthers.length,
            transferredBy: supervisor.username,
            mode: policy.single_web_session_mode,
        };
    }

    // Modo transición seguro: revoca atómicamente sesiones previas para conservar 1 sesión activa y registra auditoría.
    logSecurityIncident({
        eventType: "web_session_replaced",
        actorId: user.id,
        detail: {
            username: user.username,
            role: user.role,
            replacedSessions: activeOthers.length,
            terminalId: terminal?.terminalId ?? null,
            ip,
        },
    });
    return { replacedCount: activeOthers.length, mode: policy.single_web_session_mode };
};

export const revokeEmployeeSessionByPrefix = (sessionPrefix, actorId, reason = "Revocación administrativa") => {
    const prefix = String(sessionPrefix || "").trim().toLowerCase();
    if (!/^[a-f0-9]{12,64}$/.test(prefix)) {
        throw Object.assign(new Error("Identificador de sesión inválido"), { status: 400 });
    }
    const now = Date.now();
    const matches = db
        .prepare(
            `
            SELECT s.token_hash, s.user_id, u.username, u.role
            FROM web_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.revoked_at IS NULL
              AND s.expires_at > ?
              AND s.token_hash LIKE ?
            `,
        )
        .all(now, `${prefix}%`);
    if (matches.length !== 1) {
        throw Object.assign(new Error("Sesión activa no encontrada"), { status: 404 });
    }
    const target = matches[0];
    db.prepare("UPDATE web_sessions SET revoked_at = ? WHERE token_hash = ?").run(
        now,
        target.token_hash,
    );
    logSecurityIncident({
        eventType: "web_session_revoked_by_admin",
        actorId,
        detail: {
            targetUserId: target.user_id,
            targetUsername: target.username,
            targetRole: target.role,
            sessionId: target.token_hash.slice(0, 12),
            reason: String(reason || "").slice(0, 200),
        },
    });
    return {
        sessionId: target.token_hash.slice(0, 12),
        userId: target.user_id,
        username: target.username,
    };
};

/* =========================================================
   COORDINACIÓN CAJA / MÁQUINA Y DETECCIÓN RFID SIMULTÁNEA
========================================================= */

const activeClientOperations = new Map();
const recentRfidPresentations = new Map();

export const resetVolatileSecurityState = () => {
    activeClientOperations.clear();
    recentRfidPresentations.clear();
};

export const hasActiveCashierOperation = (clientId) => {
    const entry = activeClientOperations.get(Number(clientId));
    return Boolean(entry && entry.kind === "cashier");
};

export const acquireClientOperationLock = ({
    clientId,
    cardUid = null,
    source,
    machineId = null,
    kind = "machine",
}) => {
    const cid = Number(clientId);
    if (!Number.isSafeInteger(cid) || cid <= 0) {
        return () => {};
    }
    const existing = activeClientOperations.get(cid);
    const cardEnding = cardUid ? String(cardUid).trim().toUpperCase().slice(-4) : null;
    if (existing) {
        const isCashierBlockingMachine = existing.kind === "cashier" && kind === "machine";
        const code = isCashierBlockingMachine
            ? "CLIENT_CASHIER_OPERATION_IN_PROGRESS"
            : "RFID_SIMULTANEOUS_PRESENTATION";
        logSecurityIncident({
            eventType: isCashierBlockingMachine
                ? "cashier_machine_conflict"
                : "rfid_simultaneous_presentation",
            clientId: cid,
            machineId: machineId ?? existing.machineId ?? null,
            detail: {
                code,
                activeSource: existing.source,
                attemptedSource: source,
                activeKind: existing.kind,
                attemptedKind: kind,
                cardEnding,
            },
        });
        const error = new Error(code);
        error.status = 409;
        error.clientId = cid;
        error.cardEnding = cardEnding;
        throw error;
    }
    const token = {
        source,
        kind,
        machineId: machineId ?? null,
        cardEnding,
        startedAt: Date.now(),
    };
    activeClientOperations.set(cid, token);
    return () => {
        if (activeClientOperations.get(cid) === token) {
            activeClientOperations.delete(cid);
        }
    };
};

export const recordRfidPresentation = ({
    clientId,
    cardUid = null,
    source,
    machineId = null,
    readOnly = false,
}) => {
    const cid = Number(clientId);
    if (!Number.isSafeInteger(cid) || cid <= 0 || readOnly) {
        return { simultaneous: false };
    }
    const policy = getSecurityPolicy();
    const windowMs = Number(policy.simultaneous_rfid_window_ms) || 5000;
    const now = Date.now();
    const previous = recentRfidPresentations.get(cid);
    const cardEnding = cardUid ? String(cardUid).trim().toUpperCase().slice(-4) : null;

    if (
        previous &&
        previous.source !== source &&
        now - previous.timestamp <= windowMs
    ) {
        logSecurityIncident({
            eventType: "rfid_simultaneous_presentation",
            clientId: cid,
            machineId: machineId ?? previous.machineId ?? null,
            detail: {
                code: "RFID_SIMULTANEOUS_PRESENTATION",
                previousSource: previous.source,
                currentSource: source,
                deltaMs: now - previous.timestamp,
                windowMs,
                cardEnding,
            },
        });
        const error = new Error("RFID_SIMULTANEOUS_PRESENTATION");
        error.status = 409;
        error.clientId = cid;
        error.cardEnding = cardEnding;
        throw error;
    }
    recentRfidPresentations.set(cid, {
        source,
        machineId: machineId ?? null,
        timestamp: now,
    });
    return { simultaneous: false };
};

/* =========================================================
   RESUMEN PARA CENTRO DE SEGURIDAD
========================================================= */

export const getSecurityOverview = () => {
    const now = Date.now();
    const metaMap = readSessionMetaMap();
    const webSessions = db
        .prepare(
            `
            SELECT s.token_hash, s.user_id, s.created_at, s.last_seen_at, s.expires_at, s.idle_expires_at,
                   u.username, u.role, u.cashier_type
            FROM web_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.revoked_at IS NULL
              AND s.expires_at > ?
              AND s.idle_expires_at > ?
            ORDER BY s.last_seen_at DESC
            `,
        )
        .all(now, now)
        .map((row) => {
            const meta = metaMap[row.token_hash] || {};
            return {
                sessionId: row.token_hash.slice(0, 12),
                userId: row.user_id,
                username: row.username,
                role: row.role,
                cashierType: row.cashier_type ?? null,
                terminalId: meta.terminal_id ?? null,
                terminalLabel: meta.terminal_label ?? null,
                ip: meta.ip ?? null,
                createdAt: new Date(row.created_at).toISOString(),
                lastSeenAt: new Date(row.last_seen_at).toISOString(),
                expiresAt: new Date(row.expires_at).toISOString(),
                idleExpiresAt: new Date(row.idle_expires_at).toISOString(),
            };
        });

    const cashierSessions = db
        .prepare(
            `
            SELECT cs.id, cs.user_id, cs.opening_time, cs.created_date, cs.created_time,
                   u.username, u.role, u.cashier_type, bd.business_date
            FROM cashier_sessions cs
            JOIN users u ON u.id = cs.user_id
            LEFT JOIN business_days bd ON bd.id = cs.business_day_id
            WHERE cs.status = 'open'
            ORDER BY cs.id DESC
            `,
        )
        .all();

    const machineSessions = db
        .prepare(
            `
            SELECT ms.id, ms.machine_id, ms.client_id, ms.business_date, ms.started_date, ms.started_time,
                   ms.reconciliation_status, m.machine_code,
                   c.nombre, c.primer_apellido,
                   (SELECT COUNT(*) FROM financial_recoveries fr WHERE fr.session_id = ms.id AND fr.status <> 'completed') AS open_recoveries,
                   (SELECT COUNT(*) FROM gateway_commands gc WHERE gc.gateway_id = m.gateway_id AND gc.status IN ('pending', 'processing')) AS pending_commands
            FROM machine_sessions ms
            JOIN machines m ON m.id = ms.machine_id
            JOIN clients c ON c.id = ms.client_id
            WHERE ms.status = 'active'
            ORDER BY ms.id DESC
            `,
        )
        .all();

    const unresolvedRecoveries = db
        .prepare(
            `
            SELECT id, session_id, client_id, machine_id, status, last_error, created_at
            FROM financial_recoveries
            WHERE status <> 'completed'
            ORDER BY id DESC
            LIMIT 50
            `,
        )
        .all();

    const revokedCards = db
        .prepare(
            `
            SELECT cs.client_id, cs.status, cs.updated_at,
                   c.nombre, c.primer_apellido,
                   SUBSTR(COALESCE(c.card_uid, ''), -4) AS card_ending,
                   (SELECT json_extract(se.detail_json, '$.reason')
                    FROM security_events se
                    WHERE se.client_id = cs.client_id AND se.event_type = 'card_revoked'
                    ORDER BY se.id DESC LIMIT 1) AS revoked_reason
            FROM client_card_security cs
            JOIN clients c ON c.id = cs.client_id
            WHERE cs.status = 'revoked'
            ORDER BY cs.updated_at DESC
            LIMIT 100
            `,
        )
        .all();

    const incidents = db
        .prepare(
            `
            SELECT se.id, se.event_type, se.actor_id, se.client_id, se.machine_id, se.detail_json, se.created_at,
                   u.username AS actor_username,
                   m.machine_code
            FROM security_events se
            LEFT JOIN users u ON u.id = se.actor_id
            LEFT JOIN machines m ON m.id = se.machine_id
            ORDER BY se.id DESC
            LIMIT 100
            `,
        )
        .all()
        .map((row) => ({
            id: row.id,
            eventType: row.event_type,
            actorId: row.actor_id,
            actorUsername: row.actor_username ?? null,
            clientId: row.client_id,
            machineId: row.machine_id,
            machineCode: row.machine_code ?? null,
            detail: (() => {
                try {
                    return JSON.parse(row.detail_json);
                } catch {
                    return {};
                }
            })(),
            createdAt: row.created_at,
        }));

    return {
        policy: getSecurityPolicy(),
        auditRoles: AUDIT_ROLES,
        webSessions,
        cashierSessions,
        machineSessions,
        unresolvedRecoveries,
        terminals: listTerminals().map(({ token_hash, ...safe }) => safe),
        revokedCards,
        incidents,
    };
};
