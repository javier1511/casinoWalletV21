import { loadSession } from "./ApiFetch.js";
import { canAccessPage, homeForRole } from "./RoleHome.js";
import { mountOperationReadiness } from "./OperationReadiness.js";
import {
    auditReportPages,
    canViewAuditReportPage,
    configureReportSource,
} from "./ReportSource.js";
let session;
// Webpack conserva este orden: se valida la cookie ANTES de ejecutar la página.
try {
    session = await loadSession();
} catch {
    location.replace("./index.html");
    throw new Error("SESSION_REQUIRED");
}
const { role } = session.user;
const permissions = Array.isArray(session.permissions) ? session.permissions : [];
const address = new URL(location.href);
const page = location.pathname.split("/").at(-1);
const auditRole = role === "auditor" || role === "superadmin";
const canViewReports = canViewAuditReportPage(role, page);

if (
    !canAccessPage(role, page, address.searchParams, permissions) ||
    (auditReportPages.has(page) && address.searchParams.get("base") === "B" && !canViewReports)
) {
    const destination = homeForRole(role, permissions);
    const targetPage = destination.replace(/^\.\//, "").split("?")[0];
    location.replace(targetPage === page ? "./cuenta.html" : destination);
    // Detiene la entrada de la página anterior durante el cambio de ubicación.
    await new Promise(() => {});
}
if (auditRole && address.searchParams.has("base")) {
    address.searchParams.delete("base");
    history.replaceState(history.state, "", address);
}
configureReportSource(role, address);
mountOperationReadiness(role, page);
let lastActivityCheck = Date.now();
const refreshOnActivity = () => {
    if (Date.now() - lastActivityCheck < 60000) {
        return;
    }
    lastActivityCheck = Date.now();
    loadSession().catch(() => {
        return location.replace("./index.html");
    });
};
for (const event of ["pointerdown", "keydown"]) {
    document.addEventListener(event, refreshOnActivity, {
        passive: true,
    });
}
