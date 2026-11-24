import db from "../database/db.js";
export const checkDuplicateCelular = (req, res, next) => {
    try {
        const { celular } = req.body;
        if (!celular) {
            return res.status(400).json({
                message: "El celular es necesario",
            });
        }
        const clientCelular = db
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
            celular = ?
        `,
            )
            .get(celular);
        if (clientCelular) {
            return res.status(409).json({
                available: false,
                message: "El celular ya esta asignado",
                client: {
                    id: clientCelular.id,
                    nombre: clientCelular.nombre,
                    primer_apellido: clientCelular.primer_apellido,
                    segundo_apellido: clientCelular.segundo_apellido,
                    nombre_completo: `${clientCelular.nombre} ${clientCelular.primer_apellido} ${clientCelular.segundo_apellido}`,
                    card_uid: clientCelular.card_uid,
                    balance: clientCelular.balance,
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
