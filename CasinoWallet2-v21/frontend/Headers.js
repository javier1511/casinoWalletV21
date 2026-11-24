import { fieldLabel, fieldType } from "./ReportFields.js";

/* ENCABEZADO: recibe texto o { text, field, type }. Conserva
   new Headers(...).render(container). El campo exacto se conserva
   como metadato; la pantalla presenta un único título legible. */
class Headers {
    constructor(definition, field = "") {
        const options =
            typeof definition === "string"
                ? {
                      text: definition,
                      field,
                  }
                : definition;
        this.container = document.createElement("div");
        this.container.className = "headers__container";
        this.container.dataset.field = options.field || "";
        this.container.dataset.type = options.type || fieldType(options.field);
        this.container.dataset.title =
            options.text || fieldLabel(options.field);
        this.headers = document.createElement("p");
        this.headers.className = "headers_text";
        this.headers.textContent = this.container.dataset.title;
        this.container.appendChild(this.headers);
    }
    render(parent) {
        parent.appendChild(this.container);
    }
}
export default Headers;
