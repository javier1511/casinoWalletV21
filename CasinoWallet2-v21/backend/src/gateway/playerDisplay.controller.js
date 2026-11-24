import db from "../database/db.js";

/* Pantalla del jugador: consulta de sólo lectura, firmada por el gateway.
   El gateway sólo puede consultar una sesión de SU máquina. No se devuelven
   UID, apellidos, credenciales, datos personales ni comandos de transferencia.
   Los importes viajan en centavos; son registros confirmados, no crédito SAS vivo. */
const readPlayerDisplaySnapshot = (gatewayId, sessionId = null) => {
    const machine = db
        .prepare(
            `
        SELECT
            id,
            name,
            status
        FROM machines
        WHERE gateway_id = ?
    `,
        )
        .get(gatewayId);
    const result = {
        machine: machine?.name ?? "Diamante",
        state: "idle",
        sampledAt: new Date().toISOString(),
    };
    if (!machine || machine.status !== "connected")
        return { ...result, state: "offline" };
    if (sessionId == null) {
        const active = db.prepare(`
            SELECT cashout_transaction_id, reconciliation_status
            FROM machine_sessions
            WHERE machine_id = ? AND status = 'active'
            ORDER BY id DESC LIMIT 1
        `).get(machine.id);
        if (!active) return result;
        const needsReview = active.cashout_transaction_id ||
            ["pending","needs_review","incident","resolving"].includes(active.reconciliation_status);
        return { ...result, state: needsReview ? "review" : "occupied" };
    }
    if (!Number.isSafeInteger(Number(sessionId)) || Number(sessionId) < 1) {
        throw new Error("INVALID_SESSION");
    }
    const session = db
        .prepare(
            `
        SELECT
            id,
            client_id,
            client_promotion_id,
            status,
            reconciliation_status,
            cashout_amount,
            cashout_transaction_id,
            administrative_return_amount
        FROM machine_sessions
        WHERE id = ? AND machine_id = ?
    `,
        )
        .get(Number(sessionId), machine.id);
    if (!session) throw new Error("SESSION_NOT_OWNED");
    const loads = db
        .prepare(
            `
        SELECT
            COALESCE(SUM(CASE WHEN status = 'completed' THEN ROUND(requested_amount * 100) ELSE 0 END), 0) AS confirmed,
            COALESCE(SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END), 0) AS pending
        FROM machine_fund_loads
        WHERE machine_session_id = ?
    `,
        )
        .get(session.id);
    let state = "active";
    if (session.status === "cancelled") state = "cancelled";
    else if (session.status === "completed")
        state =
            session.cashout_amount != null &&
            !session.administrative_return_amount &&
            session.reconciliation_status !== "resolved_retained"
                ? "returned"
                : "settled";
    else if (
        ["pending", "needs_review", "incident", "resolving"].includes(
            session.reconciliation_status,
        )
    )
        state = "review";
    else if (session.cashout_transaction_id) state = "closing";
    else if (loads.pending > 0 || loads.confirmed === 0) state = "loading";
    if (["review", "closing", "loading", "cancelled", "settled"].includes(state))
        return { ...result, state, sessionId: session.id, returnedCents: null };
    const cents = (value) =>
        value == null ? null : Math.round(Number(value) * 100);
    const client = db
        .prepare(
            `
        SELECT
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM clients
        WHERE id = ?
    `,
        )
        .get(session.client_id);
    const promotion = session.client_promotion_id
        ? db
              .prepare(
                  `
        SELECT
            promotions.name,
            client_promotions.granted_amount,
            client_promotions.wagered_amount,
            client_promotions.locked_winnings_amount,
            client_promotions.valid_until_date
        FROM client_promotions
        INNER JOIN promotions ON promotions.id = client_promotions.promotion_id
        WHERE client_promotions.id = ? AND client_promotions.client_id = ?
    `,
              )
              .get(session.client_promotion_id, session.client_id)
        : null;
    return {
        ...result,
        state,
        sessionId: session.id,
        loadedCents: loads.confirmed,
        returnedCents:
            state === "returned" ? cents(session.cashout_amount) : null,
        wallets: {
            balance: cents(client?.balance),
            promotion: cents(client?.promotion_balance),
            withdrawable: cents(client?.promotion_withdrawable_balance),
            courtesy: cents(client?.courtesy_balance),
        },
        promotion: promotion
            ? {
                  name: promotion.name,
                  targetCents: cents(promotion.granted_amount),
                  progressCents: cents(promotion.wagered_amount),
                  lockedCents: cents(promotion.locked_winnings_amount),
                  until: promotion.valid_until_date,
              }
            : null,
    };
};

/* Todas las lecturas pertenecen a la misma instantánea SQLite. */
export const readPlayerDisplay = (gatewayId, sessionId = null) => {
    return db.transaction(() =>
        readPlayerDisplaySnapshot(gatewayId, sessionId),
    )();
};

/* HTTP no almacena la respuesta en caché. Fallar no confirma ni mueve dinero. */
export const getPlayerDisplay = (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        return res.json({
            ok: true,
            data: readPlayerDisplay(req.gateway.id, req.query.sessionId),
        });
    } catch (error) {
        return res
            .status(error.message === "SESSION_NOT_OWNED" ? 403 : 400)
            .json({ ok: false, message: "No se puede consultar esa sesión." });
    }
};
