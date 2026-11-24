import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const ALLOWED_SOURCE_TYPES = ["promotion", "courtesy"];
const ALLOWED_STATUSES = ["pending", "completed", "cancelled", "failed"];

/* =========================================================
   VALIDATE SOURCE TYPE
========================================================= */

const validateSourceType = (sourceType) => {
    if (!ALLOWED_SOURCE_TYPES.includes(sourceType)) {
        throw new Error("INVALID_CONVERSION_SOURCE_TYPE");
    }
};

/* =========================================================
   VALIDATE STATUS
========================================================= */

const validateStatus = (status) => {
    if (!ALLOWED_STATUSES.includes(status)) {
        throw new Error("INVALID_CONVERSION_STATUS");
    }
};

/* =========================================================
   NORMALIZE AMOUNT
========================================================= */

const normalizeAmount = (value, errorCode) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
        throw new Error(errorCode);
    }
    return amount;
};

/* =========================================================
   CREATE
========================================================= */

const create = (conversion) => {
    const { date, time, timestamp } = getCurrentDateTime();
    validateSourceType(conversion.source_type);
    const status = conversion.status ?? "completed";
    validateStatus(status);
    const sourceAmount = normalizeAmount(
        conversion.source_amount,
        "INVALID_SOURCE_AMOUNT",
    );
    const convertedAmount = normalizeAmount(
        conversion.converted_amount,
        "INVALID_CONVERTED_AMOUNT",
    );
    const sourceBalanceBefore = normalizeAmount(
        conversion.source_balance_before,
        "INVALID_SOURCE_BALANCE_BEFORE",
    );
    const sourceBalanceAfter = normalizeAmount(
        conversion.source_balance_after,
        "INVALID_SOURCE_BALANCE_AFTER",
    );
    const balanceBefore = normalizeAmount(
        conversion.balance_before,
        "INVALID_BALANCE_BEFORE",
    );
    const balanceAfter = normalizeAmount(
        conversion.balance_after,
        "INVALID_BALANCE_AFTER",
    );

    /*
     * La conversión no debe convertir más
     * dinero del que representa el origen.
     */

    if (convertedAmount > sourceAmount) {
        throw new Error("CONVERTED_AMOUNT_EXCEEDS_SOURCE");
    }
    return db
        .prepare(
            `
        INSERT INTO
            wallet_conversions (
                client_id,
                machine_id,
                machine_session_id,
                source_type,
                source_amount,
                converted_amount,
                source_balance_before,
                source_balance_after,
                balance_before,
                balance_after,
                conversion_rule,
                description,
                status,
                created_date,
                created_time,
                updated_date,
                updated_time,
                created_at,
                updated_at
            )
        VALUES
            (
                @client_id,
                @machine_id,
                @machine_session_id,
                @source_type,
                @source_amount,
                @converted_amount,
                @source_balance_before,
                @source_balance_after,
                @balance_before,
                @balance_after,
                @conversion_rule,
                @description,
                @status,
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
            client_id: conversion.client_id,
            machine_id: conversion.machine_id ?? null,
            machine_session_id: conversion.machine_session_id ?? null,
            source_type: conversion.source_type,
            source_amount: sourceAmount,
            converted_amount: convertedAmount,
            source_balance_before: sourceBalanceBefore,
            source_balance_after: sourceBalanceAfter,
            balance_before: balanceBefore,
            balance_after: balanceAfter,
            conversion_rule: conversion.conversion_rule ?? null,
            description: conversion.description ?? null,
            status,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};

/* =========================================================
   FIND BY ID
========================================================= */

const findById = (id) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            wallet_conversions
        WHERE
            id = ?
        `,
        )
        .get(id);
};

/* =========================================================
   FIND BY CLIENT
========================================================= */

const findByClientId = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            wallet_conversions
        WHERE
            client_id = ?
        ORDER BY
            created_date DESC,
            created_time DESC,
            id DESC
        `,
        )
        .all(clientId);
};

/* =========================================================
   FIND BY SESSION
========================================================= */

const findBySessionId = (sessionId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            wallet_conversions
        WHERE
            machine_session_id = ?
        ORDER BY
            created_date ASC,
            created_time ASC,
            id ASC
        `,
        )
        .all(sessionId);
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    create,
    findById,
    findByClientId,
    findBySessionId,
};
