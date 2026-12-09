import { Router } from "express";
import { ROLES } from "../config/roles.js";
import { allowRoles, reauthenticate, verifyAccountToken } from "../security/sessionAuth.js";
import { exportSaleReceiptPdf } from "../audit/auditExport.js";
import {
    activateReceiptTemplate,
    archiveReceiptTemplate,
    createReceiptTemplate,
    deleteReceiptTemplateDraft,
    getReceiptTemplate,
    listReceiptTemplateHistory,
    listReceiptTemplates,
    previewReceiptTemplate,
    updateReceiptTemplate,
} from "./receiptTemplates.service.js";

const router = Router();
router.use(verifyAccountToken, allowRoles(ROLES.ADMIN, ROLES.SUPERADMIN));

const handle = (fn, status = 200) => (req, res, next) => {
    try {
        res.status(status).json({ ok: true, data: fn(req) });
    } catch (error) {
        next(error);
    }
};

router.get("/", handle(() => listReceiptTemplates()));
router.get("/history", handle((req) => listReceiptTemplateHistory(req.query)));
router.get("/:id", handle((req) => getReceiptTemplate(req.params.id)));
router.post("/", handle((req) => createReceiptTemplate(req.body, req.user), 201));
router.put("/:id", handle((req) => updateReceiptTemplate(req.params.id, req.body, req.user)));
router.post("/:id/activate", reauthenticate, handle((req) => activateReceiptTemplate(req.params.id, req.body, req.user)));
router.post("/:id/archive", reauthenticate, handle((req) => archiveReceiptTemplate(req.params.id, req.body, req.user)));
router.delete("/:id", handle((req) => deleteReceiptTemplateDraft(req.params.id, req.body, req.user)));

router.post("/preview", handle((req) => previewReceiptTemplate(req.body)));
router.post("/preview/pdf", async (req, res, next) => {
    try {
        const { receipt, target, kind } = previewReceiptTemplate(req.body);
        res.type("application/pdf");
        res.set("Cache-Control", "private, no-store");
        res.attachment(`simulacion-plantilla-${target}-${kind}.pdf`);
        await exportSaleReceiptPdf(receipt, res);
    } catch (error) {
        if (!res.headersSent) {
            res.removeHeader("Content-Type");
            res.removeHeader("Content-Disposition");
        }
        next(error);
    }
});

router.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
    if (status >= 500) console.error("[RECEIPT_TEMPLATES]", error);
    return res.status(status).json({
        ok: false,
        ...(error.code && status < 500 ? { code: error.code } : {}),
        message: status >= 500 ? "No se pudo completar la configuración de ticket." : error.message,
    });
});

export default router;
