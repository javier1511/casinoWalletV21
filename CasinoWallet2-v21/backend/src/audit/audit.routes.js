import { Router } from "express";
import {
    allowRoles,
    verifyAccountToken,
} from "../security/sessionAuth.js";
import { ROLES } from "../config/roles.js";
import {
    listAuditPermissions,
    setAuditPermission,
} from "./auditPermissions.repository.js";
import {
    applyAuditExclusion,
    applyAuditRecovery,
    getAuditExclusion,
    getAuditStatus,
    listAuditExclusionPreviewDetails,
    listAuditExclusions,
    listExcludedAuditRecords,
    previewAuditExclusion,
    previewAuditRecovery,
    searchAuditClients,
} from "./auditStore.service.js";
import { runAuditSync } from "./auditSyncRunner.js";
import {
    exportAuditArchive,
    exportAuditReport,
    exportAuditTickets,
    getAuditReport,
    getAuditTicket,
    listAuditFacts,
    listAuditTickets,
} from "./auditReports.service.js";

const router = Router();
const admin = Router();
const onlySuperadmin = allowRoles(ROLES.SUPERADMIN);

const readOrWrite = (operation) => {
    return async (req, res, next) => {
        try {
            const data = await operation(req);
            res.json({ ok: true, data });
        } catch (error) {
            next(error);
        }
    };
};

const recentAuthorization = (req, res, next) => {
    const authenticatedAt = req.browserSession?.reauthenticatedAt;
    if (!authenticatedAt || Date.now() - authenticatedAt >= 300000) {
        return res.status(403).json({
            ok: false,
            code: "REAUTH_REQUIRED",
            message: "Confirma tu contraseña para autorizar.",
        });
    }
    return next();
};

const formats = {
    pdf: "application/pdf",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const sendExport = (name, operation, { pdfOnly = false, canView = false } = {}) => {
    return async (req, res, next) => {
        const format = pdfOnly ? "pdf" : req.params.format;
        if (!Object.hasOwn(formats, format)) {
            return res.status(400).json({
                ok: false,
                message: "Selecciona PDF o Excel.",
            });
        }
        const filename = `${name}.${format}`;
        res.type(formats[format]);
        if (canView && req.query.inline === "1") {
            res.set("Content-Disposition", `inline; filename="${filename}"`);
        } else {
            res.attachment(filename);
        }
        try {
            await operation(req, format, res);
        } catch (error) {
            if (!res.headersSent) {
                res.removeHeader("Content-Type");
                res.removeHeader("Content-Disposition");
            }
            next(error);
        }
    };
};

router.use(verifyAccountToken, onlySuperadmin);
router.get("/status", readOrWrite(() => ({
    ...getAuditStatus(),
    canAdjust: true,
    canExclude: true,
})));

router.get("/clients", readOrWrite((req) => searchAuditClients(req.query)));
router.get("/tickets", readOrWrite((req) => listAuditTickets(req.query)));
router.get("/tickets/:ticketId", readOrWrite((req) => getAuditTicket(req.params.ticketId)));
router.get("/tickets/:ticketId/pdf", sendExport("comprobante-auditoria", (req, _format, res) =>
    exportAuditTickets({ ticketIds: [req.params.ticketId] }, res), { pdfOnly: true, canView: true }));
router.post("/tickets/pdf", sendExport("tickets-auditoria", (req, _format, res) =>
    exportAuditTickets(req.body ?? {}, res), { pdfOnly: true }));
router.get("/reports", readOrWrite((req) => getAuditReport(req.query)));
router.get("/reports/facts", readOrWrite((req) => listAuditFacts(req.query)));
router.get("/reports/export/:format", sendExport("reporte-auditoria", (req, format, res) =>
    exportAuditReport(req.query, format, res)));
router.post("/exclusions/preview", readOrWrite((req) => previewAuditExclusion(req.body ?? {})));
router.post("/exclusions/preview/details", readOrWrite((req) =>
    listAuditExclusionPreviewDetails(req.body ?? {})));
router.post("/exclusions", recentAuthorization, readOrWrite((req) =>
    applyAuditExclusion(req.body ?? {}, req.user)));

admin.post("/sync", recentAuthorization, readOrWrite((req) => runAuditSync(req.user)));
admin.get("/permissions", readOrWrite((req) => listAuditPermissions(req.query)));
admin.put("/permissions/:id", recentAuthorization, readOrWrite((req) =>
    setAuditPermission(req.params.id, req.body?.canExclude, req.user.id)));
admin.get("/exclusions", readOrWrite((req) => listAuditExclusions(req.query)));
admin.get("/exclusions/:lotId", readOrWrite((req) => getAuditExclusion(req.params.lotId, req.query)));
admin.post("/exclusions/:lotId/recovery/preview", readOrWrite((req) =>
    previewAuditRecovery(req.params.lotId, req.body ?? {})));
admin.post("/exclusions/:lotId/recovery", recentAuthorization, readOrWrite((req) =>
    applyAuditRecovery(req.params.lotId, req.body ?? {}, req.user)));
admin.get("/excluded", readOrWrite((req) => listExcludedAuditRecords(req.query)));
admin.get("/excluded/export/:format", sendExport("archivo-de-exclusiones", (req, format, res) =>
    exportAuditArchive(req.query, format, res, listExcludedAuditRecords)));
router.use("/admin", admin);

router.use((error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }
    const status = Number(error.status) || 500;
    if (status >= 500) {
        console.error("[AUDITORÍA]", error.message);
    }
    return res.status(status).json({
        ok: false,
        ...(error.code ? { code: error.code } : {}),
        message: status === 500 ? "No se pudo completar la operación de auditoría." : error.message,
    });
});

export default router;
