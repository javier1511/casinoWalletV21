import { verifyToken, allowRoles } from "../security/sessionAuth.js";
import { Router } from "express";
import {
    openMachineSession,
    closeMachineSession,
    cancelMachineSession,
    getMachineSessionById,
    getMachineSessions,
    getClientMachineSessions,
    getAllMachineSessions,
} from "./machineSessions.controller.js";
import { loadMachineFunds } from "./machineFunds.controller.js";
import { machineSessionsReportByDate } from "./machine.dailyReportByDate.js";
import { machineSessionsReportByMonth } from "./machines.reporteMensual.js";
const router = Router();
router.use(verifyToken);

/* =========================================================
   ABRIR SESIÓN

   POST /machine-sessions/machine/:machineId
========================================================= */

router.post(
    "/machine/:machineId",
    allowRoles("admin", "moderator"),
    openMachineSession,
);

/* =========================================================
   CARGAR FONDOS

   POST /machine-sessions/:sessionId/load-funds
========================================================= */

router.post(
    "/:sessionId/load-funds",
    allowRoles("admin", "moderator"),
    loadMachineFunds,
);

/* =========================================================
   CERRAR SESIÓN

   POST /machine-sessions/:id/close
========================================================= */

router.post(
    "/:id/close",
    allowRoles("admin", "moderator"),
    closeMachineSession,
);

/* =========================================================
   CANCELAR SESIÓN

   POST /machine-sessions/:id/cancel
========================================================= */

router.post(
    "/:id/cancel",
    allowRoles("admin", "moderator"),
    cancelMachineSession,
);

/* =========================================================
   TODAS LAS SESIONES

   GET /machine-sessions
========================================================= */

router.get("/", getAllMachineSessions);
router.get("/dailyReport", machineSessionsReportByDate);
router.get("/monthlyReport", machineSessionsReportByMonth);

/* =========================================================
   SESIONES POR MÁQUINA

   GET /machine-sessions/machine/:machineId
========================================================= */

router.get("/machine/:machineId", getMachineSessions);

/* =========================================================
   SESIONES POR CLIENTE

   GET /machine-sessions/client/:clientId
========================================================= */

router.get("/client/:clientId", getClientMachineSessions);

/* =========================================================
   SESIÓN POR ID

   Las rutas específicas deben permanecer arriba.
========================================================= */

router.get("/:id", getMachineSessionById);
export default router;
