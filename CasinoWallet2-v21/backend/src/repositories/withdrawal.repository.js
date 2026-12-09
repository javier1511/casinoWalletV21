export function formatWithdrawal(withdrawal) {
    if (!withdrawal) return null;
    const {
        grossCents,
        refundCents,
        prizeCents,
        federalCents,
        stateCents,
        otherTaxCents,
        assumedTaxCents,
        unclassifiedCents,
        netCents,
        origin,
        balanceAfterCents,
        fiscalProfileId,
        fiscal,
    } = withdrawal;
    const formatted = {
        gross: grossCents / 100,
        refund: refundCents / 100,
        prize: prizeCents / 100,
        federal: federalCents / 100,
        state: stateCents / 100,
        unclassified: unclassifiedCents / 100,
        net: netCents == null ? null : netCents / 100,
        origin: origin ? {
            depositGross: origin.originGrossCents / 100,
            redeemableCapital: origin.originRedeemableCents / 100,
            deposits: origin.deposits.map(row => ({
                saleId: row.saleId,
                businessDate: row.businessDate,
                gross: row.grossCents / 100,
                redeemable: row.redeemableCents / 100,
            })),
            cycleAfterSaleId: origin.cycleAfterSaleId,
            cycleAfterSessionId: origin.cycleAfterSessionId ?? null,
        } : null,
        balanceAfter: balanceAfterCents == null ? null : balanceAfterCents / 100,
        kind: withdrawal.kind ?? null,
        availablePrize: withdrawal.availablePrizeCents == null ? null : withdrawal.availablePrizeCents / 100,
        remainingCapital: withdrawal.remainingCapitalCents == null ? null : withdrawal.remainingCapitalCents / 100,
        priorRefundPaid: withdrawal.priorRefundCents == null ? null : withdrawal.priorRefundCents / 100,
        priorPrizePaid: withdrawal.priorPrizeCents == null ? null : withdrawal.priorPrizeCents / 100,
        priorFederal: withdrawal.priorFederalCents == null ? null : withdrawal.priorFederalCents / 100,
        priorState: withdrawal.priorStateCents == null ? null : withdrawal.priorStateCents / 100,
        priorNetPaid: withdrawal.priorNetPaidCents == null ? null : withdrawal.priorNetPaidCents / 100,
    };
    if (otherTaxCents > 0) formatted.otherTax = otherTaxCents / 100;
    if (assumedTaxCents > 0) formatted.assumedTax = assumedTaxCents / 100;
    if (fiscalProfileId != null) formatted.fiscalProfileId = fiscalProfileId;
    if (fiscal) {
        formatted.fiscal = {
            profileId: fiscal.profileId,
            profileVersion: fiscal.profileVersion,
            profileName: fiscal.profileName,
            entityCode: fiscal.entityCode,
            entityName: fiscal.entityName,
            taxableBase: (fiscal.taxableBaseCents ?? 0) / 100,
            causedTax: (fiscal.causedTaxCents ?? 0) / 100,
            withheldTax: (fiscal.withheldTaxCents ?? 0) / 100,
            assumedByOperator: (fiscal.assumedByOperatorCents ?? 0) / 100,
            clientNet: (fiscal.clientNetCents ?? 0) / 100,
            lines: (fiscal.lines || []).map((line) => ({
                conceptCode: line.conceptCode,
                conceptName: line.conceptName,
                jurisdiction: line.jurisdiction,
                settlementMode: line.settlementMode,
                rateBps: line.rateBps,
                rateLabel: line.rateLabel,
                taxableBase: (line.taxableBaseCents ?? 0) / 100,
                caused: (line.causedCents ?? 0) / 100,
                withheld: (line.withheldCents ?? 0) / 100,
                assumedByOperator: (line.assumedByOperatorCents ?? 0) / 100,
                legalReference: line.legalReference || "",
            })),
        };
    }
    return formatted;
}

function storedWithdrawal(row) {
    if (!row) return undefined;
    const otherTaxCents = Number(row.other_tax_cents || 0);
    const assumedTaxCents = Number(row.assumed_tax_cents || 0);
    return formatWithdrawal({
        grossCents: row.gross_cents,
        refundCents: row.refund_cents,
        prizeCents: row.prize_cents,
        federalCents: row.federal_cents,
        stateCents: row.state_cents,
        otherTaxCents,
        assumedTaxCents,
        unclassifiedCents: row.unclassified_cents,
        netCents: row.gross_cents - row.federal_cents - row.state_cents - otherTaxCents,
        origin: row.origin_deposits_json == null ? null : {
            originGrossCents: row.origin_gross_cents,
            originRedeemableCents: row.origin_redeemable_cents,
            deposits: JSON.parse(row.origin_deposits_json),
            cycleAfterSaleId: row.cycle_after_sale_id,
            cycleAfterSessionId: row.cycle_after_session_id,
        },
        balanceAfterCents: row.balance_after_cents,
        kind: row.withdrawal_kind,
        availablePrizeCents: row.available_prize_cents,
        remainingCapitalCents: row.remaining_capital_cents,
        priorRefundCents: row.prior_refund_cents,
        priorPrizeCents: row.prior_prize_cents,
        priorFederalCents: row.prior_federal_cents,
        priorStateCents: row.prior_state_cents,
        priorNetPaidCents: row.prior_net_paid_cents,
        fiscalProfileId: row.fiscal_profile_id ?? null,
    });
}

export function getStoredWithdrawal(database, saleId) {
    return storedWithdrawal(database.prepare("SELECT * FROM sale_withdrawal_breakdown WHERE sale_id=?").get(saleId));
}

export function listWithdrawals(database) {
    return database.prepare("SELECT * FROM sale_withdrawal_breakdown").all().map(row => ({ saleId: row.sale_id, ...storedWithdrawal(row) }));
}
