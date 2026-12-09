"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontend = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(frontend, file), "utf8");

test("Gráfica zonas evita solapamiento, Seguridad simplificada, caja enmascara/limpia RFID, popup con formato y registro exige celular+email", () => {
    const chart = read("ReportChart.js");
    assert.match(chart, /labelLayout:/);
    assert.match(chart, /moveOverlap:/);

    const menu = read("menuItems.js");
    assert.doesNotMatch(menu, /Administrar equipos/);
    assert.doesNotMatch(menu, /Historial de seguridad/);

    const ventas = read("ventas.js");
    assert.match(ventas, /type:\s*"password",[\s\S]*?id:\s*"clientVentasInput"/);
    assert.match(ventas, /rfid\.clear\(\{\s*focus:\s*false\s*\}\)/);
    assert.match(ventas, /resetCustomerSummary\(\)/);

    const registro = read("registro.js");
    assert.match(registro, /id:\s*"email"/);
    assert.match(registro, /El correo electrónico es obligatorio/);

    const clients = read("clients.js");
    assert.match(clients, /id:\s*"updateClientsModalEmail"/);
    assert.match(clients, /El correo electrónico es obligatorio/);

    const styles = read("styles.css");
    assert.match(styles, /dialog\.report-details-modal\s*\{/);
    assert.match(styles, /\.report-details-modal__header\s*\{/);
});
