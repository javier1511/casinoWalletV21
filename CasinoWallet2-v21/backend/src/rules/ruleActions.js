export const allowedRuleActions = [
    {
        key: "set_category",
        label: "Asignar categoría",
    },
    {
        key: "assign_promotion",
        label: "Asignar promoción",
    },
    {
        key: "send_sms",
        label: "Enviar SMS",
    },
];
export const findRuleAction = (key) => {
    return allowedRuleActions.find((action) => {
        return action.key === key;
    });
};
