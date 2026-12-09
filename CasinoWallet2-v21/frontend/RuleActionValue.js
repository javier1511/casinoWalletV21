/* =========================================================
   VALOR DE ACCIÓN ADICIONAL: CATEGORÍA, PUNTOS O TEXTO SMS

   render recibe tipo y valor inicial. Devuelve un control DOM con
   rules__action-value, compatible con la lectura del formulario.
   Las promociones se configuran en campañas.
========================================================= */
export default class RuleActionValue {
    constructor() {
        this.container = document.createElement("div");
    }
    render(type, value = "") {
        const control = document.createElement("input");
        control.type = ["set_category", "award_points"].includes(type) ? "number" : "text";
        control.placeholder =
            type === "set_category"
                ? "Categoría de 1 a 20"
                : type === "award_points" ? "Cantidad de puntos" : "Texto o plantilla SMS";
        if (type === "set_category") {
            control.min = "1";
            control.max = "20";
            control.step = "1";
        }
        if (type === "award_points") {
            control.min = "1";
            control.max = "1000000";
            control.step = "1";
        }
        control.className = "rules__input rules__action-value";
        control.setAttribute("aria-label", "Valor de la acción adicional");
        control.value = String(value ?? "");
        this.container.replaceChildren(control);
        return this.container;
    }
}
