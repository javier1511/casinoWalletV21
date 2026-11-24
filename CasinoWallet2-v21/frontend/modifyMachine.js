import { formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
const auth = new Auth();
auth.protectPage();
renderMenu(document.querySelector(".menu-container"));
new Title({
    text: "Administrar máquinas",
    className: "cashiersReport__title",
}).render(document.querySelector(".report__text-container"));
const alertModal = new Modal();
const table = document.querySelector(".modifyMachines__data-container");
const headerContainer = document.querySelector(
    ".modifyMachines__headers-container",
);
const modal = document.querySelector(".gateways__modal");
const modalTitle = document.querySelector(".gateways__modal-title-container");
const modalContent = document.querySelector(".gateway__modal-main-container");
const fields = [
    {
        name: "machineCode",
        key: "machine_code",
        label: "Código de máquina",
        required: true,
    },
    {
        name: "name",
        key: "name",
        label: "Nombre",
    },
    {
        name: "manufacturer",
        key: "manufacturer",
        label: "Fabricante",
    },
    {
        name: "model",
        key: "model",
        label: "Modelo",
    },
    {
        name: "zone",
        key: "zone",
        label: "Zona",
    },
    {
        name: "serialNumber",
        key: "serial_number",
        label: "Número de serie",
    },
    {
        name: "protocol",
        key: "protocol",
        label: "Protocolo",
    },
    {
        name: "connectionType",
        key: "connection_type",
        label: "Tipo de conexión",
    },
    {
        name: "connectionVersion",
        key: "connection_version",
        label: "Versión de conexión",
    },
    {
        name: "connectionConfig",
        key: "connection_config",
        label: "Configuración JSON",
    },
];
const statuses = [
    "not_configured",
    "connected",
    "disconnected",
    "maintenance",
    "error",
    "disabled",
];
let machines = [];
let selectedMachine = null;
const request = async (route, options = {}) => {
    const response = await fetch(`${API_URL}${route}`, {
        ...options,
        headers: {
            ...(options.body
                ? {
                      "Content-Type": "application/json",
                  }
                : {}),
            ...options.headers,
        },
    });
    const data = await response.json();
    if (!response.ok) {
        throw new Error(data.message ?? "No se pudo completar la solicitud");
    }
    return data;
};
[
    {
        text: "ID de máquina",
        field: "id",
    },
    {
        text: "Código de máquina",
        field: "machine_code",
    },
    {
        text: "Nombre de máquina",
        field: "name",
    },
    {
        text: "Fabricante",
        field: "manufacturer",
    },
    {
        text: "Modelo",
        field: "model",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "Conexión SAS",
        field: "sas_online",
    },
    {
        text: "Acción",
        field: "",
    },
].forEach((name) => {
    return new Headers(name).render(headerContainer);
});
const renderMachines = () => {
    table.innerHTML = "";
    machines.forEach((machine) => {
        const row = document.createElement("div");
        row.className = "modifyMachines__data-row";
        const values = [
            machine.id,
            machine.machine_code,
            machine.name,
            machine.manufacturer,
            machine.model,
            machine.status,
            machine.sas_online ? "En línea" : "Sin conexión",
        ];
        values.forEach((value) => {
            const cell = document.createElement("p");
            cell.className = "gateways__data";
            cell.textContent = value ?? "";
            row.appendChild(cell);
        });
        const button = document.createElement("button");
        button.className = "machine-admin__button";
        button.type = "button";
        button.textContent = "Editar";
        button.addEventListener("click", () => {
            return openMachine(machine.id);
        });
        row.appendChild(button);
        table.appendChild(row);
    });
};
const loadMachines = async () => {
    try {
        const data = await request("/machines");
        machines = data.machines ?? [];
        renderMachines();
    } catch (error) {
        alertModal.open(error.message);
    }
};
const openMachine = async (id) => {
    try {
        // GET individual para editar siempre la versión más reciente.
        const data = await request(`/machines/${id}`);
        selectedMachine = data.machine;
        renderForm();
        modal.classList.add("gateways__modal--active");
    } catch (error) {
        alertModal.open(error.message);
    }
};
const renderForm = () => {
    modalTitle.textContent = `Máquina ${selectedMachine.id}: ${selectedMachine.machine_code}`;
    modalContent.innerHTML = "";
    const form = document.createElement("form");
    form.className = "machine-admin__form";
    fields.forEach((field) => {
        const label = document.createElement("label");
        label.textContent = field.label;
        const input = document.createElement("input");
        input.name = field.name;
        input.type = "text";
        input.required = Boolean(field.required);
        input.value = selectedMachine[field.key] ?? "";
        label.appendChild(input);
        form.appendChild(label);
    });
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = "Guardar cambios";
    form.appendChild(save);
    form.addEventListener("submit", saveMachine);
    const statusLabel = document.createElement("label");
    statusLabel.textContent = "Estado administrativo";
    const select = document.createElement("select");
    select.name = "status";
    statuses.forEach((status) => {
        const option = document.createElement("option");
        option.value = status;
        option.textContent = formatReportValue("status", status);
        option.selected = selectedMachine.status === status;
        select.appendChild(option);
    });
    statusLabel.appendChild(select);
    /* El estado comparte la misma acción Guardar cambios. */
    form.insertBefore(statusLabel, save);
    modalContent.appendChild(form);
    const note = document.createElement("p");
    note.className = "machine-admin__note";
    note.textContent =
        "Este estado es administrativo. No modifica sas_online ni envía comandos a la máquina.";
    modalContent.appendChild(note);
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Cerrar";
    close.className = "button-secondary";
    close.addEventListener("click", () => {
        return modal.classList.remove("gateways__modal--active");
    });
    modalContent.appendChild(close);
};
const saveMachine = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = {};
    fields.forEach((field) => {
        const value = form.elements[field.name].value.trim();
        body[field.name] = value || (field.required ? "" : null);
    });
    if (!body.machineCode) {
        alertModal.open("El código de máquina es obligatorio");
        return;
    }
    if (body.connectionConfig) {
        try {
            JSON.parse(body.connectionConfig);
        } catch {
            alertModal.open(
                "La configuración de conexión debe ser JSON válido",
            );
            return;
        }
    }
    const save = form.querySelector('button[type="submit"]');
    const previousStatus = selectedMachine.status;
    const selectedStatus = form.elements.status.value;
    save.disabled = true;
    try {
        const data = await request(`/machines/${selectedMachine.id}`, {
            method: "PUT",
            body: JSON.stringify(body),
        });
        selectedMachine = data.machine;

        /* Sólo actualizar estado si cambió; nunca modificar SAS online. */
        if (selectedStatus !== previousStatus) {
            try {
                const changed = await request(
                    `/machines/${selectedMachine.id}/status`,
                    {
                        method: "PUT",
                        body: JSON.stringify({
                            status: selectedStatus,
                        }),
                    },
                );
                selectedMachine = changed.machine;
            } catch (statusError) {
                await loadMachines();
                renderForm();
                alertModal.open(
                    `Los datos se guardaron, pero el estado NO: ${statusError.message}. Revisa la máquina antes de reintentar.`,
                );
                return;
            }
        }
        await loadMachines();
        renderForm();
        alertModal.open(
            "Datos y estado administrativo actualizados correctamente",
        );
    } catch (error) {
        alertModal.open(error.message);
    } finally {
        save.disabled = false;
    }
};
modal.addEventListener("click", (event) => {
    if (event.target === modal) {
        modal.classList.remove("gateways__modal--active");
        selectedMachine = null;
    }
});
loadMachines();
