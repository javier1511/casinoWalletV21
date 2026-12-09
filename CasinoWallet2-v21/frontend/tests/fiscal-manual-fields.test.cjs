const test = require("node:test");
const assert = require("node:assert/strict");

test("reserva fiscal simulada usa cero si no hay política activa o selección expresa", async () => {
    const { commercialPolicySelection } = await import("../FiscalManualFields.js");
    const policies = [{ id: 5, status: "draft" }, { id: 7, status: "active" }];
    assert.equal(commercialPolicySelection(policies, null), "zero");
    assert.equal(commercialPolicySelection(policies, { id: 7 }), "7");
    assert.equal(commercialPolicySelection(policies, { id: 7 }, 5), "5");
    assert.equal(commercialPolicySelection(policies, null, "legacy"), "legacy");
    assert.equal(commercialPolicySelection(policies, null, 999), "zero");
});

test("la política de retiro de Tamaulipas sólo ofrece retiro total", async () => {
    const { withdrawalModeOptions } = await import("../FiscalManualFields.js");
    const modes = { full_or_prize_only: "Retiro total o sólo premio", full_only: "Sólo retiro total" };
    assert.deepEqual(withdrawalModeOptions({ entity_code: "MX-TAM", withdrawal_rule_mode: "full_or_prize_only" }, modes), [["full_only", "Sólo retiro total"]]);
    assert.deepEqual(withdrawalModeOptions({ entity_code: "OTHER" }, modes), Object.entries(modes));
});

test("simulador por periodo sólo expone métricas de conceptos habilitados del operador", async () => {
    const { operatorSimulationFields } = await import("../FiscalManualFields.js");
    const base = { taxpayer_role: "operator", enabled: 1, taxable_base_type: "operator_net_gaming_revenue" };
    assert.deepEqual(operatorSimulationFields([base, base, { ...base, enabled: 0, taxable_base_type: "operator_machine_win" }]).map(([key]) => key), ["operatorGrossDeposits", "operatorWithdrawalsGross"]);
    assert.deepEqual(operatorSimulationFields([{ ...base, taxpayer_role: "participant" }]), []);
    assert.deepEqual(operatorSimulationFields([{ ...base, taxable_base_type: "operator_coin_in" }]).map(([key]) => key), ["operatorCoinIn"]);
});
