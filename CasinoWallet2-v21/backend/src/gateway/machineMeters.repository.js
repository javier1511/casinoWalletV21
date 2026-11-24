import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
const createMeterSnapshot = (meter) => {
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        INSERT INTO
            machine_meters (
                machine_id,
                coin_in,
                coin_out,
                games_played,
                meter_16,
                meter_17,
                extended_19,
                recorded_date,
                recorded_time,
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
                @coin_in,
                @coin_out,
                @games_played,
                @meter_16,
                @meter_17,
                @extended_19,
                @recorded_date,
                @recorded_time,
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
            machine_id: meter.machine_id,
            coin_in: meter.coin_in ?? null,
            coin_out: meter.coin_out ?? null,
            games_played: meter.games_played ?? null,
            meter_16: meter.meter_16 ?? null,
            meter_17: meter.meter_17 ?? null,
            extended_19:
                meter.extended_19 === undefined || meter.extended_19 === null
                    ? null
                    : typeof meter.extended_19 === "string"
                      ? meter.extended_19
                      : JSON.stringify(meter.extended_19),
            recorded_date: meter.recorded_date ?? date,
            recorded_time: meter.recorded_time ?? time,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};
const findLatestByMachineId = (machineId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_meters
        WHERE
            machine_id = ?
        ORDER BY
            id DESC
        LIMIT
            1
        `,
        )
        .get(machineId);
};
const findByMachineId = (machineId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_meters
        WHERE
            machine_id = ?
        ORDER BY
            recorded_date DESC,
            recorded_time DESC,
            id DESC
        `,
        )
        .all(machineId);
};
const findByMachineAndDateRange = ({ machine_id, start_date, end_date }) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_meters
        WHERE
            machine_id = @machine_id
            AND recorded_date BETWEEN @start_date AND @end_date
        ORDER BY
            recorded_date ASC,
            recorded_time ASC,
            id ASC
        `,
        )
        .all({
            machine_id,
            start_date,
            end_date,
        });
};
export default {
    createMeterSnapshot,
    findLatestByMachineId,
    findByMachineId,
    findByMachineAndDateRange,
};
