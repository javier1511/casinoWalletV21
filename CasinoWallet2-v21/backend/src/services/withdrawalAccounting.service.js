import db from "../database/db.js";
import { createHash } from "node:crypto";
import { formatWithdrawal, getStoredWithdrawal } from "../repositories/withdrawal.repository.js";
import { getBalanceWageringProgress, getBalanceWageringRule, requiredBalanceWagerCents } from "./balanceWagering.service.js";
import { calculateWithdrawalFiscal } from "../fiscal/fiscalCalculation.engine.js";
import { getActiveFiscalProfileForDate } from "../fiscal/fiscalConfig.service.js";
const cents = amount => Math.round(Number(amount || 0) * 100);
const percent = (amount, rate) => Number((BigInt(amount) * BigInt(rate) + 50n) / 100n);
export function classifyWithdrawal(grossCents, depositCents, verified, fiscalProfile = null) {
    if (fiscalProfile) {
        if (!verified) {
            return calculateWithdrawalFiscal({ grossCents, refundCents: 0, prizeCents: 0, verified: false, profile: fiscalProfile });
        }
        const refundCents = Math.min(grossCents, depositCents);
        const prizeCents = grossCents - refundCents;
        return calculateWithdrawalFiscal({ grossCents, refundCents, prizeCents, verified: true, profile: fiscalProfile });
    }
    if (!verified) return {
        grossCents,
        refundCents: 0,
        prizeCents: 0,
        federalCents: 0,
        stateCents: 0,
        unclassifiedCents: grossCents,
        netCents: grossCents
    };
    const refundCents = Math.min(grossCents, depositCents);
    const prizeCents = grossCents - refundCents;
    const federalCents = percent(prizeCents, 1);
    const stateCents = percent(prizeCents, 6);
    return {
        grossCents,
        refundCents,
        prizeCents,
        federalCents,
        stateCents,
        unclassifiedCents: 0,
        netCents: grossCents - federalCents - stateCents
    };
}

// El evento de cierre incluye el último folio de venta existente en el COMMIT.
// Un saldo cero intermedio por carga a máquina no prueba pérdida de capital.
function latestReconciledLoss(clientId) {
    return db.prepare(`SELECT m.id AS sessionId, CAST(json_extract(e.context_json,'$.sales_cutoff_id') AS INTEGER) AS saleCutoffId
        FROM machine_sessions m JOIN rule_event_outbox e
          ON e.event_key='machine_session_completed:'||m.id||':'||m.created_at AND e.client_id=m.client_id
        WHERE m.client_id=? AND m.status='completed' AND m.final_balance=0
          AND m.final_promotion_withdrawable_balance=0 AND m.final_courtesy_balance=0
          AND m.balance_used>0 AND m.balance_coin_in_amount>0 AND m.balance_machine_win>0
          AND LENGTH(TRIM(COALESCE(m.cashout_transaction_id,'')))>0 AND m.cashout_amount IS NOT NULL
          AND m.administrative_return_amount=0 AND m.reconciliation_status IN ('none','resolved')
          AND m.resolution_kind IN ('normal','evidence_recovery','sas_recovery')
          AND json_type(e.context_json,'$.sales_cutoff_id')='integer'
        ORDER BY e.id DESC LIMIT 1`).get(clientId) ?? null;
}

// El último retiro total o pérdida completa conciliada delimita el periodo fiscal.
export function prepareWithdrawal({
    clientId,
    grossAmount,
    fullWithdrawal,
    deposit,
    redeemableDepositCents,
    businessDate,
    balanceAfter,
    balanceBefore,
    otherCredit,
    kind = "full",
    fiscalProfile = undefined,
}) {
    const grossCents = cents(grossAmount);
    if (!grossCents) return null;
    const activeFiscalProfile = fiscalProfile !== undefined ? fiscalProfile : getActiveFiscalProfileForDate(businessDate);
    const lastFull = db.prepare(`
        SELECT COALESCE(MAX(s.id), 0) AS id
        FROM sales s LEFT JOIN sale_withdrawal_breakdown p ON p.sale_id = s.id
        LEFT JOIN wallet_transactions t ON t.id = (
            SELECT MAX(id) FROM wallet_transactions WHERE reference = 'SALE:' || s.id
            AND client_id = s.client_id AND status = 'completed'
        )
        WHERE s.client_id = ? AND s.status = 'active' AND s.pago + s.jackpot > 0
        AND (p.full_withdrawal = 1 OR (p.sale_id IS NULL AND t.balance_after = 0
            AND t.promotion_withdrawable_balance_after = 0 AND t.courtesy_balance_after = 0))
    `).get(clientId).id;
    const loss = latestReconciledLoss(clientId);
    const boundary = Math.max(lastFull, loss?.saleCutoffId || 0);
    const lossIsBoundary = Boolean(loss && loss.saleCutoffId >= lastFull);
    const history = db.prepare(`
        SELECT s.id AS saleId, s.business_date AS businessDate, d.gross_cents AS grossCents,
            COALESCE(d.credited_cents,d.custody_cents,0)-COALESCE(d.play_only_cents,0) AS redeemableCents,
            s.efectivo+s.tarjeta+s.dolares AS deposited,
            s.pago+s.jackpot AS paid, s.fondo,
            w.gross_cents AS paidCents,w.refund_cents AS priorRefund,w.prize_cents AS priorPrize,
            w.federal_cents AS priorFederal,w.state_cents AS priorState,COALESCE(w.other_tax_cents,0) AS priorOtherTax,w.unclassified_cents AS priorUnclassified,
            w.full_withdrawal AS priorFull,w.withdrawal_kind AS priorKind,w.origin_deposits_json AS priorOrigins
        FROM sales s LEFT JOIN sale_deposit_breakdown d ON d.sale_id = s.id
        LEFT JOIN sale_withdrawal_breakdown w ON w.sale_id=s.id
        WHERE s.client_id = ? AND s.status = 'active' AND s.id > ? ORDER BY s.id
    `).all(clientId, boundary);
    const deposits = history.filter(row => row.grossCents != null).map(({ saleId, businessDate, grossCents, redeemableCents }) => ({ saleId, businessDate, grossCents, redeemableCents }));
    if (deposit.grossCents > 0) deposits.push({ saleId: null, businessDate, grossCents: deposit.grossCents, redeemableCents: redeemableDepositCents });
    const originGrossCents = deposits.reduce((total, row) => total + row.grossCents, 0);
    const originRedeemableCents = deposits.reduce((total, row) => total + row.redeemableCents, 0);
    const firstLedger = db.prepare(`SELECT balance_before, promotion_withdrawable_balance_before, courtesy_balance_before FROM wallet_transactions
        WHERE client_id = ? AND status = 'completed' ORDER BY id LIMIT 1`).get(clientId);
    const unknownOpening = !lastFull && !lossIsBoundary && (firstLedger ? Object.values(firstLedger).some(amount => cents(amount) > 0) : cents(balanceBefore) > 0);
    const missing = history.some(row => row.deposited > 0 && row.grossCents == null);
    const previousPayments = history.filter(row => row.paid > 0);
    const unresolved = history.some(row => row.fondo > 0) || previousPayments.some(row =>
        row.priorUnclassified !== 0 || row.priorFull !== 0 || row.paidCents !== cents(row.paid) ||
        row.priorRefund + row.priorPrize !== row.paidCents || (row.priorKind === "prize_only" && row.priorRefund !== 0));
    const prior = previousPayments.reduce((total,row)=>({
        refund:total.refund+(row.priorRefund||0), prize:total.prize+(row.priorPrize||0),
        federal:total.federal+(row.priorFederal||0), state:total.state+(row.priorState||0),
        net:total.net+(row.paidCents||0)-(row.priorFederal||0)-(row.priorState||0)-(row.priorOtherTax||0),
    }),{refund:0,prize:0,federal:0,state:0,net:0});
    const verified = !missing && !unresolved && !unknownOpening && !otherCredit && prior.refund<=originRedeemableCents &&
        Number.isSafeInteger(originGrossCents) && Number.isSafeInteger(originRedeemableCents) &&
        (lastFull > 0 || lossIsBoundary || originRedeemableCents > 0 || firstLedger != null);
    const totalBeforeCents = grossCents + cents(balanceAfter);
    const capitalBeforeCents = verified ? Math.min(totalBeforeCents,originRedeemableCents-prior.refund) : null;
    const availablePrizeCents = verified ? totalBeforeCents-capitalBeforeCents : null;
    const exceedsPrize = verified && kind === "prize_only" && grossCents>availablePrizeCents;
    const classification = classifyWithdrawal(grossCents, kind === "prize_only" ? 0 : (originRedeemableCents-prior.refund), verified && !exceedsPrize, activeFiscalProfile);
    // Una referencia de depósito se cuenta sólo en el primer pago activo que la documenta.
    const previouslyReferenced = new Set(previousPayments.flatMap(row=>row.priorOrigins ? JSON.parse(row.priorOrigins).map(item=>item.saleId) : []));
    const newReferences=deposits.filter(row=>row.saleId==null || !previouslyReferenced.has(row.saleId));
    return {
        ...classification,
        netCents: exceedsPrize ? null : classification.netCents,
        fullWithdrawal: Number(fullWithdrawal),
        kind,
        origin: verified ? { originGrossCents, originRedeemableCents, deposits, cycleAfterSaleId: lossIsBoundary ? null : lastFull || null,
            cycleAfterSessionId: lossIsBoundary ? loss.sessionId : null } : null,
        balanceAfterCents: verified && !exceedsPrize ? cents(balanceAfter) : null,
        availablePrizeCents,
        remainingCapitalCents: verified ? (exceedsPrize ? capitalBeforeCents : Math.min(cents(balanceAfter),capitalBeforeCents-classification.refundCents)) : null,
        priorRefundCents: verified ? prior.refund : null,
        priorPrizeCents: verified ? prior.prize : null,
        priorFederalCents: verified ? prior.federal : null,
        priorStateCents: verified ? prior.state : null,
        priorNetPaidCents: verified ? prior.net : null,
        originReferenceGrossCents: verified ? newReferences.reduce((total,item)=>total+item.grossCents,0) : null,
        originReferenceRedeemableCents: verified ? newReferences.reduce((total,item)=>total+item.redeemableCents,0) : null,
        exceedsPrize,
    };
}

// El simulador de caja y el registro definitivo usan la misma comprobación.
export function assessWithdrawal({ clientId, grossAmount, balancePayment, deposit, redeemableDepositCents,
    businessDate, balanceBefore, balanceAfter, promotionWithdrawableAfter, courtesyAfter, otherCredit = false, kind = "full", fiscalProfile = undefined }) {
    if (grossAmount <= 0) return { withdrawal: null, code: null, pendingWagering: 0, activeSession:false };
    const activeFiscalProfile = fiscalProfile !== undefined ? fiscalProfile : getActiveFiscalProfileForDate(businessDate);
    if (kind === "prize_only" && activeFiscalProfile?.withdrawal_rule_mode === "full_only") {
        return { withdrawal: null, code: "WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE", pendingWagering: 0, activeSession: false };
    }
    const activeSession=Boolean(db.prepare("SELECT 1 FROM machine_sessions WHERE client_id=? AND status='active'").get(clientId));
    const progress = getBalanceWageringProgress(clientId);
    const rule = getBalanceWageringRule();
    const newRequired = rule.enabled ? requiredBalanceWagerCents(deposit.grossCents, rule.multiplier_tenths) : 0;
    const pendingWagering = balancePayment > 0 ? (progress.pendingCents + newRequired) / 100 : 0;
    if (pendingWagering > 0) return { withdrawal:null, code:"BALANCE_WAGERING_PENDING", pendingWagering, activeSession };
    const finalBalance = cents(balanceAfter) + cents(promotionWithdrawableAfter) + cents(courtesyAfter);
    const fullWithdrawal = cents(balanceAfter) === 0 && cents(promotionWithdrawableAfter) === 0 && cents(courtesyAfter) === 0 &&
        !activeSession;
    if (activeSession || (kind === "full" && !fullWithdrawal)) return { withdrawal:null, code:"WITHDRAWAL_MUST_BE_TOTAL", pendingWagering, activeSession };
    const withdrawal = prepareWithdrawal({ clientId, grossAmount, fullWithdrawal, deposit, redeemableDepositCents,
        businessDate, balanceBefore, balanceAfter: finalBalance / 100, otherCredit, kind, fiscalProfile: activeFiscalProfile });
    const code=withdrawal.exceedsPrize ? "WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE" : withdrawal.unclassifiedCents > 0 ? "WITHDRAWAL_FISCAL_HISTORY_PENDING" : null;
    return { withdrawal, code, pendingWagering, activeSession };
}

export function withdrawalFingerprint(withdrawal, clientId) {
    return withdrawal ? createHash("sha256").update(JSON.stringify([Number(clientId),formatWithdrawal(withdrawal)])).digest("hex") : null;
}
export { formatWithdrawal };
export function saveWithdrawal(saleId, withdrawal) {
    if (!withdrawal) return;
    db.prepare(`INSERT INTO sale_withdrawal_breakdown (sale_id, full_withdrawal,
        gross_cents, refund_cents, prize_cents, federal_cents, state_cents, unclassified_cents,
        origin_gross_cents, origin_redeemable_cents, origin_deposits_json, cycle_after_sale_id,balance_after_cents,
        withdrawal_kind,cycle_after_session_id,available_prize_cents,remaining_capital_cents,prior_refund_cents,
        prior_prize_cents,prior_federal_cents,prior_state_cents,prior_net_paid_cents,origin_reference_gross_cents,origin_reference_redeemable_cents,
        other_tax_cents,assumed_tax_cents,fiscal_profile_id)
        VALUES (@saleId, @fullWithdrawal, @grossCents, @refundCents, @prizeCents,
        @federalCents, @stateCents, @unclassifiedCents,@originGrossCents,@originRedeemableCents,@originDepositsJson,@cycleAfterSaleId,@balanceAfterCents,
        @kind,@cycleAfterSessionId,@availablePrizeCents,@remainingCapitalCents,@priorRefundCents,@priorPrizeCents,@priorFederalCents,@priorStateCents,
        @priorNetPaidCents,@originReferenceGrossCents,@originReferenceRedeemableCents,
        @otherTaxCents,@assumedTaxCents,@fiscalProfileId)`).run({
        saleId,
        ...withdrawal,
        otherTaxCents: withdrawal.otherTaxCents ?? 0,
        assumedTaxCents: withdrawal.assumedTaxCents ?? 0,
        fiscalProfileId: withdrawal.fiscalProfileId ?? null,
        originGrossCents:withdrawal.origin?.originGrossCents ?? null,
        originRedeemableCents:withdrawal.origin?.originRedeemableCents ?? null,
        originDepositsJson:withdrawal.origin ? JSON.stringify(withdrawal.origin.deposits.map(row=>({...row,saleId:row.saleId ?? saleId}))) : null,
        cycleAfterSaleId:withdrawal.origin?.cycleAfterSaleId ?? null,
        cycleAfterSessionId:withdrawal.origin?.cycleAfterSessionId ?? null,
    });
}
export function getWithdrawal(saleId) { return getStoredWithdrawal(db,saleId); }
