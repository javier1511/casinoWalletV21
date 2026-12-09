import { Router } from "express";
import { ROLES } from "../config/roles.js";
import { allowRoles, reauthenticate, verifyAccountToken } from "../security/sessionAuth.js";
import { exportSaleReceiptPdf } from "../audit/auditExport.js";
import {
    activateCommercialDepositPolicy,
    activateFiscalProfile,
    approveFiscalDeduction,
    archiveCommercialDepositPolicy,
    archiveFiscalProfile,
    closeCommercialDepositPolicyValidity,
    closeFiscalProfileValidity,
    createCommercialDepositPolicy,
    createFiscalDeduction,
    createFiscalProfile,
    createReferenceDraftProfile,
    deleteCommercialDepositPolicyDraft,
    deleteFiscalDeductionDraft,
    deleteFiscalProfileDraft,
    getActiveOperationalFiscalState,
    getCommercialDepositPolicyById,
    getFiscalCatalog,
    getFiscalProfileById,
    listCommercialDepositPolicies,
    listFiscalConfigurationAudit,
    listFiscalDeductions,
    listFiscalProfiles,
    revokeFiscalDeduction,
    simulateFiscalScenario,
    updateCommercialDepositPolicy,
    updateFiscalProfile,
    validateFiscalProfile,
} from "./fiscalConfig.service.js";
import { getFiscalReport } from "./fiscalReport.service.js";
import { getOperationReadiness } from "../services/operationReadiness.service.js";
import {
    createFiscalReportPdfBuffer,
    createFiscalReportWorkbookBuffer,
} from "./fiscalReportExport.service.js";

const router = Router();
const fiscalAdmin = [verifyAccountToken, allowRoles(ROLES.ADMIN, ROLES.SUPERADMIN)];
const fiscalReportReader = [verifyAccountToken, allowRoles(ROLES.ADMIN)];
const activeStateReader = [verifyAccountToken, allowRoles(ROLES.ADMIN, ROLES.SUPERADMIN, ROLES.USER, ROLES.MODERATOR)];

const handle = (fn, status = 200) => async (req, res, next) => {
    try {
        const data = await fn(req);
        return res.status(status).json({ ok: true, data });
    } catch (error) {
        return next(error);
    }
};

router.get("/catalog", ...fiscalAdmin, handle(() => getFiscalCatalog()));
router.get("/active", ...activeStateReader, handle((req) => getActiveOperationalFiscalState(req.query.businessDate || null)));
router.get("/operation-readiness", verifyAccountToken, handle(() => getOperationReadiness()));

// 1. Perfiles fiscales e impuestos/retenciones
router.get("/profiles", ...fiscalAdmin, handle(() => listFiscalProfiles()));
router.get("/profiles/:id", ...fiscalAdmin, handle((req) => getFiscalProfileById(req.params.id)));
router.post("/profiles", ...fiscalAdmin, handle((req) => createFiscalProfile(req.body ?? {}, req.user), 201));
router.post("/profiles/reference-draft", ...fiscalAdmin, handle((req) => createReferenceDraftProfile(req.user, req.body ?? {}), 201));
router.put("/profiles/:id", ...fiscalAdmin, handle((req) => updateFiscalProfile(req.params.id, req.body ?? {}, req.user)));
router.post("/profiles/:id/validate", ...fiscalAdmin, handle((req) => validateFiscalProfile(req.params.id, req.body ?? {}, req.user)));
router.post("/profiles/:id/activate", ...fiscalAdmin, reauthenticate, handle((req) => activateFiscalProfile(req.params.id, req.body ?? {}, req.user)));
router.post("/profiles/:id/close-validity", ...fiscalAdmin, reauthenticate, handle((req) => closeFiscalProfileValidity(req.params.id, req.body ?? {}, req.user)));
router.post("/profiles/:id/archive", ...fiscalAdmin, reauthenticate, handle((req) => archiveFiscalProfile(req.params.id, req.body ?? {}, req.user)));
router.delete("/profiles/:id", ...fiscalAdmin, handle((req) => deleteFiscalProfileDraft(req.params.id, req.body ?? {}, req.user)));

// 2. Política comercial de acreditación de recargas (independiente de impuestos)
router.get("/commercial-policies", ...fiscalAdmin, handle(() => listCommercialDepositPolicies()));
router.get("/commercial-policies/:id", ...fiscalAdmin, handle((req) => getCommercialDepositPolicyById(req.params.id)));
router.post("/commercial-policies", ...fiscalAdmin, handle((req) => createCommercialDepositPolicy(req.body ?? {}, req.user), 201));
router.put("/commercial-policies/:id", ...fiscalAdmin, handle((req) => updateCommercialDepositPolicy(req.params.id, req.body ?? {}, req.user)));
router.post("/commercial-policies/:id/activate", ...fiscalAdmin, reauthenticate, handle((req) => activateCommercialDepositPolicy(req.params.id, req.body ?? {}, req.user)));
router.post("/commercial-policies/:id/close-validity", ...fiscalAdmin, reauthenticate, handle((req) => closeCommercialDepositPolicyValidity(req.params.id, req.body ?? {}, req.user)));
router.post("/commercial-policies/:id/archive", ...fiscalAdmin, reauthenticate, handle((req) => archiveCommercialDepositPolicy(req.params.id, req.body ?? {}, req.user)));
router.delete("/commercial-policies/:id", ...fiscalAdmin, handle((req) => deleteCommercialDepositPolicyDraft(req.params.id, req.body ?? {}, req.user)));

// 3. Disminuciones fiscales documentadas y aprobadas
router.get("/deductions", ...fiscalAdmin, handle((req) => listFiscalDeductions(req.query)));
router.post("/deductions", ...fiscalAdmin, handle((req) => createFiscalDeduction(req.body ?? {}, req.user), 201));
router.post("/deductions/:id/approve", ...fiscalAdmin, reauthenticate, handle((req) => approveFiscalDeduction(req.params.id, req.body ?? {}, req.user)));
router.post("/deductions/:id/revoke", ...fiscalAdmin, reauthenticate, handle((req) => revokeFiscalDeduction(req.params.id, req.body ?? {}, req.user)));
router.delete("/deductions/:id", ...fiscalAdmin, handle((req) => deleteFiscalDeductionDraft(req.params.id, req.body ?? {}, req.user)));

// 4. Simulador fiscal y de acreditación comercial (100% sólo lectura, cero escrituras en A/B)
router.post("/simulate", ...fiscalAdmin, handle((req) => simulateFiscalScenario(req.body ?? {})));
router.post("/simulate/ticket-pdf", ...fiscalAdmin, async (req, res, next) => {
    try {
        const scenario = simulateFiscalScenario(req.body ?? {});
        const kind = req.body?.ticketKind || "deposit";
        let receipt;
        let filename;
        if (kind === "commercial_demo") {
            receipt = scenario.commercialDemo.receipt;
            filename = "simulacion-recarga-comercial.pdf";
        } else if (kind === "prize") {
            receipt = scenario.prize.receipt;
            filename = "simulacion-ticket-premio.pdf";
        } else {
            receipt = scenario.deposit.receipt;
            filename = "simulacion-ticket-deposito.pdf";
        }
        res.type("application/pdf");
        res.set("Cache-Control", "private, no-store");
        if (req.query.inline === "1") {
            res.set("Content-Disposition", `inline; filename="${filename}"`);
        } else {
            res.attachment(filename);
        }
        await exportSaleReceiptPdf(receipt, res);
    } catch (error) {
        if (!res.headersSent) {
            res.removeHeader("Content-Type");
            res.removeHeader("Content-Disposition");
        }
        next(error);
    }
});

// 5. Historial de configuraciones
router.get("/history", ...fiscalAdmin, handle((req) => listFiscalConfigurationAudit(req.query)));

// 6. Reporte fiscal desde Base A (administración; auditor/superadmin consultan Base B en /audit/production/fiscal/report)
export function fiscalReportHandler(req, res, next, _database, auditStatus) {
    try {
        const isAuditB = Boolean(auditStatus);
        const report = getFiscalReport(req.query, {
            source: isAuditB ? "B" : "A",
            auditMetadata: isAuditB
                ? {
                    generation: auditStatus.generation,
                    synchronizedAt: auditStatus.synchronizedAt,
                    publishedAt: auditStatus.publishedAt,
                }
                : null,
        });
        return res.json({ ok: true, data: report });
    } catch (error) {
        return next(error);
    }
}

export async function fiscalReportPdfHandler(req, res, next, _database, auditStatus) {
    try {
        const isAuditB = Boolean(auditStatus);
        const report = getFiscalReport(req.query, {
            source: isAuditB ? "B" : "A",
            auditMetadata: isAuditB
                ? {
                    generation: auditStatus.generation,
                    synchronizedAt: auditStatus.synchronizedAt,
                    publishedAt: auditStatus.publishedAt,
                }
                : null,
        });
        const buffer = await createFiscalReportPdfBuffer(report);
        const suffix = isAuditB ? "base-b" : "base-a";
        const filename = `reporte-fiscal-${suffix}-${report.period.startDate}-al-${report.period.endDate}.pdf`;
        res.type("application/pdf");
        res.set("Cache-Control", "private, no-store");
        if (req.query.inline === "1") {
            res.set("Content-Disposition", `inline; filename="${filename}"`);
        } else {
            res.attachment(filename);
        }
        return res.send(buffer);
    } catch (error) {
        return next(error);
    }
}

export async function fiscalReportXlsxHandler(req, res, next, _database, auditStatus) {
    try {
        const isAuditB = Boolean(auditStatus);
        const report = getFiscalReport(req.query, {
            source: isAuditB ? "B" : "A",
            auditMetadata: isAuditB
                ? {
                    generation: auditStatus.generation,
                    synchronizedAt: auditStatus.synchronizedAt,
                    publishedAt: auditStatus.publishedAt,
                }
                : null,
        });
        const buffer = await createFiscalReportWorkbookBuffer(report);
        const suffix = isAuditB ? "base-b" : "base-a";
        const filename = `reporte-fiscal-${suffix}-${report.period.startDate}-al-${report.period.endDate}.xlsx`;
        res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.set("Cache-Control", "private, no-store");
        res.attachment(filename);
        return res.send(Buffer.from(buffer));
    } catch (error) {
        return next(error);
    }
}

router.get("/report", ...fiscalReportReader, (req, res, next) => fiscalReportHandler(req, res, next));
router.get("/report/pdf", ...fiscalReportReader, (req, res, next) => fiscalReportPdfHandler(req, res, next));
router.get("/report/xlsx", ...fiscalReportReader, (req, res, next) => fiscalReportXlsxHandler(req, res, next));

router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error.status) || 500;
    if (status >= 500) console.error("[FISCAL]", error);
    return res.status(status).json({
        ok: false,
        ...(error.code ? { code: error.code } : {}),
        message: status >= 500 ? "No se pudo completar la operación de configuración fiscal." : error.message,
    });
});

export default router;
