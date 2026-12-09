import db from "../database/db.js";
import gatewayRepository from "./gateway.repository.js";
import machineRepository from "./machine.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import { gatewayProvisioningStatus } from "./gatewayProvisioning.service.js";
import { findMachineBySerial, findMachineByName, uniqueManagedMachineName } from "./machineIdentity.js";

/* Datos administrativos de la máquina vinculada al gateway.
   No se obtienen del heartbeat, del número de serie de la Raspberry ni de .env. */
const requiredFields = ["serial_number", "zone", "manufacturer", "name"];
const labels = {
    serial_number: "Número de serie",
    zone: "Zona",
    manufacturer: "Fabricante",
    name: "Nombre de la máquina",
    model: "Modelo",
};

/* Recibe una máquina o null. Devuelve los campos pendientes y si puede
   autorizarse. Model es opcional y nunca bloquea la autorización. */
export const machineConfigurationStatus = (machine) => {
    const missingFields = requiredFields.filter((field) => {
        return typeof machine?.[field] !== "string" || !machine[field].trim();
    });
    return { complete: missingFields.length === 0, missingFields };
};

/* Valida un formulario completo. Los límites evitan almacenar objetos,
   controles invisibles o texto excesivo. No convierte objetos a texto. */
export const validateMachineConfiguration = (payload = {}) => {
    const data = {};
    const errors = [];
    for (const field of [...requiredFields, "model"]) {
        const value = payload[field];
        if (
            field === "model" &&
            (value === undefined ||
                value === null ||
                (typeof value === "string" && !value.trim()))
        ) {
            data.model = null;
            continue;
        }
        if (typeof value !== "string" || !value.trim()) {
            errors.push({
                field,
                message: `${labels[field]} es obligatorio y debe ser texto.`,
            });
            continue;
        }
        const text = value.trim();
        if (text.length > 100 || /[\u0000-\u001f\u007f]/.test(text)) {
            errors.push({
                field,
                message: `${labels[field]} debe tener hasta 100 caracteres, sin caracteres de control.`,
            });
            continue;
        }
        data[field] = text;
    }
    return { valid: errors.length === 0, data, errors };
};

/* Proyección común para listado, detalle y respuesta de guardar.
   serial_number corresponde a la máquina; device_id identifica la Raspberry. */
export const gatewayWithMachineConfiguration = (gateway, machine) => {
    if (!gateway) return null;
    const status = machineConfigurationStatus(machine);
    return {
        ...gateway,
        machine_id: machine?.id ?? null,
        machine_name: machine?.name ?? null,
        serial_number: machine?.serial_number ?? null,
        zone: machine?.zone ?? null,
        manufacturer: machine?.manufacturer ?? null,
        model: machine?.model ?? null,
        configuration_complete: status.complete,
        missing_configuration_fields: status.missingFields,
        provisioning: gatewayProvisioningStatus(gateway, machine),
    };
};

/* Guarda exclusivamente datos administrativos. Crea la máquina al guardar
   por primera vez y conserva su identidad en las ediciones siguientes.
   Máquina, nombre visible y evento de auditoría se confirman juntos. */
export const saveGatewayMachineConfiguration = (gatewayId, payload, userId) => {
    return db
        .transaction(() => {
            const gateway = gatewayRepository.findById(gatewayId);
            if (!gateway) return null;
            let machine = machineRepository.findByGatewayId(gatewayId);
            const provisioning = gatewayProvisioningStatus(gateway, machine);
            if (provisioning?.requiresTransfer) {
                throw Object.assign(new Error("Concilia el historial anterior y prepara el traslado en Diagnóstico antes de guardar los datos de la máquina."), { status: 409 });
            }
            const input = {...payload};
            if(provisioning && typeof input.serial_number==="string" && input.serial_number.trim() && typeof input.manufacturer==="string" && input.manufacturer.trim()) {
                input.name=machine?.name && machine.zone ? machine.name : uniqueManagedMachineName(db,input.manufacturer,input.serial_number,machine?.id??-1);
            }
            const validation=validateMachineConfiguration(input);
            if(!validation.valid) throw Object.assign(new Error("Completa los datos obligatorios de la máquina."),{status:400,details:validation.errors});
            if (provisioning) {
                const detected = provisioning.report?.identity?.serialNumber;
                if (!detected || detected.toLowerCase() !== validation.data.serial_number.toLowerCase()) {
                    throw Object.assign(new Error("El número de serie debe coincidir con el diagnóstico SAS."), {status:409});
                }
                if (machine?.serial_number && machine.serial_number.toLowerCase() !== detected.toLowerCase()) {
                    throw Object.assign(new Error("Se detectó otra máquina. Conserva la asignación histórica hasta conciliar y reasignar el gateway."), {status:409});
                }
                if (provisioning.transfer && provisioning.transfer.target_serial.toLowerCase() !== detected.toLowerCase()) throw Object.assign(new Error("La serie detectada no coincide con el traslado aprobado."),{status:409});
            }
            const duplicate = findMachineBySerial(db,validation.data.serial_number,machine?.id??-1);
            if (duplicate && provisioning?.transfer && duplicate.gateway_id === null && !machine) {
                db.prepare("UPDATE machines SET gateway_id=? WHERE id=?").run(gatewayId,duplicate.id);
                machine = machineRepository.findById(duplicate.id);
                validation.data.name=machine.name ?? uniqueManagedMachineName(db,validation.data.manufacturer,validation.data.serial_number,machine.id);
            } else if (duplicate) {
                const error = new Error(
                    "Ese número de serie ya pertenece a otra máquina.",
                );
                error.status = 409;
                throw error;
            }
            if(findMachineByName(db,validation.data.name,machine?.id??-1)) throw Object.assign(new Error("Ese nombre ya pertenece a otra máquina."),{status:409});
            const before = machine
                ? {
                      serial_number: machine.serial_number,
                      zone: machine.zone,
                      manufacturer: machine.manufacturer,
                      model: machine.model,
                      name: machine.name,
                  }
                : null;
            if (!machine) {
                const result = machineRepository.createMachine({
                    gateway_id: gatewayId,
                    machine_code: provisioning?.transfer ? `GW-${gatewayId}-${provisioning.transfer.id}` : `GW-${gatewayId}`,
                    ...validation.data,
                    status: "not_configured",
                });
                machine = machineRepository.findById(
                    Number(result.lastInsertRowid),
                );
            } else {
                machineRepository.updateConfiguration({
                    id: machine.id,
                    configuration: validation.data,
                });
            }
            db.prepare(
                `
            UPDATE gateways
            SET
                name = ?,
                updated_at = ?
            WHERE
                id = ?
        `,
            ).run(validation.data.name, new Date().toISOString(), gatewayId);
            gatewayEventsService.createGatewayEvent({
                gatewayId,
                eventType: "machine_configuration_saved",
                description: JSON.stringify({ before, after: validation.data }),
                userId,
            });
            return gatewayWithMachineConfiguration(
                gatewayRepository.findById(gatewayId),
                machineRepository.findByGatewayId(gatewayId),
            );
        })
        .immediate();
};
