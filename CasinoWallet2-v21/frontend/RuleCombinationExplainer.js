/* =========================================================
   EXPLICADOR EN VIVO DE REGLAS Y COMBINACIONES (ESPAÑOL)

   Traduce la configuración actual del editor (o una regla guardada)
   en una explicación clara, sin ambigüedades y en español de:
   - Cuándo se dispara (evento)
   - Qué periodo acumula y qué datos ignoran el periodo
   - Qué exige cada condición (lógica Y, perspectiva casino vs. jugador)
   - Cómo se repite el beneficio con ejemplo numérico real
   - Qué efecto exacto tendrán las acciones o campañas vinculadas
   - Advertencias y errores de compatibilidad antes de guardar
========================================================= */

export const OPERATOR_LABELS_ES = {
    "=": "= (igual a)",
    "!=": "!= (distinto de)",
    ">": "> (mayor que)",
    ">=": ">= (mayor o igual que)",
    "<": "< (menor que)",
    "<=": "<= (menor o igual que)",
    between: "between (entre dos valores)",
    in: "in (dentro de una lista)",
    not_in: "not_in (fuera de una lista)",
};

export const OPERATOR_PHRASES_ES = {
    "=": "sea igual a",
    "!=": "sea distinto de",
    ">": "sea mayor que",
    ">=": "sea mayor o igual que",
    "<": "sea menor que",
    "<=": "sea menor o igual que",
    between: "esté entre",
    in: "esté dentro de la lista",
    not_in: "no esté dentro de la lista",
};

export const SCOPE_TYPE_LABELS_ES = {
    period: "Acumulado del periodo",
    event: "Solo este evento",
    profile: "Foto actual del cliente",
};

export const DEFAULT_OPERATORS_BY_TYPE = {
    number: ["=", "!=", ">", ">=", "<", "<=", "between", "in", "not_in"],
    date: ["=", "!=", ">", ">=", "<", "<=", "between"],
    time: ["=", "!=", ">", ">=", "<", "<=", "between"],
    text: ["=", "!=", "in", "not_in"],
};

const WEEKDAY_NAMES_ES = {
    1: "Lunes",
    2: "Martes",
    3: "Miércoles",
    4: "Jueves",
    5: "Viernes",
    6: "Sábado",
    7: "Domingo",
};

const CURRENCY_PARAMETERS = new Set([
    "balance",
    "promotion_balance",
    "promotion_withdrawable_balance",
    "courtesy_balance",
    "deposit_amount",
    "total_deposits",
    "average_deposit",
    "cash_deposits",
    "card_deposits",
    "dollar_deposits",
    "coin_in",
    "coin_out",
    "machine_win",
    "average_coin_in",
    "session_coin_in",
    "session_coin_out",
    "session_machine_win",
    "netwin",
    "jackpot",
    "total_withdrawals",
    "promotion_granted_amount",
    "promotion_remaining_amount",
    "promotion_wagered_amount",
    "promotion_withdrawable_amount",
    "promotion_winnings",
    "promotion_amount",
]);

const WEEKDAY_PARAMETERS = new Set(["deposit_weekday", "event_weekday"]);
const GENDER_PARAMETERS = new Set(["gender", "genero"]);
const PERCENT_PARAMETERS = new Set(["promotion_usage_rate"]);
const THRESHOLD_BASE_LABELS = {
    total_deposits: "Depósitos acumulados en el periodo (importe bruto)",
    coin_in: "Coin In acumulado en el periodo (todas las carteras)",
    machine_win:
        "Ganancia del casino en máquina acumulada (o créditos Balance rotados en sorteos)",
};

const RAFFLE_EVENT_BY_BASE = {
    total_deposits: "deposit_created",
    coin_in: "machine_session_completed",
    machine_win: "machine_session_completed",
};

const CUMULATIVE_SINGLE_PAIRS = [
    {
        cumulative: "coin_in",
        single: "session_coin_in",
        label: "Coin In acumulado vs. Coin In de esta sesión",
        explanation:
            "No están repetidos: 'Coin In acumulado en el periodo' suma TODAS las sesiones terminadas del periodo, mientras que 'Coin In solo de la sesión que acaba de terminar' exige un mínimo únicamente en la sesión que cerró ahora.",
    },
    {
        cumulative: "coin_out",
        single: "session_coin_out",
        label: "Premios acumulados vs. Premios de esta sesión",
        explanation:
            "No están repetidos: 'Premios acumulados en el periodo' suma todas las sesiones terminadas del periodo, mientras que 'Premios solo de la sesión que acaba de terminar' mide únicamente la sesión recién cerrada.",
    },
    {
        cumulative: "machine_win",
        single: "session_machine_win",
        label: "Ganancia del casino acumulada vs. de esta sesión",
        explanation:
            "No están repetidos: uno mide Coin In − Coin Out acumulado en todo el periodo y el otro mide únicamente el resultado de la sesión que acaba de cerrar.",
    },
    {
        cumulative: "total_deposits",
        single: "deposit_amount",
        label: "Depósitos acumulados vs. depósito actual",
        explanation:
            "No están repetidos: 'Depósitos acumulados' suma todos los depósitos brutos del periodo y 'Depósito actual en caja' valida el monto únicamente del depósito que dispara esta evaluación.",
    },
];

const formatMoney = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return String(value ?? "");
    }
    const formatted = Math.abs(number).toLocaleString("es-MX", {
        minimumFractionDigits: Number.isInteger(number) ? 0 : 2,
        maximumFractionDigits: 2,
    });
    return number < 0 ? `-$${formatted}` : `$${formatted}`;
};

const formatPlainNumber = (value) => {
    const number = Number(value);
    if (!Number.isFinite(number)) {
        return String(value ?? "");
    }
    return number.toLocaleString("es-MX", {
        maximumFractionDigits: 2,
    });
};

const parseListItems = (raw) => {
    const text = String(raw ?? "").trim();
    if (!text) return [];
    if (text.startsWith("[") && text.endsWith("]")) {
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) {
                return parsed.map((item) => String(item).trim()).filter(Boolean);
            }
        } catch {
            // Fallback a separación por comas
        }
    }
    return text
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
};

const formatSingleValue = (parameterKey, rawValue) => {
    const text = String(rawValue ?? "").trim();
    if (text === "") {
        return "(sin definir)";
    }
    if (WEEKDAY_PARAMETERS.has(parameterKey)) {
        const day = Number(text);
        if (WEEKDAY_NAMES_ES[day]) {
            return `${WEEKDAY_NAMES_ES[day]} (${day})`;
        }
        return text;
    }
    if (GENDER_PARAMETERS.has(parameterKey)) {
        const upper = text.toUpperCase();
        if (upper === "M") return "Masculino (M)";
        if (upper === "F") return "Femenino (F)";
        return text;
    }
    if (CURRENCY_PARAMETERS.has(parameterKey) && !Number.isNaN(Number(text))) {
        return formatMoney(Number(text));
    }
    if (PERCENT_PARAMETERS.has(parameterKey) && !Number.isNaN(Number(text))) {
        return `${formatPlainNumber(Number(text))}%`;
    }
    return text;
};

const formatConditionValues = (parameterKey, operator, value, secondValue) => {
    if (operator === "in" || operator === "not_in") {
        const items = parseListItems(value);
        if (!items.length) {
            return "(lista vacía)";
        }
        return items
            .map((item) => formatSingleValue(parameterKey, item))
            .join(", ");
    }
    if (operator === "between") {
        const first = formatSingleValue(parameterKey, value);
        const second = formatSingleValue(parameterKey, secondValue);
        return `${first} y ${second}`;
    }
    return formatSingleValue(parameterKey, value);
};

const isMidnightCrossingTime = (type, operator, value, secondValue) => {
    if (type !== "time" || operator !== "between") return false;
    const first = String(value ?? "").trim();
    const second = String(secondValue ?? "").trim();
    if (!first || !second) return false;
    return first > second;
};

export const getParameterScopeType = (definition) => {
    if (!definition) return "profile";
    if (definition.scopeType) return definition.scopeType;
    if (definition.period) return "period";
    if (Array.isArray(definition.events) && definition.events.length > 0) {
        return "event";
    }
    return "profile";
};

const buildCasinoPerspectiveHint = (parameterKey, operator, rawValue) => {
    if (!["netwin", "machine_win", "session_machine_win"].includes(parameterKey)) {
        return null;
    }
    const numeric = Number(rawValue);
    const hasNumeric = rawValue !== "" && rawValue != null && Number.isFinite(numeric);
    const isNetwin = parameterKey === "netwin";
    const subject = isNetwin
        ? "en caja (depósitos − pagos − jackpots)"
        : parameterKey === "session_machine_win"
          ? "en la sesión que cerró (Coin In − Coin Out)"
          : "en máquinas durante el periodo (Coin In − Coin Out)";

    if (hasNumeric && (operator === ">=" || operator === ">")) {
        if (numeric > 0) {
            return `Perspectiva del CASINO: exige que el casino esté ganando ${operator === ">" ? "más de" : "al menos"} ${formatMoney(numeric)} ${subject} (es decir, que el jugador lleve ese monto en contra).`;
        }
        if (numeric === 0) {
            return `Perspectiva del CASINO: se cumple cuando el resultado del casino ${subject} es ${operator === ">" ? "positivo (el jugador va perdiendo)" : "cero o positivo (el casino no va perdiendo)"}.`;
        }
    }
    if (hasNumeric && (operator === "<=" || operator === "<")) {
        if (numeric <= 0) {
            return `Perspectiva del CASINO: un valor negativo significa que el JUGADOR va ganando ${numeric < 0 ? `${operator === "<" ? "más de" : "al menos"} ${formatMoney(Math.abs(numeric))}` : ""} ${subject}.`;
        }
    }
    return `Perspectiva del CASINO: positivo (+) = a favor del casino (pérdida del jugador); negativo (−) = ganancia neta del jugador ${subject}.`;
};

export const formatConditionInSpanish = (condition, definition) => {
    const key = condition?.parameter || "";
    const operator = condition?.operator || "";
    const value = condition?.value ?? "";
    const secondValue = condition?.second_value ?? "";
    const label = definition?.label || key || "Parámetro sin seleccionar";
    const scopeType = getParameterScopeType(definition);
    const scopeLabel = SCOPE_TYPE_LABELS_ES[scopeType] || "Dato del cliente";
    const phrase = OPERATOR_PHRASES_ES[operator] || operator || "cumpla";
    const formattedValues = formatConditionValues(key, operator, value, secondValue);
    const midnightCrossing = isMidnightCrossingTime(
        definition?.type,
        operator,
        value,
        secondValue,
    );

    let summary = `${label} ${phrase} ${formattedValues}`;
    if (midnightCrossing) {
        summary += " (rango nocturno que cruza medianoche)";
    }

    const detailParts = [];
    const perspectiveHint = buildCasinoPerspectiveHint(key, operator, value);
    if (perspectiveHint) {
        detailParts.push(perspectiveHint);
    } else if (definition?.description) {
        detailParts.push(definition.description);
    }
    if (midnightCrossing) {
        detailParts.push(
            `Se cumple desde las ${String(value).trim()} hasta las 23:59 y de las 00:00 hasta las ${String(secondValue).trim()}.`,
        );
    }

    const missingValue =
        String(value).trim() === "" ||
        (operator === "between" && String(secondValue).trim() === "");

    return {
        parameter: key,
        label,
        summary,
        detail: detailParts.join(" "),
        scopeType,
        scopeLabel,
        perspective: definition?.perspective || "neutral",
        missingValue,
    };
};

const explainPeriod = (rule, hasPeriodConditions) => {
    const scope = rule?.analysis_scope || "history";
    const days = rule?.analysis_days;
    const periodNote = hasPeriodConditions
        ? ""
        : " Nota: tus condiciones actuales no usan parámetros acumulados por periodo (solo miden el evento actual o la foto del cliente), por lo que este periodo afectará sobre todo el límite de repetición y entregas.";

    switch (scope) {
        case "business_day":
            return {
                title: "Solo la jornada operativa del evento",
                text: `Acumula únicamente los movimientos del mismo día operativo en que ocurre el evento (incluso si la jornada continúa después de medianoche).${periodNote}`,
            };
        case "last_days": {
            const validDays = Number.isInteger(Number(days)) && Number(days) >= 1;
            const n = validDays ? Number(days) : null;
            return {
                title: n
                    ? `Últimos ${n} día(s) operativo(s)`
                    : "Últimos días operativos (falta indicar cuántos)",
                text: n
                    ? `Suma el día operativo del evento más los ${n - 1} días operativos anteriores (${n} días en total, ambos extremos incluidos).${periodNote}`
                    : "Debes indicar cuántos días operativos incluir (mínimo 1; 1 equivale solo al día del evento).",
            };
        }
        case "campaign":
            return {
                title: "Desde que comenzó la campaña",
                text: `Suma los movimientos ocurridos desde la fecha/hora de inicio de la campaña vinculada hasta el evento actual. Esta regla solo evaluará este periodo cuando esté asociada a una campaña activa en Campañas.${periodNote}`,
            };
        case "since_activation":
            return {
                title: "Desde que se creó esta regla",
                text: `Cuenta únicamente los movimientos ocurridos después de la fecha y hora exacta en que se guarde esta regla; excluye todo el historial previo.${periodNote}`,
            };
        case "history":
        default:
            return {
                title: "Todo el historial del cliente",
                text: `Suma todos los movimientos históricos del cliente desde su registro hasta el momento del evento.${periodNote}`,
            };
    }
};

const explainRecurrence = (rule) => {
    const recurrence = rule?.recurrence || "per_event";
    const maxGrants =
        rule?.max_grants !== null &&
        rule?.max_grants !== "" &&
        rule?.max_grants !== undefined &&
        Number.isFinite(Number(rule.max_grants))
            ? Number(rule.max_grants)
            : null;
    const limitText = maxGrants
        ? ` Con tope máximo de ${maxGrants} entrega(s) por cliente dentro del periodo (y por campaña).`
        : " Sin tope máximo adicional por cliente dentro del periodo.";

    if (recurrence === "once_per_period") {
        return {
            title: "Una entrega por cliente dentro del periodo",
            text: `Aunque el cliente siga cumpliendo la regla en eventos posteriores, recibirá el beneficio solo una vez dentro del periodo configurado.${maxGrants ? ` Límite configurado: ${maxGrants}.` : ""}`,
            example:
                "Ejemplo: si cumple hoy en su primer evento recibe 1 entrega; si vuelve a cumplir más tarde dentro del mismo periodo ya no se repite.",
        };
    }

    if (recurrence === "per_threshold") {
        const baseKey = rule?.threshold_parameter || "";
        const baseName =
            THRESHOLD_BASE_LABELS[baseKey] ||
            "la métrica acumulativa seleccionada";
        const amount = Number(rule?.threshold_amount);
        const hasAmount = Number.isFinite(amount) && amount > 0;
        if (!hasAmount) {
            return {
                title: "Por cada nuevo tramo acumulado (falta importe del tramo)",
                text: `Entregará 1 beneficio/folio cada vez que el acumulado de ${baseName} cruce un nuevo múltiplo del importe del tramo.${limitText}`,
                example:
                    "Define un 'Importe de cada tramo' mayor a 0 (ej. 500 o 1000) para ver el cálculo paso a paso.",
            };
        }
        const t1 = formatMoney(amount);
        const tMid = formatMoney(amount * 1.5);
        const t2 = formatMoney(amount * 2);
        const t3 = formatMoney(amount * 3);
        const capNote = maxGrants
            ? ` Con límite de ${maxGrants}, nunca entregará más de ${maxGrants} beneficio(s) en el periodo aunque el cliente siga acumulando.`
            : " Sin límite configurado, entregará tantos tramos como múltiplos completos acumule el cliente.";
        return {
            title: `Por cada nuevo tramo de ${t1}`,
            text: `Calcula cuántos múltiplos completos de ${t1} acumula el cliente en "${baseName}" dentro del periodo y solo entrega los tramos nuevos que aún no haya recibido.${limitText}`,
            example: `Ejemplo en vivo: al acumular ${t1} recibe 1 entrega; al llegar a ${tMid} recibe 0 nuevas; al llegar a ${t2} recibe 1 entrega más (2 acumuladas); al llegar a ${t3} corresponde una 3.ª.${capNote}`,
        };
    }

    return {
        title: "Por cada evento que cumpla",
        text: `Cada vez que ocurra el evento seleccionado y todas las condiciones se cumplan, se ejecuta el efecto (un mismo evento nunca se paga dos veces por la misma campaña).${limitText}`,
        example: maxGrants
            ? `Ejemplo: si el cliente dispara el evento ${maxGrants + 2} veces cumpliendo condiciones, recibirá el beneficio en las primeras ${maxGrants} y se detendrá al alcanzar el límite.`
            : "Ejemplo: si el cliente realiza 3 eventos distintos que cumplen las condiciones, recibirá el beneficio en cada uno de los 3.",
    };
};

const explainEffects = (rule, catalog) => {
    const actions = Array.isArray(rule?.actions) ? rule.actions : [];
    const effects = [];

    if (actions.length === 0) {
        effects.push({
            title: "Regla de condiciones para Campañas / Sorteos",
            text: "Al no tener acciones directas, esta regla no cambia categorías, no acredita puntos ni envía SMS por sí sola. Su efecto se ejecuta cuando la vinculas en el menú Campañas (promociones automáticas, reservas con confirmación del operador o folios de sorteo).",
        });
    } else {
        for (const action of actions) {
            const type = action?.action_type || "";
            const value = String(action?.action_value ?? "").trim();
            const def = (catalog?.actions || []).find((item) => item.key === type);

            if (type === "set_category") {
                effects.push({
                    title: def?.label || "Asignar categoría",
                    text: value
                        ? `Cambiará la categoría del cliente al nivel ${value}. Si otra regla también intenta cambiar la categoría en el mismo evento, prevalece la de prioridad más alta; el motor evita bucles infinitos.`
                        : "Cambiará la categoría del cliente (falta indicar el nivel entre 1 y 20).",
                });
            } else if (type === "send_sms") {
                effects.push({
                    title: def?.label || "Enviar SMS",
                    text: value
                        ? `Enviará un SMS al celular registrado del cliente vía Contacta.mx después de confirmar la operación en base de datos. Texto: "${value}".`
                        : "Enviará un SMS al celular registrado del cliente vía Contacta.mx (falta escribir el mensaje).",
                });
            } else if (type === "award_points") {
                effects.push({
                    title: def?.label || "Asignar puntos de lealtad",
                    text: value
                        ? `Acreditará ${formatPlainNumber(Number(value))} punto(s) de lealtad en el libro de puntos del cliente.`
                        : "Acreditará puntos de lealtad al cliente (falta indicar cuántos puntos).",
                });
            } else if (type === "assign_promotion") {
                effects.push({
                    title: "Asignación histórica de promoción",
                    text: `Acción heredada vinculada a la promoción #${value || "?"}. Si la regla está ligada a una campaña, la campaña define las promociones vigentes.`,
                });
            } else {
                effects.push({
                    title: def?.label || type || "Acción adicional",
                    text: value ? `Valor configurado: ${value}.` : "Falta completar el valor de la acción.",
                });
            }
        }
    }

    const priority =
        rule?.priority !== null &&
        rule?.priority !== "" &&
        rule?.priority !== undefined &&
        Number.isFinite(Number(rule.priority))
            ? Number(rule.priority)
            : 1;
    effects.push({
        title: `Orden de evaluación (Prioridad ${priority})`,
        text: "Las reglas con número de prioridad más alto se evalúan primero. En cambios de categoría prevalece la de mayor prioridad.",
    });

    return effects;
};

const collectWarnings = ({ rule, catalog, conditionsInfo }) => {
    const warnings = [];
    const conditions = Array.isArray(rule?.conditions) ? rule.conditions : [];
    const actions = Array.isArray(rule?.actions) ? rule.actions : [];
    const eventKey = rule?.event || "";
    const scope = rule?.analysis_scope || "history";
    const recurrence = rule?.recurrence || "per_event";
    const thresholdParam = rule?.threshold_parameter || "";
    const thresholdAmount = Number(rule?.threshold_amount);
    const paramKeys = new Set(conditions.map((c) => c.parameter));
    const operatorsByType =
        catalog?.operatorsByType || DEFAULT_OPERATORS_BY_TYPE;

    // 1. Errores de compatibilidad (rechazados por el backend al guardar)
    if (recurrence === "per_threshold" && scope === "last_days") {
        warnings.push({
            level: "error",
            title: "Incompatible: tramos acumulados con 'Últimos días operativos'",
            text: "El motor no permite combinar 'Por cada nuevo tramo acumulado' con una ventana móvil de 'Últimos días operativos'. Cambia el periodo a 'Solo la jornada operativa', 'Desde que comenzó la campaña', 'Desde que se creó esta regla' o 'Todo el historial'.",
        });
    }

    if (
        recurrence === "per_threshold" &&
        actions.some((action) => action.action_type === "award_points")
    ) {
        warnings.push({
            level: "error",
            title: "Incompatible: puntos de lealtad con repetición por tramos",
            text: "La acción 'Asignar puntos de lealtad' no puede usarse con 'Por cada nuevo tramo acumulado'. Usa 'Por cada evento que cumpla' o 'Una entrega dentro del periodo'.",
        });
    }

    if (recurrence === "per_threshold") {
        const compatibleBases = [...paramKeys].filter((key) =>
            Object.hasOwn(THRESHOLD_BASE_LABELS, key),
        );
        if (compatibleBases.length === 0) {
            warnings.push({
                level: "error",
                title: "Falta una condición acumulativa compatible para tramos",
                text: "Para usar 'Por cada nuevo tramo acumulado' agrega al menos una condición con Depósitos acumulados (total_deposits), Coin In acumulado (coin_in) o Ganancia del casino en máquina acumulada (machine_win).",
            });
        } else if (!thresholdParam) {
            warnings.push({
                level: "error",
                title: "Selecciona la base de los tramos",
                text: "Tienes varias condiciones acumulativas compatibles; elige en 'Base de los tramos' cuál de ellas calculará los múltiplos.",
            });
        }
        if (!Number.isFinite(thresholdAmount) || thresholdAmount <= 0) {
            warnings.push({
                level: "error",
                title: "Falta definir el importe de cada tramo",
                text: "Captura un 'Importe de cada tramo' mayor a 0 (por ejemplo 500 o 1000).",
            });
        }
    }

    if (scope === "last_days") {
        const days = Number(rule?.analysis_days);
        if (!Number.isInteger(days) || days < 1) {
            warnings.push({
                level: "error",
                title: "Indica cuántos días operativos analizar",
                text: "Con 'Últimos días operativos' debes escribir un número entero mayor o igual a 1.",
            });
        }
    }

    for (const condition of conditions) {
        const def = (catalog?.parameters || []).find(
            (item) => item.key === condition.parameter,
        );
        if (!def) continue;
        if (Array.isArray(def.events) && eventKey && !def.events.includes(eventKey)) {
            warnings.push({
                level: "error",
                title: `Parámetro incompatible con el evento: ${def.label}`,
                text: "Este parámetro solo existe en otro tipo de evento y el servidor rechazará la regla si se guarda así.",
            });
        }
        const allowedOps = operatorsByType[def.type];
        if (
            condition.operator &&
            Array.isArray(allowedOps) &&
            !allowedOps.includes(condition.operator)
        ) {
            warnings.push({
                level: "error",
                title: `Operador '${condition.operator}' no válido para ${def.label}`,
                text: `Este campo es de tipo '${def.type}' y solo admite: ${allowedOps.join(", ")}.`,
            });
        }
    }

    // 2. Matices de negocio críticos (válidos pero fáciles de malinterpretar)
    if (paramKeys.has("netwin")) {
        warnings.push({
            level: "warn",
            title: "Netwin se mide a favor del CASINO (en caja)",
            text: "Fórmula: Depósitos brutos − Pagos/retiros − Jackpots en caja. Un valor positivo (+) significa que ganó el casino (o que el jugador depositó y todavía no retira); un valor negativo (−) significa que el jugador cobró más de lo que depositó. Además, los retiros en caja no disparan reglas.",
        });
    }

    if (paramKeys.has("machine_win") || paramKeys.has("session_machine_win")) {
        warnings.push({
            level: "warn",
            title: "Ganancia de máquina = resultado del CASINO (Coin In − Coin Out)",
            text: "Positivo (+) significa que ganó el casino / perdió el jugador; negativo (−) significa que el jugador ganó más de lo que apostó. Incluye apuestas hechas con todas las carteras (Balance, Promoción y Cortesía).",
        });
    }

    if (
        paramKeys.has("machine_win") &&
        recurrence === "per_threshold" &&
        scope === "campaign"
    ) {
        warnings.push({
            level: "warn",
            title: "Matiz en sorteos automáticos con Ganancia de máquina",
            text: "En promociones normales, 'machine_win' usa Coin In − Coin Out de todas las carteras. En sorteos vinculados desde Campañas, los folios se calculan sobre créditos de Balance rotados en sesiones cerradas (mínimo entre Balance cargado y Coin In de Balance), no sobre pérdida neta pura.",
        });
    }

    if (paramKeys.has("coin_in") || paramKeys.has("session_coin_in")) {
        warnings.push({
            level: "info",
            title: "Coin In suma apuestas de todas las carteras",
            text: "Coin In incluye apuestas realizadas con Balance, saldo Promocional y Cortesía. Si quieres asegurar dinero depositado real, combínalo con una condición de Depósitos acumulados.",
        });
    }

    // Comprobar coherencia entre condición y tamaño de tramo en per_threshold
    if (
        recurrence === "per_threshold" &&
        thresholdParam &&
        Number.isFinite(thresholdAmount) &&
        thresholdAmount > 0
    ) {
        const baseCondition = conditions.find(
            (c) => c.parameter === thresholdParam,
        );
        if (
            baseCondition &&
            [">=", ">"].includes(baseCondition.operator) &&
            baseCondition.value !== "" &&
            Number.isFinite(Number(baseCondition.value))
        ) {
            const condValue = Number(baseCondition.value);
            if (condValue > thresholdAmount) {
                const firstJump = Math.floor(condValue / thresholdAmount);
                warnings.push({
                    level: "warn",
                    title: "Condición mínima mayor que el importe de cada tramo",
                    text: `La condición pide al menos ${formatMoney(condValue)} antes de activarse, pero cada tramo vale ${formatMoney(thresholdAmount)}. Resultado: el cliente no recibirá nada al llegar a ${formatMoney(thresholdAmount)} y al cruzar ${formatMoney(condValue)} recibirá ${firstJump} tramo(s) de golpe (sujeto al límite). Para entregas uniformes desde el primer tramo, iguala la condición a >= ${thresholdAmount}.`,
                });
            } else if (condValue < thresholdAmount) {
                warnings.push({
                    level: "info",
                    title: "Condición menor que el tamaño del tramo",
                    text: `La condición se cumple desde ${formatMoney(condValue)}, pero la primera entrega o folio ocurrirá hasta alcanzar el primer tramo completo de ${formatMoney(thresholdAmount)}.`,
                });
            }
        }
    }

    // Compatibilidad exacta con sorteos en Campañas
    if (recurrence === "per_threshold" && scope === "campaign" && thresholdParam) {
        const expectedRaffleEvent = RAFFLE_EVENT_BY_BASE[thresholdParam];
        if (expectedRaffleEvent && eventKey === expectedRaffleEvent) {
            const amountLabel =
                Number.isFinite(thresholdAmount) && thresholdAmount > 0
                    ? formatMoney(thresholdAmount)
                    : "cada tramo";
            warnings.push({
                level: "info",
                title: "Compatible con sorteos automáticos en Campañas",
                text: `Esta combinación cumple todos los requisitos para generar folios de sorteo en Campañas (1 folio por cada ${amountLabel} acumulados durante la vigencia de la campaña).`,
            });
        } else if (expectedRaffleEvent && eventKey && eventKey !== expectedRaffleEvent) {
            const expectedEventLabel =
                (catalog?.events || []).find((e) => e.key === expectedRaffleEvent)
                    ?.label || expectedRaffleEvent;
            warnings.push({
                level: "warn",
                title: "Evento no compatible para usar esta regla en un sorteo",
                text: `Para generar folios de sorteo usando esta base acumulativa en Campañas, el evento debe ser "${expectedEventLabel}". Con el evento actual funcionará para promociones, pero no aparecerá en el selector de sorteos.`,
            });
        }
    }

    // Detectar trampa clásica: saldo agotado (balance = 0) en evento de depósito
    const zeroBalanceCondition = conditions.find(
        (c) =>
            c.parameter === "balance" &&
            ["=", "<="].includes(c.operator) &&
            c.value !== "" &&
            Number(c.value) <= 0,
    );
    if (zeroBalanceCondition && eventKey === "deposit_created") {
        warnings.push({
            level: "warn",
            title: "Saldo agotado casi nunca se cumple al depositar",
            text: "Elegiste 'Saldo actual en cartera Balance <= 0' junto con 'Depósito realizado'. Justo al depositar, el saldo del cliente acaba de subir. Para detectar saldos agotados usa el evento 'Sesión de máquina terminada'.",
        });
    }

    // Aclarar combinaciones de acumulado + evento individual
    for (const pair of CUMULATIVE_SINGLE_PAIRS) {
        if (paramKeys.has(pair.cumulative) && paramKeys.has(pair.single)) {
            warnings.push({
                level: "info",
                title: `Combinación clara: ${pair.label}`,
                text: pair.explanation,
            });
        }
    }

    // Recordatorio de campaña
    if (scope === "campaign") {
        warnings.push({
            level: "info",
            title: "Requiere vinculación en Campañas",
            text: "Como el periodo es 'Desde que comenzó la campaña', esta regla solo se evaluará cuando esté vinculada a una campaña activa en el menú Campañas.",
        });
    }

    // Recordatorio si eligió tipo SMS sin acción SMS
    if (
        rule?.rule_type === "sms" &&
        !actions.some((action) => action.action_type === "send_sms")
    ) {
        warnings.push({
            level: "warn",
            title: "Tipo SMS sin acción 'Enviar SMS'",
            text: "Seleccionaste tipo de regla 'SMS', pero no hay ninguna acción 'Enviar SMS' agregada. Agrega la acción y escribe el texto si deseas mandar mensajes automáticos.",
        });
    }

    if (conditionsInfo.some((item) => item.missingValue)) {
        warnings.push({
            level: "info",
            title: "Falta completar valores en alguna condición",
            text: "Completa todos los valores de las condiciones para ver los montos exactos en el resumen y poder guardar la regla.",
        });
    }

    return warnings;
};

export const explainRuleCombination = ({ rule = {}, catalog = {} } = {}) => {
    const events = Array.isArray(catalog.events) ? catalog.events : [];
    const parameters = Array.isArray(catalog.parameters)
        ? catalog.parameters
        : [];
    const eventDef = events.find((item) => item.key === rule.event) || null;
    const rawConditions = Array.isArray(rule.conditions) ? rule.conditions : [];

    const conditions = rawConditions.map((condition) => {
        const def = parameters.find((item) => item.key === condition.parameter);
        return formatConditionInSpanish(condition, def);
    });

    const hasPeriodConditions = conditions.some(
        (item) => item.scopeType === "period",
    );

    const trigger = {
        title: eventDef?.label || rule.event || "Selecciona un evento",
        text:
            eventDef?.description ||
            "El evento define el momento exacto en que se evalúa esta regla. Crear una regla nunca re-ejecuta eventos del pasado.",
    };

    const period = explainPeriod(rule, hasPeriodConditions);
    const recurrence = explainRecurrence(rule);
    const effects = explainEffects(rule, catalog);
    const warnings = collectWarnings({
        rule,
        catalog,
        conditionsInfo: conditions,
    });

    const hasError = warnings.some((w) => w.level === "error");
    const hasWarn = warnings.some((w) => w.level === "warn");

    const conditionClause =
        conditions.length === 0
            ? "sin condiciones configuradas todavía"
            : conditions.length === 1
              ? `que se cumpla ${conditions[0].summary}`
              : `que se cumplan todas estas ${conditions.length} condiciones a la vez (lógica Y)`;

    const primaryEffectText =
        Array.isArray(rule.actions) && rule.actions.length > 0
            ? rule.actions
                  .map((a) => {
                      const def = (catalog.actions || []).find(
                          (item) => item.key === a.action_type,
                      );
                      return def?.label || a.action_type;
                  })
                  .join(" + ")
            : "habilitar las promociones o sorteos de la campaña vinculada";

    const headline = `Cuando ocurra "${trigger.title}", se evaluará (${period.title.toLowerCase()}) ${conditionClause}; si cumple, el efecto será ${primaryEffectText} (${recurrence.title.toLowerCase()}).`;

    return {
        valid: !hasError,
        status: hasError ? "error" : hasWarn ? "warn" : "ok",
        headline,
        trigger,
        period,
        conditions,
        recurrence,
        effects,
        warnings,
    };
};

const createEl = (tag, className, textContent) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (textContent !== undefined) el.textContent = textContent;
    return el;
};

export const renderRuleCombinationSummary = (
    container,
    explanation,
    { compact = false } = {},
) => {
    if (!container || !explanation) return;
    container.replaceChildren();

    const header = createEl("div", "rules__explainer-header");
    const titleGroup = createEl("div", "rules__explainer-title-group");
    titleGroup.appendChild(
        createEl(
            "h3",
            "rules__explainer-title",
            compact
                ? "Qué hace esta regla y qué efecto tiene"
                : "Resumen en vivo: qué hace esta combinación y qué efecto tendrá",
        ),
    );
    const badgeLabel =
        explanation.status === "error"
            ? "Combinación incompatible"
            : explanation.status === "warn"
              ? "Revisar matices importantes"
              : "Combinación válida";
    const badge = createEl(
        "span",
        `rules__explainer-badge rules__explainer-badge--${explanation.status}`,
        badgeLabel,
    );
    header.append(titleGroup, badge);

    const headline = createEl(
        "p",
        "rules__explainer-headline",
        explanation.headline,
    );

    const grid = createEl("div", "rules__explainer-grid");

    const buildCard = (eyebrow, heading, body, extra) => {
        const card = createEl("article", "rules__explainer-card");
        card.appendChild(createEl("span", "rules__explainer-eyebrow", eyebrow));
        card.appendChild(createEl("strong", "rules__explainer-card-title", heading));
        card.appendChild(createEl("p", "rules__explainer-card-text", body));
        if (extra) {
            card.appendChild(
                createEl("p", "rules__explainer-card-example", extra),
            );
        }
        return card;
    };

    grid.append(
        buildCard(
            "1. Cuándo se dispara",
            explanation.trigger.title,
            explanation.trigger.text,
        ),
        buildCard(
            "2. Periodo que analiza",
            explanation.period.title,
            explanation.period.text,
        ),
        buildCard(
            "3. Cómo se repite el beneficio",
            explanation.recurrence.title,
            explanation.recurrence.text,
            explanation.recurrence.example,
        ),
    );

    const effectsCard = createEl("article", "rules__explainer-card");
    effectsCard.appendChild(
        createEl("span", "rules__explainer-eyebrow", "4. Efecto al cumplirse"),
    );
    const effectsList = createEl("ul", "rules__explainer-effects");
    for (const effect of explanation.effects) {
        const li = createEl("li");
        li.append(
            createEl("strong", "", `${effect.title}: `),
            document.createTextNode(effect.text),
        );
        effectsList.appendChild(li);
    }
    effectsCard.appendChild(effectsList);
    grid.appendChild(effectsCard);

    const conditionsBox = createEl("div", "rules__explainer-section");
    conditionsBox.appendChild(
        createEl(
            "h4",
            "rules__explainer-section-title",
            explanation.conditions.length > 1
                ? `Condiciones combinadas (lógica Y: las ${explanation.conditions.length} deben cumplirse al mismo tiempo)`
                : "Condición exigida",
        ),
    );
    if (explanation.conditions.length === 0) {
        conditionsBox.appendChild(
            createEl(
                "p",
                "rules__explainer-empty",
                "Agrega al menos una condición para definir cuándo aplica la regla.",
            ),
        );
    } else {
        const list = createEl("ul", "rules__explainer-conditions");
        for (const cond of explanation.conditions) {
            const li = createEl("li", "rules__explainer-condition-item");
            const top = createEl("div", "rules__explainer-condition-top");
            top.append(
                createEl("strong", "rules__explainer-condition-summary", cond.summary),
                createEl(
                    "span",
                    `rules__scope-pill rules__scope-pill--${cond.scopeType}`,
                    cond.scopeLabel,
                ),
            );
            li.appendChild(top);
            if (cond.detail) {
                li.appendChild(
                    createEl("p", "rules__explainer-condition-detail", cond.detail),
                );
            }
            list.appendChild(li);
        }
        conditionsBox.appendChild(list);
    }

    container.append(header, headline, grid, conditionsBox);

    if (explanation.warnings.length > 0) {
        const warningsBox = createEl("div", "rules__explainer-section");
        warningsBox.appendChild(
            createEl(
                "h4",
                "rules__explainer-section-title",
                "Avisos, matices y compatibilidad de esta combinación",
            ),
        );
        const warningsList = createEl("ul", "rules__explainer-warnings");
        for (const warning of explanation.warnings) {
            const li = createEl(
                "li",
                `rules__explainer-warning rules__explainer-warning--${warning.level}`,
            );
            const tagText =
                warning.level === "error"
                    ? "Incompatible"
                    : warning.level === "warn"
                      ? "Atención"
                      : "Nota";
            li.append(
                createEl(
                    "span",
                    `rules__explainer-warning-tag rules__explainer-warning-tag--${warning.level}`,
                    tagText,
                ),
                createEl("strong", "rules__explainer-warning-title", warning.title),
                createEl("p", "rules__explainer-warning-text", warning.text),
            );
            warningsList.appendChild(li);
        }
        warningsBox.appendChild(warningsList);
        container.appendChild(warningsBox);
    }
};
