class DateInput {
    constructor({
        id,
        className = "",
        labelTextContent = "",
        labelClass = "",
        placeholder = "DD/MM/AAAA",
        readOnly = false,
    }) {
        this.isoValue = "";
        this.label = document.createElement("label");
        this.label.textContent = labelTextContent;
        this.label.className = labelClass;
        if (id) {
            this.label.htmlFor = id;
        }
        this.input = document.createElement("input");
        this.input.type = "text";
        this.input.id = id;
        this.input.className = className;
        this.input.placeholder = placeholder;
        this.input.autocomplete = "off";
        this.input.readOnly = true;
        this.picker = document.createElement("input");
        this.picker.type = "date";
        this.picker.tabIndex = -1;
        this.picker.className = "date-input-picker";
        this.picker.setAttribute("aria-hidden", "true");
        const nativeValue = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
        );
        const setDisplayValue = (value) => {
            nativeValue.set.call(this.input, this.formatForDisplay(value));
        };
        Object.defineProperty(this.input, "value", {
            configurable: true,
            get: () => {
                return this.isoValue;
            },
            set: (value) => {
                this.isoValue = this.normalizeIsoDate(value);
                this.picker.value = this.isoValue;
                setDisplayValue(this.isoValue);
            },
        });
        Object.defineProperty(this.input, "displayValue", {
            configurable: true,
            get: () => {
                return this.formatForDisplay(this.isoValue);
            },
        });
        Object.defineProperty(this.input, "dateValue", {
            configurable: true,
            get: () => {
                return this.isoValue;
            },
        });
        this.input.addEventListener("click", () => {
            if (readOnly) {
                return;
            }
            if (typeof this.picker.showPicker === "function") {
                this.picker.showPicker();
                return;
            }
            this.picker.click();
        });
        this.input.addEventListener("keydown", (event) => {
            if (!readOnly && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                if (typeof this.picker.showPicker === "function") {
                    this.picker.showPicker();
                } else {
                    this.picker.click();
                }
            }
        });
        this.picker.addEventListener("change", () => {
            this.isoValue = this.picker.value;
            setDisplayValue(this.isoValue);
            this.input.dispatchEvent(
                new Event("change", {
                    bubbles: true,
                }),
            );
        });
    }
    normalizeIsoDate(value) {
        if (!value) {
            return "";
        }
        const date = String(value).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return date;
        }
        const displayMatch = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!displayMatch) {
            return "";
        }
        const [, day, month, year] = displayMatch;
        return `${year}-${month}-${day}`;
    }
    formatForDisplay(value) {
        if (!value) {
            return "";
        }
        const [year, month, day] = value.split("-");
        if (!year || !month || !day) {
            return "";
        }
        return `${day}/${month}/${year}`;
    }
    render(parent) {
        parent.appendChild(this.label);
        parent.appendChild(this.input);
        parent.appendChild(this.picker);
    }
}
export default DateInput;
