import db from "../database/db.js";
import { runWriteTransaction } from "../database/writeTransaction.js";
import { isValidCardUid, normalizeUid, recordCardReplacement } from "../security/cardSecurity.js";
import { getCurrentDateTime } from "../utils/dateTime.js";

export const replacementUid = (value) => {
    const uid = normalizeUid(value);
    if (typeof value !== "string" || !isValidCardUid(uid)) {
        throw new Error("CARD_REPLACEMENT_INVALID_UID");
    }
    return uid;
};

export const cardReplacementErrors = {
    CARD_REPLACEMENT_INVALID_UID: [400, "Formato de UID inválido"],
    CARD_REPLACEMENT_DUPLICATE_UID: [409, "Este RFID ya está asignado a otro cliente"],
    CARD_REPLACEMENT_REQUIRES_DIFFERENT_UID: [409, "La tarjeta nueva debe ser distinta de la anterior"],
    CARD_REPLACEMENT_ACTIVE_SESSION: [409, "Cierra la sesión de máquina del cliente antes de reemplazar su tarjeta"],
    CARD_REPLACEMENT_UNRESOLVED_FUNDS: [409, "El cliente tiene fondos de máquina pendientes de conciliación"],
    CARD_REPLACEMENT_CLIENT_NOT_FOUND: [404, "Cliente no encontrado"],
};

export const replaceClientCard = ({ clientId, newUid, actorId, saleId = null }) => {
    const uid = replacementUid(newUid);
    return runWriteTransaction(() => {
        const previous = db.prepare("SELECT card_uid FROM clients WHERE id = ?").get(clientId);
        if (!previous) {
            throw new Error("CARD_REPLACEMENT_CLIENT_NOT_FOUND");
        }
        if (normalizeUid(previous.card_uid) === uid) {
            throw new Error("CARD_REPLACEMENT_REQUIRES_DIFFERENT_UID");
        }
        const assigned = db.prepare(`
            SELECT 1 FROM clients WHERE UPPER(card_uid) = ? AND id <> ?
        `).get(uid, clientId);
        if (assigned) {
            throw new Error("CARD_REPLACEMENT_DUPLICATE_UID");
        }
        const blockers = db.prepare(`
            SELECT
                EXISTS (SELECT 1 FROM machine_sessions
                    WHERE client_id = @clientId AND status = 'active') AS active_session,
                EXISTS (SELECT 1 FROM financial_recoveries
                    WHERE client_id = @clientId AND status <> 'completed')
                OR EXISTS (SELECT 1 FROM machine_fund_loads
                    WHERE client_id = @clientId AND status IN ('pending', 'processing')) AS unresolved_funds
        `).get({ clientId });
        if (blockers.active_session) {
            throw new Error("CARD_REPLACEMENT_ACTIVE_SESSION");
        }
        if (blockers.unresolved_funds) {
            throw new Error("CARD_REPLACEMENT_UNRESOLVED_FUNDS");
        }
        const { date, time, timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE clients
            SET card_uid = ?, updated_date = ?, updated_time = ?, updated_at = ?
            WHERE id = ?
        `).run(uid, date, time, timestamp, clientId);
        recordCardReplacement(clientId, actorId);
        db.prepare(`
            INSERT INTO security_events (actor_id, event_type, client_id, detail_json, created_at)
            VALUES (?, 'card_replaced', ?, ?, ?)
        `).run(actorId, clientId, JSON.stringify(saleId ? { saleId } : {}), timestamp);
    });
};
