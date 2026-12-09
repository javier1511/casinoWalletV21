import {
    previewSessionResolution,
    approveSessionResolution,
    getSessionResolution,
    executeSessionResolution,
    releaseResolvedMachine,
    recoverRetainedCredit,
} from "./sessionResolution.service.js";
import {
    compensationReport,
    compensationReportCsv,
} from "./compensation-report.service.js";
import {
    resolutionOptions,
    proposeResolution,
    approveResolution,
} from "./resolution.service.js";
import {
    listExceptionalReviews,
    createExceptionalReview,
    acknowledgeExceptionalReview,
} from "./exceptional.service.js";
import { diagnoseSession } from "./diagnostics.service.js";
import { Router } from "express";
import {
    verifyToken,
    allowRoles,
    reauthenticate,
    limitRequests,
} from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import {
    listRecoveries,
    recoveryDetail,
    requestRecovery,
    executeRecovery,
    createBatch,
    batchDetail,
    executeBatch,
} from "./recovery.service.js";
const router = Router();
router.use(verifyToken, requirePermission("sas_recovery"));
const handler = (fn) => {
    return async (req, res) => {
        try {
            const data = await fn(req, res);
            if (!res.headersSent) {
                res.json({
                    ok: true,
                    data,
                });
            }
        } catch (error) {
            res.status(409).json({
                ok: false,
                code: error.message,
                message: error.message,
            });
        }
    };
};
router.get(
    "/alerts",
    handler(() => {
        const sessions = listRecoveries({});
        const rows = sessions.rows.filter((row) => {
            return (
                (row.status !== "completed" ||
                    row.operational_hold === "held") &&
                row.reasons.length > 0
            );
        });
        return {
            count: rows.length,
            truncated: sessions.truncated,
            sessions: rows.map((row) => {
                return {
                    sessionId: row.session_id,
                    machineId: row.machine_id,
                    diagnosis: row.diagnostic?.title || row.reasons.join(" · "),
                };
            }),
        };
    }),
);
router.get(
    "/sessions",
    handler((req) => {
        return listRecoveries(req.query);
    }),
);
router.get(
    "/sessions/:id",
    handler((req) => {
        return recoveryDetail(req.params.id);
    }),
);
router.get(
    "/sessions/:id/exceptional-reviews",
    handler((req) => {
        return listExceptionalReviews(req.params.id);
    }),
);
router.post(
    "/sessions/:id/exceptional-reviews",
    allowRoles("admin"),
    limitRequests("exceptionalReview", 8),
    reauthenticate,
    handler((req) => {
        return createExceptionalReview(req.params.id, req.user.id, req.body);
    }),
);
router.post(
    "/exceptional-reviews/:id/acknowledge",
    allowRoles("admin"),
    limitRequests("exceptionalReviewAck", 8),
    reauthenticate,
    handler((req) => {
        return acknowledgeExceptionalReview(
            req.params.id,
            req.user.id,
            req.body.notes,
        );
    }),
);
router.post(
    "/sessions/:id/diagnose",
    limitRequests("diagnoseSession", 400),
    handler((req) => {
        return diagnoseSession(req.params.id);
    }),
);
router.post(
    "/sessions/:id",
    limitRequests("requestRecovery", 30),
    reauthenticate,
    handler((req) => {
        return requestRecovery(req.params.id, req.user.id, req.body.reason);
    }),
);
// Consulta y contabiliza únicamente evidencia de cargas anteriores.
// No inicia el retiro SAS ni el cierre de la sesión.
router.post(
    "/jobs/:id/reconcile-loads",
    limitRequests("reconcileLoads", 15),
    reauthenticate,
    handler((req) => {
        return executeRecovery(req.params.id, {
            loadsOnly: true,
        });
    }),
);
router.post(
    "/jobs/:id/run",
    limitRequests("runRecovery", 15),
    reauthenticate,
    handler((req) => {
        return executeRecovery(req.params.id);
    }),
);
router.post(
    "/batches",
    limitRequests("createBatch", 5),
    reauthenticate,
    handler((req) => {
        return createBatch(req.body.sessionIds, req.user.id, req.body.reason);
    }),
);
router.get(
    "/batches/:id",
    handler((req) => {
        return batchDetail(req.params.id);
    }),
);
router.post(
    "/batches/:id/run",
    limitRequests("runBatch", 5),
    reauthenticate,
    handler(async (req, res) => {
        const batch = batchDetail(req.params.id);
        // La respuesta no permanece abierta durante cientos de retiros. Los estados
        // se guardan en SQLite; una caída se retoma con el mismo ID de lote.
        res.status(202).json({
            ok: true,
            data: batch,
            message: "Lote iniciado; consulta su progreso",
        });
        try {
            await executeBatch(batch.id);
        } catch (error) {
            console.error("[RECOVERY BATCH]", batch.id, error.message);
        }
    }),
);
router.get(
    "/compensations",
    allowRoles("admin"),
    handler((req) => {
        return compensationReport(req.query);
    }),
);
router.get("/compensations.csv", allowRoles("admin"), (req, res) => {
    try {
        const content = compensationReportCsv(req.query);
        res.set("Content-Type", "text/csv; charset=utf-8");
        res.set(
            "Content-Disposition",
            'attachment; filename="reporte-compensaciones-sas.csv"',
        );
        res.set("Cache-Control", "no-store");
        res.send(content);
    } catch (error) {
        res.status(400).json({
            ok: false,
            code: error.message,
            message: error.message,
        });
    }
});
router.get(
    "/sessions/:id/resolution-options",
    allowRoles("admin"),
    handler((req) => {
        return resolutionOptions(req.params.id);
    }),
);
router.post(
    "/sessions/:id/resolutions",
    allowRoles("admin"),
    limitRequests("proposeResolution", 10),
    reauthenticate,
    handler((req) => {
        return proposeResolution(req.params.id, req.user.id, req.body);
    }),
);
router.post(
    "/resolutions/:id/approve",
    allowRoles("admin"),
    limitRequests("approveResolution", 10),
    reauthenticate,
    handler((req) => {
        return approveResolution(req.params.id, req.user.id, req.body);
    }),
);
router.get(
    "/sessions/:id/settlement",
    allowRoles("admin"),
    handler((req) => {
        return getSessionResolution(req.params.id);
    }),
);
router.post(
    "/sessions/:id/settlement-preview",
    allowRoles("admin"),
    limitRequests("settlementPreview", 20),
    handler((req) => {
        return previewSessionResolution(req.params.id, req.user.id, req.body);
    }),
);
router.post(
    "/settlements/:id/approve",
    allowRoles("admin"),
    limitRequests("settlementApprove", 10),
    reauthenticate,
    handler((req) => {
        return approveSessionResolution(req.params.id, req.user.id, req.body);
    }),
);
router.post(
    "/settlements/:id/resume",
    allowRoles("admin"),
    limitRequests("settlementResume", 10),
    reauthenticate,
    handler((req) => {
        return executeSessionResolution(req.params.id, req.user.id);
    }),
);
router.post(
    "/settlements/:id/release",
    allowRoles("admin"),
    limitRequests("settlementRelease", 10),
    reauthenticate,
    handler((req) => {
        return releaseResolvedMachine(req.params.id, req.user.id);
    }),
);
router.post(
    "/settlements/:id/collect-residual",
    allowRoles("admin"),
    limitRequests("settlementResidual", 10),
    reauthenticate,
    handler((req) => {
        return recoverRetainedCredit(req.params.id, req.user.id);
    }),
);
export default router;
