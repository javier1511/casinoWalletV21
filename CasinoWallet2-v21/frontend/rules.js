import { confirmOperation } from "./ConfirmationDialog.js";
import InputHelp from "./InputHelp.js";
import RuleDemo from "./RuleDemo.js";
import DetailsModal from "./DetailsModal.js";
import { escapeReportText } from "./ReportFields.js";
import RuleActionValue from "./RuleActionValue.js";
import {
    DEFAULT_OPERATORS_BY_TYPE,
    OPERATOR_LABELS_ES,
    SCOPE_TYPE_LABELS_ES,
    explainRuleCombination,
    getParameterScopeType,
    renderRuleCombinationSummary,
} from "./RuleCombinationExplainer.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Select from "./SelectInputs.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";

/* =========================================================
   AUTH
========================================================= */

const auth = new Auth();
auth.protectPage();
/* =========================================================
   MENU
========================================================= */

const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);

/* =========================================================
   TITLE
========================================================= */

const titleContainer = document.querySelector(".report__text-container");
const title = new Title({
    text: "Reglas",
    className: "cashiersReport__title",
    id: "rulesTitle",
});
title.render(titleContainer);

/* =========================================================
   MODAL
========================================================= */

const rulesAlertModal = new Modal();
const ruleDetailsModal = new DetailsModal();

/* =========================================================
   STATE
========================================================= */

let ruleCatalog = {
    parameters: [],
    events: [],
    operators: [],
    operatorsByType: DEFAULT_OPERATORS_BY_TYPE,
    actions: [],
};
let rules = [];
const analysisScopeNames = {
    business_day: "Solo la jornada operativa del evento",
    last_days: "Últimos días operativos",
    campaign: "Desde que comenzó la campaña",
    since_activation: "Desde que se creó esta regla",
    history: "Todo el historial del cliente",
};
const thresholdBases = {
    total_deposits: "Depósitos acumulados en el periodo (importe bruto)",
    coin_in: "Coin In acumulado en el periodo (todas las carteras)",
    machine_win:
        "Ganancia del casino en máquina / créditos Balance rotados (sorteos)",
};

const getAllowedOperatorsForParameter = (parameterKey) => {
    const definition = getParameterDefinition(parameterKey);
    const map = ruleCatalog.operatorsByType || DEFAULT_OPERATORS_BY_TYPE;
    if (definition?.type && Array.isArray(map[definition.type])) {
        return map[definition.type];
    }
    return ruleCatalog.operators || [];
};

const updateEventDescription = () => {
    const helpNode = document.querySelector("#ruleEventHelp");
    const eventSelect = document.querySelector("#ruleEvent");
    if (!helpNode || !eventSelect) return;
    const definition = ruleCatalog.events.find(
        (item) => item.key === eventSelect.value,
    );
    helpNode.textContent = definition?.description || "";
    helpNode.hidden = !definition?.description;
};

const updateCombinationSummary = () => {
    const summaryContainer = document.querySelector("#ruleCombinationSummary");
    if (!summaryContainer || !document.querySelector("#ruleEvent")) {
        return;
    }
    const explanation = explainRuleCombination({
        rule: getRuleFormData(),
        catalog: ruleCatalog,
    });
    renderRuleCombinationSummary(summaryContainer, explanation);
};

const refreshThresholdBase = (preferred) => {
    const control = document.querySelector("#ruleThresholdParameter");
    if (!control) return;
    const field = control.closest(".rules__field");
    const previous = preferred ?? (control.options.length > 1 ? control.value : "");
    const bases = [...new Set(Array.from(ruleConditionsContainer.querySelectorAll(".rules__condition-parameter"), input => input.value))]
        .filter(parameter => Object.hasOwn(thresholdBases, parameter));
    const byThreshold = document.querySelector("#ruleRecurrence").value === "per_threshold";
    control.replaceChildren();
    if (bases.length !== 1) {
        control.add(new Option(bases.length ? "Elige la condición que genera los tramos" : "Agrega una condición acumulativa compatible", ""));
    }
    for (const base of bases) control.add(new Option(thresholdBases[base], base));
    control.value = bases.length === 1 ? bases[0] : bases.includes(previous) ? previous : "";
    control.disabled = !byThreshold || bases.length <= 1;
    // Ocultar el selector cuando sólo existe una condición acumulativa compatible; mostrarlo cuando existan varias para elegir.
    const hideSelector = bases.length === 1 || (!byThreshold && bases.length === 0);
    if (field) {
        field.hidden = hideSelector;
    } else {
        control.hidden = hideSelector;
    }
};

/* =========================================================
   DOM
========================================================= */

const ruleGeneralInputs = document.querySelector("#ruleGeneralInputs");
const ruleConditionsContainer = document.querySelector(
    "#ruleConditionsContainer",
);
const ruleActionsContainer = document.querySelector("#ruleActionsContainer");
const rulesList = document.querySelector("#rulesList");
const addConditionButton = document.querySelector("#addConditionButton");
const addActionButton = document.querySelector("#addActionButton");
const saveRuleButton = document.querySelector("#saveRuleButton");
const clearRuleButton = document.querySelector("#clearRuleButton");
const newRuleButton = document.querySelector("#newRuleButton");

/* =========================================================
   GENERAL INPUTS
========================================================= */

/* =========================================================
   RENDERIZAR LA CONFIGURACIÓN GENERAL
   Construye los componentes de nombre, evento, periodo, recurrencia y límite.
   Asocia las ayudas a los campos; las condiciones y acciones se editan aparte.
========================================================= */
const renderGeneralInputs = () => {
    ruleGeneralInputs.innerHTML = "";
    const nameInput = new Inputs({
        type: "text",
        placeholder: "Ej. Depósito mínimo $100",
        id: "ruleName",
        className: "rules__input",
        labelTextContent: "Nombre de la regla",
        labelClass: "rules__label",
    });
    nameInput.render(ruleGeneralInputs);
    const descriptionInput = new Inputs({
        type: "text",
        placeholder: "Descripción de la regla",
        id: "ruleDescription",
        className: "rules__input",
        labelTextContent: "Descripción",
        labelClass: "rules__label",
    });
    descriptionInput.render(ruleGeneralInputs);
    const ruleTypeInput = new Select({
        id: "ruleType",
        className: "rules__select",
        labelTextContent: "Tipo de regla",
        labelClass: "rules__label",
        options: [
            {
                value: "category",
                text: "Condiciones de cliente o campaña",
            },
            {
                value: "sms",
                text: "SMS",
            },
        ],
    });
    ruleTypeInput.render(ruleGeneralInputs);
    const eventInput = new Select({
        id: "ruleEvent",
        className: "rules__select",
        labelTextContent: "Evento",
        labelClass: "rules__label",
        options: ruleCatalog.events.map((event) => {
            return {
                value: event.key,
                text: event.label,
            };
        }),
    });
    eventInput.render(ruleGeneralInputs);
    const scopeInput = new Select({
        id: "ruleAnalysisScope",
        className: "rules__select",
        labelTextContent: "¿De qué periodo se tomarán los datos del cliente?",
        options: Object.entries(analysisScopeNames).map(([value, text]) => ({
            value,
            text: value === "last_days" ? `${text} (elige cuántos)` : text,
        })),
    });
    scopeInput.render(ruleGeneralInputs);
    const periodInput = new Inputs({
        type: "number",
        id: "rulePeriodDays",
        placeholder: "Ej. 30",
        className: "rules__input",
        labelTextContent: "¿Cuántos días operativos?",
    });
    periodInput.render(ruleGeneralInputs);
    periodInput.input.min = "1";
    periodInput.input.disabled = true;
    const syncPeriodField = () => {
        const isLastDays = scopeInput.select.value === "last_days";
        periodInput.input.disabled = !isLastDays;
        const field = periodInput.input.closest(".rules__field");
        if (field) field.hidden = !isLastDays;
        if (periodInput.input.disabled) {
            periodInput.input.value = "";
        }
    };
    scopeInput.select.addEventListener("change", syncPeriodField);
    const recurrenceInput = new Select({
        id: "ruleRecurrence",
        className: "rules__select",
        labelTextContent: "Repetición del beneficio",
        options: [
            {
                value: "per_event",
                text: "Por cada evento que cumpla",
            },
            {
                value: "once_per_period",
                text: "Una entrega dentro del periodo",
            },
            {
                value: "per_threshold",
                text: "Por cada nuevo tramo acumulado",
            },
        ],
    });
    recurrenceInput.render(ruleGeneralInputs);
    const limitInput = new Inputs({
        type: "number",
        id: "ruleMaxGrants",
        placeholder: "Sin límite",
        className: "rules__input",
        labelTextContent: "Límite por cliente y campaña (opcional)",
    });
    limitInput.render(ruleGeneralInputs);
    limitInput.input.min = "1";
    limitInput.input.max = "1000";
    const thresholdInput = new Select({
        id: "ruleThresholdParameter",
        className: "rules__select",
        labelTextContent: "Base de los tramos (según condiciones)",
        options: [],
    });
    thresholdInput.render(ruleGeneralInputs);
    const thresholdAmountInput = new Inputs({
        type: "number",
        id: "ruleThresholdAmount",
        className: "rules__input",
        labelTextContent: "Importe de cada tramo",
    });
    thresholdAmountInput.render(ruleGeneralInputs);
    thresholdAmountInput.input.min = "0.01";
    thresholdAmountInput.input.step = "0.01";
    /* =========================================================
     MOSTRAR LOS CAMPOS DE LA RECURRENCIA ELEGIDA
     Actualiza los controles que corresponden a entregas por evento, por periodo
     o por nuevos tramos del acumulado. No ejecuta la regla.
  ========================================================= */
    const updateRecurrenceInputs = () => {
        const byThreshold = recurrenceInput.select.value === "per_threshold";
        refreshThresholdBase();
        thresholdAmountInput.input.disabled = !byThreshold;
        const amountField = thresholdAmountInput.input.closest(".rules__field");
        if (amountField) amountField.hidden = !byThreshold;
    };
    recurrenceInput.select.addEventListener("change", updateRecurrenceInputs);
    updateRecurrenceInputs();
    const priorityInput = new Inputs({
        type: "number",
        placeholder: "Ej. 10",
        id: "rulePriority",
        className: "rules__input",
        labelTextContent: "Prioridad",
        labelClass: "rules__label",
    });
    priorityInput.render(ruleGeneralInputs);
    const helps = {
        ruleEvent: {
            title: "Cuándo evaluar",
            description:
                "El evento inicia la evaluación. Crear una regla no vuelve a ejecutar eventos anteriores.",
            example:
                "Sesión terminada evalúa cuando se confirma el cierre. El acumulado puede incluir sesiones anteriores del periodo.",
        },
        ruleAnalysisScope: {
            title: "Periodo de acumulación",
            description:
                "Elige desde cuándo se sumarán los movimientos del cliente hasta el evento que activa la evaluación. La jornada operativa puede continuar después de medianoche. Si eliges últimos días, indica cuántos. Desde que se creó la regla solo se cuentan movimientos posteriores a su creación. Los depósitos se suman por su importe bruto recibido, antes de reserva y custodia.",
            example:
                "Si el cliente acumuló $700 ayer y $400 hoy, una sola jornada considera $400 y los últimos 2 días consideran $1,100.",
        },
        rulePeriodDays: {
            title: "Cuántos días",
            description:
                "Incluye el día operativo del evento. 1 significa ese día y 30 significa ese día y los 29 anteriores.",
        },
        ruleRecurrence: {
            title: "Repetición",
            description:
                "Por evento: cada movimiento válido puede generar un beneficio. Una entrega: no se repite dentro del periodo. Por tramo: sólo entrega al alcanzar un nuevo múltiplo.",
            example:
                "Tramos de $1,000: $1,000 → una; $1,500 → ninguna nueva; $2,000 → otra.",
        },
        ruleMaxGrants: {
            title: "Límite",
            description:
                "Deja el campo vacío para entregar todos los beneficios que correspondan según la regla. Si defines un límite, se aplica por cliente dentro del periodo. Para promociones cuenta también las reservas pendientes de confirmación.",
            example:
                "Sin límite, un tramo de $1,000 y $100,000 acumulados genera 100 beneficios. Con límite 2, se entregan hasta dos.",
        },
        ruleThresholdAmount: {
            title: "Tramo",
            description:
                "Acumulado adicional necesario para obtener otro beneficio. Las condiciones siguen siendo obligatorias.",
            example:
                "$1,000 con $2,500 acumulados corresponde a dos beneficios menos los que ya recibió.",
        },
        rulePriority: {
            title: "Prioridad",
            description:
                "Se evalúan primero los números más altos. Dos reglas de categoría no se contradicen: prevalece la de mayor prioridad. La misma campaña y evento no entregan dos veces.",
        },
    };
    Object.entries(helps).forEach(([id, content]) => {
        return new InputHelp(content).render(document.getElementById(id));
    });
    // Cada etiqueta acompaña su campo y su ayuda dentro de la cuadrícula.
    for (const label of [...ruleGeneralInputs.querySelectorAll(":scope > label")]) {
        const control = label.nextElementSibling;
        const field = document.createElement("div");
        field.className = "rules__field";
        label.before(field);
        field.append(label, control);
    }
    const eventField = eventInput.select.closest(".rules__field");
    if (eventField) {
        const eventHelp = document.createElement("p");
        eventHelp.id = "ruleEventHelp";
        eventHelp.className = "rules__event-help";
        eventField.appendChild(eventHelp);
    }
    syncPeriodField();
    updateRecurrenceInputs();
    refreshThresholdBase();
    updateEventDescription();
    eventInput.select.addEventListener("change", () => {
        updateEventDescription();
        ruleConditionsContainer.replaceChildren();
        addCondition();
        updateCombinationSummary();
    });
    const notifySummary = () => {
        updateCombinationSummary();
    };
    ruleGeneralInputs.oninput = notifySummary;
    ruleGeneralInputs.onchange = notifySummary;
};

/* =========================================================
   SELECT HELPERS
========================================================= */

/* =========================================================
   CREAR UN SELECT PARA UNA CONDICIÓN O ACCIÓN
   Recibe className y options. Devuelve el control con sus opciones para que
   el editor pueda insertarlo y consultar el valor seleccionado.
========================================================= */
const createSelect = ({ className, options }) => {
    const select = document.createElement("select");
    select.className = className;
    options.forEach((option) => {
        const item = document.createElement("option");
        item.value = option.value;
        item.textContent = option.text;
        select.appendChild(item);
    });
    return select;
};

const ruleField = (title, control) => {
    const field = document.createElement("div");
    field.className = "rules__field";
    const caption = document.createElement("span");
    caption.textContent = title;
    const input = control.matches("input, select, textarea") ? control : control.querySelector("input, select, textarea");
    input?.setAttribute("aria-label", title);
    field.append(caption, control);
    return field;
};

/* =========================================================
   CONDITION INPUT HELPERS
========================================================= */

/* =========================================================
   BUSCAR LA DEFINICIÓN DEL PARÁMETRO
   Recibe su clave y devuelve la entrada del catálogo cargado desde el backend.
   Esa definición permite mostrar nombre, tipo de dato y comparadores válidos.
========================================================= */
const getParameterDefinition = (parameterKey) => {
    return (
        ruleCatalog.parameters.find((parameter) => {
            return parameter.key === parameterKey;
        }) ?? null
    );
};
/* =========================================================
   IDENTIFICAR UN PARÁMETRO DE DÍA DE LA SEMANA
   Recibe parameterKey y devuelve si requiere validar valores de calendario.
========================================================= */
const isWeekdayParameter = (parameterKey) => {
    return ["deposit_weekday", "event_weekday"].includes(parameterKey);
};
/* =========================================================
   IDENTIFICAR UN PARÁMETRO DE GÉNERO
   Recibe parameterKey y devuelve si usa las opciones definidas para ese campo.
========================================================= */
const isGenderParameter = (parameterKey) => {
    return ["gender", "genero"].includes(parameterKey);
};
/* =========================================================
   IDENTIFICAR UN PARÁMETRO ENTERO
   Recibe parameterKey. Distingue conteos e identificadores de importes que
   sí admiten centavos; se utiliza al configurar y validar el control.
========================================================= */
const isIntegerParameter = (parameterKey) => {
    return [
        "age",
        "registration_days",
        "deposit_count",
        "machine_id",
        "promotion_id",
    ].includes(parameterKey);
};
/* =========================================================
   CONFIGURAR EL CONTROL SEGÚN LA CONDICIÓN
   Recibe input, parameterKey, operator e isSecondValue. Ajusta tipo, restricciones
   y ayuda del campo según el dato y el comparador. El segundo valor se utiliza
   cuando la comparación necesita un intervalo.
========================================================= */
const configureConditionInput = ({
    input,
    parameterKey,
    operator,
    isSecondValue = false,
}) => {
    const definition = getParameterDefinition(parameterKey);
    const type = definition?.type ?? "text";
    input.type = "text";
    input.inputMode = "text";
    input.removeAttribute("min");
    input.removeAttribute("step");
    if (operator === "in" || operator === "not_in") {
        input.placeholder = "Ej. 5,8,10";
        return;
    }
    if (isWeekdayParameter(parameterKey)) {
        input.type = "number";
        input.min = "1";
        input.max = "7";
        input.step = "1";
        input.inputMode = "numeric";
        input.placeholder = isSecondValue ? "1 a 7" : "1=Lunes ... 7=Domingo";
        return;
    }
    if (isGenderParameter(parameterKey)) {
        input.placeholder = "M o F";
        return;
    }
    if (type === "number") {
        input.type = "number";
        input.step = isIntegerParameter(parameterKey) ? "1" : "any";
        input.inputMode = "decimal";
        input.placeholder = "Número";
        return;
    }
    if (type === "date") {
        input.type = "date";
        input.placeholder = "YYYY-MM-DD";
        return;
    }
    if (type === "time") {
        input.type = "time";
        input.placeholder = "HH:mm";
        return;
    }
    input.placeholder = isSecondValue ? "Segundo valor" : "Texto";
};
/* =========================================================
   VALIDAR EL VALOR DE UNA CONDICIÓN
   Recibe parámetro, operador y uno o dos valores. Comprueba números, listas,
   días e intervalos antes de enviar. Devuelve el resultado de validación;
   el backend vuelve a validar la regla al guardarla.
========================================================= */
const validateConditionValue = ({
    parameter,
    operator,
    value,
    secondValue,
}) => {
    const definition = getParameterDefinition(parameter);
    const type = definition?.type ?? "text";
    if (value === "") {
        return "El valor de la condición es requerido";
    }
    if (
        operator === "between" &&
        (secondValue === null || secondValue === "")
    ) {
        return "El operador between requiere Valor y Segundo valor";
    }
    if (isWeekdayParameter(parameter) && !["in", "not_in"].includes(operator)) {
        const values = operator === "between" ? [value, secondValue] : [value];
        for (const item of values) {
            const weekday = Number(item);
            if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
                return "El día de la semana debe ser un número del 1 al 7";
            }
        }
    }
    if (isGenderParameter(parameter) && !["in", "not_in"].includes(operator)) {
        const gender = String(value).trim().toUpperCase();
        if (!["M", "F"].includes(gender)) {
            return "El género debe ser M o F";
        }
    }
    if (type === "number" && operator !== "in" && operator !== "not_in") {
        const values = operator === "between" ? [value, secondValue] : [value];
        for (const item of values) {
            if (item === null || item === "" || Number.isNaN(Number(item))) {
                return "El valor debe ser numérico";
            }
        }
        if (isIntegerParameter(parameter)) {
            for (const item of values) {
                if (!Number.isInteger(Number(item))) {
                    return "Este parámetro requiere un número entero";
                }
            }
        }
    }
    return null;
};

/* =========================================================
   CONDITION
========================================================= */

/* =========================================================
   AGREGAR UNA FILA DE CONDICIÓN
   Recibe una condición existente o null para una fila nueva. Construye los
   selects y valores, registra sus cambios y permite retirar la fila del editor.
========================================================= */
const addCondition = (condition = null) => {
    const row = document.createElement("div");
    row.className = "rules__condition-row";
    const parameterSelect = createSelect({
        className: "rules__select rules__condition-parameter",
        options: ruleCatalog.parameters
            .filter((parameter) => {
                return (
                    !parameter.events ||
                    parameter.events.includes(
                        document.querySelector("#ruleEvent").value,
                    )
                );
            })
            .map((parameter) => {
                return {
                    value: parameter.key,
                    text: parameter.label,
                };
            }),
    });
    const operatorSelect = createSelect({
        className: "rules__select rules__condition-operator",
        options: ruleCatalog.operators.map((operator) => {
            return {
                value: operator,
                text: OPERATOR_LABELS_ES[operator] || operator,
            };
        }),
    });
    const valueInput = document.createElement("input");
    valueInput.type = "text";
    valueInput.placeholder = "Valor";
    valueInput.className = "rules__input rules__condition-value";
    const secondValueInput = document.createElement("input");
    secondValueInput.type = "text";
    secondValueInput.placeholder = "Solo para between";
    secondValueInput.className = "rules__input rules__condition-second-value";
    const conditionHelp = document.createElement("div");
    conditionHelp.className = "rules__condition-help";

    const syncOperatorsForParameter = (preferredOperator = null) => {
        const allowed = getAllowedOperatorsForParameter(parameterSelect.value);
        const current = preferredOperator || operatorSelect.value;
        const list = allowed.length ? allowed : ruleCatalog.operators;
        operatorSelect.replaceChildren();
        list.forEach((operator) => {
            const option = document.createElement("option");
            option.value = operator;
            option.textContent = OPERATOR_LABELS_ES[operator] || operator;
            operatorSelect.appendChild(option);
        });
        if (current && list.includes(current)) {
            operatorSelect.value = current;
        } else if (list.length) {
            operatorSelect.value = list[0];
        }
    };

    const renderConditionHelp = () => {
        const definition = getParameterDefinition(parameterSelect.value);
        conditionHelp.replaceChildren();
        if (!definition) {
            conditionHelp.hidden = true;
            return;
        }
        conditionHelp.hidden = false;
        const scopeType = getParameterScopeType(definition);
        const badges = document.createElement("span");
        badges.className = "rules__condition-badges";
        const scopePill = document.createElement("span");
        scopePill.className = `rules__scope-pill rules__scope-pill--${scopeType}`;
        scopePill.textContent = SCOPE_TYPE_LABELS_ES[scopeType] || "Dato del cliente";
        badges.appendChild(scopePill);
        if (definition.perspective === "casino") {
            const casinoPill = document.createElement("span");
            casinoPill.className = "rules__perspective-pill rules__perspective-pill--casino";
            casinoPill.textContent = "Perspectiva: ganancia del casino";
            badges.appendChild(casinoPill);
        } else if (definition.perspective === "player") {
            const playerPill = document.createElement("span");
            playerPill.className = "rules__perspective-pill rules__perspective-pill--player";
            playerPill.textContent = "Perspectiva: jugador";
            badges.appendChild(playerPill);
        }
        const text = document.createElement("span");
        text.className = "rules__condition-help-text";
        text.textContent =
            definition.description ||
            `Compara el parámetro "${definition.label}" contra el valor capturado.`;
        conditionHelp.append(badges, text);
    };

    /* =========================================================
     ACTUALIZAR LOS VALORES EDITABLES DE LA FILA
     Lee parámetro y operador de esta condición y adapta sus controles. Se usa
     tanto al cargar una regla guardada como al cambiar una selección.
  ========================================================= */
    const updateConditionInputs = ({ syncOperators = false, preferredOperator = null } = {}) => {
        if (syncOperators) {
            syncOperatorsForParameter(preferredOperator);
        }
        configureConditionInput({
            input: valueInput,
            parameterKey: parameterSelect.value,
            operator: operatorSelect.value,
        });
        configureConditionInput({
            input: secondValueInput,
            parameterKey: parameterSelect.value,
            operator: operatorSelect.value,
            isSecondValue: true,
        });
        const isBetween = operatorSelect.value === "between";
        secondValueInput.disabled = !isBetween;
        const secondField = secondValueInput.closest(".rules__field");
        if (secondField) secondField.hidden = !isBetween;
        if (secondValueInput.disabled) {
            secondValueInput.value = "";
        }
        renderConditionHelp();
        updateCombinationSummary();
    };
    parameterSelect.addEventListener("change", () => {
        refreshThresholdBase();
        updateConditionInputs({ syncOperators: true });
    });
    operatorSelect.addEventListener("change", () => updateConditionInputs());
    valueInput.addEventListener("input", updateCombinationSummary);
    valueInput.addEventListener("change", updateCombinationSummary);
    secondValueInput.addEventListener("input", updateCombinationSummary);
    secondValueInput.addEventListener("change", updateCombinationSummary);
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "rules__delete-button";
    deleteButton.textContent = "Eliminar";
    deleteButton.addEventListener("click", () => {
        row.remove();
        refreshThresholdBase();
        updateCombinationSummary();
    });
    if (condition) {
        parameterSelect.value = condition.parameter ?? "";
        syncOperatorsForParameter(condition.operator ?? "");
        valueInput.value = condition.value ?? "";
        secondValueInput.value = condition.second_value ?? "";
    }
    const currentValue = valueInput.value;
    const currentSecondValue = secondValueInput.value;
    updateConditionInputs({
        syncOperators: !condition,
        preferredOperator: condition?.operator ?? null,
    });
    valueInput.value = currentValue;
    if (operatorSelect.value === "between") {
        secondValueInput.value = currentSecondValue;
    }
    row.appendChild(ruleField("Parámetro", parameterSelect));
    row.appendChild(ruleField("Operador", operatorSelect));
    row.appendChild(ruleField("Valor", valueInput));
    const secondValueField = ruleField("Valor final (rango)", secondValueInput);
    secondValueField.hidden = operatorSelect.value !== "between";
    row.appendChild(secondValueField);
    row.appendChild(deleteButton);
    row.appendChild(conditionHelp);
    ruleConditionsContainer.appendChild(row);
    refreshThresholdBase();
    updateCombinationSummary();
    const help = new InputHelp({
        title: "Valor de la condición",
        description:
            "El dato se compara con este valor. Todas las condiciones deben cumplirse. Para listas utiliza valores separados por coma.",
        example:
            "Categoría dentro de 1,2,3. Cliente nuevo: días desde registro entre 0 y 7. Días de semana: lunes 1 a domingo 7.",
    });
    help.render(valueInput);
};

/* =========================================================
   ACTION
========================================================= */

/* =========================================================
   AGREGAR UNA FILA DE ACCIÓN
   Recibe una acción existente o null. Renderiza tipo y valor mediante el
   componente de acción, conservando la modalidad de la campaña elegida.
========================================================= */
const addAction = (action = null) => {
    const row = document.createElement("div");
    row.className = "rules__action-row";
    const actionSelect = createSelect({
        className: "rules__select rules__action-type",
        options: ruleCatalog.actions.filter((item) => item.key !== "assign_promotion").map((item) => {
            return {
                value: item.key,
                text: item.label,
            };
        }),
    });
    const actionHelp = document.createElement("p");
    actionHelp.className = "rules__action-help";
    const renderActionHelp = () => {
        const def = ruleCatalog.actions.find(
            (item) => item.key === actionSelect.value,
        );
        actionHelp.textContent = def?.description || "";
        actionHelp.hidden = !def?.description;
    };
    const actionValue = new RuleActionValue();
    const valueControl = actionValue.render(
        action?.action_type || actionSelect.value,
        action?.action_value,
    );
    actionSelect.addEventListener("change", () => {
        actionValue.render(actionSelect.value);
        renderActionHelp();
        updateCombinationSummary();
    });
    valueControl.addEventListener("input", updateCombinationSummary);
    valueControl.addEventListener("change", updateCombinationSummary);
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "rules__delete-button";
    deleteButton.textContent = "Eliminar";
    deleteButton.addEventListener("click", () => {
        row.remove();
        updateCombinationSummary();
    });
    if (action) {
        actionSelect.value = action.action_type ?? "";
    }
    renderActionHelp();
    row.appendChild(ruleField("Acción adicional", actionSelect));
    row.appendChild(ruleField("Valor", valueControl));
    row.appendChild(deleteButton);
    row.appendChild(actionHelp);
    ruleActionsContainer.appendChild(row);
    updateCombinationSummary();
};

/* =========================================================
   GET FORM DATA
========================================================= */

/* =========================================================
   LEER LAS CONDICIONES EDITADAS
   Recorre las filas del formulario y devuelve sus parámetros, operadores y
   valores. Leerlas no consulta métricas ni evalúa si el cliente cumple.
========================================================= */
const getConditions = () => {
    const rows = document.querySelectorAll(".rules__condition-row");
    const conditions = [];
    rows.forEach((row) => {
        const parameter = row.querySelector(
            ".rules__condition-parameter",
        ).value;
        const operator = row.querySelector(".rules__condition-operator").value;
        const value = row.querySelector(".rules__condition-value").value.trim();
        const secondValue = row
            .querySelector(".rules__condition-second-value")
            .value.trim();
        conditions.push({
            parameter,
            operator,
            value,
            second_value: secondValue === "" ? null : secondValue,
        });
    });
    return conditions;
};
/* =========================================================
   LEER LAS ACCIONES EDITADAS
   Devuelve los tipos y valores de las filas del formulario. No asigna campañas
   ni cambia categorías; prepara la solicitud de guardado o simulación.
========================================================= */
const getActions = () => {
    const rows = document.querySelectorAll(".rules__action-row");
    const actions = [];
    rows.forEach((row) => {
        const actionType = row.querySelector(".rules__action-type").value;
        const actionValue = row
            .querySelector(".rules__action-value")
            .value.trim();
        actions.push({
            action_type: actionType,
            action_value: actionValue,
        });
    });
    return actions;
};

/* =========================================================
   VALIDATION
========================================================= */

/* =========================================================
   VALIDAR LA REGLA ANTES DE GUARDAR
   Recibe la regla del formulario. Comprueba configuración general, periodo,
   recurrencia, condiciones y acciones, y devuelve los errores para el operador.
========================================================= */
const validateRule = (rule) => {
    const errors = [];
    if (!rule.name) {
        errors.push("El nombre de la regla es requerido");
    }
    if (!rule.event) {
        errors.push("Selecciona un evento");
    }
    if (
        rule.analysis_scope === "last_days" &&
        (!Number.isInteger(rule.analysis_days) || rule.analysis_days < 1)
    ) {
        errors.push(
            "Indica cuántos días analizar, incluyendo el día actual (mínimo 1)",
        );
    }
    if (rule.conditions.length === 0) {
        errors.push("Agrega al menos una condición");
    }
    if (rule.recurrence === "per_threshold" && !rule.threshold_parameter) {
        errors.push("Agrega o selecciona una condición acumulativa para los tramos");
    }
    for (const condition of rule.conditions) {
        if (!condition.parameter || !condition.operator) {
            errors.push("Completa todos los datos de las condiciones");
            break;
        }
        const conditionError = validateConditionValue({
            parameter: condition.parameter,
            operator: condition.operator,
            value: condition.value,
            secondValue: condition.second_value,
        });
        if (conditionError) {
            errors.push(conditionError);
            break;
        }
    }
    for (const action of rule.actions) {
        if (!action.action_type || action.action_value === "") {
            errors.push("Completa todos los datos de las acciones");
            break;
        }
    }
    return errors;
};

/* =========================================================
   CLEAR FORM
========================================================= */

/* =========================================================
   LIMPIAR EL EDITOR DE REGLAS
   Reinicia campos, identificador de edición, condiciones y acciones para crear
   otra regla. No elimina reglas guardadas ni movimientos del cliente.
========================================================= */
const clearRuleForm = () => {
    renderGeneralInputs();
    ruleConditionsContainer.innerHTML = "";
    ruleActionsContainer.innerHTML = "";
    addCondition();
    document.querySelector("#ruleCopyNotice").hidden = true;
    updateCombinationSummary();
};

/* Copia condiciones de una regla histórica para guardar una nueva versión.
   Las promociones de la copia se vincularán desde Campañas. */
const copyRule = (rule) => {
    clearRuleForm();
    const values = {
        ruleName: `Copia de ${rule.name}`,
        ruleDescription: rule.description ?? "",
        ruleType: rule.rule_type,
        ruleEvent: rule.event,
        ruleAnalysisScope: rule.analysis_scope || "history",
        rulePeriodDays: rule.analysis_days ?? "",
        ruleRecurrence: rule.recurrence || "per_event",
        ruleMaxGrants: rule.max_grants ?? "",
        ruleThresholdAmount: rule.threshold_amount ?? "",
        rulePriority: rule.priority ?? 1,
    };
    for (const [id, value] of Object.entries(values)) {
        const input = document.getElementById(id);
        input.value = value;
        if (input.tagName === "SELECT") input.dispatchEvent(new Event("change"));
    }
    ruleConditionsContainer.replaceChildren();
    (rule.conditions || []).forEach(addCondition);
    refreshThresholdBase(rule.threshold_parameter);
    (rule.actions || []).filter(action => action.action_type !== "assign_promotion").forEach(addAction);
    const notice = document.querySelector("#ruleCopyNotice");
    notice.textContent = `Copia de regla #${rule.id}. Al guardar tendrá su propio ID. Vincúlala desde Campañas. Las asignaciones de promoción históricas quedan en la regla original.`;
    notice.hidden = false;
    updateCombinationSummary();
    document.querySelector("#ruleEditor").scrollIntoView?.({ behavior: "smooth", block: "start" });
};

/* =========================================================
   RENDER RULES
========================================================= */

/* =========================================================
   MOSTRAR LAS REGLAS GUARDADAS
   Recibe el listado de la API. Muestra nombres comprensibles de eventos,
   parámetros, acciones y periodos, con controles para editar, activar o archivar.
   Los datos variables se escapan antes de incorporarlos al HTML.
========================================================= */
const renderRules = (data) => {
    rulesList.innerHTML = "";
    if (!data || data.length === 0) {
        rulesList.innerHTML = `
            <p class="rules__empty-text">
                No hay reglas creadas.
            </p>
        `;
        return;
    }
    data.forEach((rule) => {
        const card = document.createElement("article");
        card.className = "rules__card";
        const statusText = rule.status === "active" ? "Activa" : "Inactiva";
        const typeText =
            rule.rule_type === "category" ? "Condiciones de cliente o campaña" : "SMS";
        const conditions = Array.isArray(rule.conditions)
            ? rule.conditions
            : [];
        const actions = Array.isArray(rule.actions) ? rule.actions : [];
        const conditionsHtml =
            conditions.length > 0
                ? conditions
                      .map((condition) => {
                          return `
                            <p class="rules__card-detail-row">
                                <strong>${escapeReportText(getParameterDefinition(condition.parameter)?.label || condition.parameter || "")}</strong>
                                ${escapeReportText(OPERATOR_LABELS_ES[condition.operator] || condition.operator || "")}
                                ${escapeReportText(condition.value ?? "")}
                                ${condition.second_value !== null && condition.second_value !== undefined ? ` y ${escapeReportText(condition.second_value)}` : ""}
                            </p>
                        `;
                      })
                      .join("")
                : `
                        <p class="rules__card-detail-row">
                            Sin condiciones
                        </p>
                    `;
        const actionsHtml =
            actions.length > 0
                ? actions
                      .map((action) => {
                          return `
                            <p class="rules__card-detail-row">
                                <strong>${escapeReportText(action.action_type === "assign_promotion" ? "Asignación histórica de promoción" : (
                                    ruleCatalog.actions.find((item) => {
                                        return item.key === action.action_type;
                                    })?.label ||
                                        action.action_type ||
                                        ""),
                                )}</strong>
                                ${escapeReportText(action.action_type === "assign_promotion" ? `#${action.action_value} · Si está vinculada a una campaña, se entregan las promociones de esa campaña.` : action.action_value ?? "")}
                            </p>
                        `;
                      })
                      .join("")
                : `
                        <p class="rules__card-detail-row">
                            Regla de condiciones. Las promociones se configuran desde Campañas.
                        </p>
                    `;
        card.innerHTML = `
                <div class="rules__card-main">
                    <div>
                        <p class="rules__card-name">
                            ${escapeReportText(rule.name ?? "")}
                        </p>

                        <p class="rules__card-description">
                            ${escapeReportText(rule.description ?? "Sin descripción")}
                        </p>
                    </div>

                    <span
                        class="rules__status
                        ${rule.status === "active" ? "rules__status--active" : "rules__status--inactive"}"
                    >
                        ${statusText}
                    </span>
                </div>

                <div class="rules__card-meta">
                    <span>${typeText}</span>
                    <span>Evento: ${escapeReportText(
                        ruleCatalog.events.find((item) => {
                            return item.key === rule.event;
                        })?.label ||
                            rule.event ||
                            "",
                    )}</span>
                    <span>Periodo: ${escapeReportText(rule.analysis_scope === "last_days" ? `Últimos ${rule.analysis_days} días operativos` : analysisScopeNames[rule.analysis_scope || "history"])}</span>
                    <span>Prioridad: ${rule.priority ?? 1}</span>
                    <span>ID: ${rule.id ?? ""}</span>
                    <span>${conditions.length} condición(es)</span>
                    <span>${actions.length} acción(es)</span>
                    <span>Creada: ${escapeReportText(rule.created_at ?? "No disponible")}</span>
                </div>

                <div class="rules__card-details" hidden>
                    <div>
                        <p class="rules__card-detail-title">
                            Condiciones
                        </p>

                        ${conditionsHtml}
                    </div>

                    <div>
                        <p class="rules__card-detail-title">
                            Acciones
                        </p>

                        ${actionsHtml}
                    </div>
                </div>

                <div class="rules__card-actions">
                    <button type="button" class="rules__view-rule-button" aria-expanded="false">
                        Ver regla completa
                    </button>
                    <button type="button" class="rules__copy-rule-button">
                        Copiar como nueva regla
                    </button>
                    <button
                        type="button"
                        class="rules__status-button"
                    >
                        ${rule.status === "active" ? "Desactivar" : "Activar"}
                    </button>

                    <button
                        type="button"
                        class="rules__delete-rule-button"
                    >
                        Eliminar
                    </button>
                </div>
            `;
        const details = card.querySelector(".rules__card-details");
        card.querySelector(".rules__copy-rule-button").addEventListener("click", () => copyRule(rule));
        const viewButton = card.querySelector(".rules__view-rule-button");
        viewButton.addEventListener("click", () => {
            const modalBody = document.createElement("div");
            modalBody.className = "rules__modal-summary";
            const summarySection = document.createElement("section");
            summarySection.className = "rules__explainer rules__explainer--modal";
            renderRuleCombinationSummary(
                summarySection,
                explainRuleCombination({ rule, catalog: ruleCatalog }),
                { compact: true },
            );
            modalBody.appendChild(summarySection);
            const rawDetails = details.cloneNode(true);
            rawDetails.hidden = false;
            modalBody.appendChild(rawDetails);
            ruleDetailsModal.open(rule.name, modalBody);
        });
        const statusButton = card.querySelector(".rules__status-button");
        statusButton.addEventListener("click", async () => {
            await changeRuleStatus(
                rule.id,
                rule.status === "active" ? "inactive" : "active",
            );
        });
        const deleteButton = card.querySelector(".rules__delete-rule-button");
        deleteButton.addEventListener("click", async () => {
            await deleteRule(rule.id);
        });
        rulesList.appendChild(card);
    });
};

/* =========================================================
   API
========================================================= */

/* =========================================================
   CARGAR EL CATÁLOGO DEL MOTOR
   Consulta eventos, parámetros, operadores y acciones admitidos por el backend.
   El editor utiliza esa respuesta para construir opciones compatibles.
========================================================= */
const getRuleCatalog = async () => {
    try {
        const response = await fetch(`${API_URL}/rules/catalog`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            rulesAlertModal.open(
                data.message ?? "No se pudo obtener el catálogo de reglas",
            );
            return false;
        }
        ruleCatalog = {
            ...data,
            operatorsByType: data.operatorsByType || DEFAULT_OPERATORS_BY_TYPE,
            actions: data.actions.filter(action => action.key !== "assign_promotion"),
        };
        return true;
    } catch (error) {
        console.error(error);
        rulesAlertModal.open(error.message);
        return false;
    }
};
/* =========================================================
   CONSULTAR Y RENDERIZAR LAS REGLAS
   Solicita la lista al backend, valida su respuesta y actualiza la pantalla.
   Los fallos se muestran al operador; consultar no ejecuta las reglas.
========================================================= */
const getRules = async () => {
    try {
        const response = await fetch(`${API_URL}/rules`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            rulesAlertModal.open(
                data.message ?? "No se pudieron obtener las reglas",
            );
            return;
        }
        rules = data.data ?? [];
        renderRules(rules);
    } catch (error) {
        console.error(error);
        rulesAlertModal.open(error.message);
    }
};
/* =========================================================
   CAMBIAR EL ESTADO DE UNA REGLA
   Recibe ruleId y status. Envía el cambio al backend y vuelve a consultar la
   lista. El servidor conserva la restricción de no reactivar reglas archivadas.
========================================================= */
const changeRuleStatus = async (ruleId, status) => {
    try {
        const response = await fetch(`${API_URL}/rules/${ruleId}/status`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                status,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            rulesAlertModal.open(
                data.message ?? "No se pudo actualizar la regla",
            );
            return;
        }
        await getRules();
    } catch (error) {
        console.error(error);
        rulesAlertModal.open(error.message);
    }
};
/* =========================================================
   ARCHIVAR UNA REGLA
   Recibe ruleId y solicita su retiro operativo. El backend conserva historial
   y auditoría; el editor actualiza el listado después de una respuesta correcta.
========================================================= */
const deleteRule = async (ruleId) => {
    const confirmDelete = await confirmOperation(
        "¿Deseas eliminar esta regla? Esta acción no se puede deshacer.",
    );
    if (!confirmDelete) {
        return;
    }
    try {
        const response = await fetch(`${API_URL}/rules/${ruleId}`, {
            method: "DELETE",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            rulesAlertModal.open(
                data.message ?? "No se pudo eliminar la regla",
            );
            return;
        }
        rulesAlertModal.open(data.message ?? "Regla eliminada correctamente");
        await getRules();
    } catch (error) {
        console.error(error);
        rulesAlertModal.open(error.message);
    }
};
/* =========================================================
   CONSTRUIR LA SOLICITUD DEL EDITOR
   Devuelve la configuración general, condiciones y acciones con sus campos
   explícitos. Se comparte entre guardar y simular para probar lo que se editó.
========================================================= */
const getRuleFormData = () => {
    const name = document.querySelector("#ruleName").value.trim();
    const description = document.querySelector("#ruleDescription").value.trim();
    const ruleType = document.querySelector("#ruleType").value;
    const event = document.querySelector("#ruleEvent").value;
    const periodDaysValue = document.querySelector("#rulePeriodDays").value;
    const priorityValue = document.querySelector("#rulePriority").value;
    const rule = {
        name,
        description: description === "" ? null : description,
        rule_type: ruleType,
        event,
        analysis_scope: document.querySelector("#ruleAnalysisScope").value,
        analysis_days: periodDaysValue === "" ? null : Number(periodDaysValue),
        recurrence: document.querySelector("#ruleRecurrence").value,
        max_grants:
            document.querySelector("#ruleMaxGrants").value === ""
                ? null
                : Number(document.querySelector("#ruleMaxGrants").value),
        threshold_parameter: document.querySelector("#ruleThresholdParameter")
            .value,
        threshold_amount:
            document.querySelector("#ruleThresholdAmount").value === ""
                ? null
                : Number(document.querySelector("#ruleThresholdAmount").value),
        priority: priorityValue === "" ? 1 : Number(priorityValue),
        conditions: getConditions(),
        actions: getActions(),
    };
    return rule;
};
/* =========================================================
   GUARDAR UNA REGLA NUEVA O EDITADA
   Lee y valida el formulario, selecciona creación o actualización y envía la
   solicitud. Muestra el resultado y actualiza la lista; no reproduce eventos
   pasados para otorgar beneficios retroactivamente.
========================================================= */
const saveRule = async () => {
    const rule = getRuleFormData();
    const errors = validateRule(rule);
    if (errors.length > 0) {
        rulesAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(`${API_URL}/rules`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(rule),
        });
        const data = await response.json();
        if (!response.ok) {
            rulesAlertModal.open(data.message ?? "No se pudo guardar la regla");
            return;
        }
        rulesAlertModal.open(data.message ?? "Regla creada correctamente");
        clearRuleForm();
        await getRules();
    } catch (error) {
        console.error(error);
        rulesAlertModal.open(error.message);
    }
};

/* =========================================================
   EVENTS
========================================================= */

addConditionButton.addEventListener("click", () => {
    addCondition();
});
addActionButton.addEventListener("click", () => {
    addAction();
});
saveRuleButton.addEventListener("click", async () => {
    await saveRule();
});
clearRuleButton.addEventListener("click", () => {
    clearRuleForm();
});
newRuleButton.addEventListener("click", () => {
    clearRuleForm();
    document.querySelector("#ruleEditor").scrollIntoView({
        behavior: "smooth",
        block: "start",
    });
});

/* =========================================================
   INIT
========================================================= */

/* =========================================================
   INICIAR LA PANTALLA DE REGLAS
   Carga los catálogos necesarios, prepara los controles y consulta las reglas
   y entregas pendientes. Informa los errores de inicialización al operador.
========================================================= */
const initRules = async () => {
    const catalogLoaded = await getRuleCatalog();
    if (!catalogLoaded) {
        return;
    }
    clearRuleForm();
    await getRules();
};
initRules();

const showRuleBusinessDate = async () => {
    const notice = document.querySelector("#ruleBusinessDate");
    try {
        const response = await fetch(`${API_URL}/days/operationDate`);
        const data = await response.json();
        notice.textContent = response.ok && data.business_date
            ? `Día operativo abierto: ${data.business_date}`
            : response.status === 404 ? "No hay día operativo abierto." : "Día operativo no disponible.";
    } catch {
        notice.textContent = "Día operativo no disponible.";
    }
};
showRuleBusinessDate();

/* Demo y solicitudes usan componentes propios; no reutilizan funciones de escritura. */
const ruleDemo = new RuleDemo({
    getRule: getRuleFormData,
});
ruleDemo.render(document.querySelector("#ruleDemoInputs"));
/* =========================================================
   MOSTRAR BENEFICIOS QUE ESPERAN CONFIRMACIÓN
   Consulta las reservas, muestra evidencia en un popup y permite confirmar
   las disponibles. El servidor vuelve a validar la campaña y el origen al
   confirmar; un reintento no debe producir otra asignación.
========================================================= */
const loadPendingGrants = async () => {
    const container = document.querySelector("#pendingRuleGrants");
    try {
        const response = await fetch(`${API_URL}/rules/pending-grants`);
        const result = await response.json();
        if (!response.ok) {
            throw new Error(
                result.message || "No se pudieron consultar los pendientes",
            );
        }
        container.replaceChildren();
        if (!result.data.length) {
            container.textContent =
                "No hay entregas pendientes de confirmación.";
        }
        result.data.forEach((claim) => {
            const row = document.createElement("article");
            row.className = "rule-pending-card";
            const text = document.createElement("p");
            text.textContent = `Cliente ${claim.client_id} · ${claim.client_name} · ${claim.promotion_name} · $${Number(claim.amount).toFixed(2)} · Día ${claim.business_date}`;
            const details = document.createElement("button");
            details.type = "button";
            details.textContent = "Ver por qué corresponde";
            details.addEventListener("click", () => {
                const evidence = JSON.parse(claim.evidence_json);
                const content = document.createElement("div");
                const title = document.createElement("p");
                title.textContent = `Regla: ${evidence.rule.name}. Periodo: ${evidence.window.startDate || "inicio del historial"} a ${evidence.window.endDate}.`;
                content.appendChild(title);
                evidence.rule.conditions.forEach((condition) => {
                    const line = document.createElement("p");
                    const definition = ruleCatalog.parameters.find(
                        (parameter) => {
                            return parameter.key === condition.parameter;
                        },
                    );
                    line.textContent = `${definition?.label || condition.parameter}: ${evidence.profile[condition.parameter]} ${condition.operator} ${condition.value}`;
                    content.appendChild(line);
                });
                ruleDetailsModal.open("Beneficio obtenido por regla", content);
            });
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = "Confirmar entrega";
            button.disabled = Boolean(claim.confirmation_blocked);
            if (claim.confirmation_blocked) {
                const explanation = document.createElement("p");
                explanation.textContent = claim.confirmation_blocked;
                row.appendChild(explanation);
            }
            button.addEventListener("click", async () => {
                if (button.disabled) {
                    return;
                }
                button.disabled = true;
                try {
                    const confirmation = await fetch(
                        `${API_URL}/rules/pending-grants/${claim.id}/confirm`,
                        {
                            method: "POST",
                            headers: {
                                "Content-Type": "application/json",
                            },
                            body: "{}",
                        },
                    );
                    const data = await confirmation.json();
                    if (!confirmation.ok) {
                        throw new Error(data.message || "No se pudo confirmar");
                    }
                    rulesAlertModal.open(
                        "Entrega confirmada. La activación conserva las condiciones de disponibilidad del cliente.",
                    );
                    await loadPendingGrants();
                } catch (error) {
                    rulesAlertModal.open(error.message);
                    button.disabled = false;
                }
            });
            row.append(text, details, button);
            container.appendChild(row);
        });
    } catch (error) {
        container.textContent = error.message;
    }
};
document
    .querySelector("#refreshPendingGrants")
    .addEventListener("click", loadPendingGrants);
loadPendingGrants();
