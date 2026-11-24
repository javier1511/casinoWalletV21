import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   CREATE EVENT
========================================================= */

const createEvent = (event) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        INSERT INTO
            sas_events (
                machine_id,
                gateway_id,
                device_id,
                sas_address,
                event_code,
                event_name,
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
                @machine_id,
                @gateway_id,
                @device_id,
                @sas_address,
                @event_code,
                @event_name,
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
            machine_id: event.machine_id,
            gateway_id: event.gateway_id ?? null,
            device_id: event.device_id ?? null,
            sas_address: event.sas_address ?? null,
            event_code: event.event_code,
            event_name: event.event_name,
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

/* =========================================================
   FIND BY MACHINE
========================================================= */

const findByMachineId = (machineId) => {
    return db
        .prepare(
            `
        SELECT
            sas_events.id AS id,
            sas_events.machine_id AS machine_id,
            sas_events.gateway_id AS gateway_id,
            sas_events.device_id AS device_id,
            sas_events.sas_address AS sas_address,
            sas_events.event_code AS event_code,
            sas_events.event_name AS event_name,
            sas_events.event_date AS event_date,
            sas_events.event_time AS event_time,
            sas_events.created_date AS created_date,
            sas_events.created_time AS created_time,
            sas_events.updated_date AS updated_date,
            sas_events.updated_time AS updated_time,
            sas_events.created_at AS created_at,
            sas_events.updated_at AS updated_at,
            machines.machine_code,
            machines.name AS machine_name,
            gateways.device_id AS gateway_device_id,
            gateways.name AS gateway_name
        FROM
            sas_events
            INNER JOIN machines ON machines.id = sas_events.machine_id
            LEFT JOIN gateways ON gateways.id = sas_events.gateway_id
        WHERE
            sas_events.machine_id = ?
        ORDER BY
            sas_events.event_date DESC,
            sas_events.event_time DESC,
            sas_events.id DESC
        `,
        )
        .all(machineId);
};

/* =========================================================
   FIND BY GATEWAY
========================================================= */

const findByGatewayId = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            sas_events.*,
            machines.machine_code,
            machines.name AS machine_name,
            gateways.device_id AS gateway_device_id,
            gateways.name AS gateway_name
        FROM
            sas_events
            INNER JOIN machines ON machines.id = sas_events.machine_id
            LEFT JOIN gateways ON gateways.id = sas_events.gateway_id
        WHERE
            sas_events.gateway_id = ?
        ORDER BY
            sas_events.event_date DESC,
            sas_events.event_time DESC,
            sas_events.id DESC
        `,
        )
        .all(gatewayId);
};

/* =========================================================
   FIND ALL
========================================================= */

const findAll = () => {
    return db
        .prepare(
            `
        SELECT
            sas_events.*,
            machines.machine_code,
            machines.name AS machine_name,
            gateways.device_id AS gateway_device_id,
            gateways.name AS gateway_name
        FROM
            sas_events
            INNER JOIN machines ON machines.id = sas_events.machine_id
            LEFT JOIN gateways ON gateways.id = sas_events.gateway_id
        ORDER BY
            sas_events.event_date DESC,
            sas_events.event_time DESC,
            sas_events.id DESC
        `,
        )
        .all();
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createEvent,
    findByMachineId,
    findByGatewayId,
    findAll,
};

/* Consulta por día operativo y gateway/máquina.
   SAS conserva fecha real, sin business_date. Se relaciona con el intervalo
   de apertura/cierre registrado del día. Una coincidencia ambigua o sin día
   no se atribuye arbitrariamente. No modifica eventos, saldos ni telemetría. */
export const findSasEventsByPeriod = ({
    startDate,
    endDate,
    gatewayId,
    machineId,
}) => {
    const query = db.prepare(`
        WITH
            events_by_day AS (
                SELECT
                    sas_events.*,
                    machines.machine_code,
                    machines.name AS machine_name,
                    gateways.name AS gateway_name,
                    (
                        SELECT
                            CASE
                                WHEN COUNT(*) = 1 THEN MIN(day.business_date)
                            END
                        FROM
                            business_days AS day
                        WHERE
                            sas_events.event_date || ' ' || sas_events.event_time >= day.created_date || ' ' || day.opening_time
                            AND (
                                day.status = 'open'
                                OR sas_events.event_date || ' ' || sas_events.event_time < day.updated_date || ' ' || day.closing_time
                            )
                    ) AS business_date
                FROM
                    sas_events
                    LEFT JOIN machines ON machines.id = sas_events.machine_id
                    LEFT JOIN gateways ON gateways.id = sas_events.gateway_id
                WHERE
                    (
                        @gatewayId IS NULL
                        OR sas_events.gateway_id = @gatewayId
                    )
                    AND (
                        @machineId IS NULL
                        OR sas_events.machine_id = @machineId
                    )
            )
        SELECT
            id,
            machine_id,
            gateway_id,
            device_id,
            machine_code,
            machine_name,
            gateway_name,
            sas_address,
            event_code,
            event_name,
            business_date,
            event_date,
            event_time,
            created_date,
            created_time,
            updated_date,
            updated_time,
            created_at,
            updated_at
        FROM
            events_by_day
        WHERE
            business_date >= @startDate
            AND business_date <= @endDate
        ORDER BY
            event_date DESC,
            event_time DESC,
            id DESC
        `);
    return query.all({
        startDate,
        endDate,
        gatewayId,
        machineId,
    });
};
