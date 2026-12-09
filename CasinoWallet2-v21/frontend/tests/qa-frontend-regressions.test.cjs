"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontend = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(frontend, file), "utf8");

test("ALTO-13: styles.css no importa fuentes externas que violen Helmet CSP", () => {
    const css = read("styles.css");
    assert.doesNotMatch(css, /@import\s+url\(["']?https?:\/\//i);
});

test("ALTO-13: gatewaysCommandsHistory.js, dias.js y cashiersSessions.js escapan interpolaciones en innerHTML", () => {
    const gw = read("gatewaysCommandsHistory.js");
    assert.match(gw, /escapeReportText\(command\.error_message/);
    assert.match(gw, /escapeReportText\(command\.result/);

    const dias = read("dias.js");
    assert.match(dias, /escapeReportText\(day\.opened_by/);
    assert.match(dias, /escapeReportText\(day\.closed_by/);

    const cashiers = read("cashiersSessions.js");
    assert.match(cashiers, /escapeReportText\(data\.openSessions/);
    assert.match(cashiers, /escapeReportText\(data\.enCaja/);
    assert.match(cashiers, /if \(!response\.ok\) \{\s*cashierSessionsAlertModal\.open\(data\.message\);\s*return;/);
});

test("ALTO-14: PromotionReplayPanel.js protege acceso cuando promotionReplay es null", () => {
    const panel = read("PromotionReplayPanel.js");
    assert.match(panel, /if \(!data\)\s*\{[\s\S]*return;/);
});

test("ALTO-15: clients.js y registro.js requieren authorizeAdministrator antes de /rfid/replace y RecoveryConfirm limpia listeners", () => {
    assert.match(read("clients.js"), /authorizeAdministrator\(\)[\s\S]*\/rfid\/replace/);
    assert.match(read("registro.js"), /authorizeAdministrator\(\)[\s\S]*\/rfid\/replace/);
    assert.match(read("RecoveryConfirm.js"), /new AbortController\(\)/);
});

test("ALTO-16: reporteCompensacionesSas tiene 12 encabezados, ReportSource registra /analytics/incidents, menuItems incluye logout para todos los roles", () => {
    const html = read("reporteCompensacionesSas.html");
    const thCount = (html.match(/<th>/g) || []).length;
    assert.equal(thCount, 12);

    const reportSource = read("ReportSource.js");
    assert.match(reportSource, /machinesDailyReportByDate\.html",\s*\["Reporte diario por máquina",\s*"\/machine-sessions\/dailyReport",\s*"\/analytics\/incidents"\]/);

    const menu = read("menuItems.js");
    const logoutBlock = menu.slice(menu.indexOf('text: "Cerrar sesión"'));
    for (const role of ["admin", "user", "moderator", "marketing", "systems", "auditor", "superadmin"]) {
        assert.match(logoutBlock, new RegExp(`"${role}"`), `Falta rol ${role} en Cerrar sesión`);
    }

    const sas = read("sasEventsByMachineId.js");
    assert.match(sas, /document\.querySelector\("#machineIdInput"\)/);
});

test("ALTO-17: lealtad.js provee respaldo crypto.getRandomValues cuando crypto.randomUUID no existe", () => {
    const lealtad = read("lealtad.js");
    assert.match(lealtad, /crypto\.getRandomValues/);
});

test("QA-CW-03: campanas.js evita literal 'y null' en condiciones y usa separador '·' en resumen de promocion", () => {
    const campanas = read("campanas.js");
    assert.match(campanas, /toLowerCase\(\)\s*!==\s*"null"/);
    assert.match(campanas, /\$\{promo\.name\}\s*·\s*\$\{deliveryModeText\(delivery\.value\)\}\s*·\s*\$\{starts\.value\} a \$\{ends\.value\}/);
});

test("QA-CW-04: campanas.js informa incompatibilidad de horario de sorteo y eventos retenidos para revision", () => {
    const campanas = read("campanas.js");
    assert.match(campanas, /RAFFLE_SCHEDULE_INCOMPATIBLE/);
    assert.match(campanas, /RAFFLE_DRAW_ALREADY_STARTED/);
    assert.match(campanas, /campaign\.raffle\?\.schedule && !campaign\.raffle\.schedule\.compatible/);
    assert.match(campanas, /raffle_review_events/);
});

test("FASE-1: rules.js oculta selector de base con 1 condicion compatible y createdPromotionsHistory aclara plantillas", () => {
    const rules = read("rules.js");
    const styles = read("styles.css");
    const history = read("createdPromotionsHistory.js");
    const demo = read("RuleDemo.js");
    assert.match(rules, /const hideSelector = bases\.length === 1 \|\| \(!byThreshold && bases\.length === 0\)/);
    assert.match(rules, /field\.hidden = hideSelector/);
    assert.match(styles, /\.rules__field\[hidden\]\s*\{\s*display:\s*none !important;\s*\}/);
    assert.match(history, /Plantilla en borrador \(adquiere vigencia y estado al guardarse en Campañas\)/);
    assert.match(history, /Se asigna al guardar la campaña/);
    assert.match(demo, /action\.action_type === "award_points"/);
    assert.match(demo, /RULE_CAMPAIGN_REQUIRED/);
});

test("QA-20261203: transacciones cancela con ISO Mexico, ventas no inventa preview 409, campanas sincroniza entrega y menu sin placeholders", () => {
    const transacciones = read("transacciones.js");
    assert.match(transacciones, /todayMexicoIso/);
    assert.match(transacciones, /cancelled_date:\s*cancelledDate/);
    assert.match(transacciones, /await loadTransactionsByDate\(\)/);

    const ventas = read("ventas.js");
    assert.match(ventas, /OPERATION_CONFIGURATION_REQUIRED/);
    assert.match(ventas, /operation-configuration-changed/);

    const campanas = read("campanas.js");
    assert.match(campanas, /delivery\.addEventListener\("change",\s*updateAutomationNotice\)/);

    const menu = read("menuItems.js");
    assert.doesNotMatch(menu, /En Desarrollo/i);
});
