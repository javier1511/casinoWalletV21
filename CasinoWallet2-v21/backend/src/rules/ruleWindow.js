import { subtractBusinessDays } from "../utils/businessDate.js";

/* Devuelve las fechas INCLUSIVAS del análisis.
   N días incluye el día operativo del evento: 1 = ese día; 30 = ese día y 29 anteriores.
   creationCutoff distingue una regla activada durante la jornada de toda la jornada. */
/* =========================================================
   DEFINIR EL PERIODO DE ANÁLISIS DE UNA REGLA
   Recibe rule, businessDate del evento y campaign cuando el alcance es campaña.
   Devuelve scope, startDate, endDate y los cortes de creación/identificadores.
   Las fechas son inclusivas: N=1 consulta esa jornada; N=30 incluye la jornada
   y las 29 anteriores. El día operativo no cambia por cruzar medianoche.
   El alcance desde creación usa created_at y los identificadores iniciales;
   no equivale a consultar todo el día en que se creó la regla. No ejecuta eventos.
========================================================= */
export const getRuleWindow = ({ rule, businessDate, campaign = null }) => {
    const scope = rule.analysis_scope || "history";
    let startDate = null;
    let creationCutoff = null;
    if (scope === "business_day") {
        startDate = businessDate;
    }
    if (scope === "last_days") {
        const days = rule.analysis_days;
        startDate = subtractBusinessDays(businessDate, days - 1);
    }
    if (scope === "campaign") {
        if (!campaign) {
            throw new Error("RULE_CAMPAIGN_REQUIRED");
        }
        startDate = campaign.starts_on || campaign.valid_from_date;
    }
    if (scope === "since_activation") {
        creationCutoff = rule.created_at;
        if (!creationCutoff) {
            throw new Error("RULE_CREATION_DATE_REQUIRED");
        }
    }
    return {
        scope,
        startDate,
        endDate: businessDate,
        creationCutoff,
        startSalesId: rule.start_sales_id || 0,
        startAssignmentId: rule.start_assignment_id || 0,
        startEventId: rule.start_event_id || 0,
    };
};
