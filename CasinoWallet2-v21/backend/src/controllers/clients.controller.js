import db from "../database/db.js";
export const searchClients = (req, res) => {
    try {
        const {
            nombre,
            primer_apellido,
            segundo_apellido,
            celular,
            email,
            curp,
            nacimiento,
            card_uid,
        } = req.query;
        const conditions = [];
        const params = {};
        if (nombre) {
            conditions.push("nombre LIKE @nombre");
            params.nombre = `%${nombre}%`;
        }
        if (primer_apellido) {
            conditions.push("primer_apellido LIKE @primer_apellido");
            params.primer_apellido = `%${primer_apellido}%`;
        }
        if (segundo_apellido) {
            conditions.push("segundo_apellido LIKE @segundo_apellido");
            params.segundo_apellido = `%${segundo_apellido}%`;
        }
        if (celular) {
            conditions.push("celular LIKE @celular");
            params.celular = `%${celular}%`;
        }
        if (email) {
            conditions.push("LOWER(email) LIKE LOWER(@email)");
            params.email = `%${email}%`;
        }
        if (curp) {
            conditions.push("UPPER(curp) LIKE UPPER(@curp)");
            params.curp = `%${curp}%`;
        }
        if (nacimiento) {
            conditions.push("nacimiento = @nacimiento");
            params.nacimiento = nacimiento;
        }
        if (card_uid) {
            conditions.push("UPPER(card_uid) LIKE UPPER(@card_uid)");
            params.card_uid = `%${card_uid}%`;
        }
        if (conditions.length === 0) {
            return res.status(400).json({
                message: "Debes ingresar al menos un criterio de búsqueda",
            });
        }
        const clients = db
            .prepare(
                `
        SELECT
            id,
            nombre,
            primer_apellido,
            segundo_apellido,
            celular,
            email,
            direccion_1,
            direccion_2,
            direccion_3,
            curp,
            nacimiento,
            genero,
            registro,
            hora,
            card_uid,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance,
            created_date,
            created_time,
            updated_date,
            updated_time,
            created_at,
            updated_at
        FROM
            clients
        WHERE
            ${conditions.join(" AND ")}
        ORDER BY
            nombre ASC
        `,
            )
            .all(params);
        return res.status(200).json({
            message: "Clientes encontrados",
            total: clients.length,
            clients,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            message: "Error buscando clientes",
        });
    }
};
