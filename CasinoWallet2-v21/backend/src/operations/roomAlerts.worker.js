import { scanRoomAlerts } from "./roomAlerts.service.js";

let timer = null;
let tick = 0;

function scan() {
    try {
        // Los estados de sala se verifican cada 15 s, los agregados de todo
        // el historial cada minuto. Registrar sólo el corte completo.
        scanRoomAlerts({ includeGeneral: tick === 0 });
        tick = (tick + 1) % 4;
    } catch (error) {
        console.error("[ROOM ALERTS]", error.message);
    }
}

export function startRoomAlerts() {
    if (timer) return;
    scan();
    timer = setInterval(scan, 15000);
    timer.unref();
}

export function stopRoomAlerts() {
    if (timer) clearInterval(timer);
    timer = null;
    tick = 0;
}
