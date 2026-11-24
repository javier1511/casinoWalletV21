export const allowedRuleEvents = [
    {
        key: "client_registered",
        label: "Cliente registrado",
    },
    {
        key: "deposit_created",
        label: "Depósito realizado",
    },
    {
        key: "category_changed",
        label: "Categoría modificada",
    },
    {
        key: "machine_session_started",
        label: "Sesión de máquina iniciada",
    },
    {
        key: "machine_session_updated",
        label: "Actividad de máquina actualizada",
    },
    {
        key: "machine_session_completed",
        label: "Sesión de máquina terminada",
    },
    {
        key: "promotion_assigned",
        label: "Promoción asignada",
    },
    {
        key: "promotion_activated",
        label: "Promoción activada",
    },
    {
        key: "promotion_completed",
        label: "Promoción completada",
    },
    {
        key: "promotion_expired",
        label: "Promoción vencida",
    },
    {
        key: "promotion_canceled",
        label: "Promoción cancelada",
    },
    {
        key: "jackpot_won",
        label: "Jackpot ganado",
    },
];
export const findRuleEvent = (key) => {
    return allowedRuleEvents.find((event) => {
        return event.key === key;
    });
};
