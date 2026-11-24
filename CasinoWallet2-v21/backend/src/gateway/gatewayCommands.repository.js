import { randomBytes } from "node:crypto";
import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   CREATE COMMAND
========================================================= */

const createCommand = ({
    gateway_id,
    command,
    payload = null,
    status = "pending",
}) => {
    const { date, time, timestamp } = getCurrentDateTime();
    if (command === "SAS_CREDIT_TRANSFER") {
        const data =
            typeof payload === "string"
                ? JSON.parse(payload)
                : {
                      ...payload,
                  };
        // ID independiente de los contadores SQLite: no se reutiliza al reiniciar una BD.
        data.dispatchProtocol = 3;
        data.sasTransactionId =
            "L" + randomBytes(9).toString("hex").toUpperCase();
        const linkedSession = db
            .prepare(
                `
        SELECT
            created_at
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
            )
            .get(data.machineSessionId);
        if (!linkedSession) {
            throw new Error("COMMAND_SESSION_NOT_FOUND");
        }
        data.sessionCreatedAt = linkedSession.created_at;
        data.backendInstanceId = db
            .prepare(
                `
        SELECT
            value
        FROM
            security_metadata
        WHERE
            key = 'instance_id'
        `,
            )
            .get().value;
        payload = data;
    }
    const normalizedPayload =
        payload === null || payload === undefined
            ? null
            : typeof payload === "string"
              ? payload
              : JSON.stringify(payload);
    return db
        .prepare(
            `
        INSERT INTO
            gateway_commands (
                gateway_id,
                command,
                payload,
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
                @gateway_id,
                @command,
                @payload,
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
            gateway_id,
            command,
            payload: normalizedPayload,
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
            gateway_commands
        WHERE
            id = ?
        `,
        )
        .get(id);
};

/* =========================================================
   FIND BY ID + GATEWAY
========================================================= */

const findByIdAndGatewayId = (id, gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_commands
        WHERE
            id = ?
            AND gateway_id = ?
        `,
        )
        .get(id, gatewayId);
};

/* =========================================================
   PENDING COMMANDS
========================================================= */

const findPendingByGatewayId = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_commands
        WHERE
            gateway_id = ?
            AND status = 'pending'
        ORDER BY
            id ASC
        LIMIT
            1
        `,
        )
        .all(gatewayId);
};

/* =========================================================
   COMMAND HISTORY
========================================================= */

const findHistoryByGatewayId = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            id,
            command,
            status,
            result,
            error_message,
            created_date,
            created_time,
            started_date,
            started_time,
            completed_date
        FROM
            gateway_commands
        WHERE
            gateway_id = ?
        ORDER BY
            id DESC
        `,
        )
        .all(gatewayId);
};

/* =========================================================
   MARK AS PROCESSING
========================================================= */

const markAsProcessing = ({ id, gateway_id }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateway_commands
        SET
            status = 'processing',
            started_date = @started_date,
            started_time = @started_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND gateway_id = @gateway_id
            AND status = 'pending'
        `,
        )
        .run({
            id,
            gateway_id,
            started_date: date,
            started_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK AS COMPLETED
========================================================= */

const markAsCompleted = ({ id, gateway_id, result = null }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    const normalizedResult =
        result === null || result === undefined
            ? null
            : typeof result === "string"
              ? result
              : JSON.stringify(result);
    return db
        .prepare(
            `
        UPDATE gateway_commands
        SET
            status = 'completed',
            result = @result,
            error_message = NULL,
            completed_date = @completed_date,
            completed_time = @completed_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND gateway_id = @gateway_id
            AND status IN ('pending', 'processing')
        `,
        )
        .run({
            id,
            gateway_id,
            result: normalizedResult,
            completed_date: date,
            completed_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK AS FAILED
========================================================= */

const markAsFailed = ({ id, gateway_id, error_message }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateway_commands
        SET
            status = 'failed',
            result = NULL,
            error_message = @error_message,
            completed_date = @completed_date,
            completed_time = @completed_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND gateway_id = @gateway_id
            AND status IN ('pending', 'processing')
        `,
        )
        .run({
            id,
            gateway_id,
            error_message: error_message ?? "Error desconocido",
            completed_date: date,
            completed_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createCommand,
    findById,
    findByIdAndGatewayId,
    findPendingByGatewayId,
    findHistoryByGatewayId,
    markAsProcessing,
    markAsCompleted,
    markAsFailed,
};
