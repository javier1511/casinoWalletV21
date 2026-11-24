const machineReadAuth = (req, res, next) => {
    if (req.get("x-gateway-device")) {
        return verifyGateway(req, res, next);
    } else {
        return verifyToken(req, res, next);
    }
};
import { verifyGateway } from "../security/gatewayAuth.js";
import { requireRegisteredCard } from "../security/cardSecurity.js";
import { Router } from "express";
import { verifyToken, allowRoles } from "../middlewares/auth.middleware.js";
import { ROLES } from "../config/roles.js";
import {
    getMachines,
    getMachineById,
    updateMachine,
    updateMachineStatus,
} from "./machine.controller.js";
import { getMachineSasEvents } from "./sasEvents.controller.js";
import { processMachineRfid } from "./machineSessions.controller.js";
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
    allowRoles(ROLES.ADMIN),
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

router.put("/:id", verifyToken, allowRoles(ROLES.ADMIN), updateMachine);
export default router;
