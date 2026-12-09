import { attachRecoveryAlert } from "./RecoveryAlert.js";
import Menu from "./Menu.js";
import Auth from "./Auth.js";
import { hasPermission } from "./ApiFetch.js";
import { hasRole, userCreationRoles } from "./RoleHome.js";
import { auditReportPages, canViewAuditReportPage, usingAuditReportSource } from "./ReportSource.js";

const auditReportOptions = (role) => Array.from(auditReportPages)
    .filter(([page]) => canViewAuditReportPage(role, page))
    .map(([page, [text]]) => ({
        text,
        href: `./${page}`,
    }));

const menuItems = [
    {
        text: "Indicadores y sala",
        permissions: ["room_indicators"],
        items: [
            {
                text: "Máquinas por zona",
                href: "./reporteZonas.html",
                permissions: ["room_indicators"],
            },
            {
                text: "Clientes por máquina",
                href: "./reporteClienteMaquinas.html",
                permissions: ["room_indicators"],
            },
            {
                text: "Estado de la sala · Mapa 3D",
                href: "./saludSala.html",
                permissions: ["room_indicators"],
            },
        ],
    },
    {
        text: "Mi cuenta y contraseña",
        href: "./cuenta.html",
    },
    {
        text: "Configuraciones",
        roles: ["superadmin"],
        items: [
            {
                text: "Wagering de Balance",
                href: "./configuracionBalance.html",
            },
        ],
    },
    {
        text: "Auditoría",
        roles: ["superadmin"],
        items: [
            { text: "Tickets y reimpresión", href: "./auditoria.html?view=tickets" },
            { text: "Indicadores por cliente", href: "./auditoria.html?view=client" },
            { text: "Consolidado del periodo", href: "./auditoria.html?view=consolidated" },
            { text: "Reporte por fecha", href: "./auditoria.html?view=date" },
            { text: "Administración de ajustes", href: "./auditoria.html?view=adjustments" },
            { text: "Historial de ajustes y recuperación", href: "./auditoriaAdmin.html" },
        ],
    },
    {
        text: "Reportes de auditoría",
        roles: ["superadmin"],
        items: auditReportOptions("superadmin"),
    },
    {
        text: "Reportes",
        roles: ["auditor"],
        items: auditReportOptions("auditor"),
    },
    {
        text: "Usuarios",
        roles: userCreationRoles,
        items: [
            {
                text: "Administración de usuarios",
                href: "./usuarios.html",
                roles: userCreationRoles,
            },
            {
                text: "Permisos por rol",
                href: "./permisos.html",
                roles: userCreationRoles,
            },
            {
                text: "Registro de usuarios",
                href: "./registroEmpleados.html",
                roles: userCreationRoles,
            },
        ],
    },
    {
        text: "Seguridad",
        items: [
            {
                text: "Centro de Seguridad",
                href: "./seguridad.html?view=centro",
                roles: ["admin", "superadmin"],
            },
            {
                text: "Estado y bloqueo de tarjetas",
                href: "./seguridadTarjetas.html",
                permissions: ["cards_security"],
            },
        ],
    },
    {
        text: "Clientes",
        items: [
            {
                text: "Registro de clientes",
                href: "./registro.html",
                permissions: ["clients_manage"],
            },
            {
                text: "Buscar clientes",
                href: "./clients.html",
                permissions: ["clients_manage"],
            },
            {
                text: "Reporte de clientes registrados",
                href: "./registeredClientsReport.html",
                permissions: ["clients_manage"],
            },
        ],
    },
    {
        text: "Promociones",
        items: [
            {
                text: "Crear promociones",
                href: "./createPromotion.html",
                permissions: ["promotions_manage"],
            },
            {
                text: "Estado de activación automática",
                href: "./estadoPromociones.html",
                permissions: ["promotions_view", "promotions_manage"],
            },
            {
                text: "Historial de promociones por cliente",
                href: "./promotionHistoryClients.html",
                permissions: ["promotions_view", "promotions_manage"],
            },
            {
                text: "Reporte de promociones activadas por fecha",
                href: "./promotionReportByDate.html",
                permissions: ["promotions_view", "promotions_manage"],
            },
            {
                text: "Historial de promociones creadas",
                href: "./createdPromotionsHistory.html",
                permissions: ["promotions_view", "promotions_manage"],
            },
        ],
    },
    {
        text: "Campañas",
        href: "./campanas.html",
        permissions: ["marketing_campaigns"],
    },
    {
        text: "Marketing",
        href: "./marketing.html",
        permissions: ["marketing_campaigns"],
    },
    {
        text: "Programa de lealtad",
        items: [
            {
                text: "Equivalencias de puntos",
                href: "./configuracionPuntos.html",
                roles: ["admin"],
            },
            {
                text: "Puntos de clientes / asignación",
                href: "./lealtad.html?view=points",
                roles: ["superadmin"],
                permissions: ["loyalty_program"],
            },
            {
                text: "Catálogo de recompensas",
                href: "./lealtad.html?view=catalog",
                permissions: ["loyalty_program"],
            },
            {
                text: "Canjes y entregas",
                href: "./lealtad.html?view=redemptions",
                permissions: ["loyalty_program"],
            },
            {
                text: "Reporte de puntos",
                href: "./reportePuntos.html",
                permissions: ["loyalty_program"],
            },
        ],
    },
    {
        text: "CRM y segmentación",
        items: [
            {
                text: "CRM",
                href: "./crm.html",
                permissions: ["crm_rules"],
            },
            {
                text: "Segmentos guardados",
                href: "./segmentosCRM.html",
                permissions: ["crm_rules", "marketing_campaigns"],
            },
            {
                text: "Reglas automáticas",
                href: "./rules.html",
                permissions: ["crm_rules"],
            },
            {
                text: "Reporte de reglas creadas",
                href: "./createdRulesReport.html",
                permissions: ["crm_rules"],
            },
        ],
    },
    {
        text: "Caja",
        items: [
            {
                text: "Ventas",
                href: "./ventas.html",
                permissions: ["cashier_sales"],
            },
            {
                text: "Sesiones de cajeros",
                href: "./cashiersSessions.html",
                permissions: ["cashier_sessions"],
            },
            {
                text: "Días operativos",
                href: "./dias.html",
                permissions: ["cashier_days"],
            },
            {
                text: "Transacciones",
                href: "./transacciones.html",
                permissions: ["cashier_transactions"],
            },
            {
                text: "Transacciones canceladas",
                href: "./transaccionesCanceladas.html",
                permissions: ["cashier_transactions"],
            },
        ],
    },
    {
        text: "Sesiones de máquinas",
        items: [
            {
                text: "Alertas y recuperación de fondos",
                href: "./operacionesSas.html",
                permissions: ["sas_recovery"],
            },
            {
                text: "Máquinas",
                href: "./machines.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Modificar máquina",
                href: "./modifyMachine.html",
                permissions: ["machines_admin"],
            },
            {
                text: "Eventos SAS por máquina",
                href: "./sasEventsByMachineId.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Todas las sesiones",
                href: "./machineSessions.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Reporte diario por máquina",
                href: "./machinesDailyReportByDate.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Reporte mensual por máquina",
                href: "./machinesSessionsMonthlyReport.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Sesiones por máquina",
                href: "./machineSessionsByMachine.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Sesiones por cliente",
                href: "./machineSessionsByClient.html",
                permissions: ["machines_view", "machines_admin"],
            },
            {
                text: "Buscar sesión por ID",
                href: "./machineSessionById.html",
                permissions: ["machines_view", "machines_admin"],
            },
        ],
    },
    {
        text: "Reportes",
        items: [
            {
                text: "Reporte de cajas",
                href: "./cashiersReport.html",
                permissions: ["financial_reports"],
            },
            {
                text: "Incidencias y ajustes de sesiones",
                href: "./reporteIncidenciasSesiones.html",
                permissions: ["sas_recovery"],
            },
            {
                text: "Reporte diario",
                href: "./reporteDiario.html",
                permissions: ["financial_reports"],
            },
            {
                text: "Reporte mensual",
                href: "./reporteMensual.html",
                permissions: ["financial_reports"],
            },
            {
                text: "Reporte fiscal",
                href: "./reporteFiscal.html",
                roles: ["admin"],
            },
            {
                text: "Ventas de clientes acumulado",
                href: "./clientsKpisByDateAndRfid.html",
                permissions: ["financial_reports"],
            },
            {
                text: "Ventas de clientes diario",
                href: "./clientsKpisDaily.html",
                permissions: ["financial_reports"],
            },
        ],
    },
    {
        text: "Gateways",
        items: [
            {
                text: "Gateways",
                href: "./gateways.html",
                permissions: ["gateways_view", "gateways_admin"],
            },
            {
                text: "Historial de comandos",
                href: "./gatewaysCommandsHistory.html",
                permissions: ["gateways_view", "gateways_admin"],
            },
            {
                text: "Historial de eventos",
                href: "./gatewaysEvents.html",
                permissions: ["gateways_view", "gateways_admin"],
            },
            {
                text: "Eventos SAS",
                href: "./sasEvents.html",
                permissions: ["gateways_admin"],
            },
        ],
    },
    {
        text: "Cerrar sesión",
        id: "logout",
        action: "logout",
        roles: ["admin", "user", "moderator", "marketing", "systems", "auditor", "superadmin"],
    },
];

const isAllowedEntry = (entry, role) => {
    const hasRolesRule = Array.isArray(entry.roles);
    const hasPermRule = Array.isArray(entry.permissions);
    if (!hasRolesRule && !hasPermRule) {
        return true;
    }
    const roleMatch = hasRolesRule && hasRole(role, entry.roles);
    const permMatch = hasPermRule && hasPermission(...entry.permissions);
    return roleMatch || permMatch;
};

const renderMenu = (container) => {
    const role = localStorage.getItem("role") ?? "";
    const filteredMenu = menuItems
        .filter((item) => isAllowedEntry(item, role))
        .map((item) => {
            if (!item.items) {
                return item;
            }
            const filteredItems = item.items.filter((option) =>
                isAllowedEntry(option, role),
            );
            return {
                ...item,
                items: filteredItems,
            };
        })
        .filter((item) => !item.items || item.items.length > 0);
    const menu = new Menu(filteredMenu);
    menu.render(container);
    if (!usingAuditReportSource()) {
        attachRecoveryAlert(container, role);
    }
    const logoutButton = document.querySelector("#logout");
    if (logoutButton) {
        logoutButton.addEventListener("click", () => {
            const auth = new Auth();
            auth.logout();
        });
    }
};
export default renderMenu;
