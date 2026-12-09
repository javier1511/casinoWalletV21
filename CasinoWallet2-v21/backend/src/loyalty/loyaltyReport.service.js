import db from "../audit/auditReportContext.js";
import { POINT_SCALE } from "./loyalty.service.js";
export function loyaltyReport(startDate, endDate) {
    if (![startDate, endDate].every(value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) || startDate > endDate) throw Object.assign(new Error("Selecciona un rango de fechas válido."), {
        status: 400
    });
    const movements = db.prepare(`SELECT m.business_date,m.source,c.name AS campaign,c.id AS campaign_id,
        COUNT(DISTINCT m.client_id) AS clients,SUM(CASE WHEN m.points_units>0 THEN m.points_units ELSE 0 END)/${POINT_SCALE}.0 AS awarded,
        SUM(CASE WHEN m.points_units<0 THEN -m.points_units ELSE 0 END)/${POINT_SCALE}.0 AS deducted
        FROM loyalty_movements m LEFT JOIN marketing_campaigns c ON c.id=m.campaign_id WHERE m.business_date BETWEEN ? AND ? GROUP BY m.business_date,m.source,c.id ORDER BY m.business_date,m.source`).all(startDate, endDate);
    const redemptions = db.prepare(`SELECT business_date,kind,status,COUNT(*) AS count,SUM(points_units)/${POINT_SCALE}.0 AS points,SUM(courtesy_cents)/100.0 AS courtesy
        FROM loyalty_redemptions WHERE business_date BETWEEN ? AND ? GROUP BY business_date,kind,status ORDER BY business_date,kind,status`).all(startDate, endDate);
    return {
        movements,
        redemptions
    };
}
