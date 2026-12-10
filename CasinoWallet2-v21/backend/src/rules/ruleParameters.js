export const allowedRuleParameters = [
    {
        key: "birth_date",
        label: "Fecha de nacimiento",
        type: "date",
        group: "client",
        scopeType: "profile",
        description:
            "Fecha de nacimiento registrada en la ficha del cliente (AAAA-MM-DD). Es un dato del perfil y no cambia según el periodo elegido.",
    },
    {
        key: "age",
        label: "Edad (años cumplidos)",
        type: "number",
        group: "client",
        scopeType: "profile",
        description:
            "Edad actual del cliente en años enteros al día operativo del evento según su fecha de nacimiento.",
    },
    {
        key: "gender",
        label: "Género (M o F)",
        type: "text",
        group: "client",
        scopeType: "profile",
        description:
            "Género registrado del cliente: M (masculino) o F (femenino). Es un dato fijo del perfil.",
    },
    {
        key: "registration_date",
        label: "Fecha de registro del cliente",
        type: "date",
        group: "client",
        scopeType: "profile",
        description:
            "Fecha en que se dio de alta al cliente en el casino (AAAA-MM-DD). Útil para campañas de clientes registrados en ciertas fechas.",
    },
    {
        key: "registration_time",
        label: "Hora de registro del cliente",
        type: "time",
        group: "client",
        scopeType: "profile",
        description:
            "Hora local (HH:mm) en que se registró el cliente. Con el operador 'entre' acepta rangos que cruzan medianoche.",
    },
    {
        key: "registration_days",
        label: "Días desde el registro del cliente",
        type: "number",
        group: "client",
        scopeType: "profile",
        description:
            "Días calendario transcurridos desde la fecha de alta del cliente hasta el día operativo del evento (0 = registrado hoy).",
    },
    {
        key: "current_category",
        label: "Categoría actual del cliente (1 a 20)",
        type: "text",
        group: "client",
        scopeType: "profile",
        description:
            "Categoría/nivel vigente del cliente al momento de evaluar la regla (1 al 20). Usa 'dentro de una lista' para aceptar varios niveles (ej. 1,2,3).",
    },
    {
        key: "balance",
        label: "Saldo actual en cartera Balance",
        type: "number",
        group: "client",
        scopeType: "profile",
        perspective: "player",
        description:
            "Saldo real disponible del jugador en su cartera Balance justo al momento del evento. Ejemplo: Balance = 0 detecta cuando el cliente agotó su saldo real.",
    },
    {
        key: "promotion_balance",
        label: "Saldo actual en cartera Promoción",
        type: "number",
        group: "client",
        scopeType: "profile",
        perspective: "player",
        description:
            "Saldo promocional activo/bloqueado que tiene el jugador justo en el instante del evento (no incluye Balance ni Cortesía).",
    },
    {
        key: "promotion_withdrawable_balance",
        label: "Saldo actual de Promoción retirable",
        type: "number",
        group: "client",
        scopeType: "profile",
        perspective: "player",
        description:
            "Ganancias de promociones ya liberadas que el jugador tiene listas para cobrar en caja al momento del evento.",
    },
    {
        key: "courtesy_balance",
        label: "Saldo actual en cartera Cortesía",
        type: "number",
        group: "client",
        scopeType: "profile",
        perspective: "player",
        description:
            "Saldo disponible en la cartera de Cortesía del jugador en el momento exacto del evento.",
    },
    {
        key: "deposit_amount",
        label: "Depósito actual en caja (importe bruto, solo esta operación)",
        type: "number",
        group: "sales",
        scopeType: "event",
        description:
            "Importe bruto recibido ÚNICAMENTE en el depósito que dispara la regla (antes de impuestos o reserva). No suma depósitos previos del cliente.",
    },
    {
        key: "total_deposits",
        label: "Depósitos acumulados en el periodo (importe bruto)",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Suma bruta de todos los depósitos no cancelados (efectivo + tarjeta + dólares) del cliente dentro del periodo seleccionado. Compatible con repetición por tramos y sorteos.",
    },
    {
        key: "deposit_count",
        label: "Cantidad de depósitos en el periodo",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Número total de depósitos válidos (no cancelados) hechos por el cliente dentro del periodo elegido.",
    },
    {
        key: "average_deposit",
        label: "Promedio por depósito en el periodo",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Importe bruto promedio por depósito dentro del periodo (depósitos acumulados ÷ cantidad de depósitos; 0 si no hay depósitos).",
    },
    {
        key: "cash_deposits",
        label: "Depósitos en efectivo acumulados en el periodo",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Suma bruta de depósitos pagados en efectivo (MXN) dentro del periodo seleccionado.",
    },
    {
        key: "card_deposits",
        label: "Depósitos con tarjeta acumulados en el periodo",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Suma bruta de depósitos pagados con tarjeta bancaria dentro del periodo seleccionado.",
    },
    {
        key: "dollar_deposits",
        label: "Depósitos en dólares acumulados en el periodo",
        type: "number",
        group: "sales",
        period: true,
        scopeType: "period",
        description:
            "Suma bruta de depósitos recibidos en dólares registrados en caja dentro del periodo seleccionado.",
    },
    {
        key: "deposit_time",
        label: "Hora del depósito actual",
        type: "time",
        group: "sales",
        scopeType: "event",
        description:
            "Hora local (HH:mm) del depósito que dispara la regla. Con el operador 'entre' soporta horarios nocturnos que cruzan medianoche (ej. 22:00 y 02:00).",
    },
    {
        key: "deposit_weekday",
        label: "Día de la semana del depósito actual (1=Lunes a 7=Domingo)",
        type: "number",
        group: "sales",
        scopeType: "event",
        description:
            "Día de la semana del depósito que dispara la regla: 1=Lunes, 2=Martes, 3=Miércoles, 4=Jueves, 5=Viernes, 6=Sábado, 7=Domingo.",
    },
    {
        key: "last_deposit_date",
        label: "Fecha del último depósito del cliente",
        type: "date",
        group: "sales",
        scopeType: "profile",
        description:
            "Fecha operativa del depósito más reciente del cliente en su historial hasta el momento del evento (AAAA-MM-DD).",
    },
    {
        key: "last_deposit_days",
        label: "Días desde el último depósito",
        type: "number",
        group: "sales",
        scopeType: "profile",
        description:
            "Días calendario transcurridos desde el último depósito del cliente hasta el día operativo del evento (0 = depositó hoy).",
    },
    {
        key: "coin_in",
        label: "Coin In acumulado en el periodo (todas las carteras)",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        description:
            "Total apostado sumando TODAS las sesiones de máquina terminadas dentro del periodo elegido (incluye Balance, Promoción y Cortesía). Diferente a 'Coin In solo de la sesión que acaba de terminar'. Compatible con tramos y sorteos.",
    },
    {
        key: "coin_out",
        label: "Premios (Coin Out) acumulados en el periodo",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        perspective: "player",
        description:
            "Suma total de premios ganados por el jugador en todas las sesiones de máquina terminadas dentro del periodo elegido. No confundir con 'Premios solo de la sesión que acaba de terminar'.",
    },
    {
        key: "machine_win",
        label: "Ganancia del casino en máquina acumulada (Coin In − Coin Out)",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        perspective: "casino",
        description:
            "Resultado acumulado para el CASINO en sesiones terminadas del periodo: Coin In − Coin Out (todas las carteras). Positivo (+) = ganó el casino / perdió el jugador; negativo (−) = ganó el jugador. En sorteos automáticos por tramo, el folio se calcula con los créditos de Balance rotados en sesiones cerradas.",
    },
    {
        key: "games_played",
        label: "Juegos / tiradas acumuladas en el periodo",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        description:
            "Suma total de jugadas o giros registrados en sesiones de máquina terminadas dentro del periodo elegido.",
    },
    {
        key: "session_count",
        label: "Cantidad de sesiones de máquina en el periodo",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        description:
            "Número de sesiones de máquina completadas por el cliente dentro del periodo seleccionado.",
    },
    {
        key: "average_coin_in",
        label: "Coin In promedio por sesión en el periodo",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        description:
            "Promedio apostado por sesión terminada en el periodo (Coin In acumulado ÷ número de sesiones).",
    },
    {
        key: "last_game_date",
        label: "Fecha de la última sesión de máquina",
        type: "date",
        group: "game",
        scopeType: "profile",
        description:
            "Fecha operativa de la sesión de máquina completada más reciente del cliente hasta el evento (AAAA-MM-DD).",
    },
    {
        key: "last_game_days",
        label: "Días desde la última sesión de máquina",
        type: "number",
        group: "game",
        scopeType: "profile",
        description:
            "Días calendario transcurridos desde la última sesión terminada del cliente (útil para detectar reactivación de jugadores inactivos).",
    },
    {
        key: "machine_id",
        label: "ID de la máquina actual",
        type: "number",
        group: "game",
        scopeType: "event",
        description:
            "Número identificador de la máquina donde ocurrió el evento actual (o la última máquina jugada si el evento no proviene de una máquina).",
    },
    {
        key: "machine_count",
        label: "Máquinas distintas jugadas en el periodo",
        type: "number",
        group: "game",
        period: true,
        scopeType: "period",
        description:
            "Cantidad de máquinas diferentes en las que el cliente terminó al menos una sesión dentro del periodo seleccionado.",
    },
    {
        key: "netwin",
        label: "Netwin del casino en caja (depósitos − pagos − jackpots)",
        type: "number",
        group: "financial",
        period: true,
        scopeType: "period",
        perspective: "casino",
        description:
            "Resultado de caja del CASINO en el periodo: Depósitos brutos − Pagos/retiros − Jackpots pagados. Positivo (+) = ganó el casino (o el cliente depositó y aún no retira); negativo (−) = el jugador retiró más de lo que depositó. Nota: no existe evento de retiro en caja.",
    },
    {
        key: "jackpot",
        label: "Jackpots pagados al cliente en el periodo",
        type: "number",
        group: "financial",
        period: true,
        scopeType: "period",
        perspective: "player",
        description:
            "Suma de los pagos de jackpot registrados en caja para el cliente dentro del periodo seleccionado.",
    },
    {
        key: "total_withdrawals",
        label: "Retiros / pagos al cliente acumulados en el periodo",
        type: "number",
        group: "financial",
        period: true,
        scopeType: "period",
        perspective: "player",
        description:
            "Suma total de pagos o devoluciones entregadas al cliente en caja (ventas no canceladas) dentro del periodo seleccionado.",
    },
    {
        key: "promotion_count",
        label: "Promociones recibidas en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Cantidad total de promociones asignadas al cliente dentro del periodo elegido (en cualquier estado).",
    },
    {
        key: "promotion_available_count",
        label: "Promociones disponibles actualmente",
        type: "number",
        group: "promotions",
        scopeType: "profile",
        description:
            "Cantidad de promociones del cliente que hoy están en estado disponible (pendientes de activarse).",
    },
    {
        key: "promotion_active_count",
        label: "Promociones activas actualmente",
        type: "number",
        group: "promotions",
        scopeType: "profile",
        description:
            "Cantidad de promociones activas que tiene el cliente justo ahora (0 = sin promoción activa).",
    },
    {
        key: "promotion_completed_count",
        label: "Promociones completadas en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Cantidad de promociones que el cliente completó (cumplió wagering) dentro del periodo elegido.",
    },
    {
        key: "promotion_expired_count",
        label: "Promociones vencidas en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Cantidad de promociones del cliente que vencieron por fecha/hora dentro del periodo elegido.",
    },
    {
        key: "promotion_canceled_count",
        label: "Promociones canceladas en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Cantidad de promociones del cliente canceladas dentro del periodo elegido.",
    },
    {
        key: "promotion_granted_amount",
        label: "Monto promocional otorgado en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Suma del monto otorgado en promociones asignadas al cliente durante el periodo seleccionado.",
    },
    {
        key: "promotion_remaining_amount",
        label: "Monto promocional restante actual",
        type: "number",
        group: "promotions",
        scopeType: "profile",
        description:
            "Saldo promocional restante que aún le queda por jugar al cliente en sus promociones vigentes.",
    },
    {
        key: "promotion_wagered_amount",
        label: "Monto promocional apostado en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Total apostado con fondos promocionales dentro del periodo seleccionado.",
    },
    {
        key: "promotion_withdrawable_amount",
        label: "Monto promocional retirable actual",
        type: "number",
        group: "promotions",
        scopeType: "profile",
        description:
            "Total de ganancias promocionales liberadas listas para retiro en las asignaciones vigentes del cliente.",
    },
    {
        key: "promotion_winnings",
        label: "Ganancias promocionales acumuladas en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        perspective: "player",
        description:
            "Suma de ganancias obtenidas por el jugador con promociones dentro del periodo seleccionado.",
    },
    {
        key: "promotion_usage_rate",
        label: "Porcentaje de uso de promociones en el periodo (%)",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Porcentaje del monto promocional otorgado que fue jugado dentro del periodo (0 a 100+).",
    },
    {
        key: "last_promotion_date",
        label: "Fecha de la última promoción recibida",
        type: "date",
        group: "promotions",
        scopeType: "profile",
        description:
            "Fecha operativa de la asignación de promoción más reciente del cliente (AAAA-MM-DD).",
    },
    {
        key: "last_promotion_days",
        label: "Días desde la última promoción recibida",
        type: "number",
        group: "promotions",
        scopeType: "profile",
        description:
            "Días calendario transcurridos desde la última promoción recibida por el cliente hasta el evento.",
    },
    {
        key: "promotion_id",
        label: "ID de la promoción del evento actual",
        type: "number",
        group: "promotion_event",
        scopeType: "event",
        description:
            "ID numérico únicamente de la promoción que acaba de disparar este evento (asignada, activada, completada, vencida o cancelada).",
    },
    {
        key: "promotion_name",
        label: "Nombre de la promoción del evento actual",
        type: "text",
        group: "promotion_event",
        scopeType: "event",
        description:
            "Nombre exacto de la promoción que disparó este evento.",
    },
    {
        key: "promotion_amount",
        label: "Monto de la promoción del evento actual",
        type: "number",
        group: "promotion_event",
        scopeType: "event",
        description:
            "Importe original de la promoción específica involucrada en este evento.",
    },
    {
        key: "promotion_status",
        label: "Estado de la promoción del evento actual",
        type: "text",
        group: "promotion_event",
        scopeType: "event",
        description:
            "Estado actual de la promoción involucrada en este evento (available, active, completed, expired o canceled).",
    },
    {
        key: "promotion_assignment_type",
        label: "Tipo de asignación de la promoción actual",
        type: "text",
        group: "promotion_event",
        scopeType: "event",
        description:
            "Origen de la asignación de la promoción del evento (manual por operador o automática por regla/campaña).",
    },
];
/* Las condiciones del evento nunca toman datos de otro depósito o sesión. */
for (const parameter of allowedRuleParameters) {
    if (
        ["deposit_amount", "deposit_time", "deposit_weekday"].includes(
            parameter.key,
        )
    ) {
        parameter.events = ["deposit_created"];
    }
    if (parameter.group === "promotion_event") {
        parameter.events = [
            "promotion_assigned",
            "promotion_activated",
            "promotion_completed",
            "promotion_expired",
            "promotion_canceled",
        ];
    }
}
allowedRuleParameters.push(
    {
        key: "event_weekday",
        label: "Día de la semana operativo del evento (1=Lunes a 7=Domingo)",
        type: "number",
        group: "event",
        scopeType: "event",
        description:
            "Día de la semana de la jornada operativa en que ocurre el evento: 1=Lunes, 2=Martes, 3=Miércoles, 4=Jueves, 5=Viernes, 6=Sábado, 7=Domingo.",
    },
    {
        key: "event_time",
        label: "Hora local en que ocurre el evento",
        type: "time",
        group: "event",
        scopeType: "event",
        description:
            "Hora local (HH:mm) del evento que dispara la regla. Con 'entre' admite rangos que cruzan medianoche (ej. 22:00 y 03:00).",
    },
    {
        key: "session_coin_in",
        label: "Coin In solo de la sesión que acaba de terminar",
        type: "number",
        group: "game",
        scopeType: "event",
        events: ["machine_session_completed"],
        description:
            "Total apostado ÚNICAMENTE en la sesión de máquina que acaba de cerrarse (todas las carteras). No suma sesiones previas del día ni del periodo.",
    },
    {
        key: "session_coin_out",
        label: "Premios (Coin Out) solo de la sesión que acaba de terminar",
        type: "number",
        group: "game",
        scopeType: "event",
        perspective: "player",
        events: ["machine_session_completed"],
        description:
            "Total de premios ganados por el jugador ÚNICAMENTE en la sesión que acaba de cerrarse. No acumula sesiones anteriores.",
    },
    {
        key: "session_machine_win",
        label: "Ganancia del casino solo en esta sesión (Coin In − Coin Out)",
        type: "number",
        group: "game",
        scopeType: "event",
        perspective: "casino",
        events: ["machine_session_completed"],
        description:
            "Resultado para el CASINO únicamente en la sesión que acaba de cerrarse: Coin In − Coin Out. Positivo (+) = ganó el casino / perdió el jugador en esa sesión; negativo (−) = ganó el jugador.",
    },
    {
        key: "campaign_promotion_count",
        label: "Entregas recibidas de esta campaña en el periodo",
        type: "number",
        group: "promotions",
        period: true,
        scopeType: "period",
        description:
            "Número de promociones o beneficios que el cliente ya recibió específicamente de esta campaña dentro del periodo elegido.",
    },
);
export const findRuleParameter = (key) => {
    return allowedRuleParameters.find((parameter) => {
        return parameter.key === key;
    });
};
