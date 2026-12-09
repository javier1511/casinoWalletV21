import db from "../database/db.js";

const USER_ACCOUNT_STATUS_KEY = "user_account_status_v1";

export const getDisabledUsersMap = () => {
    const row = db
        .prepare("SELECT value FROM security_metadata WHERE key = ?")
        .get(USER_ACCOUNT_STATUS_KEY);
    if (!row?.value) {
        return {};
    }
    try {
        const parsed = JSON.parse(row.value);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed
            : {};
    } catch {
        return {};
    }
};

export const isUserDisabled = (userId) => {
    const key = String(Number(userId));
    if (!/^\d+$/.test(key)) {
        return false;
    }
    const map = getDisabledUsersMap();
    return Boolean(map[key] && map[key].active === false);
};

export const getUserAccountStatus = (userId) => {
    const key = String(Number(userId));
    const map = getDisabledUsersMap();
    const record = map[key];
    if (record && record.active === false) {
        return {
            active: false,
            disabled_at: record.disabledAt ?? null,
            disabled_by: record.disabledBy ?? null,
            disabled_reason: record.reason ?? null,
        };
    }
    return {
        active: true,
        disabled_at: null,
        disabled_by: null,
        disabled_reason: null,
    };
};

export const saveUserAccountStatus = (userId, active, { actorId = null, reason = null } = {}) => {
    const key = String(Number(userId));
    const map = { ...getDisabledUsersMap() };
    if (active) {
        delete map[key];
    } else {
        map[key] = {
            active: false,
            disabledAt: new Date().toISOString(),
            disabledBy: actorId ?? null,
            reason: reason ? String(reason).trim().slice(0, 200) : null,
        };
    }
    db.prepare(
        `
        INSERT INTO security_metadata (key, value)
        VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value
        `,
    ).run(USER_ACCOUNT_STATUS_KEY, JSON.stringify(map));
    return getUserAccountStatus(userId);
};
