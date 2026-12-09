import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import {
    calculateCampaignDeadline,
    calculateCampaignStart,
} from "./promotionValidity.service.js";

/* =========================================================
   RELOJ ÚNICO DE LA CAMPAÑA

   Las fechas son días operativos, NO fechas civiles del cliente.
   La hora es local del casino. No existen duraciones individuales.
   Inicio y final se aplican a los extremos de la campaña.
   Los horarios recurrentes de entrega se configuran en reglas.
   El capital ya acreditado y sus ganancias
   siguen jugables durante la vigencia general de la campaña.

   En el último día, la hora final se ancla a la fecha REAL en que
   se abrió esa jornada. 22:00–03:00 termina al día civil siguiente
   (o esa madrugada si la jornada se abrió antes de las 03:00).
   Esto evita que una jornada abierta dos días reviva la campaña.
   Sin hora final, la campaña termina al cerrar su último día.
========================================================= */

/* Acepta una campaña o una asignación; nunca usa su antigua duración. */
export const findAssignmentCampaign = (promotion, database = db) => {
    if (!promotion) {
        return null;
    }
    if (promotion.promotion_id == null) {
        return promotion;
    }
    return (
        database
            .prepare(
                `
        SELECT
            *
        FROM
            promotions
        WHERE
            id = ?
        `,
            )
            .get(promotion.promotion_id) || null
    );
};

/* Devuelve sólo evidencia de vigencia. No debita, libera ni escribe. */
export const getCampaignState = (
    promotion,
    { clock = getCurrentDateTime(), closingBusinessDate = null } = {},
    database = db,
) => {
    const campaign = findAssignmentCampaign(promotion, database);
    if (!campaign) {
        return {
            expired: true,
            reason: "PROMOTION_NOT_FOUND",
            campaign: null,
        };
    }
    const recorded = campaign.id
        ? database
              .prepare(
                  `
        SELECT
            *
        FROM
            promotion_campaign_expirations
        WHERE
            promotion_id = ?
        `,
              )
              .get(campaign.id)
        : null;
    if (recorded) {
        return {
            expired: true,
            reason: recorded.reason,
            campaign,
            recorded,
        };
    }
    const lastDate = String(campaign.valid_until_date || "");
    if (!lastDate) {
        return {
            expired: true,
            reason: "CAMPAIGN_END_REQUIRED",
            campaign,
        };
    }
    const latest = database
        .prepare(
            `
        SELECT
            *
        FROM
            business_days
        ORDER BY
            business_date DESC,
            id DESC
        LIMIT
            1
        `,
        )
        .get();
    const finalDay = database
        .prepare(
            `
        SELECT
            *
        FROM
            business_days
        WHERE
            business_date = ?
        `,
        )
        .get(lastDate);
    if (
        (closingBusinessDate && closingBusinessDate >= lastDate) ||
        (latest && latest.business_date > lastDate) ||
        finalDay?.status === "closed"
    ) {
        return {
            expired: true,
            reason: "CAMPAIGN_BUSINESS_DAY_ENDED",
            campaign,
            businessDate: lastDate,
        };
    }
    // Todavía no se abrió la última jornada: no inferir vencimiento civil.
    if (!finalDay || !campaign.valid_until_time) {
        return {
            expired: false,
            campaign,
            businessDate: latest?.business_date || null,
        };
    }
    const deadline = calculateCampaignDeadline({
        campaign,
        businessDay: finalDay,
    });
    const deadlineDate = deadline.date;
    const endTime = deadline.time;
    const expired =
        `${clock.date} ${clock.time}` > `${deadlineDate} ${endTime}`;
    return {
        expired,
        reason: expired ? "CAMPAIGN_TIME_ENDED" : null,
        campaign,
        businessDate: lastDate,
        deadlineDate,
        deadlineTime: endTime,
    };
};

/* Latch irreversible y auditable: reabrir el día NO revive un beneficio. */
export const recordCampaignExpiration = (promotion, options = {}) => {
    const state = getCampaignState(promotion, options);
    if (state.expired && state.campaign?.id && !state.recorded) {
        db.prepare(
            `
        INSERT INTO
            promotion_campaign_expirations (
                promotion_id,
                business_date,
                reason,
                deadline_date,
                deadline_time,
                detected_at
            )
        VALUES
            (
                @promotion_id,
                @business_date,
                @reason,
                @deadline_date,
                @deadline_time,
                @detected_at
            )
        ON CONFLICT (promotion_id) DO NOTHING
        `,
        ).run({
            promotion_id: state.campaign.id,
            business_date: state.campaign.valid_until_date,
            reason: state.reason,
            deadline_date: state.deadlineDate || null,
            deadline_time: state.deadlineTime || null,
            detected_at: (options.clock || getCurrentDateTime()).timestamp,
        });
    }
    return state;
};

/* Ventana de fondos nuevos: no usar para recargar capital o premios ya existentes. */
export const campaignAllowsNewFunds = (promotion) => {
    const clock = getCurrentDateTime();
    const state = getCampaignState(promotion, {
        clock,
    });
    const day = db
        .prepare(
            `
        SELECT
            business_date,
            created_date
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
    const hasTimeWindow = Boolean(
        state.campaign?.valid_from_time || state.campaign?.valid_until_time,
    );
    return (
        !state.expired &&
        state.campaign?.status === "active" &&
        Boolean(day) &&
        day.business_date >= state.campaign.valid_from_date &&
        day.business_date <= state.campaign.valid_until_date &&
        (!hasTimeWindow || clock.date >= day.created_date) &&
        campaignHasStarted(state.campaign, clock)
    );
};

/*
 * Disponibilidad de fondos de una asignación ya activada.
 *
 * Recibe una asignación ACTIVE o COMPLETED; devuelve un booleano
 * sin modificar capital, premios ni avance de apuestas. COMPLETED
 * significa requisito cumplido y puede conservar capital jugable.
 *
 * Volver a cargar capital restante o premios existentes no concede
 * otra promoción: no reaplica el horario diario ni los días semanales
 * de entrega. Mantiene la jornada abierta, las fechas operativas,
 * el estado de campaña y su vencimiento final (incluido el latch).
 * Cada carga valida además el cliente propietario y sus reservas.
 */
export const campaignAllowsExistingFunds = (promotion) => {
    if (
        !promotion?.promotion_id ||
        !["active", "completed"].includes(promotion.status)
    ) {
        return false;
    }
    const state = getCampaignState(promotion);
    if (state.expired || state.campaign?.status !== "active") {
        return false;
    }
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
    return (
        Boolean(day) &&
        day.business_date >= state.campaign.valid_from_date &&
        day.business_date <= state.campaign.valid_until_date
    );
};

/* Conserva la API del parche anterior. Capital y premios comparten vigencia;
   replayIsEligible añade el indicador de reutilización de ganancias bloqueadas. */
export const campaignAllowsLockedReplay = (promotion) => {
    return campaignAllowsExistingFunds(promotion);
};

/* La auditoría de una expiración no exige abrir una jornada ficticia. */
export const getExpirationStamp = (promotion) => {
    const clock = getCurrentDateTime();
    const campaign = findAssignmentCampaign(promotion);
    return {
        ...clock,
        businessDate: campaign?.valid_until_date || clock.date,
    };
};

/* La hora inicial sólo se aplica al primer día de campaña usando la misma
   política centralizada de calculateCampaignStart que campaignEventClock. */
export const campaignHasStarted = (campaign, clock = getCurrentDateTime()) => {
    if (!campaign.valid_from_time) {
        return true;
    }
    const day = db
        .prepare(
            `
        SELECT
            business_date,
            created_date,
            created_time,
            opening_time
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
        return false;
    }
    if (day.business_date > campaign.valid_from_date) {
        return true;
    }
    if (day.business_date < campaign.valid_from_date) {
        return false;
    }
    const start = calculateCampaignStart({ campaign, businessDay: day });
    if (!start) {
        return true;
    }
    return `${clock.date} ${clock.time}` >= `${start.date} ${start.time}`;
};
