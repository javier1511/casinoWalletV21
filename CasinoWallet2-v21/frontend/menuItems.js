import { attachRecoveryAlert } from "./RecoveryAlert.js";
import Menu from "./Menu.js";
import Auth from "./Auth.js";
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
        roles: ["admin", "moderator"],
        items: [
            {
                text: "Máquinas por zona",
                href: "./reporteZonas.html",
                roles: ["admin", "moderator"],
            },
            {
                text: "Clientes por máquina",
                href: "./reporteClienteMaquinas.html",
                roles: ["admin", "moderator"],
            },
            {
                text: "Estado de la sala",
                href: "./saludSala.html",
                roles: ["admin", "moderator"],
            },
        ],
    },
    {
        text: "Mi cuenta",
        href: "./cuenta.html",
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
        text: "Iniciar sesión",
        href: "./index.html",
    },
    {
        text: "Usuarios",
        roles: userCreationRoles,
        items: [
            {
                text: "Registro de usuarios",
                href: "./registroEmpleados.html",
                roles: userCreationRoles,
            },
        ],
    },
    {
        text: "Clientes",
        roles: ["admin", "user", "moderator"],
        items: [
            {
                text: "Registro de clientes",
                href: "./registro.html",
                roles: ["admin", "user"],
            },
            {
                text: "Estado y bloqueo de tarjetas",
                href: "./seguridadTarjetas.html",
                roles: ["admin", "user", "moderator"],
            },
            {
                text: "Buscar clientes",
                href: "./clients.html",
                roles: ["admin", "user"],
            },
            {
                text: "Reporte de clientes registrados",
                href: "./registeredClientsReport.html",
                roles: ["admin", "user"],
            },
        ],
    },
    {
        text: "Promociones",
        roles: ["admin", "user", "moderator"],
        items: [
            {
                text: "Crear promociones",
                href: "./createPromotion.html",
                roles: ["admin"],
            },
            {
                text: "Estado de activación automática",
                href: "./estadoPromociones.html",
                roles: ["admin", "user", "moderator"],
            },
            {
                text: "Historial de promociones por cliente",
                href: "./promotionHistoryClients.html",
                roles: ["admin", "user"],
            },
            {
                text: "Reporte de promociones activadas por fecha",
                href: "./promotionReportByDate.html",
                roles: ["admin"],
            },
            {
                text: "Historial de promociones creadas",
                href: "./createdPromotionsHistory.html",
                roles: ["admin"],
            },
        ],
    },
    {
        text: "CRM y segmentación",
        roles: ["admin"],
        items: [
            {
                text: "CRM",
                href: "./crm.html",
                roles: ["admin"],
            },
            {
                text: "Reglas de categorización",
                href: "./rules.html",
                roles: ["admin"],
            },
            {
                text: "Reporte de reglas creadas",
                href: "./createdRulesReport.html",
                roles: ["admin"],
            },
        ],
    },
    {
        text: "Caja",
        roles: ["admin", "user"],
        items: [
            {
                text: "Ventas",
                href: "./ventas.html",
                roles: ["admin", "user"],
            },
            {
                text: "Sesiones de cajeros",
                href: "./cashiersSessions.html",
                roles: ["admin", "user"],
            },
            {
                text: "Días operativos",
                href: "./dias.html",
                roles: ["admin", "user"],
            },
            {
                text: "Transacciones",
                href: "./transacciones.html",
                roles: ["admin", "user"],
            },
            {
                text: "Transacciones canceladas",
                href: "./transaccionesCanceladas.html",
                roles: ["admin", "user"],
            },
        ],
    },
    {
        text: "Sesiones de máquinas",
        roles: ["admin", "user", "moderator"],
        items: [
            {
                text: "Alertas y recuperación de fondos",
                href: "./operacionesSas.html",
                roles: ["admin", "moderator"],
            },
            {
                text: "Máquinas",
                href: "./machines.html",
                roles: ["admin", "user"],
            },
            {
                text: "Modificar máquina",
                href: "./modifyMachine.html",
                roles: ["admin", "user"],
            },
            {
                text: "Eventos SAS por máquina",
                href: "./sasEventsByMachineId.html",
                roles: ["admin", "user"],
            },
            {
                text: "Todas las sesiones",
                href: "./machineSessions.html",
                roles: ["admin", "user"],
            },
            {
                text: "Reporte diario por maquina",
                href: "./machinesDailyReportByDate.html",
                roles: ["admin", "user"],
            },
            {
                text: "Reporte mensual por maquina",
                href: "./machinesSessionsMonthlyReport.html",
                roles: ["admin", "user"],
            },
            {
                text: "Sesiones por máquina",
                href: "./machineSessionsByMachine.html",
                roles: ["admin", "user"],
            },
            {
                text: "Sesiones por cliente",
                href: "./machineSessionsByClient.html",
                roles: ["admin", "user"],
            },
            {
                text: "Buscar sesión por ID",
                href: "./machineSessionById.html",
                roles: ["admin", "user"],
            },
        ],
    },
    {
        text: "Reportes",
        roles: ["admin", "user", "moderator"],
        items: [
            {
                text: "Reporte de cajas",
                href: "./cashiersReport.html",
                roles: ["admin", "user"],
            },
            {
                text: "Incidencias y ajustes de sesiones",
                href: "./reporteIncidenciasSesiones.html",
                roles: ["admin", "moderator"],
            },
            {
                text: "Reporte diario",
                href: "./reporteDiario.html",
                roles: ["admin", "user"],
            },
            {
                text: "Reporte mensual",
                href: "./reporteMensual.html",
                roles: ["admin", "user"],
            },
            {
                text: "Ventas de clientes acumulado",
                href: "./clientsKpisByDateAndRfid.html",
                roles: ["admin", "user"],
            },
            {
                text: "Ventas de clientes diario",
                href: "./clientsKpisDaily.html",
                roles: ["admin", "user"],
            },
        ],
    },
    {
        text: "Gateways",
        roles: ["admin", "user"],
        items: [
            {
                text: "Gateways",
                href: "./gateways.html",
                roles: ["admin", "user"],
            },
            {
                text: "Historial de comandos",
                href: "./gatewaysCommandsHistory.html",
                roles: ["admin", "user"],
            },
            {
                text: "Historial de eventos",
                href: "./gatewaysEvents.html",
                roles: ["admin", "user"],
            },
            {
                text: "Eventos SAS",
                href: "./sasEvents.html",
                roles: ["admin"],
            },
        ],
    },
    {
        text: "/ En Desarrollo /",
        href: "./gateways.html",
        roles: ["admin", "user"],
    },
    {
        text: "Cerrar sesión",
        id: "logout",
        action: "logout",
        roles: ["admin", "user", "auditor", "superadmin"],
    },
];
const renderMenu = (container) => {
    const role = localStorage.getItem("role") ?? "";
    const filteredMenu = menuItems
        .filter((item) => {
            if (!item.roles) {
                return true;
            }
            return hasRole(role, item.roles);
        })
        .map((item) => {
            if (!item.items) {
                return item;
            }
            const filteredItems = item.items.filter((option) => {
                if (!option.roles) {
                    return true;
                }
                return hasRole(role, option.roles);
            });
            return {
                ...item,
                items: filteredItems,
            };
        });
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
