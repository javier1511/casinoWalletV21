import db from "../database/db.js";
import { getPromotionClock } from "./promotionValidity.service.js";
import {
    getCampaignState,
    getExpirationStamp,
} from "./promotionCampaign.service.js";
import { evaluatePromotion } from "./promotionEligibility.service.js";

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

/* =========================================================
   BASE SELECT

   Incluye configuración relevante de la campaña.
========================================================= */

const BASE_SELECT = `
        SELECT
            cp.*,
            p.name AS promotion_name,
            p.description AS promotion_description,
            p.delivery_mode,
            p.auto_activate,
            p.forfeit_winnings_on_expiration,
            p.status AS campaign_status,
            p.valid_from_date AS campaign_valid_from_date,
            p.valid_until_date AS campaign_valid_until_date,
            p.valid_from_time AS campaign_valid_from_time,
            p.valid_until_time AS campaign_valid_until_time
        FROM
            client_promotions cp
            INNER JOIN promotions p ON p.id = cp.promotion_id
        `;

/* =========================================================
   FIND BY ID
========================================================= */

const findById = (id) => {
    return db
        .prepare(
            `
        ${BASE_SELECT}

        WHERE
            cp.id = ?
    `,
        )
        .get(id);
};

/* =========================================================
   FIND ACTIVE BY CLIENT

   Solamente puede existir una ACTIVE por cliente
   debido al índice UNIQUE parcial.
========================================================= */

const findActiveByClientId = (clientId) => {
    return db
        .prepare(
            `
        ${BASE_SELECT}

        WHERE
            cp.client_id = ?

            AND
            cp.status =
                'active'

        LIMIT 1
    `,
        )
        .get(clientId);
};

/* =========================================================
   FIND AVAILABLE BY CLIENT

   IMPORTANTE:

   Una promoción AVAILABLE no necesita tener dinero
   físicamente disponible en la cartera para existir.

   remaining_amount representa requisito pendiente
   de apuesta, no necesariamente dinero disponible.

   Por eso NO filtramos por:

       remaining_amount > 0

   El estado y la vigencia determinan disponibilidad.
========================================================= */

/* =========================================================
   FIND PLAYABLE BY CLIENT

   Una promoción COMPLETED puede seguir respaldando
   promotion_balance jugable. COMPLETED significa solamente
   que el wagering requerido ya fue cumplido.
========================================================= */

const findPlayableByClientId = (clientId) => {
    return db
        .prepare(
            `
        ${BASE_SELECT}

        WHERE
            cp.client_id = ?

            AND
            cp.status =
                'completed'

        ORDER BY
            cp.id DESC

        LIMIT 1
    `,
        )
        .get(clientId);
};

/** Solo mostrar/activar promociones que siguen cumpliendo la CAMPAÑA. */
const filterEligibleCampaigns = (rows, clientId) => {
    if (rows.length === 0) {
        return rows;
    }
    const client = db
        .prepare(
            `
        SELECT
            id,
            registro,
            category
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(clientId);
    if (!client) {
        return [];
    }
    let clock;
    try {
        clock = getPromotionClock(db);
    } catch (error) {
        if (error.message === "BUSINESS_DAY_NOT_OPEN") {
            return [];
        }
        throw error;
    }
    const { businessDate, time } = clock;
    return rows.filter((row) => {
        return (
            !getCampaignState(row).expired &&
            evaluatePromotion({
                promotion: {
                    status: row.campaign_status,
                    valid_from_date: row.campaign_valid_from_date,
                    valid_until_date: row.campaign_valid_until_date,
                    valid_from_time: row.campaign_valid_from_time,
                    valid_until_time: row.campaign_valid_until_time,
                },
                client,
                currentDate: businessDate,
                currentTime: time,
            }).eligible
        );
    });
};
const findAvailableByClientId = (clientId, currentDate, currentTime) => {
    // Se conservan los argumentos por compatibilidad; no filtrar por las
    // antiguas fechas individuales. La campaña se valida por día operativo.
    const rows = db
        .prepare(
            `
        ${BASE_SELECT}
        WHERE
            cp.client_id = ?
            AND cp.status = 'available'
        ORDER BY
            p.valid_until_date ASC,
            p.valid_until_time ASC,
            cp.id ASC
    `,
        )
        .all(clientId);
    return filterEligibleCampaigns(rows, clientId);
};

/* =========================================================
   FIND AUTO-ACTIVATABLE BY CLIENT

   Solamente promociones AVAILABLE cuya campaña
   tiene auto_activate = 1.
========================================================= */

const findAutoActivatableByClientId = (clientId, currentDate, currentTime) => {
    // Se conservan los argumentos por compatibilidad; no filtrar por las
    // antiguas fechas individuales. La campaña se valida por día operativo.
    const rows = db
        .prepare(
            `
        ${BASE_SELECT}
        WHERE
            cp.client_id = ?
            AND cp.status = 'available'
            AND p.auto_activate = 1
        ORDER BY
            p.valid_until_date ASC,
            p.valid_until_time ASC,
            cp.id ASC
    `,
        )
        .all(clientId);
    return filterEligibleCampaigns(rows, clientId);
};

/* =========================================================
   FIND HISTORY BY CLIENT

   Incluye:

   available
   active
   completed
   expired
   cancelled
========================================================= */

const findByClientId = (clientId) => {
    return db
        .prepare(
            `
        ${BASE_SELECT}

        WHERE
            cp.client_id = ?

        ORDER BY
            cp.id DESC
    `,
        )
        .all(clientId);
};

/* =========================================================
   CREATE CLIENT PROMOTION

   Ejemplo:

   Promoción otorgada:
       $100

   Estado inicial:

       granted_amount       = 100
       remaining_amount     = 100
       wagered_amount       = 0
       withdrawable_amount  = 0

   remaining_amount representa cuánto falta apostar.

   NO representa cuánto dinero ha perdido el jugador.
========================================================= */

const create = ({
    client_id,
    promotion_id,
    granted_amount,
    assignment_type = "manual",
    assigned_by_user_id = null,
    valid_from_date,
    valid_from_time,
    valid_until_date,
    valid_until_time,
    grant_event_key = null,
    grant_origin_event_key = null,
    grant_rule_id = null,
    grant_source = "legacy",
    assigned_business_date = null,
}) => {
    // Sólo la política nueva para asignaciones futuras. No reconstruir sesiones anteriores.
    const replayEnabled = 1;
    const normalizedGrantedAmount = normalizeAmount(
        granted_amount,
        "INVALID_GRANTED_AMOUNT",
        {
            allowZero: false,
        },
    );
    const normalizedAssignmentType = String(assignment_type ?? "manual")
        .trim()
        .toLowerCase();
    if (!["automatic", "manual"].includes(normalizedAssignmentType)) {
        throw new Error("INVALID_ASSIGNMENT_TYPE");
    }
    const normalizedAssignedByUserId =
        assigned_by_user_id === null || assigned_by_user_id === undefined
            ? null
            : Number(assigned_by_user_id);
    if (
        normalizedAssignedByUserId !== null &&
        (!Number.isInteger(normalizedAssignedByUserId) ||
            normalizedAssignedByUserId <= 0)
    ) {
        throw new Error("INVALID_ASSIGNED_BY_USER_ID");
    }
    const clock = getPromotionClock(db);
    const date = assigned_business_date || clock.businessDate;
    const time = clock.time;
    const result = db
        .prepare(
            `
        INSERT INTO
            client_promotions (
                client_id,
                promotion_id,
                grant_event_key,
                grant_origin_event_key,
                grant_rule_id,
                grant_source,
                reuse_locked_winnings,
                replay_policy_version,
                granted_amount,
                remaining_amount,
                wagered_amount,
                withdrawable_amount,
                expired_remaining_amount,
                expired_withdrawable_amount,
                status,
                assignment_type,
                assigned_by_user_id,
                assigned_date,
                assigned_time,
                valid_from_date,
                valid_from_time,
                valid_until_date,
                valid_until_time,
                created_at,
                created_date,
                created_time,
                updated_date,
                updated_time
            )
        VALUES
            (
                @client_id,
                @promotion_id,
                @grant_event_key,
                @grant_origin_event_key,
                @grant_rule_id,
                @grant_source,
                @reuse_locked_winnings,
                @replay_policy_version,
                @granted_amount,
                @remaining_amount,
                @wagered_amount,
                @withdrawable_amount,
                @expired_remaining_amount,
                @expired_withdrawable_amount,
                @status,
                @assignment_type,
                @assigned_by_user_id,
                @assigned_date,
                @assigned_time,
                @valid_from_date,
                @valid_from_time,
                @valid_until_date,
                @valid_until_time,
                @created_at,
                @created_date,
                @created_time,
                @updated_date,
                @updated_time
            )
        `,
        )
        .run({
            client_id,
            promotion_id,
            grant_event_key,
            grant_origin_event_key,
            grant_rule_id,
            grant_source,
            reuse_locked_winnings: replayEnabled,
            replay_policy_version: replayEnabled,
            granted_amount: normalizedGrantedAmount,
            remaining_amount: normalizedGrantedAmount,
            wagered_amount: 0,
            withdrawable_amount: 0,
            expired_remaining_amount: 0,
            expired_withdrawable_amount: 0,
            status: "available",
            assignment_type: normalizedAssignmentType,
            assigned_by_user_id: normalizedAssignedByUserId,
            assigned_date: date,
            assigned_time: time,
            valid_from_date,
            valid_from_time,
            valid_until_date,
            valid_until_time,
            created_at: new Date().toISOString(),
            created_date: date,
            created_time: time,
            updated_date: date,
            updated_time: time,
        });
    return findById(Number(result.lastInsertRowid));
};

/* =========================================================
   ACTIVATE

   Cambia AVAILABLE -> ACTIVE.

   La actualización de clients.promotion_balance
   corresponde al servicio superior.
========================================================= */

const activate = (id) => {
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            status = 'active',
            activated_date = @activated_date,
            activated_time = @activated_time,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'available'
        `,
        )
        .run({
            id,
            activated_date: date,
            activated_time: time,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   UPDATE WAGER PROGRESS

   ESTA ES LA DIFERENCIA IMPORTANTE DEL MODELO NUEVO.

   Si se otorgaron $100 y el jugador apuesta $25:

       granted_amount   = 100
       wagered_amount   = 25
       remaining_amount = 75

   Si posteriormente apuesta otros $75:

       wagered_amount   = 100
       remaining_amount = 0

   No estamos diciendo que perdió $100.
   Estamos diciendo que cumplió $100 de volumen de juego.
========================================================= */

const updateWagerProgress = ({ id, wagered_amount, remaining_amount }) => {
    const normalizedWageredAmount = normalizeAmount(
        wagered_amount,
        "INVALID_WAGERED_AMOUNT",
    );
    const normalizedRemainingAmount = normalizeAmount(
        remaining_amount,
        "INVALID_REMAINING_AMOUNT",
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            wagered_amount = @wagered_amount,
            remaining_amount = @remaining_amount,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id,
            wagered_amount: normalizedWageredAmount,
            remaining_amount: normalizedRemainingAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   ADD WAGER

   Método atómico recomendado.

   En vez de:

       leer -> calcular -> update

   podemos incrementar directamente desde SQLite.

   remaining_amount nunca baja de 0.

   wagered_amount solamente aumenta por la parte del
   wager que todavía faltaba para completar el requisito.

   Ejemplo:

       remaining = 20
       amount     = 50

   resultado:

       wagered += 20
       remaining = 0

   Los otros $30 ya no pertenecen al requisito de esta
   promoción.
========================================================= */

const addWager = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(amount, "INVALID_WAGER_AMOUNT", {
        allowZero: false,
    });
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            wagered_amount = wagered_amount + MIN(remaining_amount, @amount),
            remaining_amount = MAX(0, remaining_amount - @amount),
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'active'
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   ADD GROSS WINNINGS

   Premios brutos generados mientras se jugaba con promotion.
   Se conservan como indicador aunque parte se vuelva a apostar.
========================================================= */

const addGrossWinnings = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(
        amount,
        "INVALID_PROMOTION_GROSS_WINNINGS",
        {
            allowZero: false,
        },
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            gross_winnings_amount = gross_winnings_amount + @amount,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status IN ('active', 'completed')
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   ADD LOCKED WINNINGS

   Ganancias disponibles al cierre de máquina, pero todavía
   bloqueadas hasta que:

       status = completed
       AND clients.promotion_balance = 0
========================================================= */

const addLockedWinnings = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(
        amount,
        "INVALID_PROMOTION_LOCKED_WINNINGS",
        {
            allowZero: false,
        },
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            locked_winnings_amount = locked_winnings_amount + @amount,
            winnings_status = 'locked',
            winnings_released_date = NULL,
            winnings_released_time = NULL,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status IN ('active', 'completed')
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   RELEASE LOCKED WINNINGS

   El servicio debe acreditar primero la misma cantidad a
   clients.promotion_withdrawable_balance dentro de la misma
   transacción.
========================================================= */

const releaseLockedWinnings = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(
        amount,
        "INVALID_PROMOTION_RELEASE_AMOUNT",
        {
            allowZero: false,
        },
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            locked_winnings_amount = ROUND(locked_winnings_amount - @amount, 2),
            released_winnings_amount = ROUND(released_winnings_amount + @amount, 2),
            withdrawable_amount = ROUND(withdrawable_amount + @amount, 2),
            winnings_status = CASE
                WHEN locked_winnings_amount - @amount <= 0.009 THEN 'released'
                ELSE 'locked'
            END,
            winnings_released_date = CASE
                WHEN locked_winnings_amount - @amount <= 0.009 THEN @released_date
                ELSE winnings_released_date
            END,
            winnings_released_time = CASE
                WHEN locked_winnings_amount - @amount <= 0.009 THEN @released_time
                ELSE winnings_released_time
            END,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'completed'
            AND locked_winnings_amount >= @amount
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            released_date: date,
            released_time: time,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   SET WITHDRAWABLE AMOUNT

   withdrawable_amount son ganancias generadas por
   esta promoción.

   También debe existir el espejo agregado en:

       clients.promotion_withdrawable_balance

   El servicio superior debe mantener ambos sincronizados.
========================================================= */

const setWithdrawableAmount = ({ id, withdrawable_amount }) => {
    const normalizedAmount = normalizeAmount(
        withdrawable_amount,
        "INVALID_WITHDRAWABLE_AMOUNT",
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            withdrawable_amount = @withdrawable_amount,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status IN ('active', 'completed')
        `,
        )
        .run({
            id,
            withdrawable_amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   ADD WITHDRAWABLE AMOUNT

   Incrementa ganancias promocionales de manera atómica.
========================================================= */

const addWithdrawableAmount = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(
        amount,
        "INVALID_WITHDRAWABLE_AMOUNT",
        {
            allowZero: false,
        },
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            withdrawable_amount = withdrawable_amount + @amount,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status IN ('active', 'completed')
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   SUBTRACT WITHDRAWABLE AMOUNT

   Para retiros de ganancias promocionales.

   Evita dejar saldo negativo.
========================================================= */

const subtractWithdrawableAmount = ({ id, amount }) => {
    const normalizedAmount = normalizeAmount(
        amount,
        "INVALID_WITHDRAWABLE_AMOUNT",
        {
            allowZero: false,
        },
    );
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            withdrawable_amount = withdrawable_amount - @amount,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'completed'
            AND withdrawable_amount >= @amount
        `,
        )
        .run({
            id,
            amount: normalizedAmount,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   MARK COMPLETED

   La promoción se completa cuando:

       remaining_amount = 0

   Es decir, cuando se cumplió el wagering requerido.

   IMPORTANTE:

   promotion principal NO se convierte en balance.

   withdrawable_amount permanece porque representa
   ganancias promocionales.
========================================================= */

const markCompleted = (id) => {
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            remaining_amount = 0,
            status = 'completed',
            completed_date = @completed_date,
            completed_time = @completed_time,
            deactivated_date = @deactivated_date,
            deactivated_time = @deactivated_time,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status = 'active'
            AND remaining_amount <= 0
        `,
        )
        .run({
            id,
            completed_date: date,
            completed_time: time,
            deactivated_date: date,
            deactivated_time: time,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   MARK EXPIRED

   Guarda primero qué se perdió.

   Ejemplo:

       remaining_amount    = 40
       withdrawable_amount = 25

   después:

       remaining_amount             = 0
       withdrawable_amount          = 0
       expired_remaining_amount     = 40
       expired_withdrawable_amount  = 25
       status                       = expired

   Esto permite conservar auditoría completa.

   IMPORTANTE:

   El servicio superior decide si realmente deben
   perderse las ganancias utilizando:

       forfeit_winnings_on_expiration

   Por eso este método recibe el monto que debe
   eliminarse.
========================================================= */

const markExpired = ({ id, forfeit_withdrawable_amount = 0 }) => {
    const snapshot = findById(id);
    const keepLocked = Number(snapshot?.forfeit_winnings_on_expiration) === 0;
    const lockedForfeit = keepLocked
        ? 0
        : Number(snapshot?.locked_winnings_amount || 0);
    const normalizedForfeitWithdrawable = normalizeAmount(
        forfeit_withdrawable_amount,
        "INVALID_EXPIRED_WITHDRAWABLE_AMOUNT",
    );
    const { businessDate: date, time } = getExpirationStamp(snapshot);
    const result = db
        .prepare(
            `
        UPDATE client_promotions
        SET
            expired_remaining_amount = remaining_amount,
            expired_withdrawable_amount = @expired_withdrawable_amount,
            remaining_amount = 0,
            withdrawable_amount = ROUND(withdrawable_amount - @expired_withdrawable_amount, 2),
            forfeited_winnings_amount = ROUND(forfeited_winnings_amount + @locked_forfeit, 2),
            locked_winnings_amount = ROUND(locked_winnings_amount - @locked_forfeit, 2),
            winnings_status = CASE
                WHEN @locked_forfeit > 0 THEN 'forfeited'
                ELSE winnings_status
            END,
            status = 'expired',
            expired_date = @expired_date,
            expired_time = @expired_time,
            deactivated_date = CASE
                WHEN status = 'active' THEN @deactivated_date
                ELSE deactivated_date
            END,
            deactivated_time = CASE
                WHEN status = 'active' THEN @deactivated_time
                ELSE deactivated_time
            END,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND (
                status IN ('available', 'active')
                OR (
                    status = 'completed'
                    AND replay_policy_version = 1
                )
            )
            AND withdrawable_amount >= @expired_withdrawable_amount
        `,
        )
        .run({
            id,
            locked_forfeit: lockedForfeit,
            expired_withdrawable_amount: normalizedForfeitWithdrawable,
            expired_date: date,
            expired_time: time,
            deactivated_date: date,
            deactivated_time: time,
            updated_date: date,
            updated_time: time,
        });
    if (result.changes === 1 && Number(snapshot?.replay_policy_version) === 1) {
        db.prepare(
            `
        INSERT INTO
            promotion_replay_events (
                operation_key,
                client_promotion_id,
                event_type,
                amount_cents,
                locked_before_cents,
                locked_after_cents,
                detail_json,
                created_at
            )
        VALUES
            (?, ?, 'expiration', ?, ?, ?, ?, ?)
        `,
        ).run(
            `EXPIRE:${id}`,
            id,
            Math.round(lockedForfeit * 100),
            Math.round(Number(snapshot.locked_winnings_amount) * 100),
            Math.round(
                (Number(snapshot.locked_winnings_amount) - lockedForfeit) * 100,
            ),
            JSON.stringify({
                keepLocked,
                reason: "campaign_expiration",
                policyVersion: 1,
            }),
            new Date().toISOString(),
        );
    }
    return result;
};

/* =========================================================
   CANCEL

   Cancelar NO es lo mismo que expirar.

   Conservamos los valores que tenía la promoción para
   auditoría y ponemos remaining_amount = 0.

   El servicio superior debe decidir qué hacer con
   clients.promotion_balance y ganancias asociadas.
========================================================= */

const cancel = ({ id, reason }) => {
    if (!reason || !String(reason).trim()) {
        throw new Error("CANCELLATION_REASON_REQUIRED");
    }
    const { businessDate: date, time } = getPromotionClock(db);
    return db
        .prepare(
            `
        UPDATE client_promotions
        SET
            remaining_amount = 0,
            status = 'cancelled',
            cancelled_date = @cancelled_date,
            cancelled_time = @cancelled_time,
            cancellation_reason = @cancellation_reason,
            deactivated_date = CASE
                WHEN status = 'active' THEN @deactivated_date
                ELSE deactivated_date
            END,
            deactivated_time = CASE
                WHEN status = 'active' THEN @deactivated_time
                ELSE deactivated_time
            END,
            updated_date = @updated_date,
            updated_time = @updated_time
        WHERE
            id = @id
            AND status IN ('available', 'active')
        `,
        )
        .run({
            id,
            cancellation_reason: String(reason).trim(),
            cancelled_date: date,
            cancelled_time: time,
            deactivated_date: date,
            deactivated_time: time,
            updated_date: date,
            updated_time: time,
        });
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    findById,
    findActiveByClientId,
    findPlayableByClientId,
    findAvailableByClientId,
    findAutoActivatableByClientId,
    findByClientId,
    create,
    activate,
    updateWagerProgress,
    addWager,
    addGrossWinnings,
    addLockedWinnings,
    releaseLockedWinnings,
    setWithdrawableAmount,
    addWithdrawableAmount,
    subtractWithdrawableAmount,
    markExpired,
    markCompleted,
    cancel,
};
