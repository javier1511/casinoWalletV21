import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   FIND BY DEVICE ID
========================================================= */

const findByDeviceId = (deviceId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateways
        WHERE
            device_id = ?
        `,
        )
        .get(deviceId);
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
            gateways
        WHERE
            id = ?
        `,
        )
        .get(id);
};

/* =========================================================
   FIND ALL
========================================================= */

const findAll = () => {
    return db
        .prepare(
            `
        SELECT
            g.*,
            m.id AS machine_id,
            m.name AS machine_name,
            m.serial_number AS machine_serial_number,
            m.zone AS zone,
            m.manufacturer AS manufacturer,
            m.model AS model,
            m.status AS machine_status,
            m.protocol AS protocol,
            m.connection_type AS connection_type,
            m.connection_version AS connection_version,
            m.connection_config AS connection_config,
            m.sas_online AS sas_online,
            m.sas_address AS sas_address,
            m.door_open AS door_open,
            m.sas_last_event_name AS sas_last_event_name,
            m.sas_last_event_code AS sas_last_event_code,
            m.sas_last_event_at AS sas_last_event_at,
            m.sas_last_seen_at AS sas_last_seen_at
        FROM
            gateways AS g
            LEFT JOIN machines AS m ON m.id = (
                SELECT
                    id
                FROM
                    machines
                WHERE
                    gateway_id = g.id
                ORDER BY
                    id DESC
                LIMIT
                    1
            )
        ORDER BY
            g.id DESC
        `,
        )
        .all();
};

/* =========================================================
   CREATE GATEWAY
========================================================= */

const createGateway = (gateway) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        INSERT INTO
            gateways (
                device_id,
                name,
                role,
                hostname,
                ip,
                mac,
                architecture,
                operating_system,
                version,
                firmware_version,
                serial_number,
                last_ip,
                last_version,
                created_date,
                created_time,
                updated_date,
                updated_time,
                created_at,
                updated_at
            )
        VALUES
            (
                @device_id,
                @name,
                @role,
                @hostname,
                @ip,
                @mac,
                @architecture,
                @operating_system,
                @version,
                @firmware_version,
                @serial_number,
                @last_ip,
                @last_version,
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
            device_id: gateway.device_id,
            name: gateway.name,
            role: gateway.role ?? "gateway",
            hostname: gateway.hostname ?? null,
            ip: gateway.ip ?? null,
            mac: gateway.mac ?? null,
            architecture: gateway.architecture ?? null,
            operating_system: gateway.operating_system ?? null,
            version: gateway.version ?? null,
            firmware_version: gateway.firmware_version ?? null,
            serial_number: gateway.serial_number ?? null,
            last_ip: gateway.last_ip ?? gateway.ip ?? null,
            last_version: gateway.last_version ?? gateway.version ?? null,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE TECHNICAL DATA
========================================================= */

const updateTechnicalData = (gateway) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateways
        SET
            role = COALESCE(@role, role),
            hostname = COALESCE(@hostname, hostname),
            ip = COALESCE(@ip, ip),
            mac = COALESCE(@mac, mac),
            architecture = COALESCE(@architecture, architecture),
            operating_system = COALESCE(@operating_system, operating_system),
            version = COALESCE(@version, version),
            firmware_version = COALESCE(@firmware_version, firmware_version),
            last_ip = COALESCE(@last_ip, last_ip),
            last_version = COALESCE(@last_version, last_version),
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            device_id = @device_id
        `,
        )
        .run({
            device_id: gateway.device_id,
            role: gateway.role ?? null,
            hostname: gateway.hostname ?? null,
            ip: gateway.ip ?? null,
            mac: gateway.mac ?? null,
            architecture: gateway.architecture ?? null,
            operating_system: gateway.operating_system ?? null,
            version: gateway.version ?? null,
            firmware_version: gateway.firmware_version ?? null,
            last_ip: gateway.last_ip ?? gateway.ip ?? null,
            last_version: gateway.last_version ?? gateway.version ?? null,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE HEARTBEAT
========================================================= */

const updateHeartbeat = (heartbeat) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateways
        SET
            last_seen_at = @last_seen_at,
            last_ip = COALESCE(@last_ip, last_ip),
            last_version = COALESCE(@last_version, last_version),
            uptime = COALESCE(@uptime, uptime),
            temperature = COALESCE(@temperature, temperature),
            connection_status = 'online',
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id: heartbeat.id,
            last_seen_at: heartbeat.last_seen_at ?? timestamp,
            last_ip: heartbeat.last_ip ?? null,
            last_version: heartbeat.last_version ?? null,
            uptime: heartbeat.uptime ?? null,
            temperature: heartbeat.temperature ?? null,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE HEARTBEAT INTERVAL
========================================================= */

const updateHeartbeatInterval = ({ id, heartbeat_interval }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateways
        SET
            heartbeat_interval = @heartbeat_interval,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            heartbeat_interval,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE AUTHORIZATION
========================================================= */

const updateAuthorizationStatus = ({
    id,
    authorization_status,
    authorized_at = null,
    authorized_by = null,
    rejected_at = null,
    disabled_at = null,
    disabled_reason = null,
}) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateways
        SET
            authorization_status = @authorization_status,
            authorized_at = @authorized_at,
            authorized_by = @authorized_by,
            rejected_at = @rejected_at,
            disabled_at = @disabled_at,
            disabled_reason = @disabled_reason,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            authorization_status,
            authorized_at,
            authorized_by,
            rejected_at,
            disabled_at,
            disabled_reason,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   FIND TIMED OUT GATEWAYS
========================================================= */

const findTimedOutGateways = () => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateways
        WHERE
            connection_status = 'online'
            AND last_seen_at IS NOT NULL
            AND datetime(last_seen_at, '+' || (heartbeat_interval * 2) || ' seconds') < datetime('now')
        `,
        )
        .all();
};

/* =========================================================
   MARK GATEWAY OFFLINE
========================================================= */

const markGatewayOffline = ({ id }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE gateways
        SET
            connection_status = 'offline',
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND connection_status = 'online'
        `,
        )
        .run({
            id,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    findByDeviceId,
    findById,
    findAll,
    createGateway,
    updateTechnicalData,
    updateHeartbeat,
    updateHeartbeatInterval,
    updateAuthorizationStatus,
    findTimedOutGateways,
    markGatewayOffline,
};
