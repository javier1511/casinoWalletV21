import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   ALLOWED VALUES
========================================================= */

const ALLOWED_TRANSACTION_TYPES = [
    "deposit",
    "withdrawal",
    "promotion_grant",
    "promotion_expiration",
    "promotion_winnings",
    "promotion_withdrawable_winnings",
    "promotion_winnings_expiration",
    "balance_winnings",
    "courtesy_winnings",
    "load_balance_to_machine",
    "load_promotion_to_machine",
    "load_promotion_withdrawable_to_machine",
    "load_courtesy_to_machine",
    "return_balance_from_machine",
    "return_promotion_from_machine",
    "return_promotion_withdrawable_from_machine",
    "return_courtesy_from_machine",
    "adjustment_credit",
    "adjustment_debit",
];
const ALLOWED_WALLET_TYPES = [
    "balance",
    "promotion",
    "promotion_withdrawable",
    "courtesy",
];
const ALLOWED_STATUSES = ["pending", "completed", "failed", "cancelled"];

/* =========================================================
   HELPERS
========================================================= */

const normalizeAmount = (value, errorCode, { allowZero = true } = {}) => {
    const amount = Number(value);
    if (!Number.isFinite(amount)) {
        throw new Error(errorCode);
    }
    if (allowZero ? amount < 0 : amount <= 0) {
        throw new Error(errorCode);
    }
    return amount;
};
const normalizeNullablePositiveInteger = (value, errorCode) => {
    if (value == null || value === "") {
        return null;
    }
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0) {
        throw new Error(errorCode);
    }
    return number;
};
const validateTransactionType = (transactionType) => {
    if (!ALLOWED_TRANSACTION_TYPES.includes(transactionType)) {
        throw new Error("INVALID_TRANSACTION_TYPE");
    }
};
const validateWalletType = (walletType) => {
    if (!ALLOWED_WALLET_TYPES.includes(walletType)) {
        throw new Error("INVALID_WALLET_TYPE");
    }
};
const validateStatus = (status) => {
    if (!ALLOWED_STATUSES.includes(status)) {
        throw new Error("INVALID_TRANSACTION_STATUS");
    }
};

/* =========================================================
   CREATE
========================================================= */

const create = (transaction) => {
    const { date, time, timestamp } = getCurrentDateTime();

    /* =====================================================
     VALIDAR TIPO
  ===================================================== */

    validateTransactionType(transaction.transaction_type);

    /* =====================================================
     VALIDAR CARTERA
  ===================================================== */

    validateWalletType(transaction.wallet_type);

    /* =====================================================
     VALIDAR STATUS
  ===================================================== */

    const status = transaction.status ?? "completed";
    validateStatus(status);

    /* =====================================================
     VALIDAR RELACIONES OPCIONALES
  ===================================================== */

    const machineId = normalizeNullablePositiveInteger(
        transaction.machine_id,
        "INVALID_MACHINE_ID",
    );
    const machineSessionId = normalizeNullablePositiveInteger(
        transaction.machine_session_id,
        "INVALID_MACHINE_SESSION_ID",
    );
    const clientPromotionId = normalizeNullablePositiveInteger(
        transaction.client_promotion_id,
        "INVALID_CLIENT_PROMOTION_ID",
    );

    /* =====================================================
     VALIDAR MONTO
  ===================================================== */

    const amount = normalizeAmount(
        transaction.amount,
        "INVALID_TRANSACTION_AMOUNT",
        {
            allowZero: false,
        },
    );

    /* =====================================================
     BEFORE
  ===================================================== */

    const balanceBefore = normalizeAmount(
        transaction.balance_before,
        "INVALID_BALANCE_BEFORE",
    );
    const promotionBalanceBefore = normalizeAmount(
        transaction.promotion_balance_before,
        "INVALID_PROMOTION_BALANCE_BEFORE",
    );
    const promotionWithdrawableBalanceBefore = normalizeAmount(
        transaction.promotion_withdrawable_balance_before,
        "INVALID_PROMOTION_WITHDRAWABLE_BALANCE_BEFORE",
    );
    const courtesyBalanceBefore = normalizeAmount(
        transaction.courtesy_balance_before,
        "INVALID_COURTESY_BALANCE_BEFORE",
    );

    /* =====================================================
     AFTER
  ===================================================== */

    const balanceAfter = normalizeAmount(
        transaction.balance_after,
        "INVALID_BALANCE_AFTER",
    );
    const promotionBalanceAfter = normalizeAmount(
        transaction.promotion_balance_after,
        "INVALID_PROMOTION_BALANCE_AFTER",
    );
    const promotionWithdrawableBalanceAfter = normalizeAmount(
        transaction.promotion_withdrawable_balance_after,
        "INVALID_PROMOTION_WITHDRAWABLE_BALANCE_AFTER",
    );
    const courtesyBalanceAfter = normalizeAmount(
        transaction.courtesy_balance_after,
        "INVALID_COURTESY_BALANCE_AFTER",
    );

    /* =====================================================
     INSERT
  ===================================================== */

    return db
        .prepare(
            `
        INSERT INTO
            wallet_transactions (
                client_id,
                machine_id,
                machine_session_id,
                client_promotion_id,
                transaction_type,
                wallet_type,
                amount,
                balance_before,
                promotion_balance_before,
                promotion_withdrawable_balance_before,
                courtesy_balance_before,
                balance_after,
                promotion_balance_after,
                promotion_withdrawable_balance_after,
                courtesy_balance_after,
                status,
                reference,
                description,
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
                @client_promotion_id,
                @transaction_type,
                @wallet_type,
                @amount,
                @balance_before,
                @promotion_balance_before,
                @promotion_withdrawable_balance_before,
                @courtesy_balance_before,
                @balance_after,
                @promotion_balance_after,
                @promotion_withdrawable_balance_after,
                @courtesy_balance_after,
                @status,
                @reference,
                @description,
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
            client_id: transaction.client_id,
            machine_id: machineId,
            machine_session_id: machineSessionId,
            client_promotion_id: clientPromotionId,
            transaction_type: transaction.transaction_type,
            wallet_type: transaction.wallet_type,
            amount,
            balance_before: balanceBefore,
            promotion_balance_before: promotionBalanceBefore,
            promotion_withdrawable_balance_before:
                promotionWithdrawableBalanceBefore,
            courtesy_balance_before: courtesyBalanceBefore,
            balance_after: balanceAfter,
            promotion_balance_after: promotionBalanceAfter,
            promotion_withdrawable_balance_after:
                promotionWithdrawableBalanceAfter,
            courtesy_balance_after: courtesyBalanceAfter,
            status,
            reference: transaction.reference ?? null,
            description: transaction.description ?? null,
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
            wallet_transactions.*,
            promotions.name AS promotion_name
        FROM
            wallet_transactions
            LEFT JOIN client_promotions ON client_promotions.id = wallet_transactions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            wallet_transactions.id = ?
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
            wallet_transactions.*,
            promotions.name AS promotion_name
        FROM
            wallet_transactions
            LEFT JOIN client_promotions ON client_promotions.id = wallet_transactions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            wallet_transactions.client_id = ?
        ORDER BY
            wallet_transactions.created_date DESC,
            wallet_transactions.created_time DESC,
            wallet_transactions.id DESC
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
            wallet_transactions.*,
            promotions.name AS promotion_name
        FROM
            wallet_transactions
            LEFT JOIN client_promotions ON client_promotions.id = wallet_transactions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            wallet_transactions.machine_session_id = ?
        ORDER BY
            wallet_transactions.created_date ASC,
            wallet_transactions.created_time ASC,
            wallet_transactions.id ASC
        `,
        )
        .all(sessionId);
};

/* =========================================================
   FIND BY CLIENT PROMOTION
========================================================= */

const findByClientPromotionId = (clientPromotionId) => {
    return db
        .prepare(
            `
        SELECT
            wallet_transactions.*,
            promotions.name AS promotion_name
        FROM
            wallet_transactions
            LEFT JOIN client_promotions ON client_promotions.id = wallet_transactions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            wallet_transactions.client_promotion_id = ?
        ORDER BY
            wallet_transactions.created_date ASC,
            wallet_transactions.created_time ASC,
            wallet_transactions.id ASC
        `,
        )
        .all(clientPromotionId);
};

/* =========================================================
   FIND WITHDRAWALS BY CLIENT
========================================================= */

const findWithdrawalsByClientId = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            wallet_transactions.*,
            promotions.name AS promotion_name
        FROM
            wallet_transactions
            LEFT JOIN client_promotions ON client_promotions.id = wallet_transactions.client_promotion_id
            LEFT JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE
            wallet_transactions.client_id = ?
            AND wallet_transactions.transaction_type = 'withdrawal'
            AND wallet_transactions.status = 'completed'
        ORDER BY
            wallet_transactions.created_date DESC,
            wallet_transactions.created_time DESC,
            wallet_transactions.id DESC
        `,
        )
        .all(clientId);
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    create,
    findById,
    findByClientId,
    findBySessionId,
    findByClientPromotionId,
    findWithdrawalsByClientId,
    ALLOWED_TRANSACTION_TYPES,
    ALLOWED_WALLET_TYPES,
    ALLOWED_STATUSES,
};
