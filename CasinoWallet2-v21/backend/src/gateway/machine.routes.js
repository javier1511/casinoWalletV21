import { verifyGateway } from "../security/gatewayAuth.js";
import { requireRegisteredCard } from "../security/cardSecurity.js";
import { Router } from "express";
import { verifyToken } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import {
    getMachines,
    getMachineById,
    updateMachine,
    updateMachineStatus,
} from "./machine.controller.js";
import { getMachineSasEvents } from "./sasEvents.controller.js";
import { processMachineRfid } from "./machineSessions.controller.js";

const machineReadPermission = requirePermission(
    "machines_view",
    "machines_admin",
    "room_indicators",
    "sas_recovery",
);
const machineReadAuth = (req, res, next) => {
    if (req.get("x-gateway-device")) {
        return verifyGateway(req, res, next);
    }
    return verifyToken(req, res, () => machineReadPermission(req, res, next));
};
const router = Router();

/* =========================================================
   LISTAR MÁQUINAS

   GET /machines
========================================================= */

router.get("/", machineReadAuth, getMachines);

/* =========================================================
   SAS EVENTS POR MÁQUINA

   GET /machines/:machineId/sas-events
========================================================= */

router.get("/:machineId/sas-events", machineReadAuth, getMachineSasEvents);

/* =========================================================
   RFID DE MÁQUINA

   POST /machines/:machineId/rfid
========================================================= */

router.post(
    "/:machineId/rfid",
    verifyGateway,
    requireRegisteredCard,
    processMachineRfid,
);

/* =========================================================
   CAMBIAR ESTADO ADMINISTRATIVO

   PUT /machines/:id/status
========================================================= */

router.put(
    "/:id/status",
    verifyToken,
    requirePermission("machines_admin"),
    updateMachineStatus,
);

/* =========================================================
   OBTENER MÁQUINA

   GET /machines/:id
========================================================= */

router.get("/:id", machineReadAuth, getMachineById);

/* =========================================================
   ACTUALIZAR MÁQUINA

   PUT /machines/:id
========================================================= */

router.put("/:id", verifyToken, requirePermission("machines_admin"), updateMachine);
export default router;
