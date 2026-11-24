import {
    findPromotionActivity,
    findPromotionBalances,
} from "./promotionReport.repository.js";
import { reportDates } from "../utils/reportQuery.js";
export const getPromotionActivityReport = (query) => {
    const period = reportDates(query);
    const rows = findPromotionActivity(period);
    const totals = {
        cancelled_cents: 0,
        reserved_cents: 0,
        assigned_cents: 0,
        activated_cents: 0,
        wagered_cents: 0,
        replayed_cents: 0,
        won_cents: 0,
        released_cents: 0,
        capital_expired_cents: 0,
        winnings_expired_cents: 0,
    };
    for (const row of rows) {
        for (const field of Object.keys(totals)) {
            totals[field] += row[field];
        }
    }
    return {
        ...period,
        rows,
        totals,
        currentBalances: findPromotionBalances(period),
        generatedAt: new Date().toISOString(),
        note: "Movimientos reconocidos en el día operativo. Reserva, asignación y activación son etapas del mismo beneficio; no deben sumarse. Los saldos del popup son actuales.",
    };
};
