const test = require("node:test");
const assert = require("node:assert/strict");

const machines = size => Array.from({ length: size }, (_, i) => ({
    id: 1000 + i * 3,
    name: `Máquina ${i}`,
    zone: i === 0 ? null : i < 180 ? "Zona 10" : i < 350 ? "Zona 2" : "Terraza",
    state: i % 4 === 0 ? "occupied" : "available",
    severity: i % 71 === 0 ? "high" : null,
    alertCount: i % 71 === 0 ? 2 : 0,
}));

test("la geometría 3D representa las máquinas reales de zonas dinámicas y permanece estable al actualizar", async () => {
    const { buildRiskLayout } = await import("../RoomRiskMap.js");
    for (const size of [1, 360, 1000, 1401]) {
        const data = machines(size);
        const layout = buildRiskLayout(data);
        assert.equal(layout.entries.length, size);
        assert.equal(layout.byId.size, size);
        assert.equal(layout.zones.reduce((sum, zone) => sum + zone.count, 0), size);
        assert.ok(Math.abs(layout.zones.at(-1).end - layout.zones[0].start - Math.PI * 2) < 0.000001);
        for (const entry of layout.entries) {
            assert.ok(entry.width > 0 && entry.depth > 0 && entry.radius > 0 && entry.heightScale > 0);
            const zone = layout.zones.find(item => item.name === entry.zone);
            assert.ok(entry.angle > zone.start && entry.angle < zone.end);
            assert.equal(layout.byId.get(String(entry.machine.id)), entry);
        }
        const refreshed = [...data].reverse().map(item => ({ ...item, severity: "critical", alertCount: 5 }));
        const next = buildRiskLayout(refreshed);
        for (const entry of layout.entries) {
            const current = next.byId.get(entry.key);
            assert.deepEqual([current.angle, current.radius, current.width, current.depth], [entry.angle, entry.radius, entry.width, entry.depth]);
        }
    }
    assert.deepEqual(buildRiskLayout(machines(360)).zones.map(zone => [zone.name, zone.count]),
        [["Sin zona", 1], ["Terraza", 10], ["Zona 2", 170], ["Zona 10", 179]]);
    const one = machines(1)[0];
    assert.equal(buildRiskLayout([one, {...one}, { name: "Sin identificador" }]).entries.length, 1);
    assert.equal(buildRiskLayout([]).entries.length, 0);
});

test("la altura y el color muestran severidad real, conservando los estados operativos habituales", async () => {
    const { riskTone, machineHasAlert } = await import("../RoomRiskMap.js");
    const available = riskTone({ state: "available" });
    const occupied = riskTone({ state: "occupied" });
    const offline = riskTone({ state: "offline" });
    const medium = riskTone({ state: "available", severity: "medium" });
    const high = riskTone({ state: "occupied", severity: "high" });
    const critical = riskTone({ state: "offline", severity: "critical" });
    assert.notEqual(available.front, occupied.front);
    assert.notEqual(available.front, offline.front);
    assert.ok(critical.height > high.height && high.height > medium.height && medium.height > available.height);
    assert.equal(riskTone({ state: "critical", severity: "info" }), critical);
    assert.equal(riskTone({ state: "attention" }), medium);
    assert.equal(machineHasAlert({ state: "available", alertCount: 0, severity: null }), false);
    assert.equal(machineHasAlert({ state: "offline", alertCount: 0, severity: null }), false);
    assert.equal(machineHasAlert({ state: "available", alertCount: 2, severity: null }), true);
    assert.equal(machineHasAlert({ state: "available", alertCount: 0, severity: "info" }), true);
});
