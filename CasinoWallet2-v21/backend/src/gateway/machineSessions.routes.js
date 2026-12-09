import { verifyToken } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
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
    requirePermission("machines_view", "machines_admin", "sas_recovery"),
    openMachineSession,
);

/* =========================================================
   CARGAR FONDOS

   POST /machine-sessions/:sessionId/load-funds
========================================================= */

router.post(
    "/:sessionId/load-funds",
    requirePermission("machines_view", "machines_admin", "sas_recovery"),
    loadMachineFunds,
);

/* =========================================================
   CERRAR SESIÓN

   POST /machine-sessions/:id/close
========================================================= */

router.post(
    "/:id/close",
    requirePermission("machines_view", "machines_admin", "sas_recovery"),
    closeMachineSession,
);

/* =========================================================
   CANCELAR SESIÓN

   POST /machine-sessions/:id/cancel
========================================================= */

router.post(
    "/:id/cancel",
    requirePermission("machines_view", "machines_admin", "sas_recovery"),
    cancelMachineSession,
);

/* =========================================================
   TODAS LAS SESIONES

   GET /machine-sessions
========================================================= */

const readMachineSessions = requirePermission("machines_view", "machines_admin", "sas_recovery");
router.get("/", readMachineSessions, getAllMachineSessions);
router.get("/dailyReport", readMachineSessions, machineSessionsReportByDate);
router.get("/monthlyReport", readMachineSessions, machineSessionsReportByMonth);

/* =========================================================
   SESIONES POR MÁQUINA

   GET /machine-sessions/machine/:machineId
========================================================= */

router.get("/machine/:machineId", readMachineSessions, getMachineSessions);

/* =========================================================
   SESIONES POR CLIENTE

   GET /machine-sessions/client/:clientId
========================================================= */

router.get("/client/:clientId", readMachineSessions, getClientMachineSessions);

/* =========================================================
   SESIÓN POR ID

   Las rutas específicas deben permanecer arriba.
========================================================= */

router.get("/:id", readMachineSessions, getMachineSessionById);
export default router;
