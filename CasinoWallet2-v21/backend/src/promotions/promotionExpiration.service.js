import { runWriteTransaction } from "../database/writeTransaction.js";
import db from "../database/db.js";
import {
    getCampaignState,
    recordCampaignExpiration,
} from "./promotionCampaign.service.js";
import { upgradeReplayPolicyForClient } from "./replay/promotionReplay.service.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import walletTransactionsRepository from "../gateway/walletTransactions.repository.js";
import machineSessionsRepository from "../gateway/machineSessions.repository.js";
import { activatePromotion } from "./promotionActivation.service.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { OPERATION_CONFIGURATION_REQUIRED } from "../services/operationReadiness.service.js";

/* =========================================================
   FIND CLIENT
========================================================= */

const findClientById = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            id,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(clientId);
};

/* =========================================================
   MONEY
========================================================= */

const toMoney = (value) => {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number)) {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    return Number(number.toFixed(2));
};

/* =========================================================
   VALIDATE CLIENT ID
========================================================= */

const normalizeClientId = (clientId) => {
    const id = Number(clientId);
    if (!Number.isInteger(id) || id <= 0) {
        throw new Error("INVALID_CLIENT_ID");
    }
    return id;
};

/* =========================================================
   ACTIVE MACHINE SESSION
========================================================= */

const findActiveMachineSession = (clientId) => {
    return machineSessionsRepository.findActiveByClientId(clientId) ?? null;
};

/* =========================================================
   IS PROMOTION EXPIRED
========================================================= */

/* La asignación hereda la campaña; NULL individual ya no significa infinito. */
const isPromotionExpired = ({ promotion, currentDate, currentTime }) => {
    if (!promotion) {
        return false;
    }
    const now = getCurrentDateTime();
    return getCampaignState(promotion, {
        clock: {
            ...now,
            date: currentDate || now.date,
            time: currentTime || now.time,
        },
    }).expired;
};

/* =========================================================
   CREATE PROMOTION EXPIRATION TRANSACTION
========================================================= */

const createPromotionExpirationTransaction = ({
    client,
    clientPromotion,
    amount,
    promotionBalanceBefore,
    promotionBalanceAfter,
    promotionWithdrawableBefore,
    promotionWithdrawableAfter,
}) => {
    const expirationAmount = toMoney(amount);
    if (expirationAmount <= 0) {
        return null;
    }
    const result = walletTransactionsRepository.create({
        client_id: client.id,
        machine_id: null,
        machine_session_id: null,
        client_promotion_id: clientPromotion.id,
        transaction_type: "promotion_expiration",
        wallet_type: "promotion",
        amount: expirationAmount,
        balance_before: toMoney(client.balance),
        promotion_balance_before: toMoney(promotionBalanceBefore),
        promotion_withdrawable_balance_before: toMoney(
            promotionWithdrawableBefore,
        ),
        courtesy_balance_before: toMoney(client.courtesy_balance),
        balance_after: toMoney(client.balance),
        promotion_balance_after: toMoney(promotionBalanceAfter),
        promotion_withdrawable_balance_after: toMoney(
            promotionWithdrawableAfter,
        ),
        courtesy_balance_after: toMoney(client.courtesy_balance),
        status: "completed",
        reference: `PROMOTION-EXPIRATION:${clientPromotion.id}`,
        description: `Promoción vencida: ${clientPromotion.promotion_name ?? clientPromotion.id}`,
    });
    if (result.changes !== 1) {
        throw new Error("PROMOTION_EXPIRATION_TRANSACTION_FAILED");
    }
    return Number(result.lastInsertRowid);
};

/* =========================================================
   CREATE PROMOTION WINNINGS EXPIRATION TRANSACTION
========================================================= */

const createPromotionWinningsExpirationTransaction = ({
    client,
    clientPromotion,
    amount,
    promotionBalanceBefore,
    promotionBalanceAfter,
    promotionWithdrawableBefore,
    promotionWithdrawableAfter,
}) => {
    const expirationAmount = toMoney(amount);
    if (expirationAmount <= 0) {
        return null;
    }
    const result = walletTransactionsRepository.create({
        client_id: client.id,
        machine_id: null,
        machine_session_id: null,
        client_promotion_id: clientPromotion.id,
        transaction_type: "promotion_winnings_expiration",
        wallet_type: "promotion_withdrawable",
        amount: expirationAmount,
        balance_before: toMoney(client.balance),
        promotion_balance_before: toMoney(promotionBalanceBefore),
        promotion_withdrawable_balance_before: toMoney(
            promotionWithdrawableBefore,
        ),
        courtesy_balance_before: toMoney(client.courtesy_balance),
        balance_after: toMoney(client.balance),
        promotion_balance_after: toMoney(promotionBalanceAfter),
        promotion_withdrawable_balance_after: toMoney(
            promotionWithdrawableAfter,
        ),
        courtesy_balance_after: toMoney(client.courtesy_balance),
        status: "completed",
        reference: `PROMOTION-WINNINGS-EXPIRATION:${clientPromotion.id}`,
        description: `Ganancias promocionales vencidas: ${clientPromotion.promotion_name ?? clientPromotion.id}`,
    });
    if (result.changes !== 1) {
        throw new Error("PROMOTION_WINNINGS_EXPIRATION_TRANSACTION_FAILED");
    }
    return Number(result.lastInsertRowid);
};

/* =========================================================
   EXPIRE AVAILABLE PROMOTION

   Una AVAILABLE todavía no está materializada
   en clients.promotion_balance.

   remaining_amount:
       requisito futuro de wagering.

   promotion_balance:
       NO debe modificarse aquí.
========================================================= */

const expireAvailablePromotion = (clientPromotionId) => {
    let promotion = clientPromotionsRepository.findById(clientPromotionId);
    if (!promotion) {
        throw new Error("CLIENT_PROMOTION_NOT_FOUND");
    }
    if (promotion.status !== "available") {
        return {
            expired: false,
            deferred: false,
            reason: "PROMOTION_NOT_AVAILABLE",
            clientPromotion: promotion,
        };
    }
    const { date, time, timestamp } = getCurrentDateTime();
    if (
        !isPromotionExpired({
            promotion,
            currentDate: date,
            currentTime: time,
        })
    ) {
        return {
            expired: false,
            deferred: false,
            reason: "PROMOTION_STILL_VALID",
            clientPromotion: promotion,
        };
    }
    const transaction = () => {
        /*
         * Releer dentro de la transacción.
         */
        promotion = clientPromotionsRepository.findById(clientPromotionId);
        if (!promotion) {
            throw new Error("CLIENT_PROMOTION_NOT_FOUND");
        }
        if (promotion.status !== "available") {
            return {
                expired: false,
                deferred: false,
                reason: "PROMOTION_STATUS_CHANGED",
                clientPromotion: promotion,
            };
        }
        const client = findClientById(promotion.client_id);
        if (!client) {
            throw new Error("CLIENT_NOT_FOUND");
        }
        const expiredRemainingAmount = toMoney(promotion.remaining_amount);
        const promotionSpecificWithdrawable = toMoney(
            promotion.withdrawable_amount,
        );

        /*
         * Una promoción AVAILABLE todavía no fue
         * activada ni jugada, por lo tanto jamás debe
         * tener ganancias promocionales asociadas.
         *
         * No intentamos "arreglar" esta situación
         * descontando dinero silenciosamente porque
         * ocultaría una inconsistencia contable.
         */
        if (
            promotionSpecificWithdrawable !== 0 ||
            Number(promotion.locked_winnings_amount) !== 0 ||
            Number(promotion.wagered_amount) !== 0
        ) {
            throw new Error("AVAILABLE_PROMOTION_WITHDRAWABLE_INCONSISTENT");
        }
        const expiredWithdrawableAmount = 0;
        const promotionBalance = toMoney(client.promotion_balance);
        const promotionWithdrawableBefore = toMoney(
            client.promotion_withdrawable_balance,
        );
        if (promotionWithdrawableBefore < expiredWithdrawableAmount) {
            throw new Error("PROMOTION_WITHDRAWABLE_BALANCE_MISMATCH");
        }
        const promotionWithdrawableAfter = toMoney(
            promotionWithdrawableBefore - expiredWithdrawableAmount,
        );

        /* =========================================
    WITHDRAWABLE EXPIRATION
    ========================================= */

        if (expiredWithdrawableAmount > 0) {
            const clientUpdate = db
                .prepare(
                    `
        UPDATE clients
        SET
            promotion_withdrawable_balance = @promotion_withdrawable_balance,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
        `,
                )
                .run({
                    client_id: client.id,
                    promotion_withdrawable_balance: promotionWithdrawableAfter,
                    updated_date: date,
                    updated_time: time,
                    updated_at: timestamp,
                });
            if (clientUpdate.changes !== 1) {
                throw new Error("CLIENT_PROMOTION_WITHDRAWABLE_UPDATE_FAILED");
            }
            createPromotionWinningsExpirationTransaction({
                client,
                clientPromotion: promotion,
                amount: expiredWithdrawableAmount,
                promotionBalanceBefore: promotionBalance,
                promotionBalanceAfter: promotionBalance,
                promotionWithdrawableBefore,
                promotionWithdrawableAfter,
            });
        }

        /* =========================================
    CLIENT PROMOTION
    ========================================= */

        recordCampaignExpiration(promotion);
        const updateResult = clientPromotionsRepository.markExpired({
            id: promotion.id,
            forfeit_withdrawable_amount: expiredWithdrawableAmount,
        });
        if (updateResult.changes !== 1) {
            throw new Error("AVAILABLE_PROMOTION_EXPIRE_FAILED");
        }
        return {
            expired: true,
            deferred: false,
            expiredRemainingAmount,
            expiredWithdrawableAmount,
            client: findClientById(promotion.client_id),
            clientPromotion: clientPromotionsRepository.findById(promotion.id),
        };
    };
    const result = runWriteTransaction(transaction);
    if (result.expired !== true) {
        return {
            expired: false,
            deferred: Boolean(result.deferred),
            reason: result.reason,
            clientPromotion: result.clientPromotion,
        };
    }
    return {
        expired: true,
        deferred: false,
        reason: null,
        expiredAmount: 0,
        // AVAILABLE nunca acreditó capital; esto no es una pérdida de cartera.
        expiredRemainingAmount: result.expiredRemainingAmount,
        expiredWithdrawableAmount: result.expiredWithdrawableAmount,
        client: result.client,
        clientPromotion: result.clientPromotion,
    };
};

/* =========================================================
   EXPIRE ACTIVE PROMOTION

   REGLA CRÍTICA:

   Una promoción ACTIVE NO se expira mientras el cliente
   tenga una sesión activa.

   Esto evita quitar promotion_balance o ganancias mientras
   todavía existe dinero físicamente dentro de la máquina.

   La expiración queda diferida hasta que la sesión cierre.
========================================================= */

const expireActivePromotion = (clientPromotionId) => {
    let promotion = clientPromotionsRepository.findById(clientPromotionId);
    if (!promotion) {
        throw new Error("CLIENT_PROMOTION_NOT_FOUND");
    }
    if (
        promotion.status !== "active" &&
        !(
            promotion.status === "completed" &&
            Number(promotion.replay_policy_version) === 1
        )
    ) {
        return {
            expired: false,
            deferred: false,
            reason: "PROMOTION_NOT_ACTIVE",
            clientPromotion: promotion,
        };
    }
    const { date, time, timestamp } = getCurrentDateTime();
    if (
        !isPromotionExpired({
            promotion,
            currentDate: date,
            currentTime: time,
        })
    ) {
        return {
            expired: false,
            deferred: false,
            reason: "PROMOTION_STILL_VALID",
            clientPromotion: promotion,
        };
    }

    /* =====================================================
   ACTIVE MACHINE SESSION
  ===================================================== */

    recordCampaignExpiration(promotion);
    const unsettledLoad = db
        .prepare(
            `
        SELECT
            fund_load_id
        FROM
            promotion_locked_loads
        WHERE
            client_promotion_id = ?
            AND state IN ('reserved', 'loaded')
        LIMIT
            1
        `,
        )
        .get(promotion.id);
    const activeMachineSession = findActiveMachineSession(promotion.client_id);
    if (activeMachineSession || unsettledLoad) {
        return {
            expired: false,
            deferred: true,
            reason: activeMachineSession
                ? "CLIENT_HAS_ACTIVE_MACHINE_SESSION"
                : "PROMOTION_LOCKED_LOAD_PENDING",
            machineSession: activeMachineSession
                ? {
                      id: activeMachineSession.id,
                      machine_id: activeMachineSession.machine_id,
                      client_id: activeMachineSession.client_id,
                      client_promotion_id:
                          activeMachineSession.client_promotion_id,
                  }
                : null,
            clientPromotion: promotion,
        };
    }
    const transaction = () => {
        /* =========================================
    RELOAD PROMOTION
    ========================================= */

        promotion = clientPromotionsRepository.findById(clientPromotionId);
        if (!promotion) {
            throw new Error("CLIENT_PROMOTION_NOT_FOUND");
        }
        if (
            promotion.status !== "active" &&
            !(
                promotion.status === "completed" &&
                Number(promotion.replay_policy_version) === 1
            )
        ) {
            return {
                expired: false,
                deferred: false,
                reason: "PROMOTION_STATUS_CHANGED",
                clientPromotion: promotion,
            };
        }

        /*
         * Revalidar vigencia dentro de la
         * transacción.
         */
        const currentDateTime = getCurrentDateTime();
        if (
            !isPromotionExpired({
                promotion,
                currentDate: currentDateTime.date,
                currentTime: currentDateTime.time,
            })
        ) {
            return {
                expired: false,
                deferred: false,
                reason: "PROMOTION_STILL_VALID",
                clientPromotion: promotion,
            };
        }

        /* =========================================
    SECOND ACTIVE SESSION CHECK
    ========================================= */

        const session = findActiveMachineSession(promotion.client_id);
        const pendingLockedInTx = db
            .prepare(
                `
        SELECT
            fund_load_id
        FROM
            promotion_locked_loads
        WHERE
            client_promotion_id = ?
            AND state IN ('reserved', 'loaded')
        LIMIT
            1
        `,
            )
            .get(promotion.id);
        const pendingRecoveryInTx = db
            .prepare(
                `
        SELECT
            id
        FROM
            financial_recoveries
        WHERE
            client_id = ?
            AND status <> 'completed'
        LIMIT
            1
        `,
            )
            .get(promotion.client_id);
        const pendingResolutionInTx = db
            .prepare(
                `
        SELECT
            id
        FROM
            session_resolutions
        WHERE
            client_id = ?
            AND status <> 'settled'
        LIMIT
            1
        `,
            )
            .get(promotion.client_id);
        if (
            session ||
            pendingLockedInTx ||
            pendingRecoveryInTx ||
            pendingResolutionInTx
        ) {
            return {
                expired: false,
                deferred: true,
                reason: session
                    ? "CLIENT_HAS_ACTIVE_MACHINE_SESSION"
                    : pendingLockedInTx
                      ? "PROMOTION_LOCKED_LOAD_PENDING"
                      : "CLIENT_HAS_PENDING_RECOVERY_OR_RESOLUTION",
                machineSession: session
                    ? {
                          id: session.id,
                          machine_id: session.machine_id,
                          client_id: session.client_id,
                          client_promotion_id: session.client_promotion_id,
                      }
                    : null,
                clientPromotion: promotion,
            };
        }
        const client = findClientById(promotion.client_id);
        if (!client) {
            throw new Error("CLIENT_NOT_FOUND");
        }

        /* =========================================
    VALUES TO EXPIRE
    ========================================= */

        const expiredRemainingAmount = toMoney(promotion.remaining_amount);

        /*
         * Este es dinero promocional físicamente
         * disponible en wallet en este momento.
         * NO usamos remaining_amount como dinero.
         */
        const promotionBalanceBefore = toMoney(client.promotion_balance);
        const promotionWithdrawableBefore = toMoney(
            client.promotion_withdrawable_balance,
        );
        const owner =
            clientPromotionsRepository.findActiveByClientId(
                promotion.client_id,
            ) ||
            clientPromotionsRepository.findPlayableByClientId(
                promotion.client_id,
            );
        const expiredPrincipal =
            owner?.id === promotion.id ? promotionBalanceBefore : 0;

        /*
         * Ganancia perteneciente específicamente
         * a ESTA client_promotion.
         */
        const promotionSpecificWithdrawable = toMoney(
            promotion.withdrawable_amount,
        );

        /* Las ganancias ya liberadas no se confiscan retroactivamente.
    Las bloqueadas se liquidan en markExpired según el indicador de
    campaña, igual para asignaciones manuales y automáticas. */
        const expiredWithdrawableAmount = 0;
        if (promotionWithdrawableBefore < expiredWithdrawableAmount) {
            throw new Error("PROMOTION_WITHDRAWABLE_BALANCE_MISMATCH");
        }
        const promotionBalanceAfter = toMoney(
            promotionBalanceBefore - expiredPrincipal,
        );
        const promotionWithdrawableAfter = toMoney(
            promotionWithdrawableBefore - expiredWithdrawableAmount,
        );

        /* =========================================
    UPDATE CLIENT
    ========================================= */

        const clientUpdate = db
            .prepare(
                `
        UPDATE clients
        SET
            promotion_balance = @promotion_balance,
            promotion_withdrawable_balance = @promotion_withdrawable_balance,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
        `,
            )
            .run({
                client_id: promotion.client_id,
                promotion_balance: promotionBalanceAfter,
                promotion_withdrawable_balance: promotionWithdrawableAfter,
                updated_date: currentDateTime.date,
                updated_time: currentDateTime.time,
                updated_at: currentDateTime.timestamp,
            });
        if (clientUpdate.changes !== 1) {
            throw new Error("CLIENT_PROMOTION_BALANCE_UPDATE_FAILED");
        }

        /* =========================================
    PRINCIPAL EXPIRATION LEDGER
    El withdrawable todavía no ha sido
    eliminado en este snapshot.
    ========================================= */

        createPromotionExpirationTransaction({
            client,
            clientPromotion: promotion,
            amount: expiredPrincipal,
            promotionBalanceBefore,
            promotionBalanceAfter,
            promotionWithdrawableBefore,
            promotionWithdrawableAfter: promotionWithdrawableBefore,
        });

        /* =========================================
    WINNINGS EXPIRATION LEDGER
    ========================================= */

        if (expiredWithdrawableAmount > 0) {
            createPromotionWinningsExpirationTransaction({
                client,
                clientPromotion: promotion,
                amount: expiredWithdrawableAmount,
                promotionBalanceBefore: promotionBalanceAfter,
                promotionBalanceAfter: promotionBalanceAfter,
                promotionWithdrawableBefore,
                promotionWithdrawableAfter,
            });
        }

        /* =========================================
    CLIENT PROMOTION
    ========================================= */

        const promotionUpdate = clientPromotionsRepository.markExpired({
            id: promotion.id,
            forfeit_withdrawable_amount: expiredWithdrawableAmount,
        });
        if (promotionUpdate.changes !== 1) {
            throw new Error("ACTIVE_PROMOTION_EXPIRE_FAILED");
        }
        return {
            expired: true,
            deferred: false,
            expiredRemainingAmount,
            expiredPromotionBalance: expiredPrincipal,
            expiredWithdrawableAmount,
            client: findClientById(promotion.client_id),
            clientPromotion: clientPromotionsRepository.findById(promotion.id),
        };
    };
    const result = runWriteTransaction(transaction);
    if (result.expired !== true) {
        return {
            expired: false,
            deferred: Boolean(result.deferred),
            reason: result.reason,
            machineSession: result.machineSession ?? null,
            clientPromotion: result.clientPromotion,
        };
    }
    return {
        expired: true,
        deferred: false,
        reason: null,
        expiredAmount: result.expiredPromotionBalance,
        expiredRemainingAmount: result.expiredRemainingAmount,
        expiredPromotionBalance: result.expiredPromotionBalance,
        expiredWithdrawableAmount: result.expiredWithdrawableAmount,
        client: result.client,
        clientPromotion: result.clientPromotion,
    };
};

/* =========================================================
   ACTIVATE NEXT AVAILABLE

   Solo promociones con auto_activate = 1.

   No permite autoactivar si:
       - ya existe una ACTIVE
       - cliente sigue en máquina
========================================================= */

const activateNextAvailablePromotion = (clientId) => {
    const numericClientId = normalizeClientId(clientId);

    /* =====================================================
   EXISTING ACTIVE
  ===================================================== */

    const currentActive =
        clientPromotionsRepository.findActiveByClientId(numericClientId);
    if (currentActive) {
        return null;
    }

    /* =====================================================
   ACTIVE MACHINE SESSION
  ===================================================== */

    const activeMachineSession = findActiveMachineSession(numericClientId);
    if (activeMachineSession) {
        return null;
    }
    const { date, time } = getCurrentDateTime();
    const available = clientPromotionsRepository.findAutoActivatableByClientId(
        numericClientId,
        date,
        time,
    );
    if (!Array.isArray(available) || available.length === 0) {
        return null;
    }
    for (const nextPromotion of available) {
        try {
            return activatePromotion({
                clientId: numericClientId,
                clientPromotionId: nextPromotion.id,
                skipExpirationRefresh: true,
            });
        } catch (error) {
            if (
                [
                    "ORPHAN_PROMOTION_BALANCE",
                    "PROMOTION_SETTLEMENT_PENDING",
                    "BUSINESS_DAY_NOT_OPEN",
                    OPERATION_CONFIGURATION_REQUIRED,
                ].includes(error.message)
            ) {
                return null;
            }
            if (
                [
                    "CLIENT_NOT_ELIGIBLE_FOR_PROMOTION",
                    "CLIENT_PROMOTION_NOT_VALID",
                ].includes(error.message)
            ) {
                continue;
            }
            throw error;
        }
    }
    return null;
};

/* =========================================================
   EXPIRE AVAILABLE PROMOTIONS
========================================================= */

const expireAvailablePromotions = (clientId) => {
    const numericClientId = normalizeClientId(clientId);
    const rows = clientPromotionsRepository.findByClientId(numericClientId);
    return rows
        .filter((row) => {
            return row.status === "available" && getCampaignState(row).expired;
        })
        .map((row) => {
            return expireAvailablePromotion(row.id);
        });
};

/* =========================================================
   PROCESS CLIENT PROMOTION EXPIRATIONS

   1. Expira AVAILABLE vencidas.
   2. Busca ACTIVE.
   3. Si ACTIVE venció:
        - con sesión -> DEFERRED
        - sin sesión -> EXPIRED
   4. Solo si ya no existe ACTIVE,
      intenta autoactivar la siguiente.
========================================================= */

const processClientPromotionExpirations = (
    clientId,
    { autoActivate = true } = {},
) => {
    const numericClientId = normalizeClientId(clientId);
    // Sólo actualiza política para sesiones FUTURAS cuando no hay fondos en tránsito.
    upgradeReplayPolicyForClient(numericClientId);
    const expiredAvailable = expireAvailablePromotions(numericClientId);
    let activePromotion =
        clientPromotionsRepository.findActiveByClientId(numericClientId);
    let expiredActive = null;
    let expirationDeferred = false;
    const expiredCompleted = [];
    if (activePromotion && getCampaignState(activePromotion).expired) {
        expiredActive = expireActivePromotion(activePromotion.id);
        expirationDeferred = Boolean(expiredActive.deferred);
        activePromotion =
            clientPromotionsRepository.findActiveByClientId(numericClientId);
    }
    const principal = toMoney(
        findClientById(numericClientId)?.promotion_balance,
    );
    const latest =
        clientPromotionsRepository.findPlayableByClientId(numericClientId);
    for (const row of clientPromotionsRepository.findByClientId(
        numericClientId,
    )) {
        if (
            row.status !== "completed" ||
            Number(row.replay_policy_version) !== 1
        ) {
            continue;
        }
        const ownsPrincipal =
            !activePromotion && row.id === latest?.id && principal > 0;
        if (
            (ownsPrincipal || Number(row.locked_winnings_amount) > 0) &&
            getCampaignState(row).expired
        ) {
            const result = expireActivePromotion(row.id);
            expiredCompleted.push(result);
            expirationDeferred ||= Boolean(result.deferred);
        }
    }
    let activation = null;
    if (autoActivate && !activePromotion && !expirationDeferred) {
        activation = activateNextAvailablePromotion(numericClientId);
        activePromotion =
            clientPromotionsRepository.findActiveByClientId(numericClientId);
    }
    return {
        clientId: numericClientId,
        expiredAvailableCount: expiredAvailable.filter((row) => {
            return row.expired;
        }).length,
        expiredAvailable,
        expiredActive,
        expiredCompleted,
        expirationDeferred,
        activatedNext: Boolean(activation),
        activation,
        activePromotion,
        client: findClientById(numericClientId),
    };
};

/* =========================================================
   BARRIDO DE VENCIMIENTOS SIN NECESITAR UN DÍA ABIERTO

   Usado por cierre operativo y arranque/planificador. El cierre pasa
   closingBusinessDate para sellar su último día aun antes de marcarlo
   cerrado. Nunca activa campañas nuevas durante un cierre.
   Las sesiones/AFT pendientes se devuelven como diferidas y visibles.
========================================================= */
export const sweepPromotionExpirations = ({
    closingBusinessDate = null,
    clientId = null,
} = {}) => {
    const campaigns = db
        .prepare(
            `
        SELECT
            *
        FROM
            promotions
        WHERE
            status IN ('active', 'inactive')
        `,
        )
        .all();
    for (const campaign of campaigns) {
        recordCampaignExpiration(campaign, {
            closingBusinessDate,
        });
    }
    const clients =
        clientId == null
            ? db
                  .prepare(
                      `
        SELECT DISTINCT
            client_id
        FROM
            client_promotions
        WHERE
            status IN ('available', 'active', 'completed')
        ORDER BY
            client_id ASC
        `,
                  )
                  .all()
                  .map((row) => {
                      return row.client_id;
                  })
            : [Number(clientId)];
    const results = clients.map((id) => {
        return processClientPromotionExpirations(id, {
            autoActivate: false,
        });
    });
    return {
        checkedClients: results.length,
        deferredClients: results
            .filter((row) => {
                return row.expirationDeferred;
            })
            .map((row) => {
                return row.clientId;
            }),
        results,
    };
};

/* =========================================================
   REFRESH CLIENT PROMOTIONS
========================================================= */

const refreshClientPromotions = (clientId) => {
    return processClientPromotionExpirations(clientId);
};

/* =========================================================
   EXPORT
========================================================= */

export {
    isPromotionExpired,
    expireAvailablePromotion,
    expireAvailablePromotions,
    expireActivePromotion,
    activateNextAvailablePromotion,
    processClientPromotionExpirations,
    refreshClientPromotions,
};
