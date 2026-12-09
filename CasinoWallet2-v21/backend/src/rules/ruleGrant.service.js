import { campaignEventClock } from "../loyalty/campaignPolicy.service.js";
import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import { assignPromotion } from "../promotions/promotionAssignment.service.js";
import {
    getCampaignState,
    campaignAllowsNewFunds,
} from "../promotions/promotionCampaign.service.js";

// Una campaña de marketing puede tener una ventana más corta que la promoción.
// También se verifica la configuración actual antes de confirmar una reserva.
const marketingCampaignAllowsGrant = (marketingCampaignId, promotionId, ruleId, eventDate, clientId, occurredAt = null) => {
    if (marketingCampaignId == null) return true;
    const day = db.prepare("SELECT business_date FROM business_days WHERE status='open' ORDER BY id DESC LIMIT 1").pluck().get();
    const campaign = day && db.prepare(`SELECT c.* FROM marketing_campaigns c
        JOIN marketing_campaign_promotions p ON p.campaign_id=c.id
        JOIN marketing_campaign_rules r ON r.campaign_id=c.id
        WHERE c.id=? AND p.promotion_id=? AND r.rule_id=? AND c.status='active'
          AND ? BETWEEN c.starts_on AND c.ends_on AND ? BETWEEN c.starts_on AND c.ends_on
          AND (NOT EXISTS(SELECT 1 FROM marketing_campaign_segments s WHERE s.campaign_id=c.id)
            OR EXISTS(SELECT 1 FROM marketing_campaign_segments s JOIN crm_segment_members m ON m.segment_id=s.segment_id WHERE s.campaign_id=c.id AND m.client_id=?))`)
        .get(marketingCampaignId, promotionId, ruleId, eventDate, day, clientId);
    if (!campaign) return false;
    return occurredAt ? campaignEventClock(campaign, eventDate, occurredAt) : campaignEventClock(campaign, day);
};

/* Cuenta beneficios ya concedidos y solicitudes reservadas.
   El alcance siempre es cliente/campaña, nunca todas las promociones del cliente.
   Cancelar o vencer no borra un otorgamiento: evita reciclar el mismo umbral. */
/* =========================================================
   CONTAR BENEFICIOS DEL CLIENTE EN LA CAMPAÑA
   Recibe clientId, campaignId y window (fechas inclusivas y corte de creación).
   Consulta asignaciones registradas y reservas que todavía no tienen asignación.
   Devuelve el total que consume el límite. Una cancelación o vencimiento no borra
   ese consumo; así no se vuelve a premiar el mismo tramo del acumulado.
========================================================= */
export const countCampaignGrants = ({ clientId, campaignId, window }) => {
    const assignments = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            client_promotions
        WHERE
            client_id = @client_id
            AND promotion_id = @promotion_id
            AND created_date <= @end_date
            AND (
                @start_date IS NULL
                OR created_date >= @start_date
            )
            AND (
                @creation_cutoff IS NULL
                OR julianday(created_at) >= julianday(@creation_cutoff)
            )
        `,
        )
        .get({
            client_id: clientId,
            promotion_id: campaignId,
            start_date: window.startDate,
            end_date: window.endDate,
            creation_cutoff: window.creationCutoff,
        }).total;
    const reservations = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            rule_grant_claims
        WHERE
            client_id = @client_id
            AND promotion_id = @promotion_id
            AND client_promotion_id IS NULL
            AND business_date <= @end_date
            AND (
                @start_date IS NULL
                OR business_date >= @start_date
            )
            AND (
                @creation_cutoff IS NULL
                OR julianday(created_at) >= julianday(@creation_cutoff)
            )
        `,
        )
        .get({
            client_id: clientId,
            promotion_id: campaignId,
            start_date: window.startDate,
            end_date: window.endDate,
            creation_cutoff: window.creationCutoff,
        }).total;
    return assignments + reservations;
};

/* Calcula nuevas entregas. El comparador de una condición no cambia su sentido:
   >= sólo decide elegibilidad; recurrence define cómo se repite el beneficio. */
/* =========================================================
   CALCULAR CUÁNTAS ENTREGAS NUEVAS CORRESPONDEN
   Recibe rule, el perfil de métricas profile y previous (entregas más reservas).
   Por evento propone una entrega; por periodo sólo la primera; por umbral calcula
   tramos completos menos beneficios consumidos. Convierte los importes a centavos
   para dividir unidades enteras. max_grants limita el resultado y nunca se devuelve
   un número negativo. No consulta la base ni acredita fondos.
========================================================= */
export const calculateGrantQuantity = ({ rule, profile, previous }) => {
    let quantity = 1;
    if (rule.recurrence === "once_per_period") {
        if (previous === 0) {
            quantity = 1;
        } else {
            quantity = 0;
        }
    }
    if (rule.recurrence === "per_threshold") {
        const accumulatedCents = Math.round(
            Number(profile[rule.threshold_parameter]) * 100,
        );
        const thresholdCents = Math.round(Number(rule.threshold_amount) * 100);
        if (
            !Number.isSafeInteger(accumulatedCents) ||
            !Number.isSafeInteger(thresholdCents) ||
            thresholdCents <= 0
        ) {
            throw new Error("RULE_THRESHOLD_AMOUNT_INVALID");
        }
        /* Sólo cuentan tramos completos. Los beneficios ya reservados también
    se descuentan para impedir que un reintento vuelva a entregarlos. */
        const completedThresholds = Math.floor(
            accumulatedCents / thresholdCents,
        );
        const newGrants = completedThresholds - previous;
        quantity = Math.max(0, newGrants);
    }
    if (rule.max_grants != null) {
        quantity = Math.min(quantity, Math.max(0, rule.max_grants - previous));
    }
    return quantity;
};

/* Una decisión pendiente reserva el límite, pero no acredita dinero.
   Una decisión automática usa el mismo servicio transaccional de asignación. */
/* =========================================================
   RESERVAR U OTORGAR LA PROMOCIÓN DE UNA REGLA
   Recibe la regla, acción, perfil evaluado, cliente, contexto, evento y periodo.
   La simulación devuelve una propuesta sin escribir. La ejecución exige un evento
   persistido, verifica vigencia y modalidad, y evita repeticiones y ciclos.
   Debe ejecutarse dentro de la transacción del motor: allí se vuelven a consultar
   los límites. Cada reserva conserva la evidencia; la modalidad automática llama
   al servicio de asignación, que mantiene los bloqueos de sesión y activación.
   Devuelve executed/simulated, motivo, cantidad e identificadores de las reservas.
========================================================= */
export const grantPromotionFromRule = ({
    rule,
    action,
    profile,
    clientId,
    context,
    sourceEvent,
    window,
    simulation = false,
    marketingCampaignId = null,
}) => {
    const campaignId = Number(action.action_value);
    const campaign = db
        .prepare(
            `
        SELECT
            id,
            name,
            description,
            amount,
            status,
            valid_from_date,
            valid_until_date,
            valid_from_time,
            valid_until_time,
            auto_activate,
            forfeit_winnings_on_expiration,
            reuse_locked_winnings,
            delivery_mode
        FROM
            promotions
        WHERE
            id = ?
        `,
        )
        .get(campaignId);
    if (!campaign || !campaignAllowsNewFunds(campaign) || window.endDate < campaign.valid_from_date || window.endDate > campaign.valid_until_date ||
        !marketingCampaignAllowsGrant(marketingCampaignId, campaignId, rule.id, window.endDate, clientId, sourceEvent?.occurred_at || null)) {
        return {
            executed: false,
            reason: "CAMPAIGN_NOT_AVAILABLE",
            action_type: "assign_promotion",
        };
    }
    if (campaign.delivery_mode === "operator") {
        return {
            executed: false,
            reason: "CAMPAIGN_OPERATOR_ONLY",
            action_type: "assign_promotion",
        };
    }
    const previous = countCampaignGrants({
        clientId,
        campaignId,
        window,
    });
    const quantity = calculateGrantQuantity({
        rule,
        profile,
        previous,
    });
    if (!quantity) {
        return {
            executed: false,
            reason: "RULE_GRANT_LIMIT_REACHED",
            action_type: "assign_promotion",
            previous,
            quantity: 0,
        };
    }
    if (simulation) {
        return {
            simulated: true,
            action_type: "assign_promotion",
            promotion_id: campaignId,
            quantity,
            previous,
            delivery_mode: campaign.delivery_mode,
            amount: campaign.amount,
        };
    }
    if (!sourceEvent?.event_key) {
        return {
            executed: false,
            reason: "VERIFIED_PROMOTION_EVENT_REQUIRED",
            action_type: "assign_promotion",
        };
    }
    const rootEventKey = context.root_event_key || sourceEvent.event_key;
    const prior = db
        .prepare(
            `
        SELECT
            id
        FROM
            rule_grant_claims
        WHERE
            client_id = ?
            AND promotion_id = ?
            AND event_key = ?
        LIMIT
            1
        `,
        )
        .get(clientId, campaignId, rootEventKey);
    const alreadyAssigned = db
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
        LIMIT
            1
        `,
        )
        .get(clientId, campaignId, rootEventKey);
    if (prior || alreadyAssigned) {
        return {
            executed: false,
            action_type: "assign_promotion",
            reason: "PROMOTION_EVENT_ALREADY_GRANTED",
        };
    }
    const chain = Array.isArray(context.promotion_chain)
        ? context.promotion_chain.map(Number)
        : [];
    if (chain.includes(campaignId)) {
        return {
            executed: false,
            action_type: "assign_promotion",
            reason: "PROMOTION_RULE_CYCLE_PREVENTED",
        };
    }
    const claims = [];
    db.prepare(
        `
        UPDATE rule_event_execution_context
        SET
            promotion_chain = ?
        WHERE
            id = 1
        `,
    ).run(JSON.stringify([...chain, campaignId]));
    try {
        for (let ordinal = 0; ordinal < quantity; ordinal++) {
            const grantKey = `rule:${rootEventKey}:campaign:${campaignId}:grant:${ordinal + 1}`;
            const result = db
                .prepare(
                    `
        INSERT INTO
            rule_grant_claims (
                client_id,
                promotion_id,
                rule_id,
                event_key,
                grant_key,
                business_date,
                amount,
                status,
                evidence_json,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `,
                )
                .run(
                    clientId,
                    campaignId,
                    rule.id,
                    rootEventKey,
                    grantKey,
                    sourceEvent.business_date,
                    campaign.amount,
                    JSON.stringify({
                        rule,
                        profile,
                        window,
                        marketingCampaignId,
                        sourceEventKey: sourceEvent.event_key,
                        promotionChain: [...chain, campaignId],
                    }),
                    new Date().toISOString(),
                );
            const claimId = Number(result.lastInsertRowid);
            if (campaign.delivery_mode === "rule_automatic") {
                const assigned = assignPromotion({
                    clientId,
                    promotionId: campaignId,
                    assignmentType: "automatic",
                    origin: {
                        eventKey: sourceEvent.event_key,
                        rootEventKey,
                        grantKey,
                        ruleId: rule.id,
                    },
                });
                db.prepare(
                    `
        UPDATE rule_grant_claims
        SET
            status = 'assigned',
            client_promotion_id = ?,
            approved_at = ?
        WHERE
            id = ?
        `,
                ).run(
                    assigned.clientPromotion.id,
                    new Date().toISOString(),
                    claimId,
                );
                claims.push({
                    id: claimId,
                    status: "assigned",
                    client_promotion_id: assigned.clientPromotion.id,
                    activated: assigned.activated,
                });
            } else {
                claims.push({
                    id: claimId,
                    status: "pending",
                });
            }
        }
    } finally {
        db.prepare(
            `
        UPDATE rule_event_execution_context
        SET
            promotion_chain = ?
        WHERE
            id = 1
        `,
        ).run(JSON.stringify(chain));
    }
    return {
        executed: true,
        action_type: "assign_promotion",
        promotion_id: campaignId,
        quantity,
        claims,
    };
};

/* Confirmación única de un beneficio obtenido por regla. Revalidar límites
   de elegibilidad aquí perdería el derecho que ya reservó la evaluación.
   Asignación y activación conservan vigencia y bloqueos financieros. */
/* =========================================================
   CONFIRMAR UNA RESERVA CON TRAZABILIDAD
   Recibe claimId y actorId. Dentro de una transacción vuelve a leer la reserva,
   la campaña y el movimiento de origen. Una reserva ya asignada devuelve
   changed=false; no acredita nuevamente. Si es válida, asigna el beneficio y
   registra quién confirmó. Devuelve reserva y asignación. Los errores revierten
   la transacción. No recalcula condiciones históricas que ya concedieron el derecho.
========================================================= */
export const approveRuleGrant = ({ claimId, actorId }) => {
    return runWriteTransaction(() => {
        const claim = db
            .prepare(
                `
        SELECT
            *
        FROM
            rule_grant_claims
        WHERE
            id = ?
        `,
            )
            .get(claimId);
        if (!claim) {
            throw Object.assign(
                new Error("Solicitud de promoción no encontrada"),
                {
                    status: 404,
                },
            );
        }
        if (claim.status === "assigned") {
            return {
                changed: false,
                claim,
            };
        }
        if (claim.status !== "pending") {
            throw Object.assign(
                new Error("La solicitud ya no está pendiente"),
                {
                    status: 409,
                },
            );
        }
        const blocked = pendingGrantReason(claim);
        if (blocked) {
            throw Object.assign(new Error(blocked), {
                status: 409,
            });
        }
        const evidence = JSON.parse(claim.evidence_json);
        const campaign = db
            .prepare(
                `
        SELECT
            id,
            name,
            description,
            amount,
            status,
            valid_from_date,
            valid_until_date,
            valid_from_time,
            valid_until_time,
            auto_activate,
            forfeit_winnings_on_expiration,
            reuse_locked_winnings,
            delivery_mode
        FROM
            promotions
        WHERE
            id = ?
        `,
            )
            .get(claim.promotion_id);
        if (
            campaign?.delivery_mode !== "rule_manual" ||
            campaign.amount !== claim.amount
        ) {
            throw Object.assign(
                new Error(
                    "La configuración de la campaña cambió; revisa la solicitud",
                ),
                {
                    status: 409,
                },
            );
        }
        db.prepare(
            `
        INSERT INTO
            rule_event_execution_context (id, event_key, promotion_chain)
        VALUES
            (1, ?, ?)
        ON CONFLICT (id) DO UPDATE
        SET
            event_key = excluded.event_key,
            promotion_chain = excluded.promotion_chain
        `,
        ).run(claim.event_key, JSON.stringify(evidence.promotionChain));
        try {
            const assigned = assignPromotion({
                clientId: claim.client_id,
                promotionId: claim.promotion_id,
                assignmentType: "automatic",
                origin: {
                    eventKey: evidence.sourceEventKey,
                    rootEventKey: claim.event_key,
                    grantKey: claim.grant_key,
                    ruleId: claim.rule_id,
                },
            });
            db.prepare(
                `
        UPDATE rule_grant_claims
        SET
            status = 'assigned',
            client_promotion_id = ?,
            approved_by = ?,
            approved_at = ?
        WHERE
            id = ?
            AND status = 'pending'
        `,
            ).run(
                assigned.clientPromotion.id,
                actorId,
                new Date().toISOString(),
                claimId,
            );
            return {
                changed: true,
                claim: db
                    .prepare(
                        `
        SELECT
            *
        FROM
            rule_grant_claims
        WHERE
            id = ?
        `,
                    )
                    .get(claimId),
                assignment: assigned,
            };
        } finally {
            db.prepare(
                `
        DELETE FROM rule_event_execution_context
        WHERE
            id = 1
        `,
            ).run();
        }
    });
};

/* Motivo visible para una reserva que ya no puede confirmarse. Sólo consulta:
   no cancela el derecho ni libera límites al abrir la pantalla. */
/* =========================================================
   EXPLICAR POR QUÉ NO SE PUEDE CONFIRMAR UNA RESERVA
   Recibe la fila claim con su evidencia original. Consulta vigencia, modalidad,
   importe y estado del movimiento que generó el beneficio. Devuelve un mensaje
   para el operador o null cuando puede continuar. Esta consulta no cancela
   reservas, no modifica saldos y no libera límites de entrega.
========================================================= */
export const pendingGrantReason = (claim) => {
    const campaign = db
        .prepare(
            `
        SELECT
            id,
            name,
            description,
            amount,
            status,
            valid_from_date,
            valid_until_date,
            valid_from_time,
            valid_until_time,
            auto_activate,
            forfeit_winnings_on_expiration,
            reuse_locked_winnings,
            delivery_mode
        FROM
            promotions
        WHERE
            id = ?
        `,
        )
        .get(claim.promotion_id);
    if (!campaign || getCampaignState(campaign).expired) {
        return "La campaña terminó. Esta reserva se conserva para auditoría.";
    }
    if (
        campaign.delivery_mode !== "rule_manual" ||
        campaign.amount !== claim.amount
    ) {
        return "La configuración de la campaña cambió. Revisa su importe y modalidad.";
    }
    if (!campaignAllowsNewFunds(campaign)) {
        return "La campaña no está disponible para nuevas entregas en esta jornada.";
    }
    const evidence = JSON.parse(claim.evidence_json);
    if (!marketingCampaignAllowsGrant(evidence.marketingCampaignId, claim.promotion_id, claim.rule_id, claim.business_date, claim.client_id) ||
        claim.business_date < campaign.valid_from_date || claim.business_date > campaign.valid_until_date) {
        return "La campaña vinculada ya no está vigente o cambió su configuración. La reserva se conserva para auditoría.";
    }
    const source = db
        .prepare(
            `
        SELECT
            e.subject_type,
            s.status AS sale_status
        FROM
            rule_event_outbox AS e
            LEFT JOIN sales AS s ON s.id = e.subject_id
            AND s.client_id = e.client_id
        WHERE
            e.event_key = ?
        `,
        )
        .get(evidence.sourceEventKey);
    if (
        !source ||
        (source.subject_type === "sale" && source.sale_status !== "active")
    ) {
        return "El movimiento que originó el beneficio fue cancelado o ya no está disponible.";
    }
    return null;
};
