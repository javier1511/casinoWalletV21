import { incidentsReport } from "../recovery/incidents-report.service.js";
import { promotionActivationReport } from "../promotions/promotionAutomation.service.js";
import { Router } from "express";
import { verifyToken, allowRoles } from "../security/sessionAuth.js";
import { positiveId } from "./filters.js";
import {
    sessionList,
    sessionDossier,
    sessionTimeline,
} from "./sessions.service.js";
import {
    registrationReport,
    zoneReport,
    clientMachineReport,
    roomHealth,
} from "./reports.service.js";
const router = Router();
router.use(verifyToken, allowRoles("admin", "moderator", "user"));
function read(handler) {
    return (req, res) => {
        try {
            res.set("Cache-Control", "no-store");
            res.json({
                ok: true,
                data: handler(req),
            });
        } catch (error) {
            console.error("[OPERATIONS READ]", error.message);
            res.status(error.status || 500).json({
                ok: false,
                message: error.status
                    ? error.message
                    : "No se pudo consultar el reporte. No se modificaron saldos.",
            });
        }
    };
}
export const analyticsReportHandlers = {
    sessions: read((req) => sessionList(req.query)),
    registrations: read((req) => registrationReport(req.query)),
    zones: read((req) => zoneReport(req.query)),
    "client-machines": read((req) => clientMachineReport(req.query)),
    health: read(roomHealth),
    incidents: read((req) => incidentsReport(req.query)),
};

router.get("/sessions", analyticsReportHandlers.sessions);
router.get(
    "/sessions/:id",
    read((req) => {
        return sessionDossier(positiveId(req.params.id));
    }),
);
router.get(
    "/sessions/:id/timeline",
    read((req) => {
        return sessionTimeline(positiveId(req.params.id), req.query);
    }),
);
router.get("/registrations", analyticsReportHandlers.registrations);
router.get(
    "/zones",
    allowRoles("admin", "moderator"),
    analyticsReportHandlers.zones,
);
router.get(
    "/client-machines",
    allowRoles("admin", "moderator"),
    analyticsReportHandlers["client-machines"],
);
router.get("/health", allowRoles("admin", "moderator"), analyticsReportHandlers.health);
router.get(
    "/promotions",
    read((req) => {
        return promotionActivationReport(
            req.query.clientId ? positiveId(req.query.clientId) : null,
        );
    }),
);
router.get(
    "/incidents",
    allowRoles("admin", "moderator"),
    analyticsReportHandlers.incidents,
);
export default router;
