/* Opciones de captura manual. No decide tasas ni bases legales: conserva las
 * del perfil y únicamente utiliza modos de operación soportados por el motor. */
export const OPERATOR_SIMULATION_FIELDS = Object.freeze({
    operatorGrossDeposits: { id: "fiscal-operator-gross", baseTypes: ["operator_gross_deposits", "operator_net_gaming_revenue"] },
    operatorWithdrawalsGross: { id: "fiscal-operator-withdrawals", baseTypes: ["operator_net_gaming_revenue"] },
    operatorPrizesPaid: { id: "fiscal-operator-prizes", baseTypes: ["operator_prizes_paid"] },
    operatorCoinIn: { id: "fiscal-operator-coin-in", baseTypes: ["operator_coin_in"] },
    operatorMachineWin: { id: "fiscal-operator-machine-win", baseTypes: ["operator_machine_win"] },
});

export function operatorSimulationFields(concepts = []) {
    const bases = new Set(concepts.filter(c => c.taxpayer_role === "operator" && Number(c.enabled) === 1).map(c => c.taxable_base_type));
    return Object.entries(OPERATOR_SIMULATION_FIELDS).filter(([, field]) => field.baseTypes.some(base => bases.has(base)));
}

export function commercialPolicySelection(policies = [], active, preferred) {
    const candidate = preferred ?? active?.id ?? "zero";
    return ["zero", "legacy"].includes(candidate) || policies.some(policy => String(policy.id) === String(candidate))
        ? String(candidate) : "zero";
}

export function withdrawalModeOptions(profile, modes) {
    // En Tamaulipas, el retiro total protege la determinación de premio vs.
    // capital. No se ofrece cambiar esta regla a retiro parcial en la UI.
    return profile?.entity_code === "MX-TAM"
        ? Object.entries(modes || {}).filter(([key]) => key === "full_only")
        : Object.entries(modes || {});
}
