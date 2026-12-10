export const allowedRuleActions = [
    {
        key: "set_category",
        label: "Asignar categoría",
        description:
            "Actualiza la categoría del cliente a un nivel del 1 al 20. Si varias reglas aplican en el mismo evento, prevalece la de mayor prioridad y se evitan ciclos.",
    },
    {
        key: "send_sms",
        label: "Enviar SMS",
        description:
            "Envía un SMS al celular registrado del cliente (vía Contacta.mx) después de confirmar la operación en base de datos.",
    },
    {
        key: "award_points",
        label: "Asignar puntos de lealtad",
        description:
            "Acredita puntos al saldo de lealtad del cliente. No se puede combinar con repetición por tramos acumulados.",
    },
];
// Las reglas persistidas anteriormente conservan su identificador histórico.
const legacyPromotionAction = {
    key: "assign_promotion",
    label: "Asignar promoción (histórica)",
    description:
        "Acción de compatibilidad para reglas antiguas. En reglas nuevas, las promociones y sorteos se vinculan desde el menú Campañas.",
};
export const findRuleAction = (key) => {
    return key === legacyPromotionAction.key ? legacyPromotionAction : allowedRuleActions.find((action) => {
        return action.key === key;
    });
};
