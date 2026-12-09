import { startAutomaticClosures } from "./recovery/automaticClosure.service.js";
import { startRuleEventDispatcher } from "./rules/ruleEvents.service.js";
import { startPromotionAutomation } from "./promotions/promotionAutomation.service.js";
import { startRecoveryDiagnostics } from "./recovery/diagnostics.service.js";
import { startAutomaticAuditSync } from "./audit/auditSyncRunner.js";
import { jwtSecret } from "./security/sessionAuth.js";
import app from "./app.js";
import gatewayMonitor from "./gateway/gateway.monitor.js";
import { startLoyaltyAutomation } from "./loyalty/loyalty.service.js";
import { startRoomAlerts } from "./operations/roomAlerts.worker.js";
if (process.env.ALLOW_LEGACY_BEARER === "1") {
    jwtSecret();
}
const PORT = parseInt(process.env.PORT, 10) || (process.env.NODE_ENV === "production" ? 4000 : 5000);
const HOST =
    process.env.HOST ||
    (process.env.NODE_ENV === "production" ? "127.0.0.1" : "0.0.0.0");
app.listen(PORT, HOST, (error) => {
    if (error) {
        console.error(`No se pudo iniciar el backend en ${HOST}:${PORT}: ${error.message}`);
        process.exitCode = 1;
        return;
    }
    console.log(`Server listening on http://${HOST}:${PORT}`);
    gatewayMonitor.startGatewayMonitor();
    startRecoveryDiagnostics();
    startAutomaticClosures();
    startPromotionAutomation();
    startRuleEventDispatcher();
    startRoomAlerts();
    startAutomaticAuditSync();
    startLoyaltyAutomation();
});
