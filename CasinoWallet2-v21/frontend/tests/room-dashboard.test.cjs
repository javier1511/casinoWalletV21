const test = require("node:test");
const assert = require("node:assert/strict");

const fixture = (size) => Array.from({ length: size }, (_, i) => ({
    id: i + 1, name: `Máquina ${i + 1}`, zone: i < 180 ? "Zona 2" : i < 230 ? "Zona 10" : "Zona 7", connected: i % 13 !== 0,
    occupied: i % 5 === 0, status: i % 27 === 0 ? "maintenance" : "active", active_sessions: i % 5 === 0 ? 1 : 0, reviews: 0,
}));

test("mapa 3D: conteos dinámicos y excluyentes, zonas desiguales y alertas múltiples por máquina", async () => {
    const { roomMachines, roomCounts, roomZones, sortRoomAlerts } = await import("../roomDashboardModel.js");
    const input = fixture(360);
    const alerts = [
        { id: 10, machineId: 2, severity: "medium", status: "open", lastDetectedAt: "2026-12-01T18:30:00Z" },
        { id: 11, machineId: 2, severity: "critical", status: "attended", lastDetectedAt: "2026-12-01T18:20:00Z" },
        { id: 12, machineId: 3, severity: "critical", status: "resolved" },
        { id: 13, machineId: null, severity: "critical", status: "open" },
    ];
    const machines = roomMachines(input, alerts);
    assert.equal(machines[1].alertCount, 2);
    assert.equal(machines[1].state, "critical", "atendida no equivale a resuelta");
    assert.equal(machines[2].alertCount, 0);
    assert.equal(sortRoomAlerts(alerts)[0].id, 13);
    const summary = roomCounts(machines);
    assert.equal(summary.total, 360);
    assert.equal(summary.available + summary.occupied + summary.offline + summary.maintenance + summary.incidents, 360);
    assert.equal(summary.critical, 1);
    assert.equal(summary.activeSessions, 72);
    const zones = roomZones(machines);
    assert.deepEqual(zones.map(z => [z.name, z.total]), [["Zona 2", 180], ["Zona 7", 130], ["Zona 10", 50]]);
    assert.equal(zones.reduce((sum, zone) => sum + zone.total, 0), 360);
    assert.equal(zones[0].critical, 1);
});

test("mapa 3D: 1,000 máquinas, sin zona, lectura no verificada y contingencia financiera", async () => {
    const { roomMachines, roomCounts, roomZones } = await import("../roomDashboardModel.js");
    const machines = fixture(1000);
    machines[0] = { id: 1, zone: null, active_sessions: 1, reviews: 1, sas_online: true, ageSeconds: null };
    machines[1] = { id: 2, active_sessions: 0, reviews: 0, sas_online: true, ageSeconds: 90 };
    const mapped = roomMachines(machines, [{ id: 1, machineId: 1, severity: "info", status: "open" }]);
    assert.equal(mapped.length, 1000);
    assert.equal(mapped[0].state, "critical");
    assert.equal(mapped[0].connected, false);
    assert.equal(mapped[1].state, "offline");
    assert.equal(roomZones(mapped).find(z => z.name === "Sin zona").total, 2);
    assert.equal(roomCounts([]).occupancyPercent, null);
});
