import { AsyncLocalStorage } from "node:async_hooks";
import { getCurrentDateTime } from "../utils/dateTime.js";

/* =========================================================
   HORARIO LOCAL DE CAMPAÑA

   Normaliza campañas históricas HH:MM a HH:MM:SS. Un límite como
   19:43 incluye 19:43:00; no incluye los otros 59 segundos del minuto.
   No existe reloj de duración por asignación ni por activación.
========================================================= */
export const normalizePromotionTime = (value) => {
    if (value == null || value === "") {
        return null;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(value))) {
        throw new Error("INVALID_CAMPAIGN_TIME");
    }
    if (String(value).length === 5) {
        return `${value}:00`;
    } else {
        return String(value);
    }
};

/* Comprobación diaria, inclusiva. Fuera de horario no equivale a
   expirar toda una campaña que todavía tiene días operativos futuros. */
export const isWithinPromotionTime = (time, from, until) => {
    try {
        time = normalizePromotionTime(time);
        from = normalizePromotionTime(from);
        until = normalizePromotionTime(until);
    } catch {
        return false;
    }
    if (!time) {
        return false;
    }
    if (!from && !until) {
        return true;
    }
    if (from && until && from > until) {
        return time >= from || time <= until;
    }
    if (from && time < from) {
        return false;
    }
    if (until && time > until) {
        return false;
    }
    return true;
};

/* =========================================================
   EXTREMOS DE VIGENCIA ANCLADOS A LA JORNADA REAL

   Política única compartida entre campañas (campaignEventClock) y
   promociones (campaignHasStarted / getCampaignState / campaignAllowsNewFunds):
   - Las fechas son días operativos (starts_on/ends_on, valid_from_date/valid_until_date).
   - La hora inicial aplica únicamente al primer día operativo; la hora final
     aplica únicamente al último día operativo (extremos continuos en campañas multidía).
   - Ventana diurna (from <= until, o sin until): anclada a created_date de la jornada;
     no se extiende +24 h si la jornada abre tarde, y si la jornada se abre civilmente
     pasada la medianoche (p. ej. 01/12 01:00 para día operativo 30/11), la ventana
     17:00–18:00 corresponde a 01/12 17:00–18:00 (a la 01:30 aún no inicia).
   - Ventana nocturna (from > until, p. ej. 22:00–03:00):
     · Abierta en la tarde o antes de la hora final en el mismo business_date
       (created_date === business_date): inicia en created_date + from y termina
       en (created_date + 1) + until.
     · Abierta ya en la madrugada civil siguiente (created_date > business_date y
       openedTime <= until): el inicio real corresponde al día civil anterior
       (created_date - 1) + from y termina esa misma madrugada (created_date + until).
   Funciones puras para probar meses, años, bisiestos y cruces de medianoche.
========================================================= */
export const calculateCampaignStart = ({ campaign, businessDay }) => {
    if (!businessDay || !campaign.valid_from_time) {
        return null;
    }
    const from = normalizePromotionTime(campaign.valid_from_time);
    const until = normalizePromotionTime(campaign.valid_until_time);
    const openedTime = normalizePromotionTime(
        businessDay.created_time || businessDay.opening_time,
    );
    const originalDate = businessDay.created_date;
    const date = new Date(`${originalDate}T12:00:00Z`);
    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== originalDate ||
        !openedTime
    ) {
        throw new Error("INVALID_CAMPAIGN_BUSINESS_DATE");
    }
    const crossesMidnight = Boolean(from && until && from > until);
    if (
        crossesMidnight &&
        Boolean(businessDay.business_date) &&
        originalDate > businessDay.business_date &&
        openedTime <= until
    ) {
        date.setUTCDate(date.getUTCDate() - 1);
    }
    return {
        date: date.toISOString().slice(0, 10),
        time: from,
    };
};

export const calculateCampaignDeadline = ({ campaign, businessDay }) => {
    if (!businessDay || !campaign.valid_until_time) {
        return null;
    }
    const time = normalizePromotionTime(campaign.valid_until_time);
    const from = normalizePromotionTime(campaign.valid_from_time);
    const openedTime = normalizePromotionTime(
        businessDay.created_time || businessDay.opening_time,
    );
    const originalDate = businessDay.created_date;
    const date = new Date(`${originalDate}T12:00:00Z`);
    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== originalDate ||
        !openedTime
    ) {
        throw new Error("INVALID_CAMPAIGN_BUSINESS_DATE");
    }
    const crossesMidnight = Boolean(from && from > time);
    if (crossesMidnight) {
        const openedBeforeStartOnSameBusinessDate =
            Boolean(businessDay.business_date) &&
            originalDate === businessDay.business_date &&
            openedTime <= time;
        if (openedTime > time || openedBeforeStartOnSameBusinessDate) {
            date.setUTCDate(date.getUTCDate() + 1);
        }
    } else if (!from && openedTime > time) {
        date.setUTCDate(date.getUTCDate() + 1);
    }
    return {
        date: date.toISOString().slice(0, 10),
        time,
    };
};
export const getOpenBusinessDate = (db) => {
    const open = db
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
    if (!open) {
        throw new Error("BUSINESS_DAY_NOT_OPEN");
    }
    return open.business_date;
};

/* =========================================================
   CONTEXTO EXCLUSIVO DE CONCILIACIÓN

   Una sesión ya financiada puede terminar después de cerrar la jornada.
   Este contexto SINCRÓNICO permite contabilizarla con su día de origen,
   sin abrir un día ficticio ni permitir nuevas asignaciones/cargas.
   Sólo lo usa el COMMIT de liquidación, después de confirmar el retiro.
   Las comprobaciones de vigencia siguen leyendo la campaña y los días
   reales; este contexto no puede revivir una campaña vencida.
========================================================= */
const settlementClock = new AsyncLocalStorage();
export const withPromotionSettlementClock = (businessDate, operation) => {
    const date = new Date(`${businessDate}T12:00:00Z`);
    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== businessDate ||
        typeof operation !== "function"
    ) {
        throw new Error("INVALID_PROMOTION_SETTLEMENT_CONTEXT");
    }
    return settlementClock.run(
        {
            businessDate,
        },
        operation,
    );
};

/**
 * Asignación y activación exigen día abierto. Sólo una conciliación
 * confirmada puede usar el contexto histórico limitado de la sesión.
 */
export const getPromotionClock = (database) => {
    const clock = getCurrentDateTime();
    return {
        ...clock,
        businessDate:
            settlementClock.getStore()?.businessDate ||
            getOpenBusinessDate(database),
    };
};
