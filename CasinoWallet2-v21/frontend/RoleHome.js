import { canViewAuditReportPage } from "./ReportSource.js";

export const userCreationRoles = ["admin"];

export const PAGE_PERMISSIONS = Object.freeze({
    "cashiersSessions.html": ["cashier_sessions"],
    "ventas.html": ["cashier_sales"],
    "dias.html": ["cashier_days"],
    "transacciones.html": ["cashier_transactions"],
    "transaccionesCanceladas.html": ["cashier_transactions"],
    "registro.html": ["clients_manage"],
    "clients.html": ["clients_manage"],
    "registeredClientsReport.html": ["clients_manage"],
    "seguridadTarjetas.html": ["cards_security"],
    "reporteZonas.html": ["room_indicators"],
    "reporteClienteMaquinas.html": ["room_indicators"],
    "saludSala.html": ["room_indicators"],
    "operacionesSas.html": ["sas_recovery"],
    "reporteIncidenciasSesiones.html": ["sas_recovery"],
    "machines.html": ["machines_view", "machines_admin"],
    "sasEventsByMachineId.html": ["machines_view", "machines_admin"],
    "machineSessions.html": ["machines_view", "machines_admin", "sas_recovery"],
    "machinesDailyReportByDate.html": ["machines_view", "machines_admin"],
    "machinesSessionsMonthlyReport.html": ["machines_view", "machines_admin"],
    "machineSessionsByMachine.html": ["machines_view", "machines_admin"],
    "machineSessionsByClient.html": ["machines_view", "machines_admin"],
    "machineSessionById.html": ["machines_view", "machines_admin", "sas_recovery"],
    "modifyMachine.html": ["machines_admin"],
    "gateways.html": ["gateways_view", "gateways_admin"],
    "gatewaysCommandsHistory.html": ["gateways_view", "gateways_admin"],
    "gatewaysEvents.html": ["gateways_view", "gateways_admin"],
    "sasEvents.html": ["gateways_admin"],
    "estadoPromociones.html": ["promotions_view", "promotions_manage"],
    "promotionHistoryClients.html": ["promotions_view", "promotions_manage"],
    "promotionReportByDate.html": ["promotions_view", "promotions_manage"],
    "createdPromotionsHistory.html": ["promotions_view", "promotions_manage"],
    "createPromotion.html": ["promotions_manage"],
    "campanas.html": ["marketing_campaigns"],
    "marketing.html": ["marketing_campaigns"],
    "lealtad.html": ["loyalty_program"],
    "reportePuntos.html": ["loyalty_program"],
    "crm.html": ["crm_rules"],
    "segmentosCRM.html": ["crm_rules", "marketing_campaigns"],
    "rules.html": ["crm_rules"],
    "createdRulesReport.html": ["crm_rules"],
    "cashiersReport.html": ["financial_reports"],
    "reporteDiario.html": ["financial_reports"],
    "reporteMensual.html": ["financial_reports"],
    "clientsKpisByDateAndRfid.html": ["financial_reports"],
    "clientsKpisDaily.html": ["financial_reports"],
});

const ADMIN_ONLY_PAGES = new Set([
    "usuarios.html",
    "registroEmpleados.html",
    "permisos.html",
    "configuracionPuntos.html",
    "reporteCompensacionesSas.html",
]);

const SUPERADMIN_ONLY_PAGES = new Set([
    "auditoria.html",
    "auditoriaAdmin.html",
    "configuracionBalance.html",
    "comprobantes.html",
]);

const ROLE_PREFERRED_HOME = new Map([
    ["admin", "./cashiersSessions.html"],
    ["auditor", "./reporteDiario.html"],
    ["superadmin", "./auditoriaAdmin.html"],
    ["user", "./cashiersSessions.html"],
    ["moderator", "./saludSala.html"],
    ["marketing", "./campanas.html"],
    ["systems", "./gateways.html"],
]);

const PERMISSION_FALLBACK_HOME = [
    ["cashier_sessions", "./cashiersSessions.html"],
    ["cashier_sales", "./ventas.html"],
    ["room_indicators", "./saludSala.html"],
    ["sas_recovery", "./operacionesSas.html"],
    ["marketing_campaigns", "./campanas.html"],
    ["gateways_view", "./gateways.html"],
    ["gateways_admin", "./gateways.html"],
    ["machines_view", "./machines.html"],
    ["machines_admin", "./modifyMachine.html"],
    ["cards_security", "./seguridadTarjetas.html"],
    ["clients_manage", "./clients.html"],
    ["loyalty_program", "./lealtad.html?view=points"],
    ["crm_rules", "./crm.html"],
    ["promotions_view", "./estadoPromociones.html"],
    ["promotions_manage", "./createPromotion.html"],
    ["financial_reports", "./reporteDiario.html"],
    ["cashier_days", "./dias.html"],
    ["cashier_transactions", "./transacciones.html"],
];

export const hasRole = (role, allowed) => allowed.includes(role);

export function canAccessPage(role, page, searchParams = new URLSearchParams(), permissions = null) {
    if (!role || !page) return false;
    if (page === "cuenta.html" || page === "index.html") return true;

    const isAuditRole = role === "auditor" || role === "superadmin";
    const isPointAssignmentPage =
        page === "lealtad.html" && (searchParams.get("view") || "points") === "points";

    if (SUPERADMIN_ONLY_PAGES.has(page)) {
        return role === "superadmin";
    }
    if (page === "seguridad.html") {
        return role === "admin" || role === "superadmin";
    }
    if (page === "reporteFiscal.html") {
        return ["admin", "superadmin", "auditor"].includes(role);
    }
    if (ADMIN_ONLY_PAGES.has(page)) {
        return role === "admin";
    }

    if (isAuditRole) {
        if (canViewAuditReportPage(role, page)) return true;
        if (role === "superadmin" && isPointAssignmentPage) return true;
        return false;
    }

    if (role === "admin") {
        return true;
    }

    const required = PAGE_PERMISSIONS[page];
    if (!required) {
        return false;
    }
    if (!Array.isArray(permissions)) {
        return false;
    }
    return required.some((key) => permissions.includes(key));
}

export const homeForRole = (role, permissions = null) => {
    if (role === "auditor") return "./reporteDiario.html";
    if (role === "superadmin") return "./auditoriaAdmin.html";
    if (role === "admin") return "./cashiersSessions.html";

    const preferred = ROLE_PREFERRED_HOME.get(role);
    if (Array.isArray(permissions)) {
        if (preferred) {
            const page = preferred.replace(/^\.\//, "").split("?")[0];
            if (canAccessPage(role, page, new URLSearchParams(), permissions)) {
                return preferred;
            }
        }
        for (const [key, href] of PERMISSION_FALLBACK_HOME) {
            if (permissions.includes(key)) {
                return href;
            }
        }
        return "./cuenta.html";
    }

    return preferred ?? "./cuenta.html";
};
