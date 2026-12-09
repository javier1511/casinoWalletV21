import {
    createdRulesReport,
    ruleReportDetails,
    ruleExecutionReport,
} from "../controllers/rulesReport.controller.js";
import {
    getPendingRuleGrants,
    confirmRuleGrant,
} from "../controllers/rules.controller.js";
import { verifyToken } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { Router } from "express";
import {
    getRuleCatalog,
    createRule,
    getRules,
    getRuleById,
    updateRuleStatus,
    deleteRule,
    testRuleEvent,
} from "../controllers/rules.controller.js";
const router = Router();
router.use(verifyToken, requirePermission("crm_rules"));
router.get("/catalog", getRuleCatalog);
router.get("/", getRules);
router.get("/pending-grants", getPendingRuleGrants);
router.post("/pending-grants/:claimId/confirm", confirmRuleGrant);
router.get("/created-report", createdRulesReport);
router.get("/created-report/:ruleId", ruleReportDetails);
router.get("/created-report/:ruleId/executions", ruleExecutionReport);
router.get("/:ruleId", getRuleById);
router.post("/", createRule);
router.patch("/:ruleId/status", updateRuleStatus);
router.delete("/:ruleId", deleteRule);

/*
    Ruta temporal para probar el motor.

    Cuando conectemos los eventos reales,
    ventas, sesiones y promociones llamarán
    rulesService.processEvent directamente.
*/
router.post("/test/event", testRuleEvent);
export default router;
