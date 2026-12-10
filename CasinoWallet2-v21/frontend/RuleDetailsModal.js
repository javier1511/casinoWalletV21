import DetailsModal from "./DetailsModal.js";
import Inputs from "./Inputs.js";
import InputHelp from "./InputHelp.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import {
    explainRuleCombination,
    renderRuleCombinationSummary,
} from "./RuleCombinationExplainer.js";
export const analysisScopeNames = {
    history: "Historial completo",
    business_day: "Todo el día operativo del evento",
    last_days: "Últimos días operativos",
    campaign: "Desde el inicio de la campaña",
    since_activation: "Desde la creación de esta regla",
};
export const recurrenceNames = {
    per_event: "Una vez por evento",
    once_per_period: "Una entrega por cliente dentro del periodo",
    per_threshold: "Por cada umbral acumulado",
};
const deliveryNames = {
    operator: "Entrega por operador",
    rule_manual: "Regla con confirmación del operador",
    rule_automatic: "Entrega automática por regla",
};
const operatorNames = {
    "=": "igual a",
    "!=": "distinto de",
    ">": "mayor que",
    ">=": "mayor o igual que",
    "<": "menor que",
    "<=": "menor o igual que",
    between: "entre",
    in: "dentro de la lista",
    not_in: "fuera de la lista",
};

/* Consulta completa de una regla. Las fechas de ejecuciones son independientes
   del filtro de creación del reporte. Abrir el popup no ejecuta la regla. */
class RuleDetailsModal {
    constructor(catalog) {
        this.catalog = catalog;
        this.modal = new DetailsModal();
        this.currency = new CurrencyFormatter();
        this.requestVersion = 0;
    }
    addField(container, label, value) {
        const paragraph = document.createElement("p");
        const title = document.createElement("strong");
        title.textContent = label + ": ";
        paragraph.append(
            title,
            document.createTextNode(value ?? "Sin registro"),
        );
        container.appendChild(paragraph);
    }
    addTitle(container, text) {
        const heading = document.createElement("h3");
        heading.textContent = text;
        container.appendChild(heading);
    }
    reasonText(reason) {
        const reasons = {
            RULE_GRANT_LIMIT_REACHED:
                "Se alcanzó el límite del periodo o todavía no se completa otro tramo.",
            PROMOTION_RULE_LIMIT_REACHED:
                "Las asignaciones y reservas ya alcanzaron el límite.",
            CAMPAIGN_NOT_AVAILABLE:
                "La campaña está inactiva o fuera de vigencia.",
            CAMPAIGN_OPERATOR_ONLY: "La campaña se entrega por operador.",
            PROMOTION_EVENT_ALREADY_GRANTED:
                "Este evento ya obtuvo el beneficio.",
            PROMOTION_RULE_CYCLE_PREVENTED:
                "Se evitó que el beneficio se repitiera por una cadena de promociones.",
            VERIFIED_PROMOTION_EVENT_REQUIRED:
                "Falta un evento confirmado para conceder el beneficio.",
        };
        return reasons[reason] || `Resultado registrado: ${reason}`;
    }
    parameterName(key) {
        return (
            this.catalog.parameters.find((item) => {
                return item.key === key;
            })?.label || key
        );
    }
    open(rule) {
        this.requestVersion += 1;
        const version = this.requestVersion;
        const content = document.createElement("div");
        content.className = "rule-report__details";
        const summarySection = document.createElement("section");
        summarySection.className = "rules__explainer rules__explainer--modal";
        renderRuleCombinationSummary(
            summarySection,
            explainRuleCombination({ rule, catalog: this.catalog }),
            { compact: true },
        );
        content.appendChild(summarySection);
        this.addField(
            content,
            "Descripción",
            rule.description || "Sin descripción",
        );
        this.addField(
            content,
            "Estado",
            rule.deleted_at
                ? "Archivada"
                : rule.status === "active"
                  ? "Activa"
                  : "Inactiva",
        );
        this.addField(
            content,
            "Evento",
            this.catalog.events.find((event) => {
                return event.key === rule.event;
            })?.label || rule.event,
        );
        this.addField(
            content,
            "Periodo de análisis",
            analysisScopeNames[rule.analysis_scope],
        );
        if (rule.analysis_scope === "last_days") {
            this.addField(
                content,
                "Días incluidos",
                `${rule.analysis_days}; incluye el día operativo del evento`,
            );
        }
        if (rule.analysis_scope === "since_activation") {
            this.addField(
                content,
                "Corte de creación",
                `${rule.created_at}. Excluye los movimientos anteriores a ese instante.`,
            );
        }
        this.addField(
            content,
            "Repetición",
            recurrenceNames[rule.recurrence] || rule.recurrence,
        );
        this.addField(
            content,
            "Máximo por cliente y campaña dentro del periodo",
            rule.max_grants ?? "Sin límite configurado",
        );
        this.addField(content, "Prioridad", rule.priority);
        this.addField(
            content,
            "Creada por",
            rule.creator_name || "Sin usuario registrado",
        );
        this.addField(
            content,
            "Día operativo de creación",
            rule.created_business_date,
        );
        this.addField(content, "Fecha y hora de registro", rule.created_at);
        if (rule.deleted_at) {
            this.addField(content, "Archivada el", rule.deleted_at);
        }
        if (rule.threshold_parameter) {
            this.addField(
                content,
                "Métrica del umbral",
                this.parameterName(rule.threshold_parameter),
            );
            this.addField(
                content,
                "Valor de cada umbral",
                rule.threshold_amount,
            );
        }
        this.addTitle(content, "Condiciones: deben cumplirse todas");
        for (const condition of rule.conditions) {
            let value = condition.value;
            if (condition.operator === "between") {
                value += ` y ${condition.second_value}`;
            }
            this.addField(
                content,
                this.parameterName(condition.parameter),
                `${operatorNames[condition.operator] || condition.operator} ${value}`,
            );
        }
        if (!rule.conditions.length) {
            this.addField(content, "Condiciones", "Sin condiciones");
        }
        this.addTitle(content, "Acciones");
        for (const action of rule.actions) {
            const label =
                this.catalog.actions.find((item) => {
                    return item.key === action.action_type;
                })?.label || action.action_type;
            const campaign = rule.campaigns.find((item) => {
                return item.id === Number(action.action_value);
            });
            this.addField(
                content,
                label,
                campaign
                    ? `#${campaign.id} · ${campaign.name}`
                    : action.action_value,
            );
        }
        for (const campaign of rule.campaigns) {
            this.addTitle(content, `Campaña #${campaign.id}: ${campaign.name}`);
            this.addField(
                content,
                "Monto",
                this.currency.format(campaign.amount),
            );
            this.addField(
                content,
                "Modalidad",
                deliveryNames[campaign.delivery_mode],
            );
            this.addField(
                content,
                "Vigencia operativa",
                `${campaign.valid_from_date} ${campaign.valid_from_time || "al abrir"} — ${campaign.valid_until_date} ${campaign.valid_until_time || "al cerrar"}`,
            );
            this.addField(
                content,
                "Activación automática",
                campaign.auto_activate
                    ? "Sí, cuando corresponde y no hay otra activa"
                    : "No; requiere activación del operador",
            );
            this.addField(
                content,
                "Vencimiento de ganancias",
                campaign.forfeit_winnings_on_expiration
                    ? "Las ganancias sujetas al vencimiento se cancelan al vencer la campaña"
                    : "Las ganancias se conservan conforme a la política de liberación",
            );
        }
        this.addTitle(content, "Ejecuciones por día operativo");
        const dates = document.createElement("div");
        dates.className = "rule-report__execution-dates";
        content.appendChild(dates);
        new Inputs({
            type: "date",
            id: "ruleExecutionStart",
            labelTextContent: "Ejecuciones desde",
        }).render(dates);
        new Inputs({
            type: "date",
            id: "ruleExecutionEnd",
            labelTextContent: "Ejecuciones hasta",
        }).render(dates);
        const start = dates.querySelector("#ruleExecutionStart");
        const end = dates.querySelector("#ruleExecutionEnd");
        new InputHelp({
            title: "Fechas de ejecución",
            description:
                "Consulta cuándo fue evaluada la regla. No reutiliza las fechas de creación. Cumplir condiciones no significa que se acreditó una promoción: revisa cada acción.",
        }).render(start);
        const search = document.createElement("button");
        search.type = "button";
        search.className = "button-primary";
        search.textContent = "Consultar ejecuciones";
        dates.appendChild(search);
        const results = document.createElement("div");
        results.className = "rule-report__executions";
        const previous = document.createElement("button");
        const next = document.createElement("button");
        previous.type = next.type = "button";
        previous.textContent = "Anteriores";
        next.textContent = "Siguientes";
        previous.disabled = next.disabled = true;
        content.append(results, previous, next);
        let page = 1;
        let period = null;
        const loadExecutions = async () => {
            search.disabled = previous.disabled = next.disabled = true;
            results.textContent = "Consultando…";
            try {
                const query = new URLSearchParams({
                    ...period,
                    page,
                    pageSize: 25,
                });
                const response = await fetch(
                    `${API_URL}/rules/created-report/${rule.id}/executions?${query}`,
                );
                const data = await response.json();
                if (!response.ok) {
                    throw new Error(data.message);
                }
                if (version !== this.requestVersion) {
                    return;
                }
                results.replaceChildren();
                this.addField(
                    results,
                    "Resultados",
                    `${data.total} evaluaciones · Página ${data.page} de ${Math.max(1, Math.ceil(data.total / data.pageSize))}`,
                );
                for (const entry of data.rows) {
                    const item = document.createElement("article");
                    this.addTitle(
                        item,
                        `Cliente #${entry.client_id} · ${entry.business_date}`,
                    );
                    this.addField(item, "Evento", entry.event_key);
                    this.addField(
                        item,
                        "Condiciones",
                        entry.result.matched
                            ? "Se cumplieron"
                            : "No se cumplieron",
                    );
                    if (entry.result.reason) {
                        this.addField(
                            item,
                            "Motivo registrado",
                            this.reasonText(entry.result.reason),
                        );
                    }
                    if (entry.result.window) {
                        const window = entry.result.window;
                        this.addField(
                            item,
                            "Periodo evaluado",
                            `${window.startDate || window.creationCutoff || "Inicio del historial"} a ${window.endDate}`,
                        );
                    }
                    for (const condition of entry.result.conditions || []) {
                        this.addField(
                            item,
                            condition.label ||
                                this.parameterName(condition.parameter),
                            `Consultado: ${condition.actual ?? "Sin dato"}; requerido: ${operatorNames[condition.operator] || condition.operator} ${condition.expected}${condition.second_value != null ? " y " + condition.second_value : ""}. ${condition.matched ? "Cumple" : "No cumple"}`,
                        );
                    }
                    for (const action of entry.result.actions || []) {
                        const actionName =
                            this.catalog.actions.find((candidate) => {
                                return candidate.key === action.action_type;
                            })?.label ||
                            action.action_type ||
                            "Acción";
                        this.addField(
                            item,
                            actionName,
                            `${action.executed ? "Ejecutada" : "No ejecutada"}${action.reason ? " · " + this.reasonText(action.reason) : ""}`,
                        );
                    }
                    for (const action of entry.result.actions || []) {
                        for (const claim of action.claims || []) {
                            let outcome =
                                "Reservada; esperaba confirmación del operador";
                            if (claim.status === "assigned") {
                                outcome = `Asignación #${claim.client_promotion_id}; ${claim.activated ? "activada" : "pendiente de activar"}`;
                            }
                            this.addField(
                                item,
                                `Beneficio #${claim.id} en esa evaluación`,
                                outcome,
                            );
                        }
                    }
                    results.appendChild(item);
                }
                previous.disabled = data.page <= 1;
                next.disabled = data.page * data.pageSize >= data.total;
            } catch (error) {
                if (version === this.requestVersion) {
                    results.textContent = error.message;
                }
            } finally {
                search.disabled = false;
            }
        };
        search.addEventListener("click", () => {
            page = 1;
            period = {
                startDate: start.value,
                endDate: end.value,
            };
            loadExecutions();
        });
        previous.addEventListener("click", () => {
            page -= 1;
            loadExecutions();
        });
        next.addEventListener("click", () => {
            page += 1;
            loadExecutions();
        });
        this.modal.open(`Regla #${rule.id}: ${rule.name}`, content);
    }
}
export default RuleDetailsModal;
