const roleHomes = new Map([
    ["auditor", "./reporteDiario.html"],
    ["superadmin", "./auditoriaAdmin.html"],
]);

export const userCreationRoles = ["admin"];

export const homeForRole = (role) => {
    return roleHomes.get(role) ?? "./cashiersSessions.html";
};

export const hasRole = (role, allowed) => allowed.includes(role);
