import { createHash } from "node:crypto";
import { effectiveCommercialReserveBps, formatRatePercent } from "./fiscalCatalog.js";

export const LEGACY_COMMERCIAL_POLICY = Object.freeze({
    id: null,
    version: null,
    code: "LEGACY-75-10",
    name: "Reserva comercial previa (10% sobre base interna 75%)",
    base_percent_bps: 7500,
    reserve_percent_bps: 1000,
    isLegacyDefault: true,
});

export function assertSafeCents(value, code = "FISCAL_AMOUNT_INVALID", { allowZero = true } = {}) {
    if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
        throw new Error(code);
    }
    return value;
}

export function assertValidRateBps(rateBps, code = "FISCAL_RATE_INVALID") {
    if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
        throw new Error(code);
    }
    return rateBps;
}

/**
 * Redondeo determinista medio hacia arriba al centavo entero usando BigInt.
 * rateBps representa puntos base (100 = 1.00%, 600 = 6.00%, 1000 = 10.00%, 5000 = 50.00%).
 */
export function percentBps(baseCents, rateBps) {
    assertSafeCents(baseCents, "FISCAL_BASE_INVALID");
    assertValidRateBps(rateBps, "FISCAL_RATE_INVALID");
    const result = (BigInt(baseCents) * BigInt(rateBps) + 5000n) / 10000n;
    if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("FISCAL_AMOUNT_OUT_OF_RANGE");
    }
    return Number(result);
}

export function sumMoneyToCents({ cash = 0, card = 0, dollars = 0 }) {
    const parts = [cash, card, dollars].map((value) => {
        const numeric = Number(value || 0);
        if (!Number.isFinite(numeric) || numeric < 0) {
            throw new Error("SALE_DEPOSIT_OUT_OF_RANGE");
        }
        const cents = Math.round(numeric * 100);
        if (!Number.isSafeInteger(cents)) {
            throw new Error("SALE_DEPOSIT_OUT_OF_RANGE");
        }
        return BigInt(cents);
    });
    const grossCents = parts[0] + parts[1] + parts[2];
    if (grossCents > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error("SALE_DEPOSIT_OUT_OF_RANGE");
    }
    return Number(grossCents);
}

/**
 * Calcula los impuestos legales del participante en una recarga / depósito.
 * Los conceptos del operador jamás se aplican ni muestran aquí.
 */
export function calculateDepositFiscal({ grossCents, profile }) {
    assertSafeCents(grossCents, "FISCAL_BASE_INVALID");
    if (!profile) {
        return null;
    }
    const concepts = [...(profile.concepts || [])]
        .filter((concept) => Number(concept.enabled) === 1
            && concept.taxpayer_role === "participant"
            && concept.event_type === "deposit")
        .sort((a, b) => (a.display_order - b.display_order) || ((a.id || 0) - (b.id || 0)));

    let causedTaxCents = 0;
    let withheldTaxCents = 0;
    let assumedByOperatorCents = 0;
    const lines = [];

    for (const concept of concepts) {
        const taxableBaseCents = grossCents;
        const causedCents = percentBps(taxableBaseCents, concept.rate_bps);
        const withheldCents = concept.settlement_mode === "withheld_from_client" ? causedCents : 0;
        const assumedCents = concept.settlement_mode === "assumed_by_operator" ? causedCents : 0;
        causedTaxCents += causedCents;
        withheldTaxCents += withheldCents;
        assumedByOperatorCents += assumedCents;
        lines.push({
            conceptCode: concept.code,
            conceptName: concept.name,
            jurisdiction: concept.jurisdiction,
            taxpayerRole: concept.taxpayer_role,
            eventType: concept.event_type,
            taxableBaseType: concept.taxable_base_type,
            causationMoment: concept.causation_moment,
            settlementMode: concept.settlement_mode,
            rateBps: concept.rate_bps,
            rateLabel: formatRatePercent(concept.rate_bps),
            taxableBaseCents,
            causedCents,
            withheldCents,
            assumedByOperatorCents: assumedCents,
            legalReference: concept.legal_reference || "",
        });
    }

    if (withheldTaxCents > grossCents) {
        throw new Error("FISCAL_WITHHOLDING_EXCEEDS_BASE");
    }

    return {
        operationType: "deposit",
        profileId: profile.id ?? null,
        profileVersion: profile.version ?? 1,
        profileName: profile.name,
        entityCode: profile.entity_code,
        entityName: profile.entity_name,
        grossCents,
        taxableBaseCents: grossCents,
        refundCents: 0,
        prizeCents: 0,
        causedTaxCents,
        withheldTaxCents,
        assumedByOperatorCents,
        clientNetCents: grossCents - withheldTaxCents,
        lines,
    };
}

/**
 * Calcula el desglose completo de una recarga combinando:
 * 1) Impuestos legales del perfil fiscal activo (si existe) — NUNCA alterados por la política comercial.
 * 2) Política comercial de acreditación activa (si existe), o reserva 0% cuando sólo hay perfil fiscal activo,
 *    o el esquema comercial previo (75% * 10% = 7.5%) cuando no hay ni política comercial ni perfil fiscal activos.
 */
export function calculateFullDepositBreakdown({
    cash = 0,
    card = 0,
    dollars = 0,
    commercialPolicy = null,
    fiscalProfile = null,
}) {
    const grossCents = sumMoneyToCents({ cash, card, dollars });
    const fiscal = fiscalProfile && grossCents > 0
        ? calculateDepositFiscal({ grossCents, profile: fiscalProfile })
        : null;
    const fiscalWithheldCents = fiscal?.withheldTaxCents ?? 0;
    const fiscalAssumedCents = fiscal?.assumedByOperatorCents ?? 0;

    let effectiveCommercial;
    let isLegacyDefault = false;
    if (commercialPolicy) {
        effectiveCommercial = {
            id: commercialPolicy.id ?? null,
            version: commercialPolicy.version ?? null,
            code: commercialPolicy.code,
            name: commercialPolicy.name,
            basePercentBps: commercialPolicy.base_percent_bps,
            reservePercentBps: commercialPolicy.reserve_percent_bps,
            effectiveReservePercentBps: effectiveCommercialReserveBps(
                commercialPolicy.base_percent_bps,
                commercialPolicy.reserve_percent_bps,
            ),
            isLegacyDefault: false,
        };
    } else if (fiscalProfile) {
        effectiveCommercial = {
            id: null,
            version: null,
            code: "FISCAL-NO-COMMERCIAL-RESERVE",
            name: "Sin reserva comercial (0%)",
            basePercentBps: 10000,
            reservePercentBps: 0,
            effectiveReservePercentBps: 0,
            isLegacyDefault: false,
        };
    } else {
        isLegacyDefault = true;
        effectiveCommercial = {
            id: null,
            version: null,
            code: LEGACY_COMMERCIAL_POLICY.code,
            name: LEGACY_COMMERCIAL_POLICY.name,
            basePercentBps: LEGACY_COMMERCIAL_POLICY.base_percent_bps,
            reservePercentBps: LEGACY_COMMERCIAL_POLICY.reserve_percent_bps,
            effectiveReservePercentBps: effectiveCommercialReserveBps(
                LEGACY_COMMERCIAL_POLICY.base_percent_bps,
                LEGACY_COMMERCIAL_POLICY.reserve_percent_bps,
            ),
            isLegacyDefault: true,
        };
    }

    const baseCents = percentBps(grossCents, effectiveCommercial.basePercentBps);
    const reserveCents = percentBps(baseCents, effectiveCommercial.reservePercentBps);
    if (reserveCents + fiscalWithheldCents > grossCents) {
        throw new Error("DEPOSIT_DEDUCTIONS_EXCEED_GROSS");
    }
    const custodyCents = baseCents - reserveCents;
    const componentCents = grossCents - baseCents;
    const creditedCents = grossCents - reserveCents - fiscalWithheldCents;
    const structured = Boolean(commercialPolicy || fiscalProfile);

    return {
        grossCents,
        baseCents,
        reserveCents,
        custodyCents,
        componentCents,
        fiscalWithheldCents,
        fiscalAssumedCents,
        creditedCents,
        playOnlyCents: null,
        fiscalProfileId: fiscalProfile?.id ?? null,
        commercialPolicyId: commercialPolicy?.id ?? null,
        commercialPolicyVersion: commercialPolicy?.version ?? null,
        commercialPolicy: effectiveCommercial,
        isLegacyDefault,
        structured,
        fiscal,
    };
}

export function depositPreviewFingerprint(breakdown, businessDate) {
    if (!breakdown) return null;
    const payload = [
        businessDate || null,
        breakdown.grossCents,
        breakdown.baseCents,
        breakdown.reserveCents,
        breakdown.fiscalWithheldCents,
        breakdown.fiscalAssumedCents,
        breakdown.creditedCents,
        breakdown.commercialPolicyId ?? null,
        breakdown.commercialPolicyVersion ?? null,
        breakdown.fiscalProfileId ?? null,
        breakdown.fiscal?.profileVersion ?? null,
    ];
    return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/**
 * Calcula las retenciones o impuestos asumidos sobre premios del participante.
 * Nunca incluye impuestos propios del operador.
 */
export function calculateWithdrawalFiscal({ grossCents, refundCents, prizeCents, verified, profile }) {
    assertSafeCents(grossCents, "FISCAL_BASE_INVALID");
    if (!verified) {
        return {
            grossCents,
            refundCents: 0,
            prizeCents: 0,
            federalCents: 0,
            stateCents: 0,
            otherTaxCents: 0,
            assumedTaxCents: 0,
            unclassifiedCents: grossCents,
            netCents: grossCents,
            fiscalProfileId: profile?.id ?? null,
            fiscal: null,
        };
    }
    assertSafeCents(refundCents, "FISCAL_BASE_INVALID");
    assertSafeCents(prizeCents, "FISCAL_BASE_INVALID");
    if (refundCents + prizeCents !== grossCents) {
        throw new Error("FISCAL_WITHDRAWAL_SUM_MISMATCH");
    }

    if (!profile) {
        // Comportamiento previo cuando aún no existe perfil fiscal activo validado.
        const federalCents = percentBps(prizeCents, 100);
        const stateCents = percentBps(prizeCents, 600);
        return {
            grossCents,
            refundCents,
            prizeCents,
            federalCents,
            stateCents,
            otherTaxCents: 0,
            assumedTaxCents: 0,
            unclassifiedCents: 0,
            netCents: grossCents - federalCents - stateCents,
            fiscalProfileId: null,
            fiscal: null,
        };
    }

    const concepts = [...(profile.concepts || [])]
        .filter((concept) => Number(concept.enabled) === 1
            && concept.taxpayer_role === "participant"
            && concept.event_type === "prize")
        .sort((a, b) => (a.display_order - b.display_order) || ((a.id || 0) - (b.id || 0)));

    let federalWithheldCents = 0;
    let stateWithheldCents = 0;
    let otherWithheldCents = 0;
    let totalCausedCents = 0;
    let totalWithheldCents = 0;
    let totalAssumedCents = 0;
    const lines = [];

    for (const concept of concepts) {
        const taxableBaseCents = prizeCents;
        const causedCents = percentBps(taxableBaseCents, concept.rate_bps);
        const withheldCents = concept.settlement_mode === "withheld_from_client" ? causedCents : 0;
        const assumedCents = concept.settlement_mode === "assumed_by_operator" ? causedCents : 0;

        totalCausedCents += causedCents;
        totalWithheldCents += withheldCents;
        totalAssumedCents += assumedCents;
        if (concept.jurisdiction === "federal") federalWithheldCents += withheldCents;
        else if (concept.jurisdiction === "state") stateWithheldCents += withheldCents;
        else otherWithheldCents += withheldCents;

        lines.push({
            conceptCode: concept.code,
            conceptName: concept.name,
            jurisdiction: concept.jurisdiction,
            taxpayerRole: concept.taxpayer_role,
            eventType: concept.event_type,
            taxableBaseType: concept.taxable_base_type,
            causationMoment: concept.causation_moment,
            settlementMode: concept.settlement_mode,
            rateBps: concept.rate_bps,
            rateLabel: formatRatePercent(concept.rate_bps),
            taxableBaseCents,
            causedCents,
            withheldCents,
            assumedByOperatorCents: assumedCents,
            legalReference: concept.legal_reference || "",
        });
    }

    if (totalWithheldCents > prizeCents) {
        throw new Error("FISCAL_WITHHOLDING_EXCEEDS_BASE");
    }

    const netCents = grossCents - totalWithheldCents;
    return {
        grossCents,
        refundCents,
        prizeCents,
        federalCents: federalWithheldCents,
        stateCents: stateWithheldCents,
        otherTaxCents: otherWithheldCents,
        assumedTaxCents: totalAssumedCents,
        unclassifiedCents: 0,
        netCents,
        fiscalProfileId: profile.id ?? null,
        fiscal: {
            operationType: "withdrawal",
            profileId: profile.id ?? null,
            profileVersion: profile.version ?? 1,
            profileName: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            grossCents,
            taxableBaseCents: prizeCents,
            refundCents,
            prizeCents,
            causedTaxCents: totalCausedCents,
            withheldTaxCents: totalWithheldCents,
            assumedByOperatorCents: totalAssumedCents,
            clientNetCents: netCents,
            lines,
        },
    };
}

function resolveOperatorBaseCents(taxableBaseType, metrics) {
    const grossDeposits = Math.max(0, Number(metrics.grossDepositsCents || 0));
    const withdrawalsGross = Math.max(0, Number(metrics.withdrawalsGrossCents || 0));
    const prizesPaid = Math.max(0, Number(metrics.prizesPaidCents || 0));
    const coinIn = Math.max(0, Number(metrics.coinInCents || 0));
    const machineWin = Number(metrics.machineWinCents || 0);
    switch (taxableBaseType) {
        case "operator_gross_deposits":
            return grossDeposits;
        case "operator_net_gaming_revenue":
            return Math.max(0, grossDeposits - withdrawalsGross);
        case "operator_coin_in":
            return coinIn;
        case "operator_machine_win":
            return Math.max(0, machineWin);
        case "operator_prizes_paid":
            return prizesPaid;
        default:
            throw new Error(`FISCAL_UNSUPPORTED_OPERATOR_BASE:${taxableBaseType}`);
    }
}

/**
 * Calcula obligaciones fiscales propias del operador para un periodo, separadas
 * por completo de las carteras y retenciones de clientes.
 * Aplica únicamente disminuciones legalmente aprobadas como renglones explícitos.
 */
export function calculateOperatorPeriodObligations({ metrics, profile, approvedDeductions = [] }) {
    if (!profile) {
        return {
            profileId: null,
            profileVersion: null,
            profileName: null,
            entityCode: null,
            entityName: null,
            items: [],
            totals: {
                grossTaxCents: 0,
                appliedBaseDeductionsCents: 0,
                appliedTaxCreditsCents: 0,
                netTaxDueCents: 0,
            },
        };
    }

    const concepts = [...(profile.concepts || [])]
        .filter((concept) => Number(concept.enabled) === 1
            && concept.taxpayer_role === "operator"
            && concept.event_type === "period_operator")
        .sort((a, b) => (a.display_order - b.display_order) || ((a.id || 0) - (b.id || 0)));

    const items = [];
    let totalGrossTaxCents = 0;
    let totalAppliedBaseDeductionsCents = 0;
    let totalAppliedTaxCreditsCents = 0;
    let totalNetTaxDueCents = 0;

    for (const concept of concepts) {
        const grossBaseCents = resolveOperatorBaseCents(concept.taxable_base_type, metrics);
        const matching = approvedDeductions.filter((item) => item.concept_code === concept.code && item.status === "approved");
        const requestedBaseDeductionsCents = matching
            .filter((item) => item.applies_to === "tax_base")
            .reduce((sum, item) => sum + Number(item.amount_cents || 0), 0);
        const appliedBaseDeductionsCents = Math.min(grossBaseCents, requestedBaseDeductionsCents);
        const adjustedBaseCents = grossBaseCents - appliedBaseDeductionsCents;
        const grossTaxCents = percentBps(adjustedBaseCents, concept.rate_bps);

        const requestedTaxCreditsCents = matching
            .filter((item) => item.applies_to === "tax_due")
            .reduce((sum, item) => sum + Number(item.amount_cents || 0), 0);
        const appliedTaxCreditsCents = Math.min(grossTaxCents, requestedTaxCreditsCents);
        const netTaxDueCents = grossTaxCents - appliedTaxCreditsCents;

        totalGrossTaxCents += grossTaxCents;
        totalAppliedBaseDeductionsCents += appliedBaseDeductionsCents;
        totalAppliedTaxCreditsCents += appliedTaxCreditsCents;
        totalNetTaxDueCents += netTaxDueCents;

        items.push({
            conceptCode: concept.code,
            conceptName: concept.name,
            jurisdiction: concept.jurisdiction,
            taxpayerRole: "operator",
            eventType: "period_operator",
            taxableBaseType: concept.taxable_base_type,
            causationMoment: concept.causation_moment,
            rateBps: concept.rate_bps,
            rateLabel: formatRatePercent(concept.rate_bps),
            grossBaseCents,
            requestedBaseDeductionsCents,
            appliedBaseDeductionsCents,
            adjustedBaseCents,
            grossTaxCents,
            requestedTaxCreditsCents,
            appliedTaxCreditsCents,
            netTaxDueCents,
            legalReference: concept.legal_reference || "",
            appliedDeductions: matching.map((item) => ({
                id: item.id,
                kind: item.kind,
                appliesTo: item.applies_to,
                amountCents: item.amount_cents,
                legalBasis: item.legal_basis,
                documentReference: item.document_reference,
                description: item.description,
                approvedAt: item.approved_at,
            })),
        });
    }

    return {
        profileId: profile.id ?? null,
        profileVersion: profile.version ?? 1,
        profileName: profile.name,
        entityCode: profile.entity_code,
        entityName: profile.entity_name,
        items,
        totals: {
            grossTaxCents: totalGrossTaxCents,
            appliedBaseDeductionsCents: totalAppliedBaseDeductionsCents,
            appliedTaxCreditsCents: totalAppliedTaxCreditsCents,
            netTaxDueCents: totalNetTaxDueCents,
        },
    };
}
