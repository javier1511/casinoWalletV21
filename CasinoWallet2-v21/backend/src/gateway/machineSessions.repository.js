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
const normalizeNullableId = (value, errorCode) => {
    if (value === null || value === undefined) {
        return null;
    }
    return normalizeId(value, errorCode);
};
const normalizeAmount = (value, errorCode) => {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number) || number < 0) {
        throw new Error(errorCode);
    }
    return Number(number.toFixed(2));
};
const normalizeSignedAmount = (value, errorCode) => {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number)) {
        throw new Error(errorCode);
    }
    return Number(number.toFixed(2));
};

/* =========================================================
   SESIÓN ACTIVA POR MÁQUINA
========================================================= */

const findActiveByMachineId = (machineId) => {
    const numericMachineId = normalizeId(machineId, "INVALID_MACHINE_ID");
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            machines.machine_code,
            machines.name AS machine_name,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN clients ON clients.id = machine_sessions.client_id
            INNER JOIN machines ON machines.id = machine_sessions.machine_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            machine_sessions.machine_id = ?
            AND machine_sessions.status = 'active'
        ORDER BY
            machine_sessions.id DESC
        LIMIT
            1
        `,
        )
        .get(numericMachineId);
};

/* =========================================================
   SESIÓN ACTIVA POR CLIENTE
========================================================= */

const findActiveByClientId = (clientId) => {
    const numericClientId = normalizeId(clientId, "INVALID_CLIENT_ID");
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            machines.machine_code,
            machines.name AS machine_name,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN machines ON machines.id = machine_sessions.machine_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            machine_sessions.client_id = ?
            AND machine_sessions.status = 'active'
        ORDER BY
            machine_sessions.id DESC
        LIMIT
            1
        `,
        )
        .get(numericClientId);
};

/* =========================================================
   SESIÓN POR ID
========================================================= */

const findById = (id) => {
    const numericId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            machines.machine_code,
            machines.name AS machine_name,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN clients ON clients.id = machine_sessions.client_id
            INNER JOIN machines ON machines.id = machine_sessions.machine_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            machine_sessions.id = ?
        `,
        )
        .get(numericId);
};

/* =========================================================
   CREAR SESIÓN
========================================================= */

const createSession = ({
    machine_id,
    client_id,
    client_promotion_id = null,
    card_uid = null,
    denomination,
    sas_denomination_code = null,
    balance_used = 0,
    promotion_used = 0,
    promotion_withdrawable_used = 0,
    courtesy_used = 0,
    initial_balance = 0,
    initial_promotion_balance = 0,
    initial_promotion_withdrawable_balance = 0,
    initial_courtesy_balance = 0,
    coin_in_start = null,
    coin_out_start = null,
    games_played_start = null,
}) => {
    const machineId = normalizeId(machine_id, "INVALID_MACHINE_ID");
    const clientId = normalizeId(client_id, "INVALID_CLIENT_ID");
    const clientPromotionId = normalizeNullableId(
        client_promotion_id,
        "INVALID_CLIENT_PROMOTION_ID",
    );

    /* =====================================================
     DENOMINATION
  ===================================================== */

    const normalizedDenomination = Number(denomination);
    if (
        !Number.isFinite(normalizedDenomination) ||
        normalizedDenomination <= 0
    ) {
        throw new Error("INVALID_SESSION_DENOMINATION");
    }

    /* =====================================================
     SAS DENOMINATION CODE
  ===================================================== */

    const normalizedSasDenominationCode =
        sas_denomination_code === null || sas_denomination_code === undefined
            ? null
            : Number(sas_denomination_code);
    if (
        normalizedSasDenominationCode !== null &&
        (!Number.isInteger(normalizedSasDenominationCode) ||
            normalizedSasDenominationCode < 0)
    ) {
        throw new Error("INVALID_SAS_DENOMINATION_CODE");
    }

    /* =====================================================
     AMOUNTS
  ===================================================== */

    const balanceUsed = normalizeAmount(balance_used, "INVALID_BALANCE_USED");
    const promotionUsed = normalizeAmount(
        promotion_used,
        "INVALID_PROMOTION_USED",
    );
    const promotionWithdrawableUsed = normalizeAmount(
        promotion_withdrawable_used,
        "INVALID_PROMOTION_WITHDRAWABLE_USED",
    );
    const courtesyUsed = normalizeAmount(
        courtesy_used,
        "INVALID_COURTESY_USED",
    );
    const initialBalance = normalizeAmount(
        initial_balance,
        "INVALID_INITIAL_BALANCE",
    );
    const initialPromotionBalance = normalizeAmount(
        initial_promotion_balance,
        "INVALID_INITIAL_PROMOTION_BALANCE",
    );
    const initialPromotionWithdrawableBalance = normalizeAmount(
        initial_promotion_withdrawable_balance,
        "INVALID_INITIAL_PROMOTION_WITHDRAWABLE_BALANCE",
    );
    const initialCourtesyBalance = normalizeAmount(
        initial_courtesy_balance,
        "INVALID_INITIAL_COURTESY_BALANCE",
    );
    const { date, time, timestamp } = getCurrentDateTime();

    /* =====================================================
     INSERT
  ===================================================== */

    return db
        .prepare(
            `
        INSERT INTO
            machine_sessions (
                machine_id,
                client_id,
                client_promotion_id,
                card_uid,
                denomination,
                sas_denomination_code,
                status,
                balance_used,
                promotion_used,
                promotion_withdrawable_used,
                courtesy_used,
                initial_balance,
                initial_promotion_balance,
                initial_promotion_withdrawable_balance,
                initial_courtesy_balance,
                coin_in_start,
                coin_out_start,
                games_played_start,
                started_date,
                started_time,
                business_date,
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
                @client_id,
                @client_promotion_id,
                @card_uid,
                @denomination,
                @sas_denomination_code,
                'active',
                @balance_used,
                @promotion_used,
                @promotion_withdrawable_used,
                @courtesy_used,
                @initial_balance,
                @initial_promotion_balance,
                @initial_promotion_withdrawable_balance,
                @initial_courtesy_balance,
                @coin_in_start,
                @coin_out_start,
                @games_played_start,
                @started_date,
                @started_time,
                @business_date,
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
            machine_id: machineId,
            client_id: clientId,
            client_promotion_id: clientPromotionId,
            card_uid,
            denomination: normalizedDenomination,
            sas_denomination_code: normalizedSasDenominationCode,
            balance_used: balanceUsed,
            promotion_used: promotionUsed,
            promotion_withdrawable_used: promotionWithdrawableUsed,
            courtesy_used: courtesyUsed,
            initial_balance: initialBalance,
            initial_promotion_balance: initialPromotionBalance,
            initial_promotion_withdrawable_balance:
                initialPromotionWithdrawableBalance,
            initial_courtesy_balance: initialCourtesyBalance,
            coin_in_start,
            coin_out_start,
            games_played_start,
            started_date: date,
            started_time: time,
            business_date: (() => {
                const day = db
                    .prepare(
                        `
        SELECT
            business_date
        FROM
            business_days
        WHERE
            status = 'open'
        ORDER BY
            id DESC
        LIMIT
            1
        `,
                    )
                    .get();
                if (!day) {
                    throw new Error("NO_OPEN_BUSINESS_DAY_FOR_MACHINE_SESSION");
                }
                return day.business_date;
            })(),
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};

/* =========================================================
   ACTUALIZAR FONDOS USADOS
========================================================= */

const updateUsedFunds = ({
    id,
    balance_used = 0,
    promotion_used = 0,
    promotion_withdrawable_used = 0,
    courtesy_used = 0,
}) => {
    const sessionId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    const balanceUsed = normalizeAmount(balance_used, "INVALID_BALANCE_USED");
    const promotionUsed = normalizeAmount(
        promotion_used,
        "INVALID_PROMOTION_USED",
    );
    const promotionWithdrawableUsed = normalizeAmount(
        promotion_withdrawable_used,
        "INVALID_PROMOTION_WITHDRAWABLE_USED",
    );
    const courtesyUsed = normalizeAmount(
        courtesy_used,
        "INVALID_COURTESY_USED",
    );
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            balance_used = @balance_used,
            promotion_used = @promotion_used,
            promotion_withdrawable_used = @promotion_withdrawable_used,
            courtesy_used = @courtesy_used,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id: sessionId,
            balance_used: balanceUsed,
            promotion_used: promotionUsed,
            promotion_withdrawable_used: promotionWithdrawableUsed,
            courtesy_used: courtesyUsed,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   INCREMENTAR FONDOS USADOS

   Se llama cuando una transferencia SAS fue confirmada.

   MUY IMPORTANTE:

   Aquí NO se decide qué wallet descontar.
   Solamente se registra cuánto dinero confirmado llegó
   a la máquina desde cada origen.

   El descuento del cliente + wallet_transaction debe
   ocurrir atómicamente en el service que confirma el AFT.
========================================================= */

const incrementUsedFunds = ({
    id,
    balance_used = 0,
    promotion_used = 0,
    promotion_withdrawable_used = 0,
    courtesy_used = 0,
}) => {
    const sessionId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    const balanceUsed = normalizeAmount(balance_used, "INVALID_BALANCE_USED");
    const promotionUsed = normalizeAmount(
        promotion_used,
        "INVALID_PROMOTION_USED",
    );
    const promotionWithdrawableUsed = normalizeAmount(
        promotion_withdrawable_used,
        "INVALID_PROMOTION_WITHDRAWABLE_USED",
    );
    const courtesyUsed = normalizeAmount(
        courtesy_used,
        "INVALID_COURTESY_USED",
    );
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            balance_used = ROUND(COALESCE(balance_used, 0) + @balance_used, 2),
            promotion_used = ROUND(COALESCE(promotion_used, 0) + @promotion_used, 2),
            promotion_withdrawable_used = ROUND(COALESCE(promotion_withdrawable_used, 0) + @promotion_withdrawable_used, 2),
            courtesy_used = ROUND(COALESCE(courtesy_used, 0) + @courtesy_used, 2),
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id: sessionId,
            balance_used: balanceUsed,
            promotion_used: promotionUsed,
            promotion_withdrawable_used: promotionWithdrawableUsed,
            courtesy_used: courtesyUsed,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   RESERVAR CASHOUT TRANSACTION ID

   Se guarda ANTES de enviar AFT a la máquina.
   Si el proceso se interrumpe, el siguiente intento debe
   conciliar el mismo transactionId y NO generar otro cashout.
========================================================= */

const reserveCashoutTransactionId = ({ id, transaction_id }) => {
    const sessionId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    const transactionId = String(transaction_id ?? "").trim();
    if (!transactionId) {
        throw new Error("INVALID_CASHOUT_TRANSACTION_ID");
    }
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            cashout_transaction_id = COALESCE(cashout_transaction_id, @cashout_transaction_id),
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
            AND (
                cashout_transaction_id IS NULL
                OR cashout_transaction_id = @cashout_transaction_id
            )
        `,
        )
        .run({
            id: sessionId,
            cashout_transaction_id: transactionId,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   CERRAR SESIÓN

   Guarda el resultado final completo.

   IMPORTANTE:

   remaining_amount de una promoción NO se modifica aquí.
   Eso representa requisito pendiente de apuesta y debe
   actualizarse usando coin_in.
========================================================= */

const closeSession = ({
    id,
    final_balance = 0,
    final_promotion_balance = 0,
    final_promotion_withdrawable_balance = 0,
    final_courtesy_balance = 0,
    balance_coin_in_amount = 0,
    balance_machine_win = 0,
    balance_winnings = 0,
    promotion_coin_in_amount = 0,
    promotion_machine_win = 0,
    promotion_winnings = 0,
    promotion_withdrawable_coin_in_amount = 0,
    promotion_withdrawable_machine_win = 0,
    promotion_withdrawable_winnings = 0,
    courtesy_coin_in_amount = 0,
    courtesy_machine_win = 0,
    courtesy_winnings = 0,
    coin_in_amount = 0,
    coin_out_amount = 0,
    machine_win = 0,
    cashout_amount = null,
    cashout_transaction_id = null,
    coin_in_end = null,
    coin_out_end = null,
    games_played_end = null,
    coin_in_delta = null,
    coin_out_delta = null,
    games_played_delta = null,
}) => {
    const sessionId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            status = 'completed',
            ended_date = @ended_date,
            ended_time = @ended_time,
            final_balance = @final_balance,
            final_promotion_balance = @final_promotion_balance,
            final_promotion_withdrawable_balance = @final_promotion_withdrawable_balance,
            final_courtesy_balance = @final_courtesy_balance,
            balance_coin_in_amount = @balance_coin_in_amount,
            balance_machine_win = @balance_machine_win,
            balance_winnings = @balance_winnings,
            promotion_coin_in_amount = @promotion_coin_in_amount,
            promotion_machine_win = @promotion_machine_win,
            promotion_winnings = @promotion_winnings,
            promotion_withdrawable_coin_in_amount = @promotion_withdrawable_coin_in_amount,
            promotion_withdrawable_machine_win = @promotion_withdrawable_machine_win,
            promotion_withdrawable_winnings = @promotion_withdrawable_winnings,
            courtesy_coin_in_amount = @courtesy_coin_in_amount,
            courtesy_machine_win = @courtesy_machine_win,
            courtesy_winnings = @courtesy_winnings,
            coin_in_amount = @coin_in_amount,
            coin_out_amount = @coin_out_amount,
            machine_win = @machine_win,
            cashout_amount = @cashout_amount,
            cashout_transaction_id = COALESCE(cashout_transaction_id, @cashout_transaction_id),
            coin_in_end = @coin_in_end,
            coin_out_end = @coin_out_end,
            games_played_end = @games_played_end,
            coin_in_delta = @coin_in_delta,
            coin_out_delta = @coin_out_delta,
            games_played_delta = @games_played_delta,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id: sessionId,
            ended_date: date,
            ended_time: time,
            final_balance: normalizeAmount(
                final_balance,
                "INVALID_FINAL_BALANCE",
            ),
            final_promotion_balance: normalizeAmount(
                final_promotion_balance,
                "INVALID_FINAL_PROMOTION_BALANCE",
            ),
            final_promotion_withdrawable_balance: normalizeAmount(
                final_promotion_withdrawable_balance,
                "INVALID_FINAL_PROMOTION_WITHDRAWABLE_BALANCE",
            ),
            final_courtesy_balance: normalizeAmount(
                final_courtesy_balance,
                "INVALID_FINAL_COURTESY_BALANCE",
            ),
            balance_coin_in_amount: normalizeAmount(
                balance_coin_in_amount,
                "INVALID_BALANCE_COIN_IN_AMOUNT",
            ),
            balance_machine_win: normalizeAmount(
                balance_machine_win,
                "INVALID_BALANCE_MACHINE_WIN",
            ),
            balance_winnings: normalizeAmount(
                balance_winnings,
                "INVALID_BALANCE_WINNINGS",
            ),
            promotion_coin_in_amount: normalizeAmount(
                promotion_coin_in_amount,
                "INVALID_PROMOTION_COIN_IN_AMOUNT",
            ),
            promotion_machine_win: normalizeAmount(
                promotion_machine_win,
                "INVALID_PROMOTION_MACHINE_WIN",
            ),
            promotion_winnings: normalizeAmount(
                promotion_winnings,
                "INVALID_PROMOTION_WINNINGS",
            ),
            promotion_withdrawable_coin_in_amount: normalizeAmount(
                promotion_withdrawable_coin_in_amount,
                "INVALID_PROMOTION_WITHDRAWABLE_COIN_IN_AMOUNT",
            ),
            promotion_withdrawable_machine_win: normalizeAmount(
                promotion_withdrawable_machine_win,
                "INVALID_PROMOTION_WITHDRAWABLE_MACHINE_WIN",
            ),
            promotion_withdrawable_winnings: normalizeAmount(
                promotion_withdrawable_winnings,
                "INVALID_PROMOTION_WITHDRAWABLE_WINNINGS",
            ),
            courtesy_coin_in_amount: normalizeAmount(
                courtesy_coin_in_amount,
                "INVALID_COURTESY_COIN_IN_AMOUNT",
            ),
            courtesy_machine_win: normalizeAmount(
                courtesy_machine_win,
                "INVALID_COURTESY_MACHINE_WIN",
            ),
            courtesy_winnings: normalizeAmount(
                courtesy_winnings,
                "INVALID_COURTESY_WINNINGS",
            ),
            coin_in_amount: normalizeAmount(
                coin_in_amount,
                "INVALID_COIN_IN_AMOUNT",
            ),
            coin_out_amount: normalizeAmount(
                coin_out_amount,
                "INVALID_COIN_OUT_AMOUNT",
            ),
            machine_win: normalizeSignedAmount(
                machine_win,
                "INVALID_MACHINE_WIN",
            ),
            cashout_amount:
                cashout_amount === null || cashout_amount === undefined
                    ? null
                    : normalizeAmount(cashout_amount, "INVALID_CASHOUT_AMOUNT"),
            cashout_transaction_id:
                cashout_transaction_id === null ||
                cashout_transaction_id === undefined
                    ? null
                    : String(cashout_transaction_id).trim(),
            coin_in_end,
            coin_out_end,
            games_played_end,
            coin_in_delta,
            coin_out_delta,
            games_played_delta,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   CANCELAR
========================================================= */

const cancelSession = ({ id }) => {
    const sessionId = normalizeId(id, "INVALID_MACHINE_SESSION_ID");
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE machine_sessions
        SET
            status = 'cancelled',
            ended_date = @ended_date,
            ended_time = @ended_time,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id: sessionId,
            ended_date: date,
            ended_time: time,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   HISTORIAL POR MÁQUINA
========================================================= */

const findByMachineId = (machineId) => {
    const numericMachineId = normalizeId(machineId, "INVALID_MACHINE_ID");
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN clients ON clients.id = machine_sessions.client_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            machine_sessions.machine_id = ?
        ORDER BY
            machine_sessions.id DESC
        `,
        )
        .all(numericMachineId);
};

/* =========================================================
   HISTORIAL POR CLIENTE
========================================================= */

const findByClientId = (clientId) => {
    const numericClientId = normalizeId(clientId, "INVALID_CLIENT_ID");
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            machines.machine_code,
            machines.name AS machine_name,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN machines ON machines.id = machine_sessions.machine_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            machine_sessions.client_id = ?
        ORDER BY
            machine_sessions.id DESC
        `,
        )
        .all(numericClientId);
};

/* =========================================================
   TODAS LAS SESIONES
========================================================= */

const findAll = () => {
    return db
        .prepare(
            `
        SELECT
            machine_sessions.*,
            clients.nombre,
            clients.primer_apellido,
            clients.segundo_apellido,
            machines.machine_code,
            machines.name AS machine_name,
            promotions.name AS promotion_name
        FROM
            machine_sessions
            INNER JOIN clients ON clients.id = machine_sessions.client_id
            INNER JOIN machines ON machines.id = machine_sessions.machine_id
            LEFT JOIN client_promotions ON client_promotions.id = machine_sessions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        ORDER BY
            machine_sessions.id DESC
        `,
        )
        .all();
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    findActiveByMachineId,
    findActiveByClientId,
    findById,
    createSession,
    updateUsedFunds,
    incrementUsedFunds,
    reserveCashoutTransactionId,
    closeSession,
    cancelSession,
    findByMachineId,
    findByClientId,
    findAll,
};
