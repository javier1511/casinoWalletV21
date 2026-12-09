// Las categorías son excluyentes para que el inventario cuadre. Las alertas
// pueden ser múltiples por máquina y nunca equivalen a un movimiento de saldo.
export const severityRanks = Object.freeze({ critical: 4, high: 3, medium: 2, info: 1 });
export const severityNames = Object.freeze({ critical: "Crítica", high: "Alta", medium: "Media", info: "Informativa" });
export const stateNames = Object.freeze({ available: "Disponible", occupied: "Ocupada", offline: "Sin conexión", maintenance: "Fuera de servicio", attention: "Advertencia", critical: "Crítica" });
export const alertStatusNames = Object.freeze({ open: "Pendiente", attended: "Atendida · incidencia vigente", resolved: "Resuelta" });

export const machineKey = (id) => id == null ? "" : String(id);
export const zoneName = (value) => String(value ?? "").trim() || "Sin zona";

export function sortRoomAlerts(alerts) {
    return [...alerts].sort((a, b) => (severityRanks[b.severity] || 0) - (severityRanks[a.severity] || 0) ||
        Number(b.status === "open") - Number(a.status === "open") ||
        String(b.lastDetectedAt || "").localeCompare(String(a.lastDetectedAt || "")) ||
        machineKey(a.id).localeCompare(machineKey(b.id), "es", { numeric: true }));
}

export function roomMachines(rows, alerts) {
    const byMachine = new Map();
    for (const alert of sortRoomAlerts(alerts)) {
        if (alert.machineId == null || alert.status === "resolved") continue;
        const key = machineKey(alert.machineId);
        if (!byMachine.has(key)) byMachine.set(key, []);
        byMachine.get(key).push(alert);
    }
    return rows.map((row) => {
        const related = byMachine.get(machineKey(row.id)) || [];
        const occupied = Boolean(row.occupied ?? (Number(row.active_sessions) > 0));
        const connected = Boolean(row.connected ?? (row.ageSeconds != null && row.ageSeconds < 90 && row.sas_online));
        const outOfService = row.operationalState === "out_of_service" || ["disabled", "maintenance", "not_configured"].includes(row.status);
        const review = Number(row.reviews) > 0;
        const attention = (row.requiresAttention && !related.length) || review || row.operationalAlert || row.status === "error" || Number(row.pendingLoadCount) > 0 || Number(row.pendingCashouts) > 0;
        const observed = review ? "critical" : attention ? "medium" : null;
        const persisted = related[0]?.severity || null;
        const severity = (severityRanks[persisted] || 0) >= (severityRanks[observed] || 0) ? persisted : observed;
        // Los riesgos vigentes permanecen resaltados después de ser atendidos.
        // Un estado informativo por sí solo no desplaza la conectividad real.
        let state;
        if (severity === "critical") state = "critical";
        else if (severityRanks[severity] >= severityRanks.medium) state = "attention";
        else if (outOfService) state = "maintenance";
        else if (!connected) state = "offline";
        else if (occupied) state = "occupied";
        else state = "available";
        return { ...row, zone: zoneName(row.zone), state, severity, alertCount: related.length, relatedAlerts: related, connected, occupied, outOfService };
    });
}

export function roomCounts(machines) {
    const counts = { total: machines.length, available: 0, occupied: 0, offline: 0, maintenance: 0, attention: 0, critical: 0, activeSessions: 0, connected: 0, disconnected: 0, outOfService: 0 };
    for (const machine of machines) {
        counts[machine.state] += 1;
        if (machine.occupied) counts.activeSessions++;
        if (machine.connected) counts.connected++;
        else counts.disconnected++;
        if (machine.outOfService) counts.outOfService++;
    }
    return { ...counts, incidents: counts.attention + counts.critical, occupancyPercent: counts.total ? counts.activeSessions * 100 / counts.total : null };
}

export function roomZones(machines) {
    const zones = new Map();
    for (const machine of machines) {
        if (!zones.has(machine.zone)) zones.set(machine.zone, []);
        zones.get(machine.zone).push(machine);
    }
    return [...zones].sort(([a], [b]) => a.localeCompare(b, "es", { numeric: true })).map(([name, zoneMachines]) => ({ name, ...roomCounts(zoneMachines) }));
}
