// Los avisos de operación no autorizan transferencias ni cambian estados de caja.
export const machineOperationalAlert = (machine, aft, reportedAt, now = Date.now()) => {
    if (machine.door_open === 1 || machine.door_open === true) {
        return { code: "SAS_DOOR_OPEN", message: "Puerta abierta", severity: "warning" };
    }
    // Durante una partida las transferencias pueden no estar disponibles de
    // forma normal. No convertir esa condición en una incidencia de sesión.
    if (Number(machine.active_sessions) > 0 || !machine.sas_online) return null;
    const age = now - Date.parse(aft?.updatedAt);
    const reportAge = now - Number(reportedAt);
    if (!Number.isFinite(age) || age < 0 || age > 60000 || !Number.isFinite(reportAge) || reportAge < 0 || reportAge > 120000 || aft?.success !== true) return null;
    if (aft.transferToMachine === false || aft.inHouseEnabled === false || aft.anyAftEnabled === false) {
        return { code: "AFT_LOAD_UNAVAILABLE", message: machine.door_open == null ? "Carga AFT no disponible · revisar puerta/gabinete" : "Carga AFT no disponible", severity: "warning" };
    }
    return null;
};
