import db from "../database/db.js";
import { exportSaleReceiptPdf } from "../audit/auditExport.js";
import { visibleReceipt } from "../services/digitalReceipts.service.js";
import { Router } from "express";
const router = Router();
import {
    createSale,
    cancelSaleById,
    getSalesAuditByDate,
} from "../controllers/sales.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
router.use(verifyToken);
router.get("/requests/:key", (req, res) => {
    const row = db
        .prepare(
            `
        SELECT
            sale_id
        FROM
            sale_requests
        WHERE
            user_id = ?
            AND request_key = ?
        `,
        )
        .get(req.user.id, req.params.key);
    if (!row) {
        return res.status(404).json({
            ok: false,
            message: "Solicitud aún no registrada",
        });
    }
    res.json({
        ok: true,
        data: visibleReceipt(req.user, row.sale_id),
    });
});
router.get("/:id/receipt", (req, res) => {
    try {
        res.json({
            ok: true,
            data: visibleReceipt(req.user, req.params.id),
        });
    } catch (error) {
        res.status(404).json({
            ok: false,
            message: "Comprobante no disponible",
        });
    }
});
router.get("/:id/receipt/pdf", async (req, res, next) => {
    let receipt;
    try {
        receipt = visibleReceipt(req.user, req.params.id);
    } catch (error) {
        if (error.message === "RECEIPT_NOT_FOUND") {
            return res.status(404).json({ ok: false, message: "Comprobante no disponible" });
        }
        return next(error);
    }
    return sendSaleReceiptPdf(req, res, next, receipt);
});

export async function sendSaleReceiptPdf(req, res, next, receipt) {
    const filename = `comprobante-${receipt.saleId}.pdf`;
    res.type("application/pdf");
    if (req.query.inline === "1") {
        res.set("Content-Disposition", `inline; filename="${filename}"`);
    } else {
        res.attachment(filename);
    }
    res.set("Cache-Control", "private, no-store");
    try {
        await exportSaleReceiptPdf(receipt, res);
    } catch (error) {
        if (!res.headersSent) {
            res.removeHeader("Content-Type");
            res.removeHeader("Content-Disposition");
        }
        next(error);
    }
}
router.post("/", createSale);
router.post("/card-replacement", createSale);
router.get("/audit", getSalesAuditByDate);
router.put("/:id", cancelSaleById);
export default router;
