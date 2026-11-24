export const ROLES = {
    ADMIN: "admin",
    USER: "user",
    MODERATOR: "moderator",
    MARKETING: "marketing",
    SYSTEMS: "systems",
    AUDITOR: "auditor",
    SUPERADMIN: "superadmin",
};
export const ALL_ROLES = Object.values(ROLES);
export const AUDIT_ROLES = [ROLES.AUDITOR, ROLES.SUPERADMIN];

export const hasRole = (role, allowed) => allowed.includes(role);
