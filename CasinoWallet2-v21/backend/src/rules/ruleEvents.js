export const allowedRuleEvents = [
    {
        key: "client_registered",
        label: "Cliente registrado",
        description:
            "Se dispara una sola vez al dar de alta a un cliente nuevo en Registro.",
    },
    {
        key: "deposit_created",
        label: "Depósito realizado (caja)",
        description:
            "Se dispara en cada depósito válido en caja (efectivo, tarjeta o dólares). No se dispara al hacer retiros o pagos en caja.",
    },
    {
        key: "category_changed",
        label: "Categoría modificada",
        description:
            "Se dispara cuando cambia el nivel/categoría del cliente (manualmente o por otra regla). El motor evita ciclos infinitos entre cambios de categoría.",
    },
    {
        key: "machine_session_started",
        label: "Sesión de máquina iniciada",
        description:
            "Se dispara cuando el cliente inicia sesión en una máquina al recibir créditos. En este momento aún no existen resultados finales de la sesión.",
    },
    {
        key: "machine_session_updated",
        label: "Actividad de máquina actualizada",
        description:
            "Se dispara con actualizaciones intermedias mientras una sesión de máquina sigue abierta.",
    },
    {
        key: "machine_session_completed",
        label: "Sesión de máquina terminada",
        description:
            "Se dispara cuando se cierra y confirma una sesión de máquina, ya con Coin In, Coin Out, ganancia de máquina, saldo restante y folios de sorteo actualizados.",
    },
    {
        key: "promotion_assigned",
        label: "Promoción asignada",
        description:
            "Se dispara cuando se asigna una nueva promoción al cliente (manualmente o por una campaña).",
    },
    {
        key: "promotion_activated",
        label: "Promoción activada",
        description:
            "Se dispara cuando una promoción pasa a estado activo y queda disponible para jugarse.",
    },
    {
        key: "promotion_completed",
        label: "Promoción completada",
        description:
            "Se dispara cuando el cliente cumple el requisito de apuesta (wagering) de una promoción y libera sus ganancias.",
    },
    {
        key: "promotion_expired",
        label: "Promoción vencida",
        description:
            "Se dispara cuando una promoción expira por llegar al final de su vigencia.",
    },
    {
        key: "promotion_canceled",
        label: "Promoción cancelada",
        description:
            "Se dispara cuando una promoción asignada al cliente se cancela.",
    },
    {
        key: "jackpot_won",
        label: "Jackpot ganado",
        description:
            "Se dispara cuando se registra el pago de un jackpot al cliente en caja.",
    },
];
export const findRuleEvent = (key) => {
    return allowedRuleEvents.find((event) => {
        return event.key === key;
    });
};
