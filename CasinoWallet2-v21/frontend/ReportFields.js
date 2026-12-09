/* =========================================================
   CAMPOS DE REPORTES

   Diccionario de presentación: identifica el campo SQL/API.
   No cambia nombres de base de datos ni calcula movimientos.
========================================================= */
export const reportFieldLabels = {
    id: "ID",
    machine_id: "ID de máquina",
    client_id: "ID de cliente",
    client_promotion_id: "ID de asignación promocional",
    machine_session_id: "ID de sesión de máquina",
    card_uid: "Tarjeta RFID",
    business_date: "Fecha operativa",
    status: "Estado",
    coin_in_amount: "Total apostado · Coin in",
    coin_out_amount: "Premios del juego · Coin out",
    machine_win: "Resultado neto de la máquina",
    cashout_amount: "Importe recuperado al cerrar",
    cashout_transaction_id: "ID de transacción de retiro",
    promotion_replay_version: "Versión de reutilización promocional",
    denomination: "Denominación de juego",
    sas_denomination_code: "Código de denominación SAS",
    had_incident: "Tuvo incidencia",
    reconciliation_status: "Estado de conciliación",
    resolution_kind: "Tipo de resolución",
    incident_started_at: "Inicio de incidencia",
    incident_resolved_at: "Resolución de incidencia",
    source_issue: "Causa de la incidencia",
    automatic_closure_status: "Recuperación del cierre",
    meter_delivery_status: "Entrega de lecturas SAS",
    last_incident_code: "Último código de incidencia",
    administrative_return_amount: "Devolución administrativa",
    administrative_resolution_id: "ID de resolución administrativa",
    observed_accounting_value: "Unidad contable observada",
    observed_metrics_status: "Calidad de indicadores observados",
    observed_at: "Fecha y hora de observación",
    started_date: "Fecha real de inicio",
    started_time: "Hora de inicio",
    ended_date: "Fecha real de cierre",
    ended_time: "Hora de cierre",
    created_date: "Fecha real de creación",
    created_time: "Hora de creación",
    updated_date: "Fecha real de actualización",
    updated_time: "Hora de actualización",
    created_at: "Creado · fecha y hora",
    updated_at: "Actualizado · fecha y hora",
    name: "Nombre",
    nombre: "Nombre",
    primer_apellido: "Primer apellido",
    segundo_apellido: "Segundo apellido",
    registro: "Fecha operativa de registro",
    hora: "Hora de registro",
    nacimiento: "Fecha de nacimiento",
    genero: "Género",
    celular: "Celular",
    email: "Correo electrónico",
    category: "Categoría",
    curp: "CURP",
    user_id: "ID de usuario",
    username: "Usuario",
    usuario: "Usuario",
    session_id: "ID de sesión",
    cashier_session_id: "ID de sesión de caja",
    business_day_id: "ID de día operativo",
    cashier_type: "Tipo de empleado",
    fondo: "Fondo de caja",
    efectivo: "Ventas en efectivo",
    tarjeta: "Ventas con tarjeta",
    reposicion_tarjeta: "Reposición de tarjeta",
    dolares: "Ventas en dólares",
    promocion: "Promoción otorgada",
    cortesia: "Cortesía otorgada",
    pago: "Pagos totales",
    pago_balance: "Pago de balance",
    pago_promotion_withdrawable: "Pago de promoción retirable",
    pago_courtesy: "Pago de cortesía",
    jackpot: "Jackpot pagado",
    netwin: "Resultado neto de caja",
    enCaja: "Importe en caja",
    totalVentas: "Total de ventas",
    ultima_compra: "Última compra · fecha operativa",
    gateway_id: "ID de gateway",
    machine_code: "Código de máquina",
    zone: "Zona",
    manufacturer: "Fabricante",
    model: "Modelo",
    serial_number: "Número de serie",
    protocol: "Protocolo",
    connection_type: "Tipo de conexión",
    connection_version: "Versión de conexión",
    connection_config: "Configuración de conexión",
    sas_online: "SAS en línea",
    sas_address: "Dirección SAS",
    door_open: "Puerta abierta",
    sas_last_event_code: "Código del último evento SAS",
    sas_last_event_name: "Último evento SAS",
    sas_last_event_at: "Fecha y hora del último evento SAS",
    sas_last_seen_at: "Última comunicación SAS",
    gateway_device_id: "Dispositivo del gateway",
    gateway_name: "Nombre del gateway",
    gateway_connection_status: "Estado de conexión del gateway",
    month: "Mes operativo",
    sessions: "Sesiones",
    clients: "Clientes únicos",
    machines: "Máquinas",
    games: "Giros liquidados",
    play_time: "Tiempo jugado",
    play_time_seconds: "Tiempo jugado · segundos",
    durationSeconds: "Duración · segundos",
    last_visit: "Última sesión · fecha y hora",
    visits: "Días operativos de visita",
    loaded: "Total cargado",
    wagered: "Apuestas liquidadas",
    won: "Premios liquidados",
    net: "Resultado neto de máquina",
    returned: "Importe devuelto",
    pending: "Carga pendiente",
    unsettled: "Sesiones sin liquidar",
    client_name: "Nombre del cliente",
    machine_name: "Nombre de máquina",
    incidentHistory: "Historial de incidencia",
    incident_history: "Historial de incidencia",
    metricsStatus: "Calidad de los datos",
    pending_amount: "Importe pendiente",
    review: "Sesiones en revisión",
    active: "Sesiones activas",
    connected: "Máquinas conectadas",
    occupied: "Máquinas ocupadas",
    stale: "Máquinas sin datos recientes",
    promotion_id: "ID de campaña promocional",
    promotion_name: "Nombre de promoción",
    promotion_description: "Descripción de promoción",
    granted_amount: "Importe promocional otorgado",
    remaining_amount: "Requisito de apuesta pendiente",
    wagered_amount: "Wagering confirmado",
    withdrawable_amount: "Importe retirable de la asignación",
    gross_winnings_amount: "Ganancias promocionales acumuladas",
    locked_winnings_amount: "Ganancias bloqueadas jugables",
    released_winnings_amount: "Ganancias liberadas",
    forfeited_winnings_amount: "Ganancias confiscadas",
    winnings_status: "Estado de ganancias",
    expired_remaining_amount: "Capital confiscado al vencer",
    expired_withdrawable_amount: "Importe retirable confiscado al vencer",
    assignment_type: "Origen de asignación",
    assigned_by_user_id: "ID del usuario que asignó",
    valid_from_date: "Primer día operativo válido",
    valid_until_date: "Último día operativo válido",
    valid_from_time: "Hora inicial de campaña",
    valid_until_time: "Hora final de campaña",
    delivery_mode: "Modalidad de entrega",
    auto_activate: "Activación automática",
    forfeit_on_expiry: "Confiscar al vencer",
    reuse_locked_winnings: "Ganancias bloqueadas jugables",
    day: "Fecha operativa",
    registrations: "Clientes registrados",
    totalClientes: "Clientes registrados",
    total: "Total",
    occurrences: "Días incluidos",
    average: "Promedio por día",
    hour: "Hora real",
    balance: "Saldo de balance",
    promotion_balance: "Capital promocional disponible",
    promotion_withdrawable_balance: "Saldo promocional retirable",
    courtesy_balance: "Saldo de cortesía",
    opening_time: "Hora de apertura",
    closing_time: "Hora de cierre",
    fecha_real: "Fecha real de registro",
    hora_real: "Hora real de registro",
    balance_used: "Cargado desde balance",
    balance_coin_in_amount: "Apuestas con balance",
    balance_machine_win: "Principal consumido de balance",
    balance_winnings: "Premios generados con balance",
    balance_loaded: "Cargado desde balance",
    balance_wagered: "Apuestas con balance",
    balance_won: "Premios generados con balance",
    balance_returned: "Devuelto a balance",
    initial_balance: "Saldo inicial · balance",
    final_balance: "Saldo final · balance",
    promotion_used: "Cargado desde promoción",
    promotion_coin_in_amount: "Apuestas con promoción",
    promotion_machine_win: "Principal consumido de promoción",
    promotion_winnings: "Premios generados con promoción",
    promotion_loaded: "Cargado desde promoción",
    promotion_wagered: "Apuestas con promoción",
    promotion_won: "Premios generados con promoción",
    promotion_returned: "Devuelto a promoción",
    initial_promotion_balance: "Saldo inicial · promoción",
    final_promotion_balance: "Saldo final · promoción",
    promotion_withdrawable_used: "Cargado desde promoción retirable",
    promotion_withdrawable_coin_in_amount: "Apuestas con promoción retirable",
    promotion_withdrawable_machine_win:
        "Principal consumido de promoción retirable",
    promotion_withdrawable_winnings:
        "Premios generados con promoción retirable",
    promotion_withdrawable_loaded: "Cargado desde promoción retirable",
    promotion_withdrawable_wagered: "Apuestas con promoción retirable",
    promotion_withdrawable_won: "Premios generados con promoción retirable",
    promotion_withdrawable_returned: "Devuelto a promoción retirable",
    initial_promotion_withdrawable_balance:
        "Saldo inicial · promoción retirable",
    final_promotion_withdrawable_balance: "Saldo final · promoción retirable",
    courtesy_used: "Cargado desde cortesía",
    courtesy_coin_in_amount: "Apuestas con cortesía",
    courtesy_machine_win: "Principal consumido de cortesía",
    courtesy_winnings: "Premios generados con cortesía",
    courtesy_loaded: "Cargado desde cortesía",
    courtesy_wagered: "Apuestas con cortesía",
    courtesy_won: "Premios generados con cortesía",
    courtesy_returned: "Devuelto a cortesía",
    initial_courtesy_balance: "Saldo inicial · cortesía",
    final_courtesy_balance: "Saldo final · cortesía",
    promotion_locked_used: "Cargado desde ganancias bloqueadas",
    promotion_locked_coin_in_amount: "Apuestas con ganancias bloqueadas",
    promotion_locked_machine_win: "Principal consumido de ganancias bloqueadas",
    promotion_locked_winnings: "Premios generados con ganancias bloqueadas",
    promotion_locked_loaded: "Cargado desde ganancias bloqueadas",
    promotion_locked_wagered: "Apuestas con ganancias bloqueadas",
    promotion_locked_won: "Premios generados con ganancias bloqueadas",
    promotion_locked_returned: "Devuelto a ganancias bloqueadas",
    initial_promotion_locked_balance: "Saldo inicial · ganancias bloqueadas",
    final_promotion_locked_balance: "Saldo final · ganancias bloqueadas",
    coin_in_start: "Contador de apuestas · inicial",
    coin_in_end: "Contador de apuestas · final",
    coin_in_delta: "Contador de apuestas · diferencia",
    coin_out_start: "Contador de premios · inicial",
    coin_out_end: "Contador de premios · final",
    coin_out_delta: "Contador de premios · diferencia",
    games_played_start: "Contador de giros · inicial",
    games_played_end: "Contador de giros · final",
    games_played_delta: "Contador de giros · diferencia",
    observed_coin_in_amount: "Total apostado · Coin in · observado",
    observed_coin_out_amount: "Premios del juego · Coin out · observado",
    observed_machine_win: "Resultado neto de la máquina · observado",
    observed_coin_in_end: "Contador de apuestas · final · observado",
    observed_coin_in_delta: "Contador de apuestas · diferencia · observado",
    observed_coin_out_end: "Contador de premios · final · observado",
    observed_coin_out_delta: "Contador de premios · diferencia · observado",
    observed_games_played_end: "Contador de giros · final · observado",
    observed_games_played_delta: "Contador de giros · diferencia · observado",
    assigned_date: "Asignación · fecha operativa",
    assigned_time: "Asignación · hora",
    activated_date: "Activación · fecha operativa",
    activated_time: "Activación · hora",
    deactivated_date: "Desactivación · fecha operativa",
    deactivated_time: "Desactivación · hora",
    completed_date: "Finalización · fecha operativa",
    completed_time: "Finalización · hora",
    expired_date: "Vencimiento · fecha operativa",
    expired_time: "Vencimiento · hora",
    cancelled_date: "Cancelación · fecha operativa",
    cancelled_time: "Cancelación · hora",
    winnings_released_date: "Liberación de ganancias · fecha operativa",
    winnings_released_time: "Liberación de ganancias · hora",
    cancellation_reason: "Motivo de cancelación",
};
export const fieldLabel = (field) => {
    return reportFieldLabels[field] || field || "Dato";
};
const moneyFields = new Set([
    "balance",
    "promotion_balance",
    "promotion_withdrawable_balance",
    "courtesy_balance",
    "fondo",
    "efectivo",
    "tarjeta",
    "reposicion_tarjeta",
    "dolares",
    "promocion",
    "cortesia",
    "pago",
    "pago_balance",
    "pago_promotion_withdrawable",
    "pago_courtesy",
    "withdrawal_refund",
    "withdrawal_prize",
    "withdrawal_federal",
    "withdrawal_state",
    "withdrawal_tax_total",
    "withdrawal_unclassified",
    "withdrawal_net",
    "withdrawal_origin_gross",
    "withdrawal_origin_redeemable",
    "jackpot",
    "netwin",
    "enCaja",
    "totalVentas",
    "loaded",
    "wagered",
    "won",
    "net",
    "returned",
    "pending",
    "pending_amount",
    "denomination",
    "observed_accounting_value",
]);
const numberFields = new Set([
    "withdrawal_origin_unknown_count",
    "sessions",
    "clients",
    "machines",
    "games",
    "play_time_seconds",
    "durationSeconds",
    "visits",
    "unsettled",
    "review",
    "active",
    "connected",
    "occupied",
    "stale",
    "registrations",
    "totalClientes",
    "total",
    "occurrences",
    "average",
    "hour",
]);
const booleanFields = new Set([
    "sas_online",
    "door_open",
    "had_incident",
    "auto_activate",
    "forfeit_on_expiry",
    "reuse_locked_winnings",
]);
export const reportStates = {
    operator: "Por operador",
    rule_manual: "Por campaña con confirmación",
    rule_automatic: "Automática por campaña",
    active: "Activa",
    completed: "Completada",
    cancelled: "Cancelada",
    inactive: "Inactiva",
    available: "Disponible",
    expired: "Vencida",
    needs_review: "En revisión",
    pending: "Pendiente",
    processing: "En proceso",
    failed: "Fallida",
    resolved: "Resuelta",
    none: "Sin incidencia",
    normal: "Cierre normal",
    administrative_attribution: "Atribución administrativa",
    evidence_recovery: "Recuperación con evidencia verificada",
    provisional: "Provisional",
    provisional_opening_unit: "Provisional · unidad de apertura",
    settled: "Liquidada",
    unverified: "Sin verificar",
    connected: "Conectada",
    disconnected: "Desconectada",
    maintenance: "En mantenimiento",
    disabled: "Deshabilitada",
    not_configured: "Sin configurar",
    error: "Error",
};
export const fieldType = (field) => {
    if (!field) {
        return "text";
    }
    if (field === "id" || /(?:_id|Id)$/.test(field)) {
        return "text";
    }
    if (booleanFields.has(field)) {
        return "boolean";
    }
    if (
        numberFields.has(field) ||
        /(?:_start|_end|_delta|_seconds)$/.test(field)
    ) {
        return "number";
    }
    if (
        moneyFields.has(field) ||
        /(?:_amount|_used|_winnings|_machine_win|_loaded|_wagered|_won|_returned)$/.test(
            field,
        ) ||
        /^(?:initial|final)_/.test(field) ||
        field === "machine_win" ||
        field === "observed_machine_win"
    ) {
        return "money";
    }
    if (
        /(?:_date)$/.test(field) ||
        ["registro", "nacimiento", "business_date", "day"].includes(field)
    ) {
        return "date";
    }
    return "text";
};
export const formatReportValue = (field, value) => {
    if (value == null || value === "") {
        return "Sin registrar";
    }
    const type = fieldType(field);
    if (type === "boolean") {
        if (Number(value) === 1) {
            return "Sí";
        } else {
            if (Number(value) === 0) {
                return "No";
            } else {
                return String(value);
            }
        }
    }
    if (
        (type === "money" || type === "number") &&
        Number.isFinite(Number(value))
    ) {
        return new Intl.NumberFormat(
            "es-MX",
            type === "money"
                ? {
                      style: "currency",
                      currency: "MXN",
                  }
                : {
                      maximumFractionDigits: 2,
                  },
        ).format(Number(value));
    }
    if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
        const [year, month, day] = String(value).split("-");
        return `${day}/${month}/${year}`;
    }
    if (/(?:status|state|resolution_kind)$/i.test(field)) {
        return reportStates[value] || String(value);
    }
    if (typeof value === "object") {
        return JSON.stringify(value, null, 2);
    }
    return String(value);
};

/* Escapa texto para las plantillas HTML explícitas de las filas. */
export const escapeReportText = (value) => {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
};
