import { getPlayerDisplay } from "./playerDisplay.controller.js";
import { openPlayerAccess, playerLoyalty, redeemPlayerPoints } from "../loyalty/loyalty.service.js";
import { receiveMeterFrames } from "./meterFrames.controller.js";
import { acceptDispatchReport } from "../recovery/dispatch.service.js";
import { verifyGateway } from "../security/gatewayAuth.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";
import { Router } from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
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
import {
    createCredentials,
    rotateCredentials,
    getInstallationPlan,
    probeInstallation,
    reprovisionViaSsh,
    receiveDiagnostic,
    requestDiagnostic,
    prepareTransfer,
} from "./gatewayProvisioning.controller.js";
const router = Router();

/* =========================================================
   RASPBERRY
========================================================= */

router.get("/ping", pingGatewayServer);
router.get("/player-display", verifyGateway, getPlayerDisplay);
const loyaltyGateway = action => (req,res) => {
    try { return res.json({ok:true,data:action(req.gateway.id,req.body)}); }
    catch(error) { if (sendOperationConfigurationError(error, res)) return;
        return res.status(error.status || 409).json({ok:false,message:error.status?error.message:"No se pudo validar el acceso al programa de puntos."}); }
};
router.post("/loyalty/access", verifyGateway, loyaltyGateway((id,body)=>openPlayerAccess(id,body.cardUid)));
router.post("/loyalty/state", verifyGateway, loyaltyGateway((id,body)=>playerLoyalty(id,body.token)));
router.post("/loyalty/redeem", verifyGateway, loyaltyGateway((id,body)=>redeemPlayerPoints(id,body.token,body)));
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
    requirePermission("gateways_admin"),
    getAllSasEvents,
);

/* =========================================================
   FRONTEND - GATEWAYS
========================================================= */

router.get("/", verifyToken, requirePermission("gateways_view", "gateways_admin"), getGateways);
router.post("/provisioning/credentials", verifyToken, requirePermission("gateways_admin"), createCredentials);

/* =========================================================
   FRONTEND - COMMANDS
========================================================= */

router.post(
    "/:gatewayId/commands",
    verifyToken,
    requirePermission("gateways_admin"),
    gatewayCommandsController.createGatewayCommand,
);
router.get(
    "/:gatewayId/commands/history",
    verifyToken,
    requirePermission("gateways_view", "gateways_admin"),
    gatewayCommandsController.getCommandHistory,
);

/* =========================================================
   FRONTEND - SAS EVENTS BY GATEWAY
========================================================= */

router.get(
    "/:id/sas-events",
    verifyToken,
    requirePermission("gateways_admin"),
    getGatewaySasEvents,
);

/* =========================================================
   FRONTEND - GATEWAY BY ID

   Las rutas /:id quedan al final.
========================================================= */

router.get("/:id", verifyToken, requirePermission("gateways_view", "gateways_admin"), getGatewayById);
router.get("/:id/installation", verifyToken, requirePermission("gateways_view", "gateways_admin"), getInstallationPlan);
router.post("/:id/installation/probe", verifyToken, requirePermission("gateways_admin"), probeInstallation);
router.post("/:id/reprovision/credentials", verifyToken, requirePermission("gateways_admin"), rotateCredentials);
router.post("/:id/reprovision/ssh", verifyToken, requirePermission("gateways_admin"), reprovisionViaSsh);
router.put("/:id", verifyToken, requirePermission("gateways_admin"), updateGateway);
router.put("/:id/machine-configuration", verifyToken, requirePermission("gateways_admin"), saveGatewayMachineConfiguration);
router.post("/:id/diagnostic", verifyToken, requirePermission("gateways_admin"), requestDiagnostic);
router.post("/:id/transfer", verifyToken, requirePermission("gateways_admin"), prepareTransfer);
router.put(
    "/:id/authorization",
    verifyToken,
    requirePermission("gateways_admin"),
    updateGatewayAuthorization,
);
router.put(
    "/:id/machine-status",
    verifyToken,
    requirePermission("gateways_admin"),
    updateGatewayMachineStatus,
);
router.get("/:id/events", verifyToken, requirePermission("gateways_view", "gateways_admin"), getGatewayEvents);
export default router;
