import { findRuleParameter } from "./ruleParameters.js";
import { findRuleEvent } from "./ruleEvents.js";
import { isOperatorAllowedForType } from "./ruleOperators.js";
import { findRuleAction } from "./ruleActions.js";

/* =========================================================
   VALIDAR Y NORMALIZAR UNA REGLA ANTES DE GUARDARLA

   Recibe el cuerpo de la solicitud. Devuelve una regla con
   valores compatibles con el evaluador y las consultas preparadas.
   Un error de entrada lleva status=400 y NO escribe en SQLite.
   Los horarios 22:00–03:00 son válidos; los rangos numéricos o
   de fechas invertidos no lo son.
========================================================= */
const invalid = (message) => {
    const error = new Error(message);
    error.status = 400;
    return error;
};

/* Convierte un escalar del formulario sin aceptar objetos, booleanos
   ni conversiones implícitas de una cadena vacía a cero. */
const normalizeScalar = (value, type, label) => {
    if (
        !["string", "number"].includes(typeof value) ||
        String(value).trim() === ""
    ) {
        throw invalid(`Debes ingresar un valor válido para ${label}`);
    }
    const text = String(value).trim();
    if (type === "number") {
        if (
            !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ||
            !Number.isFinite(Number(text))
        ) {
            throw invalid(`${label} debe ser un número finito`);
        }
        return Number(text);
    }
    if (type === "date") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
            throw invalid(`${label} debe tener formato AAAA-MM-DD`);
        }
        const date = new Date(`${text}T12:00:00Z`);
        if (
            !Number.isFinite(date.getTime()) ||
            date.toISOString().slice(0, 10) !== text
        ) {
            throw invalid(`${label} contiene una fecha inexistente`);
        }
        return text;
    }
    if (type === "time") {
        if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(text)) {
            throw invalid(
                `${label} debe ser una hora entre 00:00:00 y 23:59:59`,
            );
        }
        if (text.length === 5) {
            return `${text}:00`;
        } else {
            return text;
        }
    }
    return text;
};

/* Acepta la lista JSON o separada por comas que utiliza el frontend.
   Cada elemento se valida con el tipo del parámetro, antes de serializar. */
const normalizeList = (value, type, label) => {
    let items = value;
    if (!Array.isArray(items) && typeof items === "string") {
        const text = items.trim();
        if (text.startsWith("[")) {
            try {
                items = JSON.parse(text);
            } catch {
                throw invalid(`La lista de ${label} no es válida`);
            }
        } else {
            items = text.split(",");
        }
    }
    if (!Array.isArray(items)) {
        items = [items];
    }
    if (items.length === 0) {
        throw invalid(`La lista de ${label} no puede estar vacía`);
    }
    return JSON.stringify(
        items.map((item) => {
            return normalizeScalar(item, type, label);
        }),
    );
};

/* Devuelve una condición nueva, sin mutar el objeto recibido. */
export const validateRuleCondition = (condition) => {
    if (
        !condition ||
        typeof condition !== "object" ||
        Array.isArray(condition)
    ) {
        throw invalid("La condición no es válida");
    }
    const parameter = findRuleParameter(condition.parameter);
    if (!parameter) {
        throw invalid(`Parámetro inválido: ${condition.parameter}`);
    }
    if (!isOperatorAllowedForType(condition.operator, parameter.type)) {
        throw invalid(
            `El operador ${condition.operator} no es válido para ${condition.parameter}`,
        );
    }
    const isList = ["in", "not_in"].includes(condition.operator);
    const value = isList
        ? normalizeList(condition.value, parameter.type, parameter.key)
        : normalizeScalar(condition.value, parameter.type, parameter.key);
    let secondValue = null;
    if (condition.operator === "between") {
        secondValue = normalizeScalar(
            condition.second_value,
            parameter.type,
            parameter.key,
        );
        if (parameter.type !== "time" && value > secondValue) {
            throw invalid(`El rango de ${parameter.key} está invertido`);
        }
    }
    return {
        parameter: parameter.key,
        operator: condition.operator,
        value,
        second_value: secondValue,
    };
};

/* Sólo categorías enteras del catálogo 1–20. Se usa también al
   ejecutar reglas históricas para que una entrada antigua inválida
   no escriba una categoría fuera del catálogo. */
export const isValidRuleCategory = (value) => {
    if (
        !["number", "string"].includes(typeof value) ||
        String(value).trim() === ""
    ) {
        return false;
    }
    const category = Number(value);
    return Number.isInteger(category) && category >= 1 && category <= 20;
};

/* Valida cada acción manteniendo el contrato actual de SMS pendiente.
   Esta validación no conecta ni envía mensajes a un proveedor. */
const validateRuleAction = (action) => {
    if (
        !action ||
        typeof action !== "object" ||
        !findRuleAction(action.action_type)
    ) {
        throw invalid("Acción inválida");
    }
    if (action.action_type === "set_category") {
        if (!isValidRuleCategory(action.action_value)) {
            throw invalid("La categoría debe ser un entero entre 1 y 20");
        }
        return {
            action_type: action.action_type,
            action_value: Number(action.action_value),
        };
    }
    if (action.action_type === "award_points") {
        const amount = Number(action.action_value);
        if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) throw invalid("Indica una cantidad de puntos válida.");
        return { action_type: action.action_type, action_value: amount };
    }
    if (action.action_type === "assign_promotion") {
        const id = Number(action.action_value);
        if (
            !["number", "string"].includes(typeof action.action_value) ||
            !Number.isSafeInteger(id) ||
            id <= 0
        ) {
            throw invalid("Selecciona una promoción existente");
        }
        return {
            action_type: action.action_type,
            action_value: id,
        };
    }
    if (
        typeof action.action_value !== "string" ||
        !action.action_value.trim()
    ) {
        throw invalid(
            `Debes ingresar un texto válido para ${action.action_type}`,
        );
    }
    return {
        action_type: action.action_type,
        action_value: action.action_value.trim(),
    };
};

/* Normaliza la cabecera y sus condiciones/acciones. Las fechas y los
   importes no se corrigen silenciosamente: se informa el error al usuario. */
export const validateRuleInput = (body, { allowLegacyPromotion = true } = {}) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw invalid("El cuerpo de la regla no es válido");
    }
    if (typeof body.name !== "string" || !body.name.trim()) {
        throw invalid("El nombre de la regla es requerido");
    }
    if (!["category", "sms"].includes(body.rule_type)) {
        throw invalid("El tipo de regla debe ser category o sms");
    }
    if (!findRuleEvent(body.event)) {
        throw invalid("El evento no es válido");
    }
    const integer = (value, fallback, label) => {
        if (value === undefined || value === null) {
            return fallback;
        }
        const result = normalizeScalar(value, "number", label);
        if (!Number.isSafeInteger(result) || result < 0) {
            throw invalid(`${label} debe ser un entero mayor o igual a 0`);
        }
        return result;
    };
    if (!Array.isArray(body.conditions) || body.conditions.length === 0) {
        throw invalid("Debes agregar al menos una condición");
    }
    if (body.actions !== undefined && !Array.isArray(body.actions)) {
        throw invalid("Las acciones deben ser una lista");
    }
    if (body.description != null && typeof body.description !== "string") {
        throw invalid("La descripción debe ser texto");
    }
    const scopes = [
        "business_day",
        "last_days",
        "history",
        "campaign",
        "since_activation",
    ];
    if (body.period_days != null) {
        throw invalid(
            "Usa analysis_scope y analysis_days; period_days ya no se utiliza",
        );
    }
    const analysisScope = body.analysis_scope ?? "history";
    const analysisDays = body.analysis_days ?? null;
    if (!scopes.includes(analysisScope)) {
        throw invalid("Selecciona un periodo de análisis válido");
    }
    if (
        analysisScope === "last_days" &&
        (!Number.isSafeInteger(analysisDays) ||
            analysisDays < 1 ||
            analysisDays > 3660)
    ) {
        throw invalid(
            "El periodo debe contener entre 1 y 3660 días, incluyendo el día del evento",
        );
    }
    const recurrence = body.recurrence || "per_event";
    if (
        !["per_event", "once_per_period", "per_threshold"].includes(recurrence)
    ) {
        throw invalid("Selecciona una repetición válida");
    }
    const maxGrants = integer(body.max_grants, null, "max_grants");
    if (maxGrants !== null && (maxGrants < 1 || maxGrants > 1000)) {
        throw invalid(
            "El límite debe ser de 1 a 1000 entregas por cliente y campaña",
        );
    }
    const thresholdAmount =
        body.threshold_amount == null
            ? null
            : normalizeScalar(
                  body.threshold_amount,
                  "number",
                  "importe del tramo",
              );
    const compatibleBases = ["coin_in", "total_deposits", "machine_win"];
    const conditionBases = [...new Set(body.conditions.map(condition => condition?.parameter))]
        .filter(parameter => compatibleBases.includes(parameter));
    const thresholdParameter = body.threshold_parameter || (conditionBases.length === 1 ? conditionBases[0] : null);
    if (recurrence === "per_threshold") {
        if (!allowLegacyPromotion && !conditionBases.includes(thresholdParameter)) {
            throw invalid("Selecciona una condición acumulativa compatible para calcular los tramos");
        }
        if (
            !compatibleBases.includes(thresholdParameter) ||
            thresholdAmount == null ||
            thresholdAmount <= 0 ||
            !Number.isSafeInteger(Math.round(thresholdAmount * 100)) ||
            Math.abs(
                thresholdAmount * 100 - Math.round(thresholdAmount * 100),
            ) > 0.000001
        ) {
            throw invalid(
                "La repetición por tramos necesita un acumulado y un importe positivo",
            );
        }
        if (analysisScope === "last_days") {
            throw invalid(
                "Los tramos requieren un periodo fijo: día operativo, campaña, historial o activación de regla",
            );
        }
    }
    const actions = (body.actions || []).map(validateRuleAction);
    if (recurrence === "per_threshold" && actions.some(action => action.action_type === "award_points")) {
        throw invalid("La asignación de puntos utiliza ejecución por evento o periodo.");
    }
    const campaigns = actions.filter((action) => {
        return action.action_type === "assign_promotion";
    });
    if (!allowLegacyPromotion && campaigns.length) {
        throw invalid("Vincula las promociones en Campañas. Las reglas sólo definen las condiciones y acciones complementarias.");
    }
    if ((analysisScope === "campaign" || recurrence === "per_threshold") && campaigns.length > 1) {
        throw invalid(
            "Selecciona una sola promoción para analizar su campaña o entregar por tramos",
        );
    }
    const conditions = body.conditions.map(validateRuleCondition);
    for (const condition of conditions) {
        const parameter = findRuleParameter(condition.parameter);
        if (parameter.events && !parameter.events.includes(body.event)) {
            throw invalid(
                `${parameter.label} sólo corresponde a: ${parameter.events.join(", ")}`,
            );
        }
    }
    return {
        name: body.name.trim(),
        description: body.description?.trim() || null,
        rule_type: body.rule_type,
        event: body.event,
        analysis_scope: analysisScope,
        analysis_days: analysisScope === "last_days" ? analysisDays : null,
        recurrence,
        max_grants: maxGrants,
        threshold_amount:
            recurrence === "per_threshold" ? thresholdAmount : null,
        threshold_parameter:
            recurrence === "per_threshold" ? thresholdParameter : null,
        priority: integer(body.priority, 1, "priority"),
        conditions,
        actions,
    };
};
