import { autoAssignPromotions } from "../promotions/promotionAssignment.service.js";
import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { getOpenBusinessDate } from "../promotions/promotionValidity.service.js";

/* =========================================================
   HELPERS
========================================================= */

const normalizeText = (value) => {
    if (value === undefined || value === null) {
        return null;
    }
    const normalized = String(value).trim();
    return normalized || null;
};
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_10_REGEX = /^\d{10}$/;

const normalizeEmail = (value) => {
    const normalized = normalizeText(value);
    return normalized ? normalized.toLowerCase() : null;
};

const normalizeUpperCase = (value) => {
    const normalized = normalizeText(value);
    if (normalized) {
        return normalized.toUpperCase();
    } else {
        return null;
    }
};
const normalizeAmount = (value, defaultValue = 0) => {
    if (value === undefined || value === null || value === "") {
        return defaultValue;
    }
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
        return null;
    }
    return amount;
};

/* =========================================================
   CREATE CLIENT
========================================================= */

export const createClient = (req, res) => {
    try {
        const {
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
            courtesy_balance,
            promotion_withdrawable_balance,
        } = req.body ?? {};

        /* =================================================
    NORMALIZAR
    ================================================= */

        const normalizedNombre = normalizeText(nombre);
        const normalizedPrimerApellido = normalizeText(primer_apellido);
        const normalizedSegundoApellido = normalizeText(segundo_apellido);
        const normalizedCelular = normalizeText(celular);
        const normalizedEmail = normalizeEmail(email);
        const normalizedCurp = normalizeUpperCase(curp);
        const normalizedCardUid = normalizeUpperCase(card_uid);
        const balanceAmount = normalizeAmount(balance, 0);
        const promotionAmount = normalizeAmount(promotion_balance, 0);
        const courtesyAmount = normalizeAmount(courtesy_balance, 0);
        const promotionWithdrawableAmount = normalizeAmount(
            promotion_withdrawable_balance,
            0,
        );

        /* =================================================
    VALIDAR CAMPOS OBLIGATORIOS
    ================================================= */

        if (
            !normalizedNombre ||
            !normalizedCelular ||
            !normalizedEmail ||
            !normalizedCurp ||
            !normalizedCardUid
        ) {
            return res.status(400).json({
                ok: false,
                message: "nombre, celular, correo electrónico, CURP y card_uid son obligatorios",
            });
        }
        if (!PHONE_10_REGEX.test(normalizedCelular)) {
            return res.status(400).json({
                ok: false,
                message: "El celular debe contener exactamente 10 dígitos numéricos",
            });
        }
        if (!EMAIL_REGEX.test(normalizedEmail)) {
            return res.status(400).json({
                ok: false,
                message: "Ingresa un correo electrónico válido",
            });
        }

        /* =================================================
    VALIDAR CARTERAS
    ================================================= */

        if (
            balanceAmount !== 0 ||
            promotionAmount !== 0 ||
            promotionWithdrawableAmount !== 0 ||
            courtesyAmount !== 0
        ) {
            return res.status(400).json({
                ok: false,
                message:
                    "El registro debe iniciar con las carteras en cero. Registra los abonos mediante su operación de caja o beneficio.",
            });
        }

        /* =================================================
    VERIFICAR CURP
    ================================================= */

        const existingCurp = db
            .prepare(
                `
        SELECT
            id
        FROM
            clients
        WHERE
            UPPER(curp) = UPPER(?)
        `,
            )
            .get(normalizedCurp);
        if (existingCurp) {
            return res.status(409).json({
                ok: false,
                message: "Ya existe un cliente con este CURP",
            });
        }

        /* =================================================
    VERIFICAR RFID
    ================================================= */

        const existingCard = db
            .prepare(
                `
        SELECT
            id
        FROM
            clients
        WHERE
            UPPER(card_uid) = UPPER(?)
        `,
            )
            .get(normalizedCardUid);
        if (existingCard) {
            return res.status(409).json({
                ok: false,
                message: "Esta tarjeta RFID ya está asignada a otro cliente",
            });
        }

        /* =================================================
    FECHA / HORA INTERNA
    ================================================= */

        const { date, time, timestamp } = getCurrentDateTime();

        /*
         * Si el frontend manda registro/hora
         * los respetamos.
         *
         * Si no, usamos la fecha/hora interna.
         */

        // Registrar un cliente en el día operativo abierto, incluso de madrugada.
        // created_date y created_at conservan la fecha real del registro.
        const registerDate = getOpenBusinessDate(db);
        const registerTime = time;

        /* =================================================
    INSERT
    ================================================= */

        const result = db
            .prepare(
                `
        INSERT INTO
            clients (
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
            )
        VALUES
            (
                @nombre,
                @primer_apellido,
                @segundo_apellido,
                @celular,
                @email,
                @direccion_1,
                @direccion_2,
                @direccion_3,
                @curp,
                @nacimiento,
                @genero,
                @registro,
                @hora,
                @card_uid,
                @balance,
                @promotion_balance,
                @promotion_withdrawable_balance,
                @courtesy_balance,
                @created_date,
                @created_time,
                @updated_date,
                @updated_time,
                @created_at,
                @updated_at
            )
        `,
            )
            .run({
                nombre: normalizedNombre,
                primer_apellido: normalizedPrimerApellido,
                segundo_apellido: normalizedSegundoApellido,
                celular: normalizedCelular,
                email: normalizedEmail,
                direccion_1: normalizeText(direccion_1),
                direccion_2: normalizeText(direccion_2),
                direccion_3: normalizeText(direccion_3),
                curp: normalizedCurp,
                nacimiento: nacimiento ?? null,
                genero: normalizeText(genero),
                registro: registerDate,
                hora: registerTime,
                card_uid: normalizedCardUid,
                balance: 0,
                promotion_balance: 0,
                promotion_withdrawable_balance: 0,
                courtesy_balance: 0,
                created_date: date,
                created_time: time,
                updated_date: date,
                updated_time: time,
                created_at: timestamp,
                updated_at: timestamp,
            });
        const clientId = Number(result.lastInsertRowid);
        // La asignación se intenta tras crear al cliente; fallos se registran sin borrar el registro.
        let automaticPromotions = null;
        try {
            automaticPromotions = autoAssignPromotions(clientId);
        } catch (error) {
            console.error(
                "No se pudieron evaluar promociones al registrar cliente:",
                error.message,
            );
        }

        /* =================================================
    RECUPERAR CLIENTE
    ================================================= */

        const client = db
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
            id = ?
        `,
            )
            .get(clientId);
        return res.status(201).json({
            ok: true,
            message: "Cliente registrado correctamente",
            data: {
                client,
            },
        });
    } catch (error) {
        console.error("Error creando cliente:", error);
        if (
            error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
            error.message?.includes("UNIQUE")
        ) {
            return res.status(409).json({
                ok: false,
                message:
                    "Ya existe un cliente con alguno de los datos únicos enviados",
            });
        }
        return res.status(500).json({
            ok: false,
            message: error.message ?? "No se pudo registrar el cliente",
        });
    }
};

/* =========================================================
   UPDATE CLIENT BY ID
========================================================= */

export const updateClientById = (req, res) => {
    try {
        const clientId = Number(req.params.id);

        /* =================================================
    VALIDAR ID
    ================================================= */

        if (!Number.isInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "El id debe ser un número entero válido",
            });
        }

        /* =================================================
    CLIENTE
    ================================================= */

        const currentClient = db
            .prepare(
                `
        SELECT
            *
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(clientId);
        if (!currentClient) {
            return res.status(404).json({
                ok: false,
                message: "Cliente no encontrado",
            });
        }
        const {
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
        } = req.body ?? {};

        /* =================================================
    VALIDAR CAMPOS PRINCIPALES
    ================================================= */

        const normalizedNombre = normalizeText(nombre);
        const normalizedCelular = normalizeText(celular);
        const normalizedEmail = normalizeEmail(email);
        const normalizedCurp = normalizeUpperCase(curp);
        if (
            !normalizedNombre ||
            !normalizedCelular ||
            !normalizedEmail ||
            !normalizedCurp ||
            !nacimiento ||
            !genero
        ) {
            return res.status(400).json({
                ok: false,
                message:
                    "nombre, celular, correo electrónico, CURP, nacimiento y género son requeridos",
            });
        }
        if (!PHONE_10_REGEX.test(normalizedCelular)) {
            return res.status(400).json({
                ok: false,
                message: "El celular debe contener exactamente 10 dígitos numéricos",
            });
        }
        if (!EMAIL_REGEX.test(normalizedEmail)) {
            return res.status(400).json({
                ok: false,
                message: "Ingresa un correo electrónico válido",
            });
        }

        /* =================================================
    VALIDAR CURP DUPLICADO
    ================================================= */

        const existingCurp = db
            .prepare(
                `
        SELECT
            id
        FROM
            clients
        WHERE
            UPPER(curp) = UPPER(?)
            AND id <> ?
        `,
            )
            .get(normalizedCurp, clientId);
        if (existingCurp) {
            return res.status(409).json({
                ok: false,
                message: "Ya existe otro cliente con este CURP",
            });
        }

        /* =================================================
    FECHA / HORA
    ================================================= */

        const { date, time, timestamp } = getCurrentDateTime();

        /* =================================================
    UPDATE
    IMPORTANTE:
    Aquí NO modificamos las carteras.
    balance
    promotion_balance
    promotion_withdrawable_balance
    courtesy_balance
    deben cambiar únicamente mediante operaciones
    monetarias / ledger.
    ================================================= */

        const result = db
            .prepare(
                `
        UPDATE clients
        SET
            nombre = @nombre,
            primer_apellido = @primer_apellido,
            segundo_apellido = @segundo_apellido,
            celular = @celular,
            email = @email,
            direccion_1 = @direccion_1,
            direccion_2 = @direccion_2,
            direccion_3 = @direccion_3,
            curp = @curp,
            nacimiento = @nacimiento,
            genero = @genero,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
            )
            .run({
                id: clientId,
                nombre: normalizedNombre,
                primer_apellido: normalizeText(primer_apellido),
                segundo_apellido: normalizeText(segundo_apellido),
                celular: normalizedCelular,
                email: normalizedEmail,
                direccion_1:
                    direccion_1 === undefined
                        ? currentClient.direccion_1
                        : normalizeText(direccion_1),
                direccion_2:
                    direccion_2 === undefined
                        ? currentClient.direccion_2
                        : normalizeText(direccion_2),
                direccion_3:
                    direccion_3 === undefined
                        ? currentClient.direccion_3
                        : normalizeText(direccion_3),
                curp: normalizedCurp,
                nacimiento,
                genero: normalizeText(genero),
                updated_date: date,
                updated_time: time,
                updated_at: timestamp,
            });
        if (result.changes === 0) {
            return res.status(404).json({
                ok: false,
                message: "Cliente no encontrado",
            });
        }

        /* =================================================
    CLIENTE ACTUALIZADO
    ================================================= */

        const client = db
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
            updated_date,
            updated_time,
            updated_at
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(clientId);
        return res.status(200).json({
            ok: true,
            message: "Cliente actualizado correctamente",
            data: {
                client,
            },
        });
    } catch (error) {
        console.error("Error actualizando cliente:", error);
        if (
            error.code === "SQLITE_CONSTRAINT_UNIQUE" ||
            error.message?.includes("UNIQUE")
        ) {
            return res.status(409).json({
                ok: false,
                message:
                    "Ya existe otro cliente con alguno de los datos únicos enviados",
            });
        }
        return res.status(500).json({
            ok: false,
            message: error.message ?? "No se pudo actualizar el cliente",
        });
    }
};
