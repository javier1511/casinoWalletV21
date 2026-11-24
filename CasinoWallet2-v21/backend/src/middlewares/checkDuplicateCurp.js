import db from "../database/db.js";
export const checkDuplicateCurp = (req, res, next) => {
    try {
        const { curp } = req.body;
        if (!curp) {
            return res.status(400).json({
                message: "El curp es necesario",
            });
        }
        const clientCurp = db
            .prepare(
                `
        SELECT
            id,
            nombre,
            primer_apellido,
            segundo_apellido,
            card_uid,
            balance
        FROM
            clients
        WHERE
            curp = ?
        `,
            )
            .get(curp);
        if (clientCurp) {
            return res.status(409).json({
                available: false,
                message: "El CURP ya esta asignado",
                client: {
                    id: clientCurp.id,
                    nombre: clientCurp.nombre,
                    primer_apellido: clientCurp.primer_apellido,
                    segundo_apellido: clientCurp.segundo_apellido,
                    nombre_completo: `${clientCurp.nombre} ${clientCurp.primer_apellido} ${clientCurp.segundo_apellido}`,
                    card_uid: clientCurp.card_uid,
                    balance: clientCurp.balance,
                },
            });
        }
        next();
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};
