import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { getStoredBalanceWageringDeposit } from "../repositories/balanceWagering.repository.js";
export const getBalanceWageringRule = () => db.prepare(`
    SELECT id, enabled, multiplier_tenths, user_id, created_at
    FROM balance_wagering_rules ORDER BY id DESC LIMIT 1
`).get() ?? {
    id: null,
    enabled: 0,
    multiplier_tenths: 10
};
export function setBalanceWageringRule({
    enabled,
    multiplier,
    userId
}) {
    const tenths = Math.round(Number(multiplier) * 10);
    if (typeof enabled !== "boolean" || !Number.isFinite(multiplier) || tenths < 5 || tenths > 30 || tenths / 10 !== multiplier) {
        throw new Error("INVALID_BALANCE_WAGERING_RULE");
    }
    db.prepare(`INSERT INTO balance_wagering_rules (enabled, multiplier_tenths, user_id, sales_cutoff_id, session_event_cutoff_id, created_at)
        VALUES (?, ?, ?, (SELECT COALESCE(MAX(id),0) FROM sales),
            (SELECT COALESCE(MAX(id),0) FROM rule_event_outbox), ?)`).run(Number(enabled), tenths, userId, getCurrentDateTime().timestamp);
    return getBalanceWageringRule();
}
export const requiredBalanceWagerCents = (depositCents, multiplierTenths) => Number((BigInt(depositCents) * BigInt(multiplierTenths) + 9n) / 10n);

// Solo el Coin In conciliado de Balance reduce la condición de juego.
export function remainingBalanceWagerCents(deposits, sessions) {
    let pending = 0;
    let depositIndex = 0;
    for (const session of sessions) {
        while (depositIndex < deposits.length && deposits[depositIndex].createdAt < session.startedAt) {
            pending += deposits[depositIndex++].requiredCents;
        }
        pending = Math.max(0, pending - session.wageredCents);
    }
    while (depositIndex < deposits.length) {
        pending += deposits[depositIndex++].requiredCents;
    }
    return pending;
}
function loadDepositRequirements(clientId) {
    return db.prepare(`
        SELECT s.id AS saleId, s.business_date AS businessDate, s.status AS saleStatus,
            w.rule_id AS ruleId, w.reset_cycle AS resetCycle, julianday(s.created_at) AS createdAt,
            CASE WHEN s.status='cancelled' AND s.cancelled_by_user_id IS NOT NULL THEN COALESCE(
                (SELECT MIN(julianday(t.created_at)) FROM wallet_transactions t
                 WHERE t.client_id=s.client_id AND t.reference='SALE_CANCEL:'||s.id AND t.status='completed'),
                julianday(s.updated_at)) END AS cancelledAt,
            COALESCE(w.basis_cents,d.gross_cents,CASE WHEN s.efectivo+s.tarjeta+s.dolares>0
                THEN CAST(ROUND((s.efectivo+s.tarjeta+s.dolares)*100) AS INTEGER) END) AS originalCents,
            COALESCE(d.credited_cents,d.custody_cents) AS creditedCents,
            COALESCE(d.credited_cents,d.custody_cents)-COALESCE(d.play_only_cents,0) AS redeemableCents,
            w.basis_cents AS basisCents, r.multiplier_tenths/10.0 AS multiplier, w.required_cents AS requiredCents
        FROM sale_balance_wagering w JOIN sales s ON s.id=w.sale_id
        JOIN balance_wagering_rules r ON r.id=w.rule_id
        LEFT JOIN sale_deposit_breakdown d ON d.sale_id=s.id
        WHERE s.client_id=? ORDER BY s.id
    `).all(clientId).map(row => {
        const datedCancellation = row.saleStatus === "cancelled" && row.createdAt != null && row.cancelledAt > row.createdAt;
        const issued = row.saleStatus === "active" || datedCancellation;
        return { ...row, cancelledAt: datedCancellation ? row.cancelledAt : null, wageredCents: 0,
            pendingCents: issued ? row.requiredCents : 0,
            status: !issued ? "expired" : row.requiredCents > 0 ? "pending" : "completed",
            reason: !issued ? "deposit_cancelled" : row.requiredCents > 0 ? null : "wager_met" };
    });
}

function loadSettledSessions(clientId) {
    // El outbox guarda el último folio existente en el COMMIT del cierre. Así
    // un depósito posterior al cierre jamás se considera perdido en esa sesión.
    return db.prepare(`
        SELECT m.id, julianday(m.created_at) AS startedAt,
            COALESCE(julianday(e.occurred_at),julianday(m.created_at)) AS at,
            e.id AS eventId, json_extract(e.context_json,'$.sales_cutoff_id') AS provenCutoff,
            COALESCE(json_extract(e.context_json,'$.sales_cutoff_id'),(SELECT MAX(v.id) FROM sales v
                WHERE v.client_id=m.client_id AND julianday(v.created_at)<julianday(m.created_at)),0) AS cutoff,
            CAST(ROUND(m.balance_coin_in_amount*100) AS INTEGER) AS wageredCents,
            CASE WHEN m.final_balance=0 AND m.cashout_amount IS NOT NULL AND m.balance_used>0
                AND m.balance_coin_in_amount>0 AND m.administrative_return_amount=0 THEN 1 ELSE 0 END AS lostBalance
        FROM machine_sessions m LEFT JOIN rule_event_outbox e
            ON e.event_key='machine_session_completed:'||m.id||':'||m.created_at
        WHERE m.client_id=? AND m.status='completed' AND LENGTH(TRIM(COALESCE(m.cashout_transaction_id,'')))>0
            AND m.reconciliation_status IN ('none','resolved')
            AND m.resolution_kind IN ('normal','evidence_recovery','sas_recovery')
            AND m.administrative_return_amount=0
    `).all(clientId);
}

function loadRuleDisables(clientId) {
    return db.prepare(`
        SELECT r.id, julianday(r.created_at) AS at, r.session_event_cutoff_id AS eventCutoff,
            COALESCE(r.sales_cutoff_id,(SELECT MAX(s.id) FROM sales s
                WHERE s.client_id=? AND julianday(s.created_at)<=julianday(r.created_at)),0) AS cutoff
        FROM balance_wagering_rules r WHERE r.enabled=0 ORDER BY r.id
    `).all(clientId);
}

function expire(deposit, reason, reference = {}) {
    if (deposit.status === "expired") return;
    deposit.pendingCents = 0;
    deposit.status = "expired";
    deposit.reason = reason;
    Object.assign(deposit, reference);
}

function compareTimeline(first, second) {
    const order = first.cutoff - second.cutoff || first.phase - second.phase;
    if (order) return order;
    if (first.sessionOrder != null && second.sessionOrder != null) {
        const byEvent = first.sessionOrder - second.sessionOrder;
        if (byEvent) return byEvent;
    }
    return (first.at ?? 0) - (second.at ?? 0) || first.id - second.id;
}

function allocateSessionCoinIn(active, session) {
    let available = session.wageredCents;
    // Sólo los depósitos existentes antes de empezar la sesión participan en
    // el Coin In total conciliado; el exceso se aplica al siguiente depósito
    // elegible, nunca a depósitos posteriores a dicho juego.
    const eligible = active.filter(row => row.status === "pending" && row.createdAt != null && row.createdAt < session.startedAt)
        .sort((first, second) => first.createdAt - second.createdAt || first.saleId - second.saleId);
    for (const deposit of eligible) {
        if (available <= 0) break;
        const credited = Math.min(available, deposit.pendingCents);
        deposit.wageredCents += credited;
        deposit.pendingCents -= credited;
        available -= credited;
        if (deposit.pendingCents === 0) {
            deposit.status = "completed";
            deposit.reason = "wager_met";
        }
    }
}

export function getBalanceWageringProgress(clientId) {
    const rule = getBalanceWageringRule();
    const deposits = loadDepositRequirements(clientId);
    const result = { enabled: Boolean(rule.enabled), multiplier: rule.multiplier_tenths/10, pendingCents: 0, deposits: [] };
    if (!deposits.length) return result;
    const withdrawals = db.prepare(`
        SELECT s.id FROM sale_withdrawal_breakdown p JOIN sales s ON s.id=p.sale_id
        WHERE s.client_id=? AND s.status='active' AND p.full_withdrawal=1
    `).all(clientId);
    const sessions = loadSettledSessions(clientId);
    const disables = loadRuleDisables(clientId);
    const cancellationCutoff = db.prepare("SELECT COALESCE(MAX(id),0) FROM sales WHERE julianday(created_at)<=?").pluck();
    const timeline = [
        ...deposits.map(row => ({ type: "deposit", cutoff: row.saleId, phase: 0, id: row.saleId, at: row.createdAt, row })),
        ...withdrawals.map(row => ({ type: "withdrawal", cutoff: row.id, phase: 1, id: row.id, row })),
        ...sessions.map(row => ({ type: "session", cutoff: row.cutoff, phase: 2, id: row.id, at: row.at,
            sessionOrder: row.eventId == null ? null : row.eventId*2, row })),
        ...disables.map(row => ({ type: "disable", cutoff: row.cutoff, phase: 2, id: row.id, at: row.at,
            sessionOrder: row.eventCutoff == null ? null : row.eventCutoff*2+1, row })),
        // Una cancelación con fecha del servidor conserva el juego que ya
        // amortizó ese depósito; no entrega esos mismos centavos a otro.
        ...deposits.filter(row => row.cancelledAt != null).map(row => ({ type: "cancel", phase: 2, id: row.saleId,
            cutoff: Math.max(row.saleId,cancellationCutoff.get(row.cancelledAt)), at: row.cancelledAt, row })),
    ].sort(compareTimeline);
    let active = [];
    for (const event of timeline) {
        const { row } = event;
        if (event.type === "deposit") {
            if (row.status === "expired") continue;
            if (row.resetCycle) {
                for (const previous of active) expire(previous, "cycle_reset", { terminalSaleId: row.saleId });
            }
            active.push(row);
        }
        if (event.type === "withdrawal") {
            for (const previous of active) expire(previous, "full_withdrawal", { terminalSaleId: row.id });
        }
        if (event.type === "session") {
            allocateSessionCoinIn(active, row);
            if (row.lostBalance && Number.isSafeInteger(row.provenCutoff)) {
                for (const previous of active) expire(previous, "balance_lost", { terminalSessionId: row.id });
            }
        }
        if (event.type === "disable") {
            for (const previous of active) {
                if (previous.ruleId < row.id) expire(previous, "rule_disabled", { terminalRuleId: row.id });
            }
        }
        if (event.type === "cancel") {
            expire(row, "deposit_cancelled", { terminalSaleId: row.saleId });
            row.reason = "deposit_cancelled";
        }
        active = active.filter(row => row.status !== "expired");
    }
    // También respeta desactivaciones históricas sin folio de corte persistido.
    // Sus condiciones nunca vuelven a bloquear el dinero al habilitar otra regla.
    for (const deposit of active) {
        const disabled = disables.find(row => row.id > deposit.ruleId);
        if (disabled) expire(deposit, "rule_disabled", { terminalRuleId: disabled.id });
    }
    result.deposits = deposits.map(({ ruleId, resetCycle, createdAt, cancelledAt, saleStatus, ...deposit }) => ({
        ...deposit, basis: deposit.basisCents == null ? "legacy" : "gross",
    }));
    result.pendingCents = result.enabled ? result.deposits.reduce((sum, row) => sum+row.pendingCents, 0) : 0;
    return result;
}
export const getSaleWageringDeposit = saleId => getStoredBalanceWageringDeposit(db, saleId);
export function saveBalanceWageringDeposit(saleId, grossCents, resetCycle) {
    const rule = getBalanceWageringRule();
    if (!rule.enabled || !grossCents) return;
    const requiredCents = requiredBalanceWagerCents(grossCents, rule.multiplier_tenths);
    if (!Number.isSafeInteger(requiredCents)) throw new Error("INVALID_BALANCE_WAGERING_AMOUNT");
    db.prepare(`INSERT INTO sale_balance_wagering (sale_id, rule_id, required_cents, reset_cycle, basis_cents)
        VALUES (?, ?, ?, ?, ?)`).run(saleId, rule.id, requiredCents, Number(resetCycle), grossCents);
}
