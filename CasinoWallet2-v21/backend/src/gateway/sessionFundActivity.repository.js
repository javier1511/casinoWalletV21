import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   FUND TYPES
========================================================= */

const ALLOWED_FUND_TYPES = [
    "balance",
    "promotion",
    "promotion_withdrawable",
    "courtesy",
];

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
const normalizeAmount = (value, errorCode, { allowZero = false } = {}) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || (allowZero ? amount < 0 : amount <= 0)) {
        throw new Error(errorCode);
    }
    return Number(amount.toFixed(2));
};
const validateFundType = (fundType) => {
    if (!ALLOWED_FUND_TYPES.includes(fundType)) {
        throw new Error("INVALID_FUND_TYPE");
    }
    return fundType;
};

/* =========================================================
   FIND BY SESSION + FUND TYPE
========================================================= */

const findBySessionAndFundType = (machineSessionId, fundType) => {
    const sessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    const normalizedFundType = validateFundType(fundType);
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
            AND fund_type = ?
        `,
        )
        .get(sessionId, normalizedFundType);
};

/* =========================================================
   FIND BY SESSION
========================================================= */

const findBySessionId = (machineSessionId) => {
    const sessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
        ORDER BY
            id ASC
        `,
        )
        .all(sessionId);
};

/* =========================================================
   CREATE

   Una fila representa el acumulado de una fuente
   dentro de una sesión.

   Ejemplo:

       session 25 / promotion

       amount_loaded   = 100
       amount_wagered  = 60
       amount_won      = 15
       amount_returned = 55

   IMPORTANTE:

   amount_wagered representa volumen apostado.

   No representa dinero perdido.
========================================================= */

const create = ({
    machine_session_id,
    fund_type,
    amount_loaded = 0,
    amount_wagered = 0,
    amount_won = 0,
    amount_returned = 0,
}) => {
    const sessionId = normalizeId(
        machine_session_id,
        "INVALID_MACHINE_SESSION_ID",
    );
    const normalizedFundType = validateFundType(fund_type);
    const amountLoaded = normalizeAmount(
        amount_loaded,
        "INVALID_AMOUNT_LOADED",
        {
            allowZero: true,
        },
    );
    const amountWagered = normalizeAmount(
        amount_wagered,
        "INVALID_AMOUNT_WAGERED",
        {
            allowZero: true,
        },
    );
    const amountWon = normalizeAmount(amount_won, "INVALID_AMOUNT_WON", {
        allowZero: true,
    });
    const amountReturned = normalizeAmount(
        amount_returned,
        "INVALID_AMOUNT_RETURNED",
        {
            allowZero: true,
        },
    );
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        INSERT INTO
            session_fund_activity (
                machine_session_id,
                fund_type,
                amount_loaded,
                amount_wagered,
                amount_won,
                amount_returned,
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
                @fund_type,
                @amount_loaded,
                @amount_wagered,
                @amount_won,
                @amount_returned,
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
            machine_session_id: sessionId,
            fund_type: normalizedFundType,
            amount_loaded: amountLoaded,
            amount_wagered: amountWagered,
            amount_won: amountWon,
            amount_returned: amountReturned,
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
            created_at: timestamp,
            updated_at: timestamp,
        });
};

/* =========================================================
   ENSURE ACTIVITY

   Garantiza una sola fila por:

       machine_session_id
       fund_type

   La tabla debe tener idealmente:

       UNIQUE(machine_session_id, fund_type)
========================================================= */

const ensureExists = ({ machine_session_id, fund_type }) => {
    const sessionId = normalizeId(
        machine_session_id,
        "INVALID_MACHINE_SESSION_ID",
    );
    const normalizedFundType = validateFundType(fund_type);
    const existing = findBySessionAndFundType(sessionId, normalizedFundType);
    if (existing) {
        return existing;
    }
    try {
        create({
            machine_session_id: sessionId,
            fund_type: normalizedFundType,
        });
    } catch (error) {
        /*
         * Puede ocurrir si dos operaciones intentan crear
         * la misma fila prácticamente al mismo tiempo.
         * Si ya existe después del intento, continuamos.
         */

        const createdByOtherOperation = findBySessionAndFundType(
            sessionId,
            normalizedFundType,
        );
        if (!createdByOtherOperation) {
            throw error;
        }
    }
    return findBySessionAndFundType(sessionId, normalizedFundType);
};

/* =========================================================
   ADD AMOUNT

   Helper interno.

   La columna nunca viene libremente desde un request.
   Solo los métodos públicos de este repository pueden
   indicar una columna permitida.
========================================================= */

const addAmount = ({ machine_session_id, fund_type, amount, column }) => {
    const sessionId = normalizeId(
        machine_session_id,
        "INVALID_MACHINE_SESSION_ID",
    );
    const normalizedFundType = validateFundType(fund_type);
    const numericAmount = normalizeAmount(amount, "INVALID_ACTIVITY_AMOUNT");
    const allowedColumns = [
        "amount_loaded",
        "amount_wagered",
        "amount_won",
        "amount_returned",
    ];
    if (!allowedColumns.includes(column)) {
        throw new Error("INVALID_ACTIVITY_COLUMN");
    }
    ensureExists({
        machine_session_id: sessionId,
        fund_type: normalizedFundType,
    });
    const { date, time, timestamp } = getCurrentDateTime();
    return db
        .prepare(
            `
        UPDATE session_fund_activity
        SET
            ${column} = ROUND(COALESCE(${column}, 0) + @amount, 2),
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            machine_session_id = @machine_session_id
            AND fund_type = @fund_type
        `,
        )
        .run({
            machine_session_id: sessionId,
            fund_type: normalizedFundType,
            amount: numericAmount,
            updated_date: date,
            updated_time: time,
            updated_at: timestamp,
        });
};

/* =========================================================
   ADD LOADED

   Dinero realmente confirmado por AFT y enviado
   físicamente a la máquina.
========================================================= */

const addLoaded = ({ machine_session_id, fund_type, amount }) => {
    return addAmount({
        machine_session_id,
        fund_type,
        amount,
        column: "amount_loaded",
    });
};

/* =========================================================
   ADD WAGERED

   Volumen realmente apostado según SAS coin-in.

   IMPORTANTE:

       cargar $100 != apostar $100

   Si se cargaron $100 pero SAS registra $25 de coin-in:

       amount_loaded  = 100
       amount_wagered = 25
========================================================= */

const addWagered = ({ machine_session_id, fund_type, amount }) => {
    return addAmount({
        machine_session_id,
        fund_type,
        amount,
        column: "amount_wagered",
    });
};

/* =========================================================
   ADD WON

   Ganancia atribuida a esta fuente.

   Ejemplos:

       promotion -> promotion_withdrawable
       courtesy  -> courtesy
       balance   -> balance
========================================================= */

const addWon = ({ machine_session_id, fund_type, amount }) => {
    return addAmount({
        machine_session_id,
        fund_type,
        amount,
        column: "amount_won",
    });
};

/* =========================================================
   ADD RETURNED

   Capital / crédito de esta fuente que volvió desde
   la máquina al cerrar o liquidar la fuente.
========================================================= */

const addReturned = ({ machine_session_id, fund_type, amount }) => {
    return addAmount({
        machine_session_id,
        fund_type,
        amount,
        column: "amount_returned",
    });
};

/* =========================================================
   SYNC FROM MACHINE SESSION

   machine_sessions es la fuente de verdad para los
   indicadores finales por wallet.

   Esta función deja session_fund_activity como un resumen
   consistente de la sesión al momento de cerrarla.
========================================================= */

const syncFromMachineSession = (machineSessionId) => {
    const sessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    const session = db
        .prepare(
            `
        SELECT
            id,
            balance_used,
            promotion_used,
            promotion_withdrawable_used,
            courtesy_used,
            balance_coin_in_amount,
            promotion_coin_in_amount,
            promotion_withdrawable_coin_in_amount,
            courtesy_coin_in_amount,
            balance_winnings,
            promotion_winnings,
            promotion_withdrawable_winnings,
            courtesy_winnings,
            initial_balance,
            initial_promotion_balance,
            initial_promotion_withdrawable_balance,
            initial_courtesy_balance,
            final_balance,
            final_promotion_balance,
            final_promotion_withdrawable_balance,
            final_courtesy_balance
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
        )
        .get(sessionId);
    if (!session) {
        throw new Error("MACHINE_SESSION_NOT_FOUND");
    }
    const money = (value) => {
        return Number(Math.max(0, Number(value ?? 0)).toFixed(2));
    };
    const balanceLoaded = money(session.balance_used);
    const promotionLoaded = money(session.promotion_used);
    const promotionWithdrawableLoaded = money(
        session.promotion_withdrawable_used,
    );
    const courtesyLoaded = money(session.courtesy_used);

    /*
     * amount_returned representa principal que volvió a la
     * wallet de origen. Las ganancias se guardan aparte en
     * amount_won, por eso se restan del cálculo en balance y
     * courtesy.
     */

    const balanceReturned = money(
        Number(session.final_balance ?? 0) -
            (Number(session.initial_balance ?? 0) - balanceLoaded) -
            Number(session.balance_winnings ?? 0),
    );
    const promotionReturned = money(
        Number(session.final_promotion_balance ?? 0) -
            (Number(session.initial_promotion_balance ?? 0) - promotionLoaded),
    );
    const promotionWithdrawableReturned = money(
        Number(session.final_promotion_withdrawable_balance ?? 0) -
            (Number(session.initial_promotion_withdrawable_balance ?? 0) -
                promotionWithdrawableLoaded) -
            Number(session.promotion_withdrawable_winnings ?? 0),
    );
    const courtesyReturned = money(
        Number(session.final_courtesy_balance ?? 0) -
            (Number(session.initial_courtesy_balance ?? 0) - courtesyLoaded) -
            Number(session.courtesy_winnings ?? 0),
    );
    const activityBySource = {
        balance: {
            amount_loaded: balanceLoaded,
            amount_wagered: money(session.balance_coin_in_amount),
            amount_won: money(session.balance_winnings),
            amount_returned: balanceReturned,
        },
        promotion: {
            amount_loaded: promotionLoaded,
            amount_wagered: money(session.promotion_coin_in_amount),
            amount_won: money(session.promotion_winnings),
            amount_returned: promotionReturned,
        },
        promotion_withdrawable: {
            amount_loaded: promotionWithdrawableLoaded,
            amount_wagered: money(
                session.promotion_withdrawable_coin_in_amount,
            ),
            amount_won: money(session.promotion_withdrawable_winnings),
            amount_returned: promotionWithdrawableReturned,
        },
        courtesy: {
            amount_loaded: courtesyLoaded,
            amount_wagered: money(session.courtesy_coin_in_amount),
            amount_won: money(session.courtesy_winnings),
            amount_returned: courtesyReturned,
        },
    };
    const { date, time, timestamp } = getCurrentDateTime();
    const upsert = db.prepare(`
        INSERT INTO
            session_fund_activity (
                machine_session_id,
                fund_type,
                amount_loaded,
                amount_wagered,
                amount_won,
                amount_returned,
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
                @fund_type,
                @amount_loaded,
                @amount_wagered,
                @amount_won,
                @amount_returned,
                @created_date,
                @created_time,
                @updated_date,
                @updated_time,
                @created_at,
                @updated_at
            )
        ON CONFLICT (machine_session_id, fund_type) DO UPDATE
        SET
            amount_loaded = excluded.amount_loaded,
            amount_wagered = excluded.amount_wagered,
            amount_won = excluded.amount_won,
            amount_returned = excluded.amount_returned,
            updated_date = excluded.updated_date,
            updated_time = excluded.updated_time,
            updated_at = excluded.updated_at
        `);
    const transaction = db.transaction(() => {
        for (const [fundType, values] of Object.entries(activityBySource)) {
            const hasActivity =
                values.amount_loaded > 0 ||
                values.amount_wagered > 0 ||
                values.amount_won > 0 ||
                values.amount_returned > 0;
            if (!hasActivity) {
                continue;
            }
            upsert.run({
                machine_session_id: sessionId,
                fund_type: fundType,
                ...values,
                created_date: date,
                created_time: time,
                updated_date: date,
                updated_time: time,
                created_at: timestamp,
                updated_at: timestamp,
            });
        }
    });
    transaction();
    return findBySessionId(sessionId);
};

/* =========================================================
   TOTALS BY SESSION
========================================================= */

const getTotalsBySessionId = (machineSessionId) => {
    const sessionId = normalizeId(
        machineSessionId,
        "INVALID_MACHINE_SESSION_ID",
    );
    return db
        .prepare(
            `
        SELECT
            machine_session_id,
            COALESCE(SUM(amount_loaded), 0) AS total_loaded,
            COALESCE(SUM(amount_wagered), 0) AS total_wagered,
            COALESCE(SUM(amount_won), 0) AS total_won,
            COALESCE(SUM(amount_returned), 0) AS total_returned
        FROM
            session_fund_activity
        WHERE
            machine_session_id = ?
        GROUP BY
            machine_session_id
        `,
        )
        .get(sessionId);
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    findBySessionAndFundType,
    findBySessionId,
    create,
    ensureExists,
    addLoaded,
    addWagered,
    addWon,
    addReturned,
    syncFromMachineSession,
    getTotalsBySessionId,
};
