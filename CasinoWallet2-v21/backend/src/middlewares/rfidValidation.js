import db from "../database/db.js";
export const validateCardAvailability = (req, res, next) => {
    try {
        const { card_uid } = req.body;
        if (!card_uid) {
            return res.status(400).json({
                message:
                    "La tarjeta es necesaria para validar la disponibilidad",
            });
        }
        const client = db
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
            card_uid = ?
        `,
            )
            .get(card_uid);
        if (client) {
            return res.status(409).json({
                available: false,
                message: "La tarjeta ya está asignada",
                client: {
                    id: client.id,
                    nombre: client.nombre,
                    primer_apellido: client.primer_apellido,
                    segundo_apellido: client.segundo_apellido,
                    nombre_completo: `${client.nombre} ${client.primer_apellido} ${client.segundo_apellido}`,
                    card_uid: client.card_uid,
                    balance: client.balance,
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
