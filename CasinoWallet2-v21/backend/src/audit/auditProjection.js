import { mergeReceiptWithdrawal } from "../utils/receiptPaper.js";
import { normalizeReceiptPresentationSnapshot, receiptPresentationKind } from "../utils/receiptPresentation.js";
import { listWithdrawals } from "../repositories/withdrawal.repository.js";
import { listBalanceWageringDeposits, mergeReceiptWagering } from "../repositories/balanceWagering.repository.js";

const sources = [
    ["machine_sessions", "id", `
        SELECT s.id, s.client_id, s.business_date, s.machine_id,
            m.name AS machine_name, m.machine_code,
            s.client_promotion_id, s.status, s.started_date, s.started_time,
            s.ended_date, s.ended_time, s.created_at, s.updated_at,
            s.cashout_amount, s.coin_in_amount, s.coin_out_amount, s.machine_win,
            s.coin_in_start, s.coin_in_end, s.coin_out_start, s.coin_out_end,
            s.games_played_start, s.games_played_end, s.denomination,
            s.games_played_delta, s.had_incident, s.reconciliation_status,
            s.resolution_kind, s.administrative_return_amount,
            ${["balance", "promotion", "promotion_withdrawable", "courtesy", "promotion_locked"].flatMap((source) => {
                return ["used", "coin_in_amount", "machine_win", "winnings"].map((field) => `s.${source}_${field}`);
            }).join(",\n            ")},
            'session:' || s.id AS dependency_key
        FROM machine_sessions s JOIN machines m ON m.id = s.machine_id
    `],
    ["machine_fund_loads", "id", `
        SELECT f.id, f.client_id, s.business_date, f.machine_id, f.machine_session_id,
            f.requested_amount, f.balance_amount, f.promotion_amount,
            f.promotion_withdrawable_amount, f.courtesy_amount, f.promotion_locked_amount,
            f.status, f.requested_date, f.requested_time, f.completed_date,
            f.completed_time, f.created_at, f.updated_at,
            'session:' || s.id AS dependency_key
        FROM machine_fund_loads f JOIN machine_sessions s ON s.id = f.machine_session_id
        WHERE f.client_id = s.client_id
    `],
    ["session_fund_activity", "id", `
        SELECT a.id, a.machine_session_id, s.client_id, s.business_date,
            a.fund_type, a.amount_loaded, a.amount_wagered, a.amount_won,
            a.amount_returned, a.created_at, a.updated_at, s.status,
            'session:' || s.id AS dependency_key
        FROM session_fund_activity a JOIN machine_sessions s ON s.id = a.machine_session_id
    `],
    ["promotion_activity", "id", `
        SELECT a.id, a.client_id, a.business_date, a.promotion_id, p.name AS promotion_name,
            a.client_promotion_id, a.rule_id, a.claim_id, a.activity_type, a.amount_cents,
            a.before_cents, a.after_cents, a.created_at, a.activity_type AS status,
            CASE WHEN a.activity_type IN ('activated', 'cancelled', 'capital_expired', 'withdrawable_expired')
                THEN 'promotion-event:' || a.client_promotion_id || ':' || a.activity_type || ':' || a.business_date
            END AS dependency_key
        FROM promotion_activity a JOIN promotions p ON p.id = a.promotion_id
    `],
    ["promotion_replay_session_activity", "session_id", `
        SELECT a.session_id, s.client_id, s.business_date, a.client_promotion_id,
            a.loaded_cents, a.wagered_cents, a.won_cents, a.returned_cents,
            a.principal_wagered_cents, a.principal_won_cents, a.locked_generated_cents,
            a.locked_replayed_cents, a.released_cents, a.created_at, a.updated_at,
            a.status, 'session:' || s.id AS dependency_key
        FROM promotion_replay_session_activity a JOIN machine_sessions s ON s.id = a.session_id
    `],
    ["promotion_replay_events", "id", `
        SELECT e.id, p.client_id, s.business_date, e.client_promotion_id, e.session_id,
            e.fund_load_id, e.event_type, e.amount_cents, e.locked_before_cents,
            e.locked_after_cents, e.created_at, e.event_type AS status,
            CASE WHEN s.id IS NOT NULL THEN 'session:' || s.id END AS dependency_key
        FROM promotion_replay_events e
        JOIN client_promotions p ON p.id = e.client_promotion_id
        LEFT JOIN machine_sessions s ON s.id = e.session_id AND s.client_id = p.client_id
    `],
    ["machine_session_events", "id", `
        SELECT e.id, e.session_id, s.client_id, s.business_date, e.event_type,
            e.created_at, e.event_type AS status, 'session:' || s.id AS dependency_key
        FROM machine_session_events e JOIN machine_sessions s ON s.id = e.session_id
    `],
    ["financial_recoveries", "id", `
        SELECT r.id, r.session_id, r.client_id, COALESCE(r.business_date, s.business_date) AS business_date,
            r.machine_id, r.status, r.attempts, r.reason,
            r.created_at, r.updated_at, 'session:' || s.id AS dependency_key
        FROM financial_recoveries r JOIN machine_sessions s ON s.id = r.session_id
        WHERE r.client_id = s.client_id
    `],
    ["session_resolutions", "id", `
        SELECT r.id, r.session_id, r.machine_id, r.client_id, r.business_date,
            r.mode, r.status, r.reason, r.residual_recovered_amount, r.created_at, r.updated_at,
            'session:' || s.id AS dependency_key
        FROM session_resolutions r JOIN machine_sessions s ON s.id = r.session_id
        WHERE r.client_id = s.client_id
    `],
    ["exceptional_compensations", "resolution_id", `
        SELECT a.resolution_id, a.session_id, a.client_id, a.business_date, a.machine_id,
            a.load_id, a.wallet_transaction_id, a.amount_cents, a.concept, a.outcome,
            a.created_at, 'completed' AS status, 'session:' || s.id AS dependency_key
        FROM exceptional_compensations a JOIN machine_sessions s ON s.id = a.session_id
        WHERE a.client_id = s.client_id
    `],
];

const receiptAmounts = [
    "fondo", "efectivo", "tarjeta", "dolares", "reposicion_tarjeta", "promocion", "cortesia", "pago",
    "pago_balance", "pago_promotion_withdrawable", "pago_courtesy", "jackpot",
];

function customerName(row) {
    return [row.nombre, row.primer_apellido, row.segundo_apellido].filter(Boolean).join(" ");
}

function receiptPayload(row, sale, withdrawal, assignedWagering) {
    const saved = row.snapshot_json ? JSON.parse(row.snapshot_json) : null;
    if (saved && (saved.saleId !== sale.id || saved.folio !== row.folio)) {
        throw new Error("AUDIT_RECEIPT_LINK_MISMATCH");
    }
    const receipt = {
        saleId: sale.id,
        folio: row.folio || `CW-HISTORICO-${sale.id}`,
        clientId: sale.client_id,
        businessDate: saved?.businessDate ?? sale.business_date,
        recordedAt: saved?.recordedAt ?? sale.created_at,
        customer: saved?.customer ?? customerName(sale),
        cashier: saved?.cashier ?? sale.usuario,
        currency: saved?.currency ?? "MXN",
        status: saved?.status ?? sale.status,
        currentStatus: sale.status,
        reconstructed: !saved,
        amounts: Object.fromEntries(receiptAmounts
            .filter((field) => !saved || Object.hasOwn(saved.amounts ?? {}, field))
            .map((field) => [field, saved ? saved.amounts[field] : (sale[field] ?? 0)])),
        notice: saved?.notice ?? "Comprobante histórico reconstruido a partir de la venta registrada.",
        machineId: null,
        machineSessionId: null,
        cashierSessionId: saved?.cashierSessionId ?? sale.cashier_session_id,
        cashierOpeningTime: saved?.cashierOpeningTime ?? sale.cashier_opening_time,
        transactionDate: saved?.transactionDate ?? sale.fecha_real,
        transactionTime: saved?.transactionTime ?? sale.hora_real,
        cardEnding: typeof saved?.cardEnding === "string" ? saved.cardEnding.slice(-4) : null,
    };
    if (saved?.deposit || sale.deposit_custody_cents != null) {
        receipt.deposit = Object.fromEntries(["gross", "base", "reserve", "custody"].map((field) => [
            field,
            saved?.deposit?.[field] ?? sale[`deposit_${field}_cents`] / 100,
        ]));
        receipt.deposit.credited = saved?.deposit?.credited
            ?? (sale.deposit_credited_cents == null ? receipt.deposit.custody : sale.deposit_credited_cents / 100);
        const playOnly = saved?.deposit?.playOnly
            ?? (sale.deposit_play_only_cents == null ? null : sale.deposit_play_only_cents / 100);
        if (playOnly != null) receipt.deposit.playOnly = playOnly;
        const fiscalWithheld = saved?.deposit?.fiscalWithheld
            ?? (sale.deposit_fiscal_withheld_cents ? sale.deposit_fiscal_withheld_cents / 100 : null);
        if (fiscalWithheld != null) receipt.deposit.fiscalWithheld = fiscalWithheld;
        if (saved?.deposit?.structured != null) receipt.deposit.structured = saved.deposit.structured;
        if (saved?.deposit?.commercialPolicy != null) receipt.deposit.commercialPolicy = saved.deposit.commercialPolicy;
        if (saved?.deposit?.fiscalProfile != null) receipt.deposit.fiscalProfile = saved.deposit.fiscalProfile;
    }
    if (saved?.fiscal) receipt.fiscal = saved.fiscal;
    const payment = mergeReceiptWithdrawal(saved?.withdrawal, withdrawal);
    if (payment) receipt.withdrawal = payment;
    const wagering = mergeReceiptWagering(saved?.wagering, assignedWagering);
    if (wagering) receipt.wagering = wagering;
    // La presentación B se congeló en la venta original. No se consulta la
    // plantilla vigente al publicar y no se expone la presentación privada A.
    const kind = receiptPresentationKind(receipt);
    const presentation = kind && normalizeReceiptPresentationSnapshot(saved?.presentations?.B, { target: "B", kind });
    if (presentation) {
        receipt.receiptSource = "B";
        receipt.presentation = presentation;
    }
    return receipt;
}

function addRecord(records, type, id, owner, payload = owner) {
    const { dependency_key, ...fields } = payload;
    records.push({
        record_type: type,
        record_id: String(id),
        client_id: owner.client_id,
        business_date: owner.business_date ?? null,
        status: owner.status ?? null,
        dependency_key: owner.dependency_key ?? `${type}:${id}`,
        payload_json: JSON.stringify(fields),
    });
}

export function extractAuditProjection(db) {
    const clients = db.prepare(`
        SELECT id, nombre, primer_apellido, segundo_apellido FROM clients ORDER BY id
    `).all().map((row) => ({ id: row.id, name: customerName(row) }));
    const records = [];
    const receipts = db.prepare(`SELECT sale_id, folio, snapshot_json FROM digital_receipts`).all();
    const receiptBySale = new Map(receipts.map((row) => [row.sale_id, row]));
    const withdrawals = new Map(listWithdrawals(db).map(({ saleId, ...amounts }) => [saleId, amounts]));
    const wagering = new Map(listBalanceWageringDeposits(db).map(({ saleId, ...assignment }) => [saleId, assignment]));
    const sales = db.prepare(`
        SELECT v.id, v.client_id, v.business_date, v.status, v.usuario, v.user_id,
            v.cashier_session_id, cs.opening_time AS cashier_opening_time,
            v.nombre, v.primer_apellido, v.segundo_apellido,
            v.fecha_real, v.hora_real, v.created_at, v.updated_at,
            v.cancelled_date, v.cancelled_time, v.cancelled_by_user_id, v.cancellation_reason,
            ${receiptAmounts.map((field) => `v.${field}`).join(", ")},
            d.gross_cents AS deposit_gross_cents, d.base_cents AS deposit_base_cents,
            d.reserve_cents AS deposit_reserve_cents, d.custody_cents AS deposit_custody_cents,
            d.credited_cents AS deposit_credited_cents, d.play_only_cents AS deposit_play_only_cents,
            d.fiscal_withheld_cents AS deposit_fiscal_withheld_cents,
            d.fiscal_profile_id AS deposit_fiscal_profile_id,
            d.commercial_policy_id AS deposit_commercial_policy_id,
            d.commercial_policy_version AS deposit_commercial_policy_version,
            d.gross_cents / 100.0 AS deposit_gross, d.base_cents / 100.0 AS deposit_base,
            d.reserve_cents / 100.0 AS deposit_reserve, d.custody_cents / 100.0 AS deposit_custody,
            'sale:' || v.id AS dependency_key
        FROM sales v
        LEFT JOIN sale_deposit_breakdown d ON d.sale_id = v.id
        LEFT JOIN cashier_sessions cs ON cs.id = v.cashier_session_id
    `).iterate();
    for (const sale of sales) {
        addRecord(records, "sales", sale.id, sale);
        addRecord(records, "digital_receipts", sale.id, sale, receiptPayload(receiptBySale.get(sale.id) || {}, sale, withdrawals.get(sale.id), wagering.get(sale.id)));
    }

    for (const [type, key, query] of sources) {
        for (const row of db.prepare(query).iterate()) {
            addRecord(records, type, row[key], row);
        }
    }

    // Los asientos ligados heredan la fecha de caja, sesión o evento promocional.
    // Un asiento sin relación inequívoca conserva su fecha registrada para consulta,
    // pero no queda autorizado para una exclusión por día operativo.
    const wallet = db.prepare(`
        WITH promotion_events AS (
            SELECT client_promotion_id, client_id, activity_type, MIN(business_date) AS business_date
            FROM promotion_activity
            WHERE activity_type IN ('activated', 'cancelled', 'capital_expired', 'withdrawable_expired')
            GROUP BY client_promotion_id, client_id, activity_type
            HAVING COUNT(DISTINCT business_date) = 1
        )
        SELECT w.id, w.client_id, w.machine_id, w.machine_session_id, w.client_promotion_id,
            w.transaction_type, w.wallet_type, w.amount, w.status, w.reference,
            w.balance_before, w.balance_after, w.promotion_balance_before, w.promotion_balance_after,
            w.courtesy_balance_before, w.courtesy_balance_after,
            w.promotion_withdrawable_balance_before, w.promotion_withdrawable_balance_after,
            w.created_date, w.created_at, w.updated_at,
            COALESCE(a.business_date, s.business_date, v.business_date, p.business_date, r.business_date) AS business_date,
            v.id AS sale_id,
            CASE WHEN s.id IS NOT NULL THEN 'session:' || s.id
                 WHEN v.id IS NOT NULL THEN 'sale:' || v.id
                 WHEN p.business_date IS NOT NULL THEN 'promotion-event:' || w.client_promotion_id
                    || ':' || p.activity_type || ':' || p.business_date
                 WHEN r.id IS NOT NULL THEN 'loyalty-redemption:' || r.id
            END AS dependency_key
        FROM wallet_transactions w
        LEFT JOIN machine_sessions s ON s.id = w.machine_session_id AND s.client_id = w.client_id
        LEFT JOIN exceptional_compensations a ON a.wallet_transaction_id = w.id AND a.client_id = w.client_id
        LEFT JOIN sales v ON v.id = CAST(substr(w.reference, instr(w.reference, ':') + 1) AS INTEGER)
            AND w.client_id = v.client_id
            AND w.reference IN ('SALE:' || v.id, 'SALE_CANCEL:' || v.id)
        LEFT JOIN promotion_events p ON p.client_promotion_id = w.client_promotion_id AND p.client_id = w.client_id
            AND p.activity_type = CASE w.reference
                WHEN 'PROMOTION-GRANT:' || w.client_promotion_id THEN 'activated'
                WHEN 'PROMOTION_CANCEL:' || w.client_promotion_id THEN 'cancelled'
                WHEN 'PROMOTION-EXPIRATION:' || w.client_promotion_id THEN 'capital_expired'
                WHEN 'PROMOTION-WINNINGS-EXPIRATION:' || w.client_promotion_id THEN 'withdrawable_expired'
            END
        LEFT JOIN loyalty_redemptions r ON w.reference='LOYALTY_REDEMPTION:' || r.id AND r.client_id=w.client_id
            AND r.kind='courtesy' AND w.transaction_type='adjustment_credit' AND w.wallet_type='courtesy'
            AND r.status='delivered' AND r.courtesy_cents=ROUND(w.amount*100)
    `).iterate();
    for (const row of wallet) {
        addRecord(records, "wallet_transactions", row.id, row);
    }
    return { clients, records };
}
