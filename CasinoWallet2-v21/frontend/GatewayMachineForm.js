import Inputs from "./Inputs.js";
import InputHelp from "./InputHelp.js";

export const gatewayMachineDisplayName = gateway => {
    if (gateway.machine_name) return gateway.machine_name;
    const suggestion = gateway.provisioning?.suggestedMachineName;
    return !gateway.machine_id && suggestion ? `${suggestion} (pendiente)` : "";
};

/* Datos capturados por el administrador. Nunca se rellenan desde .env. */
class GatewayMachineForm {
    constructor(gateway = {}) {
        this.form = document.createElement("form");
        this.form.className = "gateway__machine-form";
        this.inputs = {};
        this.automaticValues = {};
        this.editedFields = new Set();
        this.saving = false;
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
                help: gateway.provisioning ? "Nombre técnico sugerido con fabricante y serie. El nombre único definitivo se asigna al guardar." : "Nombre que aparecerá en los reportes, por ejemplo IGT-001.",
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
            this.automaticValues[field.key] = input.input.value;
            input.input.addEventListener("input", () => this.editedFields.add(field.key));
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
        this.transferInstruction = document.createElement("p");
        this.transferInstruction.dataset.gatewayMachineTransferInstruction = "";
        this.transferInstruction.style.gridColumn = "1 / -1";
        this.transferInstruction.setAttribute("role", "status");
        this.form.append(this.transferInstruction, this.saveButton);
        this.updateGateway(gateway);
    }
    /* Completar datos detectados durante un diagnóstico sin reemplazar la captura. */
    updateGateway(gateway) {
        this.managed = Boolean(gateway.provisioning);
        if (this.managed) {
            const detected = gateway.provisioning.report?.identity;
            const fieldMap = { serial_number: "serialNumber", manufacturer: "manufacturer", model: "model" };
            for (const [key, detectedKey] of Object.entries(fieldMap)) {
                const input = this.inputs[key];
                const value = gateway[key] || detected?.[detectedKey] || "";
                if (!this.editedFields.has(key) && input.value === this.automaticValues[key]) {
                    input.value = value;
                    this.automaticValues[key] = input.value;
                }
            }
            if (this.machineId && this.machineId !== gateway.machine_id && !this.editedFields.has("zone") && this.inputs.zone.value === this.automaticValues.zone) {
                this.inputs.zone.value = gateway.zone ?? "";
                this.automaticValues.zone = this.inputs.zone.value;
            }
            this.machineId = gateway.machine_id;
            const serial = this.inputs.serial_number;
            serial.readOnly = Boolean(detected?.serialNumber && (gateway.machine_id || serial.value.trim().toLowerCase() === detected.serialNumber.toLowerCase()));
            this.machineName = gateway.machine_name ?? "";
            this.inputs.name.readOnly = true;
            this.inputs.name.required = false;
            this.inputs.name.value = gatewayMachineDisplayName(gateway);
            this.inputs.name.placeholder = "Se asignará automáticamente";
        }
        this.requiresTransfer = gateway.provisioning?.requiresTransfer === true;
        this.transferInstruction.textContent = gateway.provisioning?.report?.transferSafe === true
            ? "La Raspberry conserva una vinculación anterior. Abre Diagnóstico → Preparar traslado (conservar historial). Confirma la conciliación de la base o máquina anterior antes de guardar los datos."
            : "La Raspberry conserva una vinculación anterior. Aún no puede preparar el traslado: revisa Diagnóstico, el crédito de la máquina y las operaciones o entregas pendientes. No borres el historial.";
        this.transferInstruction.hidden = !this.requiresTransfer;
        this.setSaving(this.saving);
    }
    setSaving(saving) {
        this.saving = saving;
        this.saveButton.disabled = saving || this.requiresTransfer;
    }
    getValues() {
        return {
            serial_number: this.inputs.serial_number.value.trim(),
            zone: this.inputs.zone.value.trim(),
            manufacturer: this.inputs.manufacturer.value.trim(),
            model: this.inputs.model.value.trim() || null,
            name: this.managed ? this.machineName : this.inputs.name.value.trim(),
        };
    }
    render(container) {
        container.appendChild(this.form);
    }
}
export default GatewayMachineForm;
