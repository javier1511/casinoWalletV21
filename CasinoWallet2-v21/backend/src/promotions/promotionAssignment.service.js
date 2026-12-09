import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import {
    getCampaignState,
    campaignHasStarted,
} from "./promotionCampaign.service.js";
import promotionsRepository from "./promotions.repository.js";
import clientPromotionsRepository from "./clientPromotions.repository.js";
import { evaluatePromotion } from "./promotionEligibility.service.js";
import { activatePromotion } from "./promotionActivation.service.js";
import { getPromotionClock } from "./promotionValidity.service.js";
import { assertOperationReady, OPERATION_CONFIGURATION_REQUIRED } from "../services/operationReadiness.service.js";

/* =========================================================
   HELPERS
========================================================= */

/* =========================================================
   FIND CLIENT
========================================================= */

const findClientById = (clientId) => {
    return db
        .prepare(
            `
        SELECT
            id,
            nombre,
            primer_apellido,
            segundo_apellido,
            category,
            registro,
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
   VALIDATE PROMOTION ASSIGNMENT
========================================================= */

const validateAssignment = ({ client, promotion }) => {
    if (!client) {
        throw new Error("CLIENT_NOT_FOUND");
    }
    if (!promotion) {
        throw new Error("PROMOTION_NOT_FOUND");
    }
    if (getCampaignState(promotion).expired) {
        throw new Error("CAMPAIGN_EXPIRED");
    }
    if (!campaignHasStarted(promotion)) {
        throw new Error("PROMOTION_NOT_STARTED");
    }
    const amount = Number(promotion.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("INVALID_PROMOTION_AMOUNT");
    }
    const { date, time, businessDate } = getPromotionClock(db);
    const eligibility = evaluatePromotion({
        promotion,
        client,
        currentDate: businessDate,
        currentTime: time,
    });
    if (!eligibility.eligible) {
        const error = new Error("CLIENT_NOT_ELIGIBLE_FOR_PROMOTION");
        error.reason = eligibility.reason;
        throw error;
    }
    return {
        amount,
        date,
        time,
    };
};

/* =========================================================
   FIND EXISTING PROMOTION (NO DUPLICATES, EVEN EXPIRED OR COMPLETED)
========================================================= */

const findExistingOpenPromotion = ({ clientId, promotionId }) => {
    return db
        .prepare(
            `
        SELECT
            id,
            client_id,
            promotion_id,
            granted_amount,
            remaining_amount,
            wagered_amount,
            withdrawable_amount,
            status,
            valid_from_date,
            valid_from_time,
            valid_until_date,
            valid_until_time
        FROM
            client_promotions
        WHERE
            client_id = @client_id
            AND promotion_id = @promotion_id
        ORDER BY
            id DESC
        LIMIT
            1
        `,
        )
        .get({
            client_id: clientId,
            promotion_id: promotionId,
        });
};

/* =========================================================
   ASSIGN PROMOTION

   ASIGNAR:
   - crea client_promotions
   - NO acredita promotion_balance
   - NO crea wallet transaction

   ACTIVAR:
   - cambia a active
   - acredita promotion_balance
   - crea promotion_grant
========================================================= */

/*
 * Otorga una asignación independiente sin mezclar sus fondos ni wagering.
 * origin sólo proviene del despachador persistente, nunca del cuerpo HTTP.
 * Sin origin se conserva la protección histórica de la asignación manual
 * y por elegibilidad. Con evento real se permite recurrencia, una entrega
 * por campaña/evento/cliente. La categoría no es una clave de reintento.
 */
const assignPromotion = ({
    clientId,
    promotionId,
    assignmentType = "manual",
    assignedByUserId = null,
    activateIfNone = true,
    origin = null,
    manualRequestKey = null,
}) => {
    const numericClientId = Number(clientId);
    const numericPromotionId = Number(promotionId);
    if (!Number.isSafeInteger(numericClientId) || numericClientId <= 0) {
        throw new Error("INVALID_CLIENT_ID");
    }
    if (!Number.isSafeInteger(numericPromotionId) || numericPromotionId <= 0) {
        throw new Error("INVALID_PROMOTION_ID");
    }
    if (!["automatic", "manual"].includes(assignmentType)) {
        throw new Error("INVALID_ASSIGNMENT_TYPE");
    }
    if (
        assignedByUserId != null &&
        (!Number.isSafeInteger(Number(assignedByUserId)) ||
            Number(assignedByUserId) <= 0)
    ) {
        throw new Error("INVALID_ASSIGNED_BY_USER_ID");
    }
    if (assignmentType === "automatic" && assignedByUserId != null) {
        throw new Error("AUTOMATIC_ASSIGNMENT_CANNOT_HAVE_USER");
    }
    const created = runWriteTransaction(() => {
        let existing;
        let eventBusinessDate = null;
        if (origin) {
            const source = db
                .prepare(
                    `
        SELECT
            id,
            business_date,
            subject_type,
            subject_id
        FROM
            rule_event_outbox
        WHERE
            event_key = ?
            AND client_id = ?
        `,
                )
                .get(origin.eventKey, numericClientId);
            if (
                !source ||
                !Number.isSafeInteger(origin.ruleId) ||
                origin.ruleId <= 0
            ) {
                throw new Error("VERIFIED_PROMOTION_EVENT_REQUIRED");
            }
            eventBusinessDate = source.business_date;
            // Un depósito cancelado mientras esperaba no respalda un bono nuevo.
            if (source.subject_type === "sale") {
                const sale = db
                    .prepare(
                        `
        SELECT
            status
        FROM
            sales
        WHERE
            id = ?
            AND client_id = ?
        `,
                    )
                    .get(source.subject_id, numericClientId);
                if (!sale || sale.status !== "active") {
                    throw new Error("PROMOTION_SOURCE_NOT_ACTIVE");
                }
            }
            existing = db
                .prepare(
                    `
        SELECT
            id
        FROM
            client_promotions
        WHERE
            client_id = ?
            AND promotion_id = ?
            AND grant_event_key = ?
        `,
                )
                .get(
                    numericClientId,
                    numericPromotionId,
                    origin.grantKey || origin.eventKey,
                );
            if (existing) {
                return {
                    assigned: false,
                    id: existing.id,
                };
            }
        } else {
            if (!manualRequestKey) {
                existing = findExistingOpenPromotion({
                    clientId: numericClientId,
                    promotionId: numericPromotionId,
                });
                if (existing) {
                    throw new Error("CLIENT_ALREADY_HAS_THIS_PROMOTION");
                }
            } else {
                existing = db
                    .prepare(
                        `
        SELECT
            id
        FROM
            client_promotions
        WHERE
            client_id = ?
            AND promotion_id = ?
            AND grant_event_key = ?
        `,
                    )
                    .get(numericClientId, numericPromotionId, manualRequestKey);
                if (existing) {
                    return {
                        assigned: false,
                        id: existing.id,
                    };
                }
            }
        }
        const client = findClientById(numericClientId);
        const campaign = promotionsRepository.findById(numericPromotionId);
        if (!origin && campaign?.delivery_mode !== "operator") {
            throw new Error("PROMOTION_REQUIRES_RULE");
        }
        // No adquirir nuevos compromisos promocionales sin configuración.
        // Las repeticiones de una asignación existente retornan antes aquí.
        assertOperationReady();
        const { amount, date, time } = validateAssignment({
            client,
            promotion: campaign,
        });
        const assigned = clientPromotionsRepository.create({
            client_id: numericClientId,
            promotion_id: numericPromotionId,
            granted_amount: amount,
            assignment_type: assignmentType,
            assigned_by_user_id: assignedByUserId,
            valid_from_date: campaign.valid_from_date,
            valid_from_time: campaign.valid_from_time || "00:00:00",
            // Fotografía informativa de la campaña, no un vencimiento individual.
            valid_until_date: campaign.valid_until_date,
            valid_until_time: campaign.valid_until_time,
            grant_event_key:
                origin?.grantKey || origin?.eventKey || manualRequestKey,
            grant_origin_event_key:
                origin?.rootEventKey || origin?.eventKey || null,
            grant_rule_id: origin?.ruleId || null,
            grant_source: origin ? "rule" : assignmentType,
            assigned_business_date: eventBusinessDate,
        });
        if (!assigned) {
            throw new Error("CLIENT_PROMOTION_CREATE_FAILED");
        }
        return {
            assigned: true,
            id: assigned.id,
        };
    });
    const promotion = promotionsRepository.findById(numericPromotionId);
    let activation = null;
    let activationError = null;
    if (
        created.assigned &&
        activateIfNone &&
        Number(promotion.auto_activate) === 1 &&
        !clientPromotionsRepository.findActiveByClientId(numericClientId)
    ) {
        try {
            activation = activatePromotion({
                clientId: numericClientId,
                clientPromotionId: created.id,
            });
        } catch (error) {
            // Una asignación legítima queda disponible si el cliente está ocupado.
            // Un fallo SQLite se propaga: el diario puede reintentar todo el evento.
            if (String(error.code || "").startsWith("SQLITE_")) {
                throw error;
            }
            activationError = {
                code: error.message,
                reason: error.reason || null,
            };
        }
    }
    const clientPromotion = clientPromotionsRepository.findById(created.id);
    return {
        assigned: created.assigned,
        idempotentReplay: !created.assigned,
        promotion,
        clientPromotion,
        activated: clientPromotion?.status === "active",
        activation,
        activationError,
        client: findClientById(numericClientId),
    };
};

/* Activación de beneficios ya asignados. Se conserva el nombre exportado
   por compatibilidad con los controladores; esta función nunca otorga
   nuevas campañas. Sólo activa la primera AVAILABLE si el cliente puede. */
// strict permite al diario de reglas revertir y reintentar errores de
// escritura. Los aplazamientos de negocio (cliente en máquina u otra
// promoción activa) siguen siendo resultados normales, no errores SQL.
const autoAssignPromotions = (clientId, { strict = false } = {}) => {
    const numericClientId = Number(clientId);
    if (!Number.isInteger(numericClientId) || numericClientId <= 0) {
        throw new Error("INVALID_CLIENT_ID");
    }
    const client = findClientById(numericClientId);
    if (!client) {
        throw new Error("CLIENT_NOT_FOUND");
    }
    const { date, time, businessDate } = getPromotionClock(db);
    const assignedPromotions = [];
    const skippedPromotions = [];

    /* El orden del repositorio prioriza vencimiento e ID. Una sola promoción
  puede acreditar capital; las demás conservan estado AVAILABLE. */

    let automaticActivation = null;
    let automaticActivationError = null;
    let activePromotion =
        clientPromotionsRepository.findActiveByClientId(numericClientId);
    if (!activePromotion) {
        const autoActivatable =
            clientPromotionsRepository.findAutoActivatableByClientId(
                numericClientId,
                date,
                time,
            );
        const nextPromotion = autoActivatable?.[0] ?? null;
        if (nextPromotion) {
            try {
                automaticActivation = activatePromotion({
                    clientId: numericClientId,
                    clientPromotionId: nextPromotion.id,
                });
                activePromotion =
                    clientPromotionsRepository.findActiveByClientId(
                        numericClientId,
                    );
            } catch (error) {
                const deferred = [
                    "CLIENT_HAS_ACTIVE_MACHINE_SESSION",
                    "CLIENT_ALREADY_HAS_ACTIVE_PROMOTION",
                    "CLIENT_NOT_ELIGIBLE_FOR_PROMOTION",
                    "CLIENT_PROMOTION_NOT_VALID",
                    "CLIENT_PROMOTION_NOT_AVAILABLE",
                    "CLIENT_PROMOTION_WITHOUT_BALANCE",
                    "ORPHAN_PROMOTION_BALANCE",
                    OPERATION_CONFIGURATION_REQUIRED,
                ].includes(error.message);
                if (strict && !deferred) {
                    throw error;
                }
                automaticActivationError = {
                    code: error.message,
                    reason: error.reason ?? null,
                };
            }
        }
    }

    /*
     * Reflejamos el estado FINAL de cada promoción asignada,
     * después de la posible autoactivación.
     */
    const finalAssignedPromotions = assignedPromotions.map((item) => {
        const current = clientPromotionsRepository.findById(
            item.clientPromotionId,
        );
        return {
            ...item,
            status: current?.status ?? item.status,
            activated: current?.status === "active",
        };
    });

    /* =====================================================
  RESULTADO
  ===================================================== */

    return {
        clientId: numericClientId,
        assignedCount: finalAssignedPromotions.length,
        assignedPromotions: finalAssignedPromotions,
        skippedPromotions,
        automaticActivation,
        automaticActivationError,
        activePromotion,
        client: findClientById(numericClientId),
    };
};

/* =========================================================
   EXPORT
========================================================= */

export { assignPromotion, autoAssignPromotions };
