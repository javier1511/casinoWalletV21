"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const repoRoot = path.resolve(__dirname, "..", "..");
const frontendDir = path.resolve(__dirname, "..");

const loadCatalogAndExplainer = async () => {
    const [{ allowedRuleParameters }, { allowedRuleEvents }, { allowedRuleActions }, { allowedRuleOperators, operatorsByType }, explainer] =
        await Promise.all([
            import(pathToFileURL(path.join(repoRoot, "backend/src/rules/ruleParameters.js")).href),
            import(pathToFileURL(path.join(repoRoot, "backend/src/rules/ruleEvents.js")).href),
            import(pathToFileURL(path.join(repoRoot, "backend/src/rules/ruleActions.js")).href),
            import(pathToFileURL(path.join(repoRoot, "backend/src/rules/ruleOperators.js")).href),
            import(pathToFileURL(path.join(frontendDir, "RuleCombinationExplainer.js")).href),
        ]);
    return {
        catalog: {
            parameters: allowedRuleParameters,
            events: allowedRuleEvents,
            actions: allowedRuleActions,
            operators: allowedRuleOperators,
            operatorsByType,
        },
        explainer,
    };
};

test("Catálogo backend: todos los parámetros, eventos y acciones tienen etiqueta y descripción clara en español", async () => {
    const { catalog } = await loadCatalogAndExplainer();
    assert.ok(catalog.parameters.length >= 60);
    for (const parameter of catalog.parameters) {
        assert.ok(parameter.label && parameter.label.trim().length > 3, `Falta label en ${parameter.key}`);
        assert.ok(
            parameter.description && parameter.description.trim().length > 20,
            `Falta description clara en ${parameter.key}`,
        );
        assert.ok(
            ["period", "event", "profile"].includes(parameter.scopeType),
            `scopeType inválido en ${parameter.key}: ${parameter.scopeType}`,
        );
    }
    for (const event of catalog.events) {
        assert.ok(event.description && event.description.trim().length > 20, `Falta description en evento ${event.key}`);
    }
    for (const action of catalog.actions) {
        assert.ok(action.description && action.description.trim().length > 20, `Falta description en acción ${action.key}`);
    }

    const netwin = catalog.parameters.find((p) => p.key === "netwin");
    assert.equal(netwin.perspective, "casino");
    assert.match(netwin.label, /casino/i);
    assert.match(netwin.description, /CASINO/);

    const sessionCoinIn = catalog.parameters.find((p) => p.key === "session_coin_in");
    const periodCoinIn = catalog.parameters.find((p) => p.key === "coin_in");
    assert.equal(sessionCoinIn.scopeType, "event");
    assert.equal(periodCoinIn.scopeType, "period");
    assert.match(sessionCoinIn.label, /solo de la sesión/i);
    assert.match(periodCoinIn.label, /acumulado en el periodo/i);
});

test("Explicador: netwin aclara perspectiva del casino en caja y matiz de depósitos sin retirar", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const res = explainer.explainRuleCombination({
        catalog,
        rule: {
            name: "VIP Netwin",
            rule_type: "category",
            event: "deposit_created",
            analysis_scope: "last_days",
            analysis_days: 30,
            recurrence: "once_per_period",
            priority: 10,
            conditions: [{ parameter: "netwin", operator: ">=", value: "5000", second_value: null }],
            actions: [{ action_type: "set_category", action_value: "5" }],
        },
    });
    assert.equal(res.valid, true);
    assert.equal(res.status, "warn");
    assert.match(res.conditions[0].detail, /Perspectiva del CASINO/i);
    assert.ok(res.warnings.some((w) => w.level === "warn" && /Netwin se mide a favor del CASINO/i.test(w.title)));
    assert.ok(res.effects.some((e) => /nivel 5/.test(e.text)));
});

test("Explicador: combinar coin_in acumulado y session_coin_in aclara que no están repetidos", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const res = explainer.explainRuleCombination({
        catalog,
        rule: {
            name: "Juego intenso",
            rule_type: "category",
            event: "machine_session_completed",
            analysis_scope: "business_day",
            recurrence: "per_event",
            priority: 5,
            conditions: [
                { parameter: "coin_in", operator: ">=", value: "2000", second_value: null },
                { parameter: "session_coin_in", operator: ">=", value: "500", second_value: null },
            ],
            actions: [],
        },
    });
    assert.equal(res.valid, true);
    assert.equal(res.conditions[0].scopeLabel, "Acumulado del periodo");
    assert.equal(res.conditions[1].scopeLabel, "Solo este evento");
    assert.ok(res.warnings.some((w) => /No están repetidos/i.test(w.text)));
    assert.ok(res.warnings.some((w) => /todas las carteras/i.test(w.title)));
});

test("Explicador: sorteo por tramos de machine_win muestra ejemplo numérico, matiz de Balance y alerta de umbral vs condición", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const res = explainer.explainRuleCombination({
        catalog,
        rule: {
            name: "Sorteo máquinas",
            rule_type: "category",
            event: "machine_session_completed",
            analysis_scope: "campaign",
            recurrence: "per_threshold",
            threshold_parameter: "machine_win",
            threshold_amount: 500,
            max_grants: 10,
            priority: 1,
            conditions: [{ parameter: "machine_win", operator: ">=", value: "1000", second_value: null }],
            actions: [],
        },
    });
    assert.equal(res.valid, true);
    assert.match(res.recurrence.example, /\$500/);
    assert.match(res.recurrence.example, /\$1,000/);
    assert.match(res.recurrence.example, /límite de 10/);
    assert.ok(res.warnings.some((w) => /sorteos automáticos con Ganancia de máquina/i.test(w.title)));
    assert.ok(res.warnings.some((w) => /Condición mínima mayor que el importe de cada tramo/i.test(w.title)));
    assert.ok(res.warnings.some((w) => /Compatible con sorteos automáticos en Campañas/i.test(w.title)));
});

test("Explicador: saldo agotado (balance = 0) advierte si se usa en depósito y funciona limpio en sesión terminada", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const badEvent = explainer.explainRuleCombination({
        catalog,
        rule: {
            event: "deposit_created",
            analysis_scope: "business_day",
            recurrence: "once_per_period",
            conditions: [{ parameter: "balance", operator: "=", value: "0", second_value: null }],
            actions: [],
        },
    });
    assert.ok(badEvent.warnings.some((w) => /Saldo agotado casi nunca se cumple al depositar/i.test(w.title)));

    const goodEvent = explainer.explainRuleCombination({
        catalog,
        rule: {
            event: "machine_session_completed",
            analysis_scope: "business_day",
            recurrence: "once_per_period",
            conditions: [
                { parameter: "balance", operator: "=", value: "0", second_value: null },
                { parameter: "session_machine_win", operator: ">=", value: "300", second_value: null },
            ],
            actions: [{ action_type: "send_sms", action_value: "Te regalamos un bono de rescate" }],
        },
    });
    assert.equal(goodEvent.valid, true);
    assert.ok(!goodEvent.warnings.some((w) => /casi nunca se cumple al depositar/i.test(w.title)));
    assert.ok(goodEvent.effects.some((e) => /Contacta\.mx/.test(e.text)));
});

test("Explicador: traduce horarios nocturnos (medianoche) y días de semana en español", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const res = explainer.explainRuleCombination({
        catalog,
        rule: {
            event: "deposit_created",
            analysis_scope: "business_day",
            recurrence: "per_event",
            conditions: [
                { parameter: "deposit_time", operator: "between", value: "22:00", second_value: "02:00" },
                { parameter: "deposit_weekday", operator: "in", value: "5,6,7", second_value: null },
            ],
            actions: [],
        },
    });
    assert.equal(res.valid, true);
    assert.match(res.conditions[0].summary, /cruza medianoche/i);
    assert.match(res.conditions[1].summary, /Viernes \(5\), Sábado \(6\), Domingo \(7\)/);
});

test("Explicador: marca como incompatibles combinaciones rechazadas por el backend", async () => {
    const { catalog, explainer } = await loadCatalogAndExplainer();
    const res = explainer.explainRuleCombination({
        catalog,
        rule: {
            event: "deposit_created",
            analysis_scope: "last_days",
            analysis_days: 7,
            recurrence: "per_threshold",
            threshold_parameter: "total_deposits",
            threshold_amount: 500,
            conditions: [{ parameter: "total_deposits", operator: ">=", value: "500", second_value: null }],
            actions: [{ action_type: "award_points", action_value: "100" }],
        },
    });
    assert.equal(res.valid, false);
    assert.equal(res.status, "error");
    assert.ok(res.warnings.some((w) => w.level === "error" && /Últimos días operativos/.test(w.title)));
    assert.ok(res.warnings.some((w) => w.level === "error" && /puntos de lealtad/.test(w.title)));
});

test("Integración UI: rules.html, rules.js y RuleDetailsModal.js montan el explicador y ayudas en español", () => {
    const html = fs.readFileSync(path.join(frontendDir, "rules.html"), "utf8");
    const rulesJs = fs.readFileSync(path.join(frontendDir, "rules.js"), "utf8");
    const modalJs = fs.readFileSync(path.join(frontendDir, "RuleDetailsModal.js"), "utf8");
    const styles = fs.readFileSync(path.join(frontendDir, "styles.css"), "utf8");

    assert.match(html, /id="ruleCombinationSummary"/);
    assert.match(rulesJs, /explainRuleCombination/);
    assert.match(rulesJs, /renderRuleCombinationSummary/);
    assert.match(rulesJs, /OPERATOR_LABELS_ES/);
    assert.match(rulesJs, /rules__condition-help/);
    assert.match(modalJs, /renderRuleCombinationSummary/);
    assert.match(styles, /\.rules__explainer\s*\{/);
    assert.match(styles, /\.rules__condition-help\s*\{/);
});
