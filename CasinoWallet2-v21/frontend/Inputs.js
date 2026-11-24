import DateInput from "./DateInput.js";
class Inputs {
    constructor({
        type,
        placeholder = "",
        id,
        className = "",
        labelTextContent = "",
        labelClass = "",
        readOnly = false,
    }) {
        if (type === "date") {
            return new DateInput({
                id,
                className,
                labelTextContent,
                labelClass,
                placeholder: placeholder || "DD/MM/AAAA",
                readOnly,
            });
        }
        this.label = document.createElement("label");
        this.label.textContent = labelTextContent;
        this.label.className = labelClass;
        if (id) {
            this.label.htmlFor = id;
        }
        this.input = document.createElement("input");
        this.input.type = type;
        this.input.placeholder = placeholder;
        this.input.id = id;
        this.input.className = className;
        this.input.readOnly = readOnly;
    }
    render(parent) {
        parent.appendChild(this.label);
        parent.appendChild(this.input);
    }
}
export default Inputs;
