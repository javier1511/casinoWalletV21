import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const createEvent = (event) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        INSERT INTO
            gateway_events (
                gateway_id,
                event_type,
                description,
                user_id,
                event_date,
                event_time,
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
                @event_type,
                @description,
                @user_id,
                @event_date,
                @event_time,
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
            gateway_id: event.gateway_id,
            event_type: event.event_type,
            description: event.description ?? null,
            user_id: event.user_id ?? null,
            event_date: event.event_date ?? date,
            event_time: event.event_time ?? time,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};
const findByGatewayId = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            gateway_id,
            description,
            event_type,
            event_date,
            event_time,
            user_id
        FROM
            gateway_events
        WHERE
            gateway_id = ?
        ORDER BY
            id DESC
        `,
        )
        .all(gatewayId);
};
export default {
    createEvent,
    findByGatewayId,
};
