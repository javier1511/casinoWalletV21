class Select {
    constructor({
        id,
        className = "",
        labelTextContent = "",
        labelClass = "",
        options = [],
    }) {
        this.label = document.createElement("label");
        this.label.textContent = labelTextContent;
        this.label.className = labelClass;
        if (id) {
            this.label.htmlFor = id;
        }
        this.select = document.createElement("select");
        this.select.id = id;
        this.select.className = className;
        options.forEach((option) => {
            const item = document.createElement("option");
            item.value = option.value;
            item.textContent = option.text;
            this.select.appendChild(item);
        });
    }
    render(parent) {
        parent.appendChild(this.label);
        parent.appendChild(this.select);
    }
}
export default Select;
