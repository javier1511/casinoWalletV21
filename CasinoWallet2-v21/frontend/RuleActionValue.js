/* =========================================================
   VALOR DE ACCIÓN: CATEGORÍA, PROMOCIÓN O TEXTO SMS

   Parámetro: catálogo de campañas que entrega el backend.
   render recibe tipo y valor inicial. Devuelve un control DOM con
   rules__action-value, compatible con la lectura del formulario.
   Los nombres se insertan con textContent, nunca como HTML.
========================================================= */
export default class RuleActionValue {
    constructor(promotions = []) {
        this.promotions = promotions;
        this.container = document.createElement("div");
    }
    render(type, value = "") {
        let control;
        if (type === "assign_promotion") {
            control = document.createElement("select");
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = this.promotions.length
                ? "Selecciona una campaña vigente"
                : "No hay campañas vigentes disponibles";
            control.append(placeholder);
            for (const promotion of this.promotions) {
                const option = document.createElement("option");
                option.value = String(promotion.id);
                option.textContent = `${promotion.name} · $${Number(promotion.amount).toFixed(2)} · hasta ${promotion.valid_until_date} · ${promotion.delivery_mode === "rule_manual" ? "Con confirmación" : "Automática"}`;
                control.append(option);
            }
            control.setAttribute(
                "aria-label",
                "Promoción que entregará esta acción",
            );
        } else {
            control = document.createElement("input");
            control.type = type === "set_category" ? "number" : "text";
            control.placeholder =
                type === "set_category"
                    ? "Categoría de 1 a 20"
                    : "Texto o plantilla SMS";
            if (type === "set_category") {
                control.min = "1";
                control.max = "20";
                control.step = "1";
            }
        }
        control.className = "rules__input rules__action-value";
        control.value = String(value ?? "");
        this.container.replaceChildren(control);
        return this.container;
    }
}
