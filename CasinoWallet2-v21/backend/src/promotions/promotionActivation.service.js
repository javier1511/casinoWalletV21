import {
    getCampaignState,
    campaignHasStarted,
} from "./promotionCampaign.service.js";
import { processClientPromotionExpirations } from "./promotionExpiration.service.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import db from "../database/db.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import { getPromotionClock } from "./promotionValidity.service.js";
import { evaluatePromotion } from "./promotionEligibility.service.js";
import promotionsRepository from "./promotions.repository.js";
import machineSessionsRepository from "../gateway/machineSessions.repository.js";
import walletTransactionsRepository from "../gateway/walletTransactions.repository.js";
import { assertOperationReady } from "../services/operationReadiness.service.js";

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
   VALIDAR VIGENCIA
========================================================= */

const isPromotionCurrentlyValid = ({ promotion }) => {
    return Boolean(
        promotion &&
        ["available", "active"].includes(promotion.status) &&
        !getCampaignState(promotion).expired,
    );
};

/* =========================================================
   ACTIVAR PROMOCIÓN

   REGLAS NUEVAS

   1. Debe pertenecer al cliente.

   2. Debe estar AVAILABLE o ya ACTIVE.

   3. Debe estar vigente.

   4. Debe tener granted_amount > 0.

   5. Si ya existe OTRA promoción ACTIVE:
      NO la reemplazamos automáticamente.

      Primero debe cancelarse/completarse/expirar.

   6. No se puede cambiar promoción mientras existe
      una sesión activa en máquina.

   7. Al activar una promoción AVAILABLE:

      clients.promotion_balance += granted_amount

      NO usamos remaining_amount.

   8. Si ya está ACTIVE:
      no volvemos a acreditar granted_amount.

   9. remaining_amount representa requisito pendiente
      de apuesta, no saldo monetario.
========================================================= */

const activatePromotion = ({
    clientId,
    clientPromotionId,
    skipExpirationRefresh = false,
}) => {
    /* =====================================================
   NORMALIZAR IDS
  ===================================================== */

    const numericClientId = Number(clientId);
    const numericClientPromotionId = Number(clientPromotionId);
    if (!Number.isInteger(numericClientId) || numericClientId <= 0) {
        throw new Error("INVALID_CLIENT_ID");
    }
    if (
        !Number.isInteger(numericClientPromotionId) ||
        numericClientPromotionId <= 0
    ) {
        throw new Error("INVALID_CLIENT_PROMOTION_ID");
    }

    /* =====================================================
   TARGET
  ===================================================== */

    if (!skipExpirationRefresh) {
        processClientPromotionExpirations(numericClientId, {
            autoActivate: false,
        });
    }
    const target = clientPromotionsRepository.findById(
        numericClientPromotionId,
    );
    if (!target) {
        throw new Error("CLIENT_PROMOTION_NOT_FOUND");
    }
    if (Number(target.client_id) !== numericClientId) {
        throw new Error("CLIENT_PROMOTION_NOT_OWNED");
    }

    /* =====================================================
   VIGENCIA
  ===================================================== */

    const { date, time, timestamp, businessDate } = getPromotionClock(db);
    if (
        !isPromotionCurrentlyValid({
            promotion: target,
            currentDate: date,
            currentTime: time,
        })
    ) {
        throw new Error("CLIENT_PROMOTION_NOT_VALID");
    }

    /* =====================================================
   YA ESTÁ ACTIVA
    IMPORTANTE:
    Esta comprobación ocurre antes de acreditar saldo.
    Nunca volvemos a cargar granted_amount.
  ===================================================== */

    if (target.status === "active") {
        const client = findClientById(numericClientId);
        if (!client) {
            throw new Error("CLIENT_NOT_FOUND");
        }
        return {
            changed: false,
            alreadyActive: true,
            previousPromotion: null,
            clientPromotion: target,
            client,
        };
    }

    /* =====================================================
   SOLO AVAILABLE PUEDE ACTIVARSE
  ===================================================== */

    if (target.status !== "available") {
        throw new Error("CLIENT_PROMOTION_NOT_AVAILABLE");
    }

    /* =====================================================
   ELEGIBILIDAD DE LA CAMPAÑA (DÍA OPERATIVO)
    La promoción AVAILABLE puede haberse asignado antes,
   pero al activarla no se deben omitir vigencia, horario,
   día de semana, categoría ni restricciones de cliente nuevo.
   La activación no crea otra duración ni extiende la campaña.
  ===================================================== */

    const campaign = promotionsRepository.findById(target.promotion_id);
    const clientForEligibility = db
        .prepare(
            `
        SELECT
            id,
            category,
            registro
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(numericClientId);
    if (!campaign || !clientForEligibility) {
        throw new Error("CLIENT_OR_PROMOTION_NOT_FOUND");
    }
    if (!campaignHasStarted(campaign)) {
        throw new Error("PROMOTION_NOT_STARTED");
    }
    const eligibility = evaluatePromotion({
        promotion: campaign,
        client: clientForEligibility,
        currentDate: businessDate,
        currentTime: time,
    });
    if (!eligibility.eligible) {
        const error = new Error("CLIENT_NOT_ELIGIBLE_FOR_PROMOTION");
        error.reason = eligibility.reason;
        throw error;
    }

    /* =====================================================
   VALIDAR MONTO OTORGADO
  ===================================================== */

    const grantedAmount = Number(target.granted_amount ?? 0);
    if (!Number.isFinite(grantedAmount) || grantedAmount <= 0) {
        throw new Error("CLIENT_PROMOTION_WITHOUT_BALANCE");
    }

    /* =====================================================
   VALIDAR SESIÓN ACTIVA DEL CLIENTE
    No se puede activar/cambiar una promoción mientras
   existe dinero o estado asociado a una sesión SAS.
  ===================================================== */

    const activeMachineSession =
        machineSessionsRepository.findActiveByClientId(numericClientId);
    if (activeMachineSession) {
        throw new Error("CLIENT_HAS_ACTIVE_MACHINE_SESSION");
    }

    /* =====================================================
   TRANSACCIÓN SQLITE
  ===================================================== */

    const transaction = () => {
        /* =========================================
    CLIENTE
    ========================================= */

        const client = findClientById(numericClientId);
        if (!client) {
            throw new Error("CLIENT_NOT_FOUND");
        }

        /* =========================================
    RELEER TARGET DENTRO DE TRANSACCIÓN
    ========================================= */

        const currentTarget = clientPromotionsRepository.findById(
            numericClientPromotionId,
        );
        if (!currentTarget) {
            throw new Error("CLIENT_PROMOTION_NOT_FOUND");
        }
        if (
            !isPromotionCurrentlyValid({
                promotion: currentTarget,
            })
        ) {
            throw new Error("CLIENT_PROMOTION_NOT_VALID");
        }
        if (machineSessionsRepository.findActiveByClientId(numericClientId)) {
            throw new Error("CLIENT_HAS_ACTIVE_MACHINE_SESSION");
        }
        const currentClock = getPromotionClock(db);
        const currentEligibility = evaluatePromotion({
            promotion: promotionsRepository.findById(
                currentTarget.promotion_id,
            ),
            client: db
                .prepare(
                    `
        SELECT
            id,
            category,
            registro
        FROM
            clients
        WHERE
            id = ?
        `,
                )
                .get(numericClientId),
            currentDate: currentClock.businessDate,
            currentTime: currentClock.time,
        });
        if (!currentEligibility.eligible) {
            throw Object.assign(
                new Error("CLIENT_NOT_ELIGIBLE_FOR_PROMOTION"),
                {
                    reason: currentEligibility.reason,
                },
            );
        }
        if (currentTarget.status !== "available") {
            throw new Error("CLIENT_PROMOTION_NOT_AVAILABLE");
        }
        // Sólo una ACTIVACIÓN nueva acredita saldo. Se valida dentro del
        // mismo bloqueo de escritura; una consulta/expiración previa no
        // queda convertida en una obligación fiscal ficticia.
        assertOperationReady(currentClock.businessDate);

        /* =========================================
    BUSCAR OTRA ACTIVE
    Ya NO reemplazamos una promoción activa.
    ========================================= */

        const currentActive =
            clientPromotionsRepository.findActiveByClientId(numericClientId);
        if (currentActive) {
            throw new Error("CLIENT_ALREADY_HAS_ACTIVE_PROMOTION");
        }

        /* =========================================
    CARTERAS ANTES
    ========================================= */

        const balanceBefore = Number(client.balance ?? 0);
        const promotionBefore = Number(client.promotion_balance ?? 0);
        const promotionWithdrawableBefore = Number(
            client.promotion_withdrawable_balance ?? 0,
        );
        const courtesyBefore = Number(client.courtesy_balance ?? 0);

        /*
         * Bajo este modelo solamente existe una
         * promoción activa.
         *
         * Si no existe ACTIVE pero todavía hay
         * promotion_balance, tenemos una
         * inconsistencia que debemos investigar,
         * no ocultar cargando más dinero encima.
         */
        const pendingSettlement = db
            .prepare(
                `
        SELECT
            id
        FROM
            client_promotions
        WHERE
            client_id = ?
            AND status = 'completed'
            AND locked_winnings_amount > 0
        LIMIT
            1
        `,
            )
            .get(numericClientId);
        if (pendingSettlement) {
            throw new Error("PROMOTION_SETTLEMENT_PENDING");
        }
        if (Math.abs(promotionBefore) > 0.01) {
            throw new Error("ORPHAN_PROMOTION_BALANCE");
        }

        /* =========================================
    ACTIVAR CLIENT PROMOTION
    ========================================= */

        const activateResult = clientPromotionsRepository.activate(
            numericClientPromotionId,
        );
        if (activateResult.changes !== 1) {
            throw new Error("PROMOTION_ACTIVATE_FAILED");
        }

        // No reiniciar ni extender vigencia: todas las asignaciones terminan
        // con la campaña. Las fechas históricas individuales no gobiernan fondos.

        /* =========================================
    NUEVO SALDO PROMOCIONAL
    AQUÍ ESTÁ EL CAMBIO CLAVE:
    usamos granted_amount.
    NO:
       remaining_amount
    ========================================= */

        const promotionAfter = (Math.round(promotionBefore * 100) + Math.round(grantedAmount * 100)) / 100;

        /* =========================================
    ACTUALIZAR CLIENTE
    ========================================= */

        const walletUpdate = db
            .prepare(
                `
        UPDATE clients
        SET
            promotion_balance = @promotion_balance,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
        `,
            )
            .run({
                client_id: numericClientId,
                promotion_balance: promotionAfter,
                updated_date: date,
                updated_time: time,
                updated_at: timestamp,
            });
        if (walletUpdate.changes !== 1) {
            throw new Error("CLIENT_PROMOTION_BALANCE_UPDATE_FAILED");
        }

        /* =========================================
    LEDGER
    La activación materializa el grant
    promocional en la cartera del cliente.
    ========================================= */

        const ledgerResult = walletTransactionsRepository.create({
            client_id: numericClientId,
            machine_id: null,
            machine_session_id: null,
            client_promotion_id: numericClientPromotionId,
            transaction_type: "promotion_grant",
            wallet_type: "promotion",
            amount: grantedAmount,
            balance_before: balanceBefore,
            promotion_balance_before: promotionBefore,
            promotion_withdrawable_balance_before: promotionWithdrawableBefore,
            courtesy_balance_before: courtesyBefore,
            balance_after: balanceBefore,
            promotion_balance_after: promotionAfter,
            promotion_withdrawable_balance_after: promotionWithdrawableBefore,
            courtesy_balance_after: courtesyBefore,
            status: "completed",
            reference: `PROMOTION-GRANT:${numericClientPromotionId}`,
            description: `Activación de promoción: ${currentTarget.promotion_name ?? numericClientPromotionId}`,
        });
        if (ledgerResult.changes !== 1) {
            throw new Error("PROMOTION_GRANT_TRANSACTION_FAILED");
        }

        /* =========================================
    RESULTADO
    ========================================= */

        return {
            changed: true,
            alreadyActive: false,
            previousPromotion: null,
            grantedAmount,
            clientPromotion: clientPromotionsRepository.findById(
                numericClientPromotionId,
            ),
            client: findClientById(numericClientId),
        };
    };
    return runWriteTransaction(transaction);
};

/* =========================================================
   EXPORT
========================================================= */

export { activatePromotion, isPromotionCurrentlyValid };
