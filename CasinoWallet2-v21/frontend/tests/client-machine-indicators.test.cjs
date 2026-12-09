const test = require("node:test");
const assert = require("node:assert/strict");

async function cardsFor(report) {
    const { clientMachineKpiGroups } = await import("../ClientMachineIndicators.js");
    const groups = clientMachineKpiGroups(report);
    assert.equal(groups.length, 3);
    return Object.fromEntries(groups.flatMap(group =>
        group.cards.map(([title, value, description]) => [title, { value, description }])));
}

test("indicadores de clientes por máquina: resumen de todo el filtro y no de la página", async () => {
    const cards = await cardsFor({
        total: 275,
        rows: [{ loaded: 3, games: 2 }],
        ranking: [{ loaded: 45 }],
        summary: {
            clients: 210, historical_machines: 300, days: 12,
            sessions: 100, active: 9, completed: 80, unsettled: 20, review: 3,
            loaded: 2100, wagered: 4000, won: 3200, net: 800, returned: 900, pending: 17.5,
            games: 945, games_measured_sessions: 60,
            play_time_seconds: 72000, duration_measured_sessions: 40,
        },
    });
    assert.equal(cards["Pares cliente/máquina"].value, "275");
    assert.equal(cards["Clientes únicos"].value, "210");
    assert.equal(cards["Máquinas con sesiones"].value, "300");
    assert.equal(cards["Sesiones activas del filtro"].value, "9");
    assert.match(cards["Sesiones activas del filtro"].description, /no confirma presencia/);
    assert.match(cards["Sin liquidar"].description, /incluye activas y canceladas/);
    assert.equal(cards["Sesiones en revisión"].value, "3");
    assert.equal(cards["Cargado en máquinas"].value, "$2,100.00");
    assert.equal(cards["Premios confirmados"].value, "$3,200.00");
    assert.equal(cards["Resultado del casino"].value, "$800.00");
    assert.equal(cards["Devuelto desde máquinas"].value, "$900.00");
    assert.equal(cards["Carga pendiente"].value, "$17.50");
    assert.equal(cards["Apostado promedio por cierre"].value, "$50.00");
    assert.equal(cards["Giros registrados"].description, "60 de 80 sesiones completadas con medición");
    assert.equal(cards["Duración promedio verificable"].value, "0 h 30 min");
    assert.equal(cards["Duración promedio verificable"].description, "40 de 80 sesiones completadas con medición");
});

test("indicadores: distingue datos ausentes de ceros, sin inventar promedios", async () => {
    const noMeasurements = await cardsFor({
        total: 2,
        summary: {
            sessions: 2, completed: 1, loaded: 0, wagered: 0,
            games: null, play_time_seconds: null,
            games_measured_sessions: 0, duration_measured_sessions: 0,
        },
    });
    assert.equal(noMeasurements["Cargado en máquinas"].value, "$0.00");
    assert.equal(noMeasurements["Premios confirmados"].value, "Sin verificar");
    assert.equal(noMeasurements["Apostado promedio por cierre"].value, "$0.00");
    assert.equal(noMeasurements["Giros registrados"].value, "Sin verificar");
    assert.equal(noMeasurements["Giros registrados"].description, "0 de 1 sesiones completadas con medición");
    assert.equal(noMeasurements["Duración promedio verificable"].value, "Sin verificar");

    const empty = await cardsFor({
        total: 0,
        summary: { sessions: 0, completed: 0, games: 0, play_time_seconds: 0, wagered: 0, duration_measured_sessions: 0, games_measured_sessions: 0 },
    });
    assert.equal(empty["Sesiones"].value, "0");
    assert.equal(empty["Giros registrados"].value, "0");
    assert.equal(empty["Giros registrados"].description, "Sin sesiones completadas");
    assert.equal(empty["Apostado promedio por cierre"].value, "Sin verificar");
    assert.equal(empty["Duración promedio verificable"].value, "Sin verificar");
});
