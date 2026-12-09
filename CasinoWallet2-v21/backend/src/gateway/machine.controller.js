import { machineConfigurationStatus } from "./gatewayMachineConfiguration.service.js";
import gatewayRepository from "./gateway.repository.js";
import machineRepository from "./machine.repository.js";
import { gatewayProvisioningStatus } from "./gatewayProvisioning.service.js";

/* =========================================================
   GET ALL MACHINES

   GET /machines
========================================================= */

export const getMachines = (req, res) => {
    try {
        const machines = req.gateway
            ? [machineRepository.findByGatewayId(req.gateway.id)].filter(Boolean)
            : machineRepository.findAll();
        return res.status(200).json({
            ok: true,
            total: machines.length,
            machines,
        });
    } catch (error) {
        console.error("Error obteniendo máquinas:", error);
        return res.status(500).json({
            ok: false,
            message: "Error obteniendo las máquinas",
        });
    }
};

/* =========================================================
   GET MACHINE BY ID

   GET /machines/:id
========================================================= */

export const getMachineById = (req, res) => {
    try {
        const machineId = Number(req.params.id);
        if (!Number.isInteger(machineId) || machineId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de máquina inválido",
            });
        }
        const machine = machineRepository.findById(machineId);
        if (!machine) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }
        return res.status(200).json({
            ok: true,
            machine,
        });
    } catch (error) {
        console.error("Error obteniendo máquina:", error);
        return res.status(500).json({
            ok: false,
            message: "Error obteniendo la máquina",
        });
    }
};

/* =========================================================
   UPDATE MACHINE

   PUT /machines/:id

   Permite modificar:

   machineCode
   name
   zone
   zone
   manufacturer
   model
   serialNumber
   protocol
   connectionType
   connectionVersion
   connectionConfig
========================================================= */

export const updateMachine = (req, res) => {
    try {
        const machineId = Number(req.params.id);
        if (!Number.isInteger(machineId) || machineId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de máquina inválido",
            });
        }
        const machine = machineRepository.findById(machineId);
        if (!machine) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }
        const configuration = {};

        /* -------------------------------------------------
       MACHINE CODE
    ------------------------------------------------- */

        if (req.body.machineCode !== undefined) {
            const machineCode = String(req.body.machineCode).trim();
            if (!machineCode) {
                return res.status(400).json({
                    ok: false,
                    message: "machineCode no puede estar vacío",
                });
            }
            const existingMachine =
                machineRepository.findByMachineCode(machineCode);
            if (existingMachine && Number(existingMachine.id) !== machineId) {
                return res.status(409).json({
                    ok: false,
                    message: "Ya existe una máquina con ese código",
                });
            }
            configuration.machine_code = machineCode;
        }

        /* -------------------------------------------------
       NAME
    ------------------------------------------------- */

        if (req.body.name !== undefined) {
            configuration.name =
                req.body.name === null ? null : String(req.body.name).trim();
        }

        /* -------------------------------------------------
       ZONE
    ------------------------------------------------- */

        if (Object.prototype.hasOwnProperty.call(req.body, "zone")) {
            configuration.zone =
                req.body.zone === null ? null : String(req.body.zone).trim();
        }

        /* -------------------------------------------------
       ZONE
    ------------------------------------------------- */

        /* -------------------------------------------------
       MANUFACTURER
    ------------------------------------------------- */

        if (req.body.manufacturer !== undefined) {
            configuration.manufacturer =
                req.body.manufacturer === null
                    ? null
                    : String(req.body.manufacturer).trim();
        }

        /* -------------------------------------------------
       MODEL
    ------------------------------------------------- */

        if (req.body.model !== undefined) {
            configuration.model =
                req.body.model === null ? null : String(req.body.model).trim();
        }

        /* -------------------------------------------------
       SERIAL NUMBER
    ------------------------------------------------- */

        if (req.body.serialNumber !== undefined) {
            configuration.serial_number =
                req.body.serialNumber === null
                    ? null
                    : String(req.body.serialNumber).trim();
        }

        /* -------------------------------------------------
       PROTOCOL
    ------------------------------------------------- */

        if (req.body.protocol !== undefined) {
            configuration.protocol =
                req.body.protocol === null
                    ? null
                    : String(req.body.protocol).trim();
        }

        /* -------------------------------------------------
       CONNECTION TYPE
    ------------------------------------------------- */

        if (req.body.connectionType !== undefined) {
            configuration.connection_type =
                req.body.connectionType === null
                    ? null
                    : String(req.body.connectionType).trim();
        }

        /* -------------------------------------------------
       CONNECTION VERSION
    ------------------------------------------------- */

        if (req.body.connectionVersion !== undefined) {
            configuration.connection_version =
                req.body.connectionVersion === null
                    ? null
                    : String(req.body.connectionVersion).trim();
        }

        /* -------------------------------------------------
       CONNECTION CONFIG
    ------------------------------------------------- */

        if (
            Object.prototype.hasOwnProperty.call(req.body, "connectionConfig")
        ) {
            configuration.connection_config = req.body.connectionConfig;
        }

        /* -------------------------------------------------
       NO DATA
    ------------------------------------------------- */

        if (Object.keys(configuration).length === 0) {
            return res.status(400).json({
                ok: false,
                message: "No se enviaron campos para actualizar",
            });
        }
        const gateway=machine.gateway_id?gatewayRepository.findById(machine.gateway_id):null;
        if(gateway && gatewayProvisioningStatus(gateway,machine) && (("name" in configuration && configuration.name!==machine.name) || ("serial_number" in configuration && configuration.serial_number!==machine.serial_number))) {
            return res.status(409).json({ok:false,message:"Nombre y serie de la máquina administrada son automáticos. Usa Gateways para completar sus datos."});
        }
        if (gateway?.authorization_status === "authorized") {
            const status = machineConfigurationStatus({...machine, ...configuration});
            if (!status.complete) return res.status(409).json({ok:false,
                message:"No puedes vaciar los datos obligatorios de una máquina con gateway autorizado.",
                missingFields:status.missingFields});
        }
        machineRepository.updateConfiguration({
            id: machineId,
            configuration,
        });
        const updatedMachine = machineRepository.findById(machineId);
        return res.status(200).json({
            ok: true,
            message: "Máquina actualizada correctamente",
            machine: updatedMachine,
        });
    } catch (error) {
        console.error("Error actualizando máquina:", error);

        /*
         * Por si SQLite detecta un UNIQUE
         * que no hayamos atrapado previamente.
         */

        if(error.message === "MACHINE_NAME_DUPLICATE" || error.message === "MACHINE_SERIAL_DUPLICATE") {
            return res.status(409).json({ok:false,message:error.message==="MACHINE_NAME_DUPLICATE"?"Ya existe una máquina con ese nombre.":"Ya existe una máquina con esa serie."});
        }
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                ok: false,
                message:
                    "Existe un registro con uno de los valores únicos enviados",
            });
        }
        return res.status(500).json({
            ok: false,
            message: "Error actualizando la máquina",
        });
    }
};

/* =========================================================
   UPDATE MACHINE STATUS

   PUT /machines/:id/status

   Este es un estado administrativo.

   NO modifica sas_online.
========================================================= */

export const updateMachineStatus = (req, res) => {
    try {
        const machineId = Number(req.params.id);
        if (!Number.isInteger(machineId) || machineId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de máquina inválido",
            });
        }
        const machine = machineRepository.findById(machineId);
        if (!machine) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }
        const rawStatus =
            req.body.status ??
            req.body.machineStatus ??
            req.body.machine_status;
        const status =
            typeof rawStatus === "string"
                ? rawStatus.trim().toLowerCase()
                : rawStatus;
        const allowedStatuses = [
            "not_configured",
            "connected",
            "disconnected",
            "maintenance",
            "error",
            "disabled",
        ];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                ok: false,
                message: "Estado de máquina inválido",
                allowedStatuses,
            });
        }
        machineRepository.updateAdministrativeStatus({
            id: machineId,
            status,
        });
        const updatedMachine = machineRepository.findById(machineId);
        return res.status(200).json({
            ok: true,
            message: "Estado de máquina actualizado correctamente",
            machine: updatedMachine,
        });
    } catch (error) {
        console.error("Error actualizando estado de máquina:", error);
        return res.status(500).json({
            ok: false,
            message: "Error actualizando el estado de la máquina",
        });
    }
};
