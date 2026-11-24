import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   HELPERS
========================================================= */

const normalizeId = (value, errorCode) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0) {
        throw new Error(errorCode);
    }
    return number;
};
const normalizeAmount = (value, errorCode, { allowZero = true } = {}) => {
    const number = Number(value ?? 0);
    if (
        !Number.isFinite(number) ||
        number < 0 ||
        (!allowZero && number <= 0) ||
        !Number.isSafeInteger(Math.round(number * 100)) ||
        Math.abs(number * 100 - Math.round(number * 100)) > 0.000001
    ) {
        throw new Error(errorCode);
    }
    return number;
};

/* Una transferencia física puede reunir varias carteras.
   Las columnas de origen permanecen separadas; requested_amount
   es su suma exacta en centavos. No convierte promociones en Balance. */

const resolveFundSource = ({
    balanceAmount,
    promotionAmount,
    promotionWithdrawableAmount,
    promotionLockedAmount = 0,
    courtesyAmount,
}) => {
    const sources = [
        {
            source: "balance",
            amount: balanceAmount,
        },
        {
            source: "promotion",
            amount: promotionAmount,
        },
        {
            source: "promotion_locked",
            amount: promotionLockedAmount,
        },
        {
            source: "promotion_withdrawable",
            amount: promotionWithdrawableAmount,
        },
        {
            source: "courtesy",
            amount: courtesyAmount,
        },
    ].filter((item) => {
        return item.amount > 0;
    });
    if (sources.length === 0) {
        throw new Error("MACHINE_FUND_LOAD_WITHOUT_SOURCE");
    }
    if (sources.length > 1) {
        return {
            source: "mixed",
            amount:
                sources.reduce(
                    (total, item) => total + Math.round(item.amount * 100),
                    0,
                ) / 100,
        };
    }
    return sources[0];
};

/* =========================================================
   RESOLVE WALLET MODE
========================================================= */

const resolveWalletMode = (source) => {
    switch (source) {
        case "mixed":
        case "balance":
            return null;
        case "promotion":
        case "promotion_locked":
            return "promotion";
        case "promotion_withdrawable":
            /*
             * El esquema actual de machine_fund_loads solo permite
             * wallet_mode NULL, promotion o courtesy.
             * La fuente queda identificada inequívocamente por
             * promotion_withdrawable_amount > 0.
             */
            return null;
        case "courtesy":
            return "courtesy";
        default:
            throw new Error("INVALID_MACHINE_FUND_SOURCE");
    }
};

/* =========================================================
   CREATE

   Cada registro conserva el desglose de una transferencia física.

   requested_amount debe coincidir exactamente
   con la suma de las fuentes utilizadas.
========================================================= */

const create = ({
    machine_session_id,
    machine_id,
    gateway_id,
    client_id,
    requested_amount,
    balance_amount = 0,
    promotion_amount = 0,
    promotion_locked_amount = 0,
    promotion_withdrawable_amount = 0,
    courtesy_amount = 0,
    wallet_mode = undefined,
}) => {
    /* =====================================================
     IDS
  ===================================================== */

    const machineSessionId = normalizeId(
        machine_session_id,
        "INVALID_MACHINE_SESSION_ID",
    );
    const machineId = normalizeId(machine_id, "INVALID_MACHINE_ID");
    const gatewayId = normalizeId(gateway_id, "INVALID_GATEWAY_ID");
    const clientId = normalizeId(client_id, "INVALID_CLIENT_ID");

    /* =====================================================
     AMOUNTS
  ===================================================== */

    const requestedAmount = normalizeAmount(
        requested_amount,
        "INVALID_REQUESTED_AMOUNT",
        {
            allowZero: false,
        },
    );
    const balanceAmount = normalizeAmount(
        balance_amount,
        "INVALID_BALANCE_AMOUNT",
    );
    const promotionAmount = normalizeAmount(
        promotion_amount,
        "INVALID_PROMOTION_AMOUNT",
    );
    const promotionLockedAmount = normalizeAmount(
        promotion_locked_amount,
        "INVALID_PROMOTION_LOCKED_AMOUNT",
    );
    const promotionWithdrawableAmount = normalizeAmount(
        promotion_withdrawable_amount,
        "INVALID_PROMOTION_WITHDRAWABLE_AMOUNT",
    );
    const courtesyAmount = normalizeAmount(
        courtesy_amount,
        "INVALID_COURTESY_AMOUNT",
    );

    /* =====================================================
     VALIDAR DESGLOSE DE CARTERAS
  ===================================================== */

    const { source, amount: sourceAmount } = resolveFundSource({
        balanceAmount,
        promotionAmount,
        promotionLockedAmount,
        promotionWithdrawableAmount,
        courtesyAmount,
    });

    /* =====================================================
     requested_amount DEBE COINCIDIR
  ===================================================== */

    if (
        Math.abs(requestedAmount * 100 - Math.round(requestedAmount * 100)) >
            0.000001 ||
        Math.round(requestedAmount * 100) !== Math.round(sourceAmount * 100)
    ) {
        throw new Error("MACHINE_FUND_LOAD_AMOUNT_MISMATCH");
    }

    /* =====================================================
     WALLET MODE
      Lo calculamos nosotros.
      No dejamos que el caller pueda decir:
          promotion_amount = 100
         wallet_mode = courtesy
      porque rompería la trazabilidad.
  ===================================================== */

    const resolvedWalletMode = resolveWalletMode(source);
    if (wallet_mode !== undefined && wallet_mode !== resolvedWalletMode) {
        throw new Error("MACHINE_FUND_LOAD_WALLET_MODE_MISMATCH");
    }

    /* =====================================================
     FECHA / HORA
  ===================================================== */

    const { date, time, timestamp } = getCurrentDateTime();

    /* =====================================================
     INSERT
  ===================================================== */

    return db
        .prepare(
            `
        INSERT INTO
            machine_fund_loads (
                machine_session_id,
                machine_id,
                gateway_id,
                client_id,
                requested_amount,
                balance_amount,
                promotion_amount,
                promotion_locked_amount,
                promotion_withdrawable_amount,
                courtesy_amount,
                wallet_mode,
                status,
                requested_date,
                requested_time,
                created_date,
                created_time,
                updated_date,
                updated_time,
                created_at,
                updated_at
            )
        VALUES
            (
                @machine_session_id,
                @machine_id,
                @gateway_id,
                @client_id,
                @requested_amount,
                @balance_amount,
                @promotion_amount,
                @promotion_locked_amount,
                @promotion_withdrawable_amount,
                @courtesy_amount,
                @wallet_mode,
                'pending',
                @requested_date,
                @requested_time,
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
            machine_session_id: machineSessionId,
            machine_id: machineId,
            gateway_id: gatewayId,
            client_id: clientId,
            requested_amount: requestedAmount,
            balance_amount: balanceAmount,
            promotion_amount: promotionAmount,
            promotion_locked_amount: promotionLockedAmount,
            promotion_withdrawable_amount: promotionWithdrawableAmount,
            courtesy_amount: courtesyAmount,
            wallet_mode: resolvedWalletMode,
            requested_date: date,
            requested_time: time,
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
    const numericId = normalizeId(id, "INVALID_MACHINE_FUND_LOAD_ID");
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            id = ?
        `,
        )
        .get(numericId);
};

/* =========================================================
   FIND BY GATEWAY COMMAND
========================================================= */

const findByGatewayCommandId = (gatewayCommandId) => {
    const numericGatewayCommandId = normalizeId(
        gatewayCommandId,
        "INVALID_GATEWAY_COMMAND_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            gateway_command_id = ?
        `,
        )
        .get(numericGatewayCommandId);
};

/* =========================================================
   FIND BY MACHINE SESSION
========================================================= */

const findByMachineSessionId = (machineSessionId) => {
    const numericMachineSessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
        ORDER BY
            id ASC
        `,
        )
        .all(numericMachineSessionId);
};

/* =========================================================
   FIND COMPLETED BY MACHINE SESSION

   Nos interesa para saber qué fuentes realmente
   llegaron a la máquina.

   Un pending o failed NO debe entrar al settlement.
========================================================= */

const findCompletedByMachineSessionId = (machineSessionId) => {
    const numericMachineSessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status = 'completed'
        ORDER BY
            id ASC
        `,
        )
        .all(numericMachineSessionId);
};

/* =========================================================
   FIND LATEST COMPLETED BY SESSION

   Será útil cuando manejemos una sola fuente activa.
========================================================= */

const findLatestCompletedBySessionId = (machineSessionId) => {
    const numericMachineSessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status = 'completed'
        ORDER BY
            id DESC
        LIMIT
            1
        `,
        )
        .get(numericMachineSessionId);
};

/* =========================================================
   FIND PENDING BY CLIENT
========================================================= */

const findPendingByClientId = (clientId) => {
    const numericClientId = normalizeId(clientId, "INVALID_CLIENT_ID");
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            client_id = ?
            AND status IN ('pending', 'processing')
        ORDER BY
            id ASC
        `,
        )
        .all(numericClientId);
};

/* =========================================================
   FIND PENDING BY SESSION
========================================================= */

const findPendingBySessionId = (machineSessionId) => {
    const numericMachineSessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status IN ('pending', 'processing')
        ORDER BY
            id ASC
        `,
        )
        .all(numericMachineSessionId);
};

/* =========================================================
   FIND ACTIVE LOAD BY SESSION

   Con nuestro modelo no queremos iniciar una segunda
   transferencia mientras otra sigue pending/processing.
========================================================= */

const findActiveBySessionId = (machineSessionId) => {
    const numericMachineSessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status IN ('pending', 'processing')
        ORDER BY
            id ASC
        LIMIT
            1
        `,
        )
        .get(numericMachineSessionId);
};

/* =========================================================
   ASSIGN GATEWAY COMMAND
========================================================= */

const assignGatewayCommand = ({ id, gateway_command_id }) => {
    const numericId = normalizeId(id, "INVALID_MACHINE_FUND_LOAD_ID");
    const numericGatewayCommandId = normalizeId(
        gateway_command_id,
        "INVALID_GATEWAY_COMMAND_ID",
    );
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_fund_loads
        SET
            gateway_command_id = @gateway_command_id,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'pending'
            AND gateway_command_id IS NULL
        `,
        )
        .run({
            id: numericId,
            gateway_command_id: numericGatewayCommandId,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK PROCESSING
========================================================= */

const markProcessing = (id) => {
    const numericId = normalizeId(id, "INVALID_MACHINE_FUND_LOAD_ID");
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_fund_loads
        SET
            status = 'processing',
            processing_date = @processing_date,
            processing_time = @processing_time,
            error_message = NULL,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'pending'
        `,
        )
        .run({
            id: numericId,
            processing_date: date,
            processing_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK COMPLETED
========================================================= */

const markCompleted = ({ id, machine_reference = null }) => {
    const numericId = normalizeId(id, "INVALID_MACHINE_FUND_LOAD_ID");
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_fund_loads
        SET
            status = 'completed',
            machine_reference = @machine_reference,
            error_message = NULL,
            completed_date = @completed_date,
            completed_time = @completed_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status IN ('pending', 'processing')
        `,
        )
        .run({
            id: numericId,
            machine_reference: machine_reference,
            completed_date: date,
            completed_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK FAILED
========================================================= */

const markFailed = ({ id, error_message = null }) => {
    const numericId = normalizeId(id, "INVALID_MACHINE_FUND_LOAD_ID");
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_fund_loads
        SET
            status = 'failed',
            error_message = @error_message,
            failed_date = @failed_date,
            failed_time = @failed_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status IN ('pending', 'processing')
        `,
        )
        .run({
            id: numericId,
            error_message: error_message ?? "Error desconocido",
            failed_date: date,
            failed_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   MARK FAILED BY GATEWAY COMMAND

   Evita dejar una carga huérfana en pending/processing
   cuando el comando SAS ya fue marcado como failed.
========================================================= */

const markFailedByGatewayCommandId = ({
    gateway_command_id,
    error_message = null,
}) => {
    const numericGatewayCommandId = normalizeId(
        gateway_command_id,
        "INVALID_GATEWAY_COMMAND_ID",
    );
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_fund_loads
        SET
            status = 'failed',
            error_message = @error_message,
            failed_date = @failed_date,
            failed_time = @failed_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            gateway_command_id = @gateway_command_id
            AND status IN ('pending', 'processing')
        `,
        )
        .run({
            gateway_command_id: numericGatewayCommandId,
            error_message: error_message ?? "Error desconocido",
            failed_date: date,
            failed_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    create,
    findById,
    findByGatewayCommandId,
    findByMachineSessionId,
    findCompletedByMachineSessionId,
    findLatestCompletedBySessionId,
    findPendingByClientId,
    findPendingBySessionId,
    findActiveBySessionId,
    assignGatewayCommand,
    markProcessing,
    markCompleted,
    markFailed,
    markFailedByGatewayCommandId,
};
