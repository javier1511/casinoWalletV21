import db from "../database/db.js";
import { saveMeterFrames } from "../operations/meterFrames.js";
/* req.gateway fue autenticado por HMAC; el body no elige otra máquina. */
export const receiveMeterFrames = (req, res) => {
    try {
        const machine = db
            .prepare(
                `
        SELECT
            id,
            sas_address
        FROM
            machines
        WHERE
            gateway_id = ?
        `,
            )
            .get(req.gateway.id);
        if (!machine) {
            return res.status(404).json({
                ok: false,
                code: "MACHINE_NOT_FOUND",
            });
        }
        const acknowledged = saveMeterFrames(machine, req.body?.snapshots);
        return res.status(200).json({
            ok: true,
            data: {
                acknowledged,
            },
        });
    } catch (error) {
        return res.status(400).json({
            ok: false,
            code: error.message,
        });
    }
};
