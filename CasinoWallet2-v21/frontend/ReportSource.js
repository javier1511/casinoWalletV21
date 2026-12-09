import { API_URL } from "./config.js";

export const auditReportPages = new Map([
    ["reportePuntos.html", ["Reporte de puntos y canjes", "/loyalty/reports"]],
    ["cashiersReport.html", ["Reporte de cajas", "/cashier/reportByDate", "/analytics/incidents"]],
    ["reporteDiario.html", ["Reporte diario", "/dailyReport", "/dailyReport/pdf", "/analytics/incidents"]],
    ["reporteMensual.html", ["Reporte mensual", "/reporteMensual"]],
    ["clientsKpisByDateAndRfid.html", ["Ventas de clientes acumuladas", "/kpis"]],
    ["clientsKpisDaily.html", ["Ventas de clientes diarias", "/kpis/daily"]],
    ["machinesDailyReportByDate.html", ["Reporte diario por máquina", "/machine-sessions/dailyReport", "/analytics/incidents"]],
    ["machinesSessionsMonthlyReport.html", ["Reporte mensual por máquina", "/machine-sessions/monthlyReport"]],
    ["registeredClientsReport.html", ["Reporte de clientes registrados", "/analytics/registrations"]],
    ["reporteZonas.html", ["Máquinas por zona", "/analytics/zones"]],
    ["reporteClienteMaquinas.html", ["Clientes por máquina", "/analytics/client-machines"]],
    ["saludSala.html", ["Estado de la sala · Mapa 3D de riesgos", "/analytics/health", "/analytics/room-alerts"]],
    ["machineSessions.html", ["Todas las sesiones", "/analytics/sessions"]],
    ["machineSessionsByClient.html", ["Sesiones por cliente", "/analytics/sessions"]],
    ["machineSessionsByMachine.html", ["Sesiones por máquina", "/analytics/sessions"]],
    ["reporteIncidenciasSesiones.html", ["Incidencias y ajustes de sesiones", "/analytics/incidents"]],
    ["promotionReportByDate.html", ["Reporte de promociones activadas por fecha", "/promotions/clients/reportByDate"]],
    ["createdPromotionsHistory.html", ["Historial de promociones creadas", "/promotions/allPromotions"]],
    [
        "createdRulesReport.html",
        [
            "Reporte de reglas creadas",
            "/rules/created-report",
            "/rules/catalog",
            /^\/rules\/created-report\/[1-9]\d*(?:\/executions)?$/,
        ],
    ],
    ["transacciones.html", ["Transacciones", "/transacciones"]],
    ["transaccionesCanceladas.html", ["Transacciones canceladas", "/sales/audit"]],
    ["reporteFiscal.html", ["Reporte fiscal", "/fiscal/report", "/fiscal/report/pdf", "/fiscal/report/xlsx"]],
    [
        "comprobantes.html",
        ["Comprobantes digitales", "/sales/receipts", /^\/sales\/[1-9]\d*\/receipt(?:\/pdf)?$/],
    ],
]);

let auditReport = null;
const auditApiPrefix = `${API_URL}/audit/production`;

export function canViewAuditReportPage(role, page) {
    return auditReportPages.has(page) && (
        role === "superadmin" || (role === "auditor" && page !== "comprobantes.html")
    );
}

export function configureReportSource(role, address) {
    const url = new URL(address);
    const page = url.pathname.split("/").at(-1);
    auditReport = canViewAuditReportPage(role, page) ? auditReportPages.get(page) : null;
}

export function usingAuditReportSource() {
    return auditReport !== null;
}

export function reportRequestUrl(target, method) {
    if (!auditReport) {
        return target;
    }
    if (target.pathname === `${API_URL}/auth/signout` && method === "POST") {
        return target;
    }
    const suffix = target.pathname.slice(API_URL.length);
    if (
        ["GET", "HEAD"].includes(method) &&
        target.pathname.startsWith(`${API_URL}/`) &&
        auditReport.slice(1).some((route) => {
            return typeof route === "string" ? route === suffix : route.test(suffix);
        })
    ) {
        const report = new URL(target);
        report.pathname = auditApiPrefix + suffix;
        return report;
    }
    throw new Error("Consulta no disponible para este reporte.");
}

