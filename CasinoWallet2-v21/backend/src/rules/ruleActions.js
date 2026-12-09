export const allowedRuleActions = [
    {
        key: "set_category",
        label: "Asignar categoría",
    },
    {
        key: "send_sms",
        label: "Enviar SMS",
    },
    { key: "award_points", label: "Asignar puntos de lealtad" },
];
// Las reglas persistidas anteriormente conservan su identificador histórico.
const legacyPromotionAction = { key: "assign_promotion", label: "Asignar promoción (histórica)" };
export const findRuleAction = (key) => {
    return key === legacyPromotionAction.key ? legacyPromotionAction : allowedRuleActions.find((action) => {
        return action.key === key;
    });
};
