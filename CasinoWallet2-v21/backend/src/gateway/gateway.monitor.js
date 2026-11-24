import gatewayService from "./gateway.service.js";
let monitorInterval = null;
const checkOfflineGateways = () => {
    try {
        const offlineGateways = gatewayService.markTimedOutGatewaysOffline();
        if (!offlineGateways || offlineGateways.length === 0) {
            return;
        }
        console.log(
            `[GatewayMonitor] ${offlineGateways.length} gateway(s) marcado(s) como OFFLINE`,
        );
    } catch (error) {
        console.error("[GatewayMonitor]", error);
    }
};
const startGatewayMonitor = () => {
    if (monitorInterval) {
        return;
    }
    console.log("Monitor de gateways iniciado");
    checkOfflineGateways();
    monitorInterval = setInterval(checkOfflineGateways, 15_000);
};
const stopGatewayMonitor = () => {
    if (!monitorInterval) {
        return;
    }
    clearInterval(monitorInterval);
    monitorInterval = null;
    console.log("Monitor de gateways detenido");
};
export default {
    startGatewayMonitor,
    stopGatewayMonitor,
};
