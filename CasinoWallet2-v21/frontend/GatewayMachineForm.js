import Inputs from "./Inputs.js";
import InputHelp from "./InputHelp.js";

/* Datos capturados por el administrador. Nunca se rellenan desde .env. */
class GatewayMachineForm {
    constructor(gateway = {}) {
        this.form = document.createElement("form");
        this.form.className = "gateway__machine-form";
        this.inputs = {};
        const fields = [
            {
                key: "serial_number",
                label: "Número de serie",
                help: "Serie física de la máquina, no de la Raspberry.",
            },
            {
                key: "zone",
                label: "Zona",
                help: "Zona de la sala donde está instalada la máquina.",
            },
            {
                key: "manufacturer",
                label: "Fabricante",
                help: "Fabricante de la máquina, por ejemplo IGT.",
            },
            {
                key: "model",
                label: "Modelo (opcional)",
                help: "Modelo de la máquina. Puedes dejarlo vacío.",
            },
            {
                key: "name",
                label: "Nombre de la máquina",
                help: "Nombre que aparecerá en los reportes, por ejemplo IGT-001.",
            },
        ];
        fields.forEach((field) => {
            const container = document.createElement("div");
            container.className = "gateway__machine-field";
            const input = new Inputs({
                type: "text",
                id: "gateway-machine-" + field.key,
                labelTextContent: field.label,
            });
            input.render(container);
            input.input.name = field.key;
            input.input.required = field.key !== "model";
            input.input.maxLength = 100;
            input.input.value =
                field.key === "name"
                    ? (gateway.machine_name ?? "")
                    : (gateway[field.key] ?? "");
            if (!input.input.value) {
                const detected = gateway.provisioning?.report?.identity;
                const fieldMap = { serial_number:"serialNumber", manufacturer:"manufacturer", model:"model", name:"gameName" };
                if (detected && fieldMap[field.key]) input.input.value = detected[fieldMap[field.key]] ?? "";
            }
            const help = new InputHelp({
                title: field.label,
                description: field.help,
            });
            help.render(input.input);
            this.inputs[field.key] = input.input;
            this.form.appendChild(container);
        });
        this.saveButton = document.createElement("button");
        this.saveButton.type = "submit";
        this.saveButton.textContent = "Guardar datos de máquina";
        this.form.appendChild(this.saveButton);
    }
    getValues() {
        return {
            serial_number: this.inputs.serial_number.value.trim(),
            zone: this.inputs.zone.value.trim(),
            manufacturer: this.inputs.manufacturer.value.trim(),
            model: this.inputs.model.value.trim() || null,
            name: this.inputs.name.value.trim(),
        };
    }
    render(container) {
        container.appendChild(this.form);
    }
}
export default GatewayMachineForm;
