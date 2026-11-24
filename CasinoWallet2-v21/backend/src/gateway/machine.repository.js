import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const normalizeConnectionConfig = (configuration) => {
    if (configuration === undefined || configuration === null) {
        return null;
    }
    if (typeof configuration === "string") {
        return configuration;
    }
    return JSON.stringify(configuration);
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
            machines
        WHERE
            id = ?
        `,
        )
        .get(id);
};

/* =========================================================
   FIND BY GATEWAY
========================================================= */

const findByGatewayId = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machines
        WHERE
            gateway_id = ?
        `,
        )
        .get(gatewayId);
};

/* =========================================================
   FIND BY MACHINE CODE
========================================================= */

const findByMachineCode = (machineCode) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machines
        WHERE
            machine_code = ?
        `,
        )
        .get(machineCode);
};

/* =========================================================
   FIND ALL
========================================================= */

// const findAll = () => {
//     return db.prepare(`
//         SELECT
//             machines.*,

//             gateways.device_id
//                 AS gateway_device_id,

//             gateways.name
//                 AS gateway_name,

//             gateways.connection_status
//                 AS gateway_connection_status

//         FROM machines

//         LEFT JOIN gateways
//             ON gateways.id =
//                machines.gateway_id

//         ORDER BY
//             machines.id DESC
//     `).all();

// };

const findAll = () => {
    return db
        .prepare(
            `
        SELECT
            machines.id AS id,
            machines.gateway_id AS gateway_id,
            machines.machine_code AS machine_code,
            machines.name AS name,
            machines.manufacturer AS manufacturer,
            machines.model AS model,
            machines.zone AS zone,
            machines.serial_number AS serial_number,
            machines.sas_denomination_code AS sas_denomination_code,
            machines.denomination AS denomination,
            machines.status AS status,
            machines.protocol AS protocol,
            machines.connection_type AS connection_type,
            machines.connection_version AS connection_version,
            machines.connection_config AS connection_config,
            machines.sas_online AS sas_online,
            machines.sas_address AS sas_address,
            machines.door_open AS door_open,
            machines.sas_last_event_code AS sas_last_event_code,
            machines.sas_last_event_name AS sas_last_event_name,
            machines.sas_last_event_at AS sas_last_event_at,
            machines.sas_last_seen_at AS sas_last_seen_at,
            machines.created_date AS created_date,
            machines.created_time AS created_time,
            machines.updated_date AS updated_date,
            machines.updated_time AS updated_time,
            machines.created_at AS created_at,
            machines.updated_at AS updated_at,
            gateways.device_id AS gateway_device_id,
            gateways.name AS gateway_name,
            gateways.connection_status AS gateway_connection_status
        FROM
            machines
            LEFT JOIN gateways ON gateways.id = machines.gateway_id
        ORDER BY
            machines.id DESC
        `,
        )
        .all();
};

/* =========================================================
   CREATE MACHINE
========================================================= */

const createMachine = (machine) => {
    const { date, time, timestamp } = getCurrentDateTime();
    const normalizedSasDenominationCode =
        machine.sas_denomination_code === null ||
        machine.sas_denomination_code === undefined
            ? null
            : Number(machine.sas_denomination_code);
    if (
        normalizedSasDenominationCode !== null &&
        (!Number.isInteger(normalizedSasDenominationCode) ||
            normalizedSasDenominationCode < 0)
    ) {
        throw new Error("INVALID_SAS_DENOMINATION_CODE");
    }
    const normalizedDenomination =
        machine.denomination === null || machine.denomination === undefined
            ? null
            : Number(machine.denomination);
    if (
        normalizedDenomination !== null &&
        (!Number.isFinite(normalizedDenomination) ||
            normalizedDenomination <= 0)
    ) {
        throw new Error("INVALID_DENOMINATION");
    }
    return db
        .prepare(
            `
        INSERT INTO
            machines (
                gateway_id,
                machine_code,
                name,
                zone,
                manufacturer,
                model,
                serial_number,
                sas_denomination_code,
                denomination,
                status,
                protocol,
                connection_type,
                connection_version,
                connection_config,
                sas_online,
                sas_address,
                door_open,
                sas_last_event_code,
                sas_last_event_name,
                sas_last_event_at,
                sas_last_seen_at,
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
                @machine_code,
                @name,
                @zone,
                @manufacturer,
                @model,
                @serial_number,
                @sas_denomination_code,
                @denomination,
                @status,
                @protocol,
                @connection_type,
                @connection_version,
                @connection_config,
                @sas_online,
                @sas_address,
                @door_open,
                @sas_last_event_code,
                @sas_last_event_name,
                @sas_last_event_at,
                @sas_last_seen_at,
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
            gateway_id: machine.gateway_id ?? null,
            machine_code: machine.machine_code,
            name: machine.name ?? machine.machine_code,
            zone: machine.zone ?? null,
            manufacturer: machine.manufacturer ?? null,
            model: machine.model ?? null,
            serial_number: machine.serial_number ?? null,
            sas_denomination_code: normalizedSasDenominationCode,
            denomination: normalizedDenomination,
            status: machine.status ?? "not_configured",
            protocol: machine.protocol ?? "SAS",
            connection_type: machine.connection_type ?? "serial",
            connection_version: machine.connection_version ?? null,
            connection_config: normalizeConnectionConfig(
                machine.connection_config,
            ),
            sas_online:
                machine.sas_online === true || machine.sas_online === 1 ? 1 : 0,
            sas_address: machine.sas_address ?? null,
            door_open:
                machine.door_open === true || machine.door_open === 1
                    ? 1
                    : machine.door_open === false || machine.door_open === 0
                      ? 0
                      : null,
            sas_last_event_code: machine.sas_last_event_code ?? null,
            sas_last_event_name: machine.sas_last_event_name ?? null,
            sas_last_event_at: machine.sas_last_event_at ?? null,
            sas_last_seen_at: machine.sas_last_seen_at ?? null,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE CONFIGURATION
========================================================= */

const updateConfiguration = ({ id, configuration = {} }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    const hasField = (field) => {
        return Object.prototype.hasOwnProperty.call(configuration, field);
    };
    const normalizedConnectionConfig = hasField("connection_config")
        ? normalizeConnectionConfig(configuration.connection_config)
        : null;
    const normalizedSasDenominationCode = hasField("sas_denomination_code")
        ? configuration.sas_denomination_code === null
            ? null
            : Number(configuration.sas_denomination_code)
        : null;
    if (
        hasField("sas_denomination_code") &&
        normalizedSasDenominationCode !== null &&
        (!Number.isInteger(normalizedSasDenominationCode) ||
            normalizedSasDenominationCode < 0)
    ) {
        throw new Error("INVALID_SAS_DENOMINATION_CODE");
    }
    const normalizedDenomination = hasField("denomination")
        ? configuration.denomination === null
            ? null
            : Number(configuration.denomination)
        : null;
    if (
        hasField("denomination") &&
        normalizedDenomination !== null &&
        (!Number.isFinite(normalizedDenomination) ||
            normalizedDenomination <= 0)
    ) {
        throw new Error("INVALID_DENOMINATION");
    }
    return db
        .prepare(
            `
        UPDATE machines
        SET
            machine_code = CASE
                WHEN @update_machine_code = 1 THEN @machine_code
                ELSE machine_code
            END,
            name = CASE
                WHEN @update_name = 1 THEN @name
                ELSE name
            END,
            zone = CASE
                WHEN @update_zone = 1 THEN @zone
                ELSE zone
            END,
            manufacturer = CASE
                WHEN @update_manufacturer = 1 THEN @manufacturer
                ELSE manufacturer
            END,
            model = CASE
                WHEN @update_model = 1 THEN @model
                ELSE model
            END,
            serial_number = CASE
                WHEN @update_serial_number = 1 THEN @serial_number
                ELSE serial_number
            END,
            sas_denomination_code = CASE
                WHEN @update_sas_denomination_code = 1 THEN @sas_denomination_code
                ELSE sas_denomination_code
            END,
            denomination = CASE
                WHEN @update_denomination = 1 THEN @denomination
                ELSE denomination
            END,
            protocol = CASE
                WHEN @update_protocol = 1 THEN @protocol
                ELSE protocol
            END,
            connection_type = CASE
                WHEN @update_connection_type = 1 THEN @connection_type
                ELSE connection_type
            END,
            connection_version = CASE
                WHEN @update_connection_version = 1 THEN @connection_version
                ELSE connection_version
            END,
            connection_config = CASE
                WHEN @update_connection_config = 1 THEN @connection_config
                ELSE connection_config
            END,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            update_machine_code: hasField("machine_code") ? 1 : 0,
            machine_code: configuration.machine_code ?? null,
            update_name: hasField("name") ? 1 : 0,
            name: configuration.name ?? null,
            update_zone: hasField("zone") ? 1 : 0,
            zone: configuration.zone ?? null,
            update_manufacturer: hasField("manufacturer") ? 1 : 0,
            manufacturer: configuration.manufacturer ?? null,
            update_model: hasField("model") ? 1 : 0,
            model: configuration.model ?? null,
            update_serial_number: hasField("serial_number") ? 1 : 0,
            serial_number: configuration.serial_number ?? null,
            update_sas_denomination_code: hasField("sas_denomination_code")
                ? 1
                : 0,
            sas_denomination_code: normalizedSasDenominationCode,
            update_denomination: hasField("denomination") ? 1 : 0,
            denomination: normalizedDenomination,
            update_protocol: hasField("protocol") ? 1 : 0,
            protocol: configuration.protocol ?? null,
            update_connection_type: hasField("connection_type") ? 1 : 0,
            connection_type: configuration.connection_type ?? null,
            update_connection_version: hasField("connection_version") ? 1 : 0,
            connection_version: configuration.connection_version ?? null,
            update_connection_config: hasField("connection_config") ? 1 : 0,
            connection_config: normalizedConnectionConfig,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   UPDATE SAS STATUS
========================================================= */

const updateSasStatus = ({
    id,
    sas_online,
    sas_address = null,
    door_open = null,
    sas_last_event_code = null,
    sas_last_event_name = null,
    sas_last_event_at = null,
    sas_last_seen_at = null,
    sas_denomination_code = null,
    denomination = null,
}) => {
    const { date, time, timestamp } = getCurrentDateTime();
    const normalizedSasDenominationCode =
        sas_denomination_code === null || sas_denomination_code === undefined
            ? null
            : Number(sas_denomination_code);
    const normalizedDenomination =
        denomination === null || denomination === undefined
            ? null
            : Number(denomination);
    return db
        .prepare(
            `
        UPDATE machines
        SET
            sas_online = @sas_online,
            sas_address = COALESCE(@sas_address, sas_address),
            door_open = COALESCE(@door_open, door_open),
            sas_last_event_code = COALESCE(@sas_last_event_code, sas_last_event_code),
            sas_last_event_name = COALESCE(@sas_last_event_name, sas_last_event_name),
            sas_last_event_at = COALESCE(@sas_last_event_at, sas_last_event_at),
            sas_last_seen_at = COALESCE(@sas_last_seen_at, sas_last_seen_at),
            sas_denomination_code = COALESCE(@sas_denomination_code, sas_denomination_code),
            denomination = CASE
                WHEN @sas_denomination_code IS NOT NULL THEN @denomination
                ELSE denomination
            END,
            status = CASE
                WHEN status IN ('maintenance', 'disabled') THEN status
                WHEN @sas_online = 1 THEN 'connected'
                ELSE 'disconnected'
            END,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            sas_online: sas_online === true || sas_online === 1 ? 1 : 0,
            sas_address,
            door_open:
                door_open === true || door_open === 1
                    ? 1
                    : door_open === false || door_open === 0
                      ? 0
                      : null,
            sas_last_event_code,
            sas_last_event_name,
            sas_last_event_at,
            sas_last_seen_at,
            sas_denomination_code: normalizedSasDenominationCode,
            denomination: normalizedDenomination,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   ASSIGN GATEWAY
========================================================= */

const assignGateway = ({ id, gateway_id }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machines
        SET
            gateway_id = @gateway_id,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            gateway_id,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   ESTADO ADMINISTRATIVO

   No cambia los medidores ni sas_online.
========================================================= */
const updateAdministrativeStatus = ({ id, status }) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machines
        SET
            status = @status,
            updated_date = @date,
            updated_time = @time,
            updated_at = @timestamp
        WHERE
            id = @id
        `,
        )
        .run({
            id,
            status,
            date,
            time,
            timestamp,
        });
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    findById,
    findByGatewayId,
    findByMachineCode,
    findAll,
    createMachine,
    updateConfiguration,
    updateAdministrativeStatus,
    updateSasStatus,
    assignGateway,
};
