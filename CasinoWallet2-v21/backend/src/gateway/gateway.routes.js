import { getPlayerDisplay } from "./playerDisplay.controller.js";
import { receiveMeterFrames } from "./meterFrames.controller.js";
import { acceptDispatchReport } from "../recovery/dispatch.service.js";
import { verifyGateway } from "../security/gatewayAuth.js";
import { Router } from "express";
import { verifyToken, allowRoles } from "../middlewares/auth.middleware.js";
import { ROLES } from "../config/roles.js";
import {
    pingGatewayServer,
    registerGateway,
    getGateways,
    getGatewayById,
    updateGateway,
    saveGatewayMachineConfiguration,
    updateGatewayAuthorization,
    updateGatewayMachineStatus,
    getGatewayEvents,
    heartbeatGateway,
} from "./gateway.controller.js";
import {
    createSasEvent,
    getGatewaySasEvents,
    getAllSasEvents,
} from "./sasEvents.controller.js";
import gatewayCommandsController from "./gatewayCommands.controller.js";
import { createCredentials, receiveDiagnostic, requestDiagnostic, prepareTransfer } from "./gatewayProvisioning.controller.js";
const router = Router();

/* =========================================================
   RASPBERRY
========================================================= */

router.get("/ping", pingGatewayServer);
router.get("/player-display", verifyGateway, getPlayerDisplay);
router.post("/register", verifyGateway, registerGateway);
router.post("/heartbeat", verifyGateway, heartbeatGateway);
router.post("/provisioning/status", verifyGateway, receiveDiagnostic);

/* =========================================================
   RASPBERRY - COMMANDS
========================================================= */

router.get(
    "/:gatewayId/commands/pending",
    verifyGateway,
    gatewayCommandsController.getPendingCommands,
);
router.post(
    "/commands/:commandId/processing",
    verifyGateway,
    gatewayCommandsController.markCommandAsProcessing,
);
router.post(
    "/commands/:commandId/completed",
    verifyGateway,
    gatewayCommandsController.completeCommand,
);
router.post(
    "/commands/:commandId/failed",
    verifyGateway,
    gatewayCommandsController.failCommand,
);
router.post(
    "/commands/:commandId/dispatch-report",
    verifyGateway,
    (req, res) => {
        try {
            return res.json({
                ok: true,
                data: acceptDispatchReport(
                    Number(req.params.commandId),
                    req.gateway.id,
                    req.body.receipt,
                ),
            });
        } catch (error) {
            return res.status(409).json({
                ok: false,
                code: error.message,
                message: error.message,
            });
        }
    },
);

/* =========================================================
   RASPBERRY - SAS EVENTS
========================================================= */

router.post("/meter-snapshots", verifyGateway, receiveMeterFrames);
router.post("/sas-events", verifyGateway, createSasEvent);

/* =========================================================
   FRONTEND - STATIC ROUTES

   Las rutas estáticas van antes de /:id
========================================================= */

router.get(
    "/sas-events",
    verifyToken,
    allowRoles(ROLES.ADMIN),
    getAllSasEvents,
);

/* =========================================================
   FRONTEND - GATEWAYS
========================================================= */

router.get("/", verifyToken, getGateways);
router.post("/provisioning/credentials", verifyToken, allowRoles(ROLES.ADMIN), createCredentials);

/* =========================================================
   FRONTEND - COMMANDS
========================================================= */

router.post(
    "/:gatewayId/commands",
    verifyToken,
    allowRoles(ROLES.ADMIN),
    gatewayCommandsController.createGatewayCommand,
);
router.get(
    "/:gatewayId/commands/history",
    verifyToken,
    gatewayCommandsController.getCommandHistory,
);

/* =========================================================
   FRONTEND - SAS EVENTS BY GATEWAY
========================================================= */

router.get(
    "/:id/sas-events",
    verifyToken,
    allowRoles(ROLES.ADMIN),
    getGatewaySasEvents,
);

/* =========================================================
   FRONTEND - GATEWAY BY ID

   Las rutas /:id quedan al final.
========================================================= */

router.get("/:id", verifyToken, getGatewayById);
router.put("/:id", verifyToken, allowRoles(ROLES.ADMIN), updateGateway);
router.put("/:id/machine-configuration", verifyToken, allowRoles(ROLES.ADMIN), saveGatewayMachineConfiguration);
router.post("/:id/diagnostic", verifyToken, allowRoles(ROLES.ADMIN), requestDiagnostic);
router.post("/:id/transfer", verifyToken, allowRoles(ROLES.ADMIN), prepareTransfer);
router.put(
    "/:id/authorization",
    verifyToken,
    allowRoles(ROLES.ADMIN),
    updateGatewayAuthorization,
);
router.put(
    "/:id/machine-status",
    verifyToken,
    allowRoles(ROLES.ADMIN),
    updateGatewayMachineStatus,
);
router.get("/:id/events", verifyToken, getGatewayEvents);
export default router;
