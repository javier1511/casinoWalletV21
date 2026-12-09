import db from "../database/db.js";
import { assertOperationReady } from "./operationReadiness.service.js";

const fail = (status, message) => {
    throw Object.assign(new Error(message), { status });
};

export function registerCashierFund(userId, { cashierSessionId, amountCents, requestKey } = {}) {
    if (!Number.isSafeInteger(cashierSessionId) || cashierSessionId <= 0 ||
        !Number.isSafeInteger(amountCents) || amountCents <= 0 ||
        typeof requestKey !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(requestKey)) {
        fail(400, "Indica un fondo de caja válido y una sesión de caja.");
    }
    return db.transaction(() => {
        const previous = db.prepare(`SELECT id, business_day_id, cashier_session_id, user_id, business_date, amount_cents, created_at
            FROM cashier_fund_movements WHERE user_id = ? AND request_key = ?`).get(userId, requestKey);
        if (previous) {
            if (previous.cashier_session_id !== cashierSessionId || previous.amount_cents !== amountCents) {
                fail(409, "La solicitud de fondo ya fue utilizada con otros datos.");
            }
            return previous;
        }
        const session = db.prepare(`SELECT c.id, c.business_day_id, b.business_date
            FROM cashier_sessions c JOIN business_days b ON b.id = c.business_day_id
            WHERE c.id = ? AND c.user_id = ? AND c.status = 'open' AND b.status = 'open'`).get(cashierSessionId, userId);
        if (!session) fail(409, "Necesitas una sesión propia de caja y un día operativo abierto.");
        assertOperationReady(session.business_date);
        const createdAt = new Date().toISOString();
        const id = Number(db.prepare(`INSERT INTO cashier_fund_movements
            (business_day_id, cashier_session_id, user_id, business_date, amount_cents, request_key, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`).run(session.business_day_id, session.id, userId, session.business_date, amountCents, requestKey, createdAt).lastInsertRowid);
        return { id, business_day_id: session.business_day_id, cashier_session_id: session.id, user_id: userId, business_date: session.business_date, amount_cents: amountCents, created_at: createdAt };
    }).immediate();
}

export function listCashierFunds(userId, cashierSessionId) {
    if (!Number.isSafeInteger(cashierSessionId) || cashierSessionId <= 0) fail(400, "Indica la sesión de caja.");
    if (!db.prepare("SELECT id FROM cashier_sessions WHERE id=? AND user_id=?").get(cashierSessionId, userId)) {
        fail(404, "Sesión de caja no encontrada.");
    }
    return db.prepare(`SELECT id, business_date, amount_cents, created_at FROM cashier_fund_movements
        WHERE user_id=? AND cashier_session_id=? ORDER BY id DESC`).all(userId, cashierSessionId);
}
