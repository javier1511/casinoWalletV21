import db from "../database/db.js";
import { parseMeterSnapshot } from "../security/sasTelemetry.js";
import { evidenceInstant } from "./sourceContinuity.js";

/* Recibe evidencia cruda autenticada. Guarda TODO el lote o nada, con
 * idempotencia por almacén y secuencia; un ID repetido con otros datos falla.
 * No asigna por la sesión activa al recibir: un reenvío tardío conserva su
 * instante original y jamás se adjudica al siguiente cliente por llegada. */
export function saveMeterFrames(machine, snapshots) {
    if (
        !Array.isArray(snapshots) ||
        !snapshots.length ||
        snapshots.length > 250
    ) {
        throw new Error("METER_BATCH_INVALID");
    }
    return db
        .transaction(() => {
            return snapshots.map((item) => {
                if (
                    !/^[a-f0-9-]{36}$/i.test(item?.storeId || "") ||
                    !Number.isSafeInteger(item.id) ||
                    item.id <= 0 ||
                    evidenceInstant(item.observedAt) !== item.observedAt ||
                    Date.parse(item.observedAt) > Date.now() + 120000
                ) {
                    throw new Error("METER_FRAME_IDENTITY_INVALID");
                }
                const meters = parseMeterSnapshot(
                    item.rawResponseHex,
                    machine.sas_address,
                );
                const old = db
                    .prepare(
                        `
        SELECT
            raw_hex,
            observed_at
        FROM
            machine_meter_frames
        WHERE
            machine_id = ?
            AND store_id = ?
            AND sequence_id = ?
        `,
                    )
                    .get(machine.id, item.storeId, item.id);
                if (
                    old &&
                    (old.raw_hex !== meters.rawResponseHex ||
                        old.observed_at !== item.observedAt)
                ) {
                    throw new Error("METER_FRAME_CONFLICT");
                }
                db.prepare(
                    `
        INSERT OR IGNORE INTO
            machine_meter_frames (machine_id, store_id, sequence_id, observed_at, raw_hex, received_at)
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
                ).run(
                    machine.id,
                    item.storeId,
                    item.id,
                    item.observedAt,
                    meters.rawResponseHex,
                    new Date().toISOString(),
                );
                return {
                    storeId: item.storeId,
                    id: item.id,
                };
            });
        })
        .immediate();
}

/* Las lecturas LP19 son preferibles a snapshots de heartbeat compuestos
 * por medidores consultados por separado. No suple giros ausentes: los
 * controles existentes siguen exigiendo fuente única o un giro observado. */
export function sessionMeterFrames(session) {
    const start = evidenceInstant(session.created_at);
    const next = db
        .prepare(
            `
        SELECT
            created_at
        FROM
            machine_sessions
        WHERE
            machine_id = ?
            AND julianday(created_at) > julianday(?)
        ORDER BY
            julianday(created_at)
        LIMIT
            1
        `,
        )
        .get(session.machine_id, session.created_at);
    const until = evidenceInstant(next?.created_at);
    return db
        .prepare(
            `
        SELECT
            observed_at,
            raw_hex
        FROM
            machine_meter_frames
        WHERE
            machine_id = ?
            AND observed_at >= ?
            AND observed_at < ?
        ORDER BY
            observed_at,
            sequence_id
        `,
        )
        .all(session.machine_id, start, until || "9999-12-31T23:59:59.999Z")
        .map((row) => {
            return {
                ...parseMeterSnapshot(row.raw_hex),
                updatedAt: row.observed_at,
            };
        });
}
