import machineRepository from "../gateway/machine.repository.js";
import gatewayRepository from "../gateway/gateway.repository.js";

/* =========================================================
   GET SAS STATUS

   GET /sas/status?machineId=1
========================================================= */

export const getSasStatus = (req, res) => {
    try {
        const machineId = Number(req.params.machineId ?? req.query.machineId);

        /* =================================================
       VALIDAR MACHINE ID
    ================================================= */

        if (!Number.isInteger(machineId) || machineId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "ID de máquina inválido",
            });
        }

        /* =================================================
       BUSCAR MÁQUINA
    ================================================= */

        const machine = machineRepository.findById(machineId);
        if (!machine) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }

        /* =================================================
       BUSCAR GATEWAY
    ================================================= */

        const gateway = machine.gateway_id
            ? gatewayRepository.findById(machine.gateway_id)
            : null;

        /* =================================================
       ESTADO
    ================================================= */

        const gatewayOnline = gateway?.connection_status === "online";
        const sasOnline =
            machine.sas_online === 1 || machine.sas_online === true;
        const online = gatewayOnline && sasOnline;

        /* =================================================
       RESPONSE
    ================================================= */

        return res.status(200).json({
            ok: true,
            data: {
                online,
                machine: {
                    id: machine.id,
                    machineCode: machine.machine_code,
                    name: machine.name,
                    sasAddress: machine.sas_address,
                    sasOnline,
                    lastSasEvent: machine.sas_last_event_name ?? null,
                    lastSasEventCode: machine.sas_last_event_code ?? null,
                    lastSasEventAt: machine.sas_last_event_at ?? null,
                    lastSasSeenAt: machine.sas_last_seen_at ?? null,
                },
                gateway: gateway
                    ? {
                          id: gateway.id,
                          deviceId: gateway.device_id,
                          name: gateway.name,
                          status: gateway.connection_status,
                          online: gatewayOnline,
                          lastSeenAt: gateway.last_seen_at ?? null,
                      }
                    : null,
            },
        });
    } catch (error) {
        console.error("Error consultando estado SAS:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudo consultar el estado SAS",
        });
    }
};
