import Inputs from "./Inputs.js";
import InputHelp from "./InputHelp.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";

/* Simulación del servidor con los datos de un cliente existente.
   Esta clase sólo consulta /rules/test/event; nunca llama a asignación o activación. */
class RuleDemo {
    /* =========================================================
     PREPARAR EL DEMO DE REGLAS
     Recibe getRule, la función que lee la regla del formulario. Conserva las
     referencias a resultados, estado y botón. Construir la clase no consulta la API.
  ========================================================= */
    constructor({ getRule }) {
        this.getRule = getRule;
        this.status = document.querySelector("#ruleDemoStatus");
        this.results = document.querySelector("#ruleDemoResults");
        this.button = document.querySelector("#simulateRuleButton");
    }
    /* =========================================================
     MOSTRAR LOS DATOS DEL EJEMPLO
     Recibe el contenedor y renderiza los componentes Inputs del cliente, sesión
     y depósito hipotético, con sus ayudas. Deja los campos vacíos. El importe
     del ejemplo representa el evento actual; no se guarda como una venta real.
  ========================================================= */
    render(container) {
        const clientInput = new Inputs({
            type: "number",
            id: "demoClientId",
            labelTextContent: "ID del cliente",
            className: "rules__input",
        });
        clientInput.render(container);
        const sessionInput = new Inputs({
            type: "number",
            id: "demoSessionId",
            labelTextContent: "ID de sesión terminada (si aplica)",
            className: "rules__input",
        });
        sessionInput.render(container);
        const depositInput = new Inputs({
            type: "number",
            id: "demoDepositAmount",
            labelTextContent: "Depósito recibido del ejemplo (bruto, si aplica)",
            className: "rules__input",
        });
        depositInput.render(container);
        const clientHelp = new InputHelp({
            title: "Cliente de la prueba",
            description:
                "Consulta el historial de un cliente existente. No crea clientes ni cambia sus datos.",
        });
        clientHelp.render(clientInput.input);
        const sessionHelp = new InputHelp({
            title: "Sesión del ejemplo",
            description:
                "Para sesión terminada, selecciona una sesión completada del mismo cliente. Sus importes alimentan las condiciones de esa sesión.",
        });
        sessionHelp.render(sessionInput.input);
        const depositHelp = new InputHelp({
            title: "Depósito hipotético",
            description:
                "Captura el importe recibido antes de reserva y custodia. Este ejemplo no se guarda ni se suma a los depósitos acumulados reales.",
            example:
                "Con importe 100 puedes probar la condición depósito actual = 100; el historial se consulta por separado.",
        });
        depositHelp.render(depositInput.input);
        for (const label of [...container.querySelectorAll(":scope > label")]) {
            const control = label.nextElementSibling;
            const field = document.createElement("div");
            field.className = "rules__field";
            label.before(field);
            field.append(label, control);
        }
        this.button.addEventListener("click", () => {
            return this.simulate();
        });
    }
    /* =========================================================
     CONSULTAR EL RESULTADO SIN APLICAR ACCIONES
     Valida el cliente, lee la regla y envía el contexto a /rules/test/event.
     Deshabilita el botón mientras espera para evitar solicitudes simultáneas.
     Muestra condiciones y propuestas; no llama a asignación ni activación.
     Ante un error informa el mensaje y siempre vuelve a habilitar el botón.
  ========================================================= */
    async simulate() {
        if (this.button.disabled) {
            return;
        }
        const clientId = Number(document.querySelector("#demoClientId").value);
        if (!Number.isSafeInteger(clientId) || clientId <= 0) {
            this.status.textContent = "Indica el ID de un cliente existente.";
            return;
        }
        this.button.disabled = true;
        this.results.replaceChildren();
        this.status.textContent = "Evaluando sin aplicar cambios…";
        try {
            const rule = this.getRule();
            const session = document.querySelector("#demoSessionId").value;
            const amount = document.querySelector("#demoDepositAmount").value;
            const context = {};
            if (session) {
                context.machine_session_id = Number(session);
            }
            if (amount !== "") {
                context.deposit_amount = Number(amount);
            }
            const response = await apiFetch(`${API_URL}/rules/test/event`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    rule,
                    event: rule.event,
                    clientId,
                    context,
                }),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(
                    result.message || "No se pudo simular la regla.",
                );
            }
            this.renderResults(result.data);
            this.status.textContent =
                "Simulación terminada. No se modificaron datos.";
        } catch (error) {
            this.status.textContent = error.message;
        } finally {
            this.button.disabled = false;
        }
    }
    /* =========================================================
     TRADUCIR EL MOTIVO DE UNA ACCIÓN NO DISPONIBLE
     Recibe el código devuelto por la API y devuelve su explicación para el operador.
     Un código desconocido conserva un mensaje general sin inventar un resultado.
  ========================================================= */
    reasonText(reason) {
        const reasons = {
            RULE_GRANT_LIMIT_REACHED:
                "alcanzó el límite del periodo o todavía no completa otro tramo",
            PROMOTION_RULE_LIMIT_REACHED:
                "los beneficios ya otorgados o reservados alcanzaron el límite",
            CAMPAIGN_NOT_AVAILABLE:
                "la campaña no está activa o no está dentro de su vigencia",
            CAMPAIGN_OPERATOR_ONLY:
                "esta campaña se entrega directamente por operador",
            PROMOTION_EVENT_ALREADY_GRANTED:
                "este movimiento ya obtuvo su beneficio",
            PROMOTION_RULE_CYCLE_PREVENTED:
                "se evitó que una promoción genere otra vez la misma campaña",
        };
        return (
            reasons[reason] ||
            "la acción no está disponible con esta configuración"
        );
    }
    /* =========================================================
     MOSTRAR CONDICIONES Y PROPUESTAS DE LA SIMULACIÓN
     Recibe el resultado del servidor. Para cada regla muestra el periodo, valor
     consultado, comparación, valor requerido y cumplimiento. Describe las entregas
     o categorías propuestas. Usa textContent; mostrar el resultado no ejecuta
     ninguna de esas acciones.
  ========================================================= */
    renderResults(result) {
        for (const evaluation of result.results) {
            const section = document.createElement("section");
            section.className = "rule-demo__result";
            const heading = document.createElement("h3");
            if (evaluation.matched) {
                heading.textContent = "Cumple las condiciones";
            } else {
                heading.textContent = "No cumple las condiciones";
            }
            const period = document.createElement("p");
            if (evaluation.window) {
                period.textContent = `Desde ${evaluation.window.startDate || evaluation.window.creationCutoff || "el inicio del historial"} hasta el día operativo ${evaluation.window.endDate}.`;
            } else {
                period.textContent =
                    evaluation.reason === "RULE_CAMPAIGN_REQUIRED"
                        ? "Requiere vincularse a una campaña para evaluar el periodo de campaña."
                        : evaluation.reason;
            }
            const table = document.createElement("table");
            table.className = "ops-table";
            const tableHead = document.createElement("thead");
            const headerRow = document.createElement("tr");
            for (const title of [
                "Condición",
                "Valor consultado",
                "Comparación",
                "Valor requerido",
                "Resultado",
            ]) {
                const header = document.createElement("th");
                header.textContent = title;
                headerRow.appendChild(header);
            }
            tableHead.appendChild(headerRow);
            const body = document.createElement("tbody");
            for (const condition of evaluation.conditions || []) {
                const row = document.createElement("tr");
                let expectedValue = String(condition.expected);
                if (condition.second_value != null) {
                    expectedValue += " a " + condition.second_value;
                }
                let conditionResult = "No cumple";
                if (condition.matched) {
                    conditionResult = "Cumple";
                }
                const values = [
                    condition.label,
                    condition.actual ?? "Sin dato",
                    condition.operator,
                    expectedValue,
                    conditionResult,
                ];
                values.forEach((value) => {
                    const cell = document.createElement("td");
                    cell.textContent = value;
                    row.appendChild(cell);
                });
                body.appendChild(row);
            }
            table.append(tableHead, body);
            section.append(heading, period, table);
            if (evaluation.matched && !(evaluation.actions || []).length) {
                const text = document.createElement("p");
                text.textContent = "Condiciones válidas. En operación, una campaña vinculada determina sus promociones y su vigencia.";
                section.appendChild(text);
            }
            for (const action of evaluation.actions || []) {
                const text = document.createElement("p");
                if (action.action_type === "assign_promotion") {
                    if (action.quantity) {
                        let deliveryDescription =
                            "Se otorgarían automáticamente.";
                        if (action.delivery_mode === "rule_manual") {
                            deliveryDescription =
                                "Esperarían confirmación del operador.";
                        }
                        text.textContent = `Corresponden ${action.quantity} entregas de la promoción ${action.promotion_id}. ${deliveryDescription}`;
                    } else {
                        text.textContent = `No corresponde otra entrega: ${this.reasonText(action.reason)}.`;
                    }
                } else if (action.action_type === "set_category") {
                    text.textContent = `Se asignaría la categoría ${action.action_value}.`;
                } else if (action.action_type === "award_points") {
                    text.textContent = `Se acreditarían ${action.action_value} puntos.`;
                } else {
                    text.textContent =
                        "La acción no está disponible para ejecución en esta prueba.";
                }
                section.appendChild(text);
            }
            this.results.appendChild(section);
        }
    }
}
export default RuleDemo;
