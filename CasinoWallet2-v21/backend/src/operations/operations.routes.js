import { incidentsReport } from "../recovery/incidents-report.service.js";
import { promotionActivationReport } from "../promotions/promotionAutomation.service.js";
import { Router } from "express";
import { verifyToken } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { positiveId } from "./filters.js";
import { roomAlertsReport, attendRoomAlert } from "./roomAlerts.service.js";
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
router.use(verifyToken);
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
    "room-alerts": read((req) => roomAlertsReport(req.query)),
    incidents: read((req) => incidentsReport(req.query)),
};

router.get("/sessions", requirePermission("machines_view", "sas_recovery"), analyticsReportHandlers.sessions);
router.get(
    "/sessions/:id",
    requirePermission("machines_view", "sas_recovery"),
    read((req) => {
        return sessionDossier(positiveId(req.params.id));
    }),
);
router.get(
    "/sessions/:id/timeline",
    requirePermission("machines_view", "sas_recovery"),
    read((req) => {
        return sessionTimeline(positiveId(req.params.id), req.query);
    }),
);
router.get("/registrations", requirePermission("clients_manage"), analyticsReportHandlers.registrations);
router.get(
    "/zones",
    requirePermission("room_indicators"),
    analyticsReportHandlers.zones,
);
router.get(
    "/client-machines",
    requirePermission("room_indicators"),
    analyticsReportHandlers["client-machines"],
);
router.get("/health", requirePermission("room_indicators"), analyticsReportHandlers.health);
router.get("/room-alerts", requirePermission("room_indicators"), analyticsReportHandlers["room-alerts"]);
router.post("/room-alerts/:id/attend", requirePermission("room_indicators"), (req, res) => {
    try {
        res.set("Cache-Control", "no-store");
        res.json({ ok: true, data: attendRoomAlert(req.params.id, req.body?.note, req.user.id) });
    } catch (error) {
        console.error("[ROOM ALERT ATTEND]", error.message);
        res.status(error.status || 500).json({ ok: false,
            message: error.status ? error.message : "No se pudo registrar la atención de la alerta." });
    }
});
router.get(
    "/promotions",
    requirePermission("promotions_view", "promotions_manage"),
    read((req) => {
        return promotionActivationReport(
            req.query.clientId ? positiveId(req.query.clientId) : null,
        );
    }),
);
router.get(
    "/incidents",
    requirePermission("sas_recovery", "financial_reports"),
    analyticsReportHandlers.incidents,
);
export default router;
