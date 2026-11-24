import db from "../database/db.js";
import { ALL_ROLES } from "../config/roles.js";
export const checkRolesExisted = (req, res, next) => {
    const { role } = req.body ?? {};
    if (role == null || role === "") {
        return next();
    }
    if (!ALL_ROLES.includes(role) && !["cashier", "seller"].includes(role)) {
        return res.status(400).json({
            message: "El rol seleccionado no existe",
        });
    }
    next();
};
export const checkDuplicateUsername = (req, res, next) => {
    try {
        const { username } = req.body ?? {};
        if (typeof username !== "string" || !username.trim()) {
            return res.status(400).json({
                message: "El usuario es requerido",
            });
        }
        const existingUsername = db
            .prepare(
                `
        SELECT
            *
        FROM
            users
        WHERE
            username = ?
        `,
            )
            .get(username);
        if (existingUsername) {
            return res.status(400).json({
                message: "El usuario ya existe",
            });
        }
        next();
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};
