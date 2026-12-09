import reportDatabase from "../audit/auditReportContext.js";
import { formatRatePercent } from "./fiscalCatalog.js";
import { calculateOperatorPeriodObligations } from "./fiscalCalculation.engine.js";
import { fiscalError } from "./fiscalConfig.service.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value, label) {
    if (typeof value !== "string" || !DATE_RE.test(value.trim())) {
        throw fiscalError(400, "FISCAL_REPORT_DATE_INVALID", `${label} debe usar el formato YYYY-MM-DD.`);
    }
    const clean = value.trim();
    const parsed = new Date(`${clean}T12:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== clean) {
        throw fiscalError(400, "FISCAL_REPORT_DATE_INVALID", `${label} no es una fecha válida.`);
    }
    return clean;
}

function validateReportRange({ startDate, endDate }) {
    const start = parseDate(startDate, "Fecha inicial");
    const end = parseDate(endDate, "Fecha final");
    if (start > end) {
        throw fiscalError(400, "FISCAL_REPORT_RANGE_INVALID", "La fecha inicial no puede ser posterior a la final.");
    }
    const days = Math.round((new Date(`${end}T12:00:00Z`) - new Date(`${start}T12:00:00Z`)) / 86400000);
    if (days > 366) {
        throw fiscalError(400, "FISCAL_REPORT_RANGE_TOO_LONG", "El reporte fiscal admite un rango máximo de 366 días.");
    }
    return { startDate: start, endDate: end };
}

function centsToMoney(cents) {
    return Math.round(Number(cents || 0)) / 100;
}

function loadProfileWithConcepts(database, profileId) {
    const profile = database.prepare("SELECT * FROM fiscal_profiles WHERE id = ?").get(profileId);
    if (!profile) return null;
    const concepts = database.prepare(`
        SELECT * FROM fiscal_tax_concepts
        WHERE fiscal_profile_id = ?
        ORDER BY display_order ASC, id ASC
    `).all(profileId);
    return { ...profile, concepts };
}

function resolveProfileIdForDate(database, businessDate, assessedProfileByDate) {
    const assessed = assessedProfileByDate.get(businessDate);
    if (assessed) return assessed;
    const active = database.prepare(`
        SELECT id FROM fiscal_profiles
        WHERE status = 'active'
          AND valid_from_date <= ?
          AND (valid_until_date IS NULL OR valid_until_date >= ?)
        ORDER BY version DESC, id DESC
        LIMIT 1
    `).pluck().get(businessDate, businessDate);
    if (active) return active;
    const archived = database.prepare(`
        SELECT id FROM fiscal_profiles
        WHERE status = 'archived'
          AND valid_from_date <= ?
          AND (valid_until_date IS NULL OR valid_until_date >= ?)
        ORDER BY version DESC, id DESC
        LIMIT 1
    `).pluck().get(businessDate, businessDate);
    return archived ?? null;
}

/**
 * Construye el reporte fiscal completo leyendo exclusivamente de reportDatabase
 * (Base A en producción, Base B proyectada en auditoría) sin alterar importes.
 */
export function getFiscalReport(query, { source = "A", auditMetadata = null } = {}) {
    const { startDate, endDate } = validateReportRange(query || {});
    const database = reportDatabase;

    // 1. Resumen de ventas activas y canceladas por fecha operativa (en centavos enteros).
    const dailySales = database.prepare(`
        SELECT
            s.business_date,
            COUNT(CASE WHEN s.status = 'active' THEN 1 END) AS active_sales_count,
            COUNT(CASE WHEN s.status = 'cancelled' THEN 1 END) AS cancelled_sales_count,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND(COALESCE(s.efectivo, 0) * 100) AS INTEGER) ELSE 0 END), 0) AS efectivo_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND(COALESCE(s.tarjeta, 0) * 100) AS INTEGER) ELSE 0 END), 0) AS tarjeta_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND(COALESCE(s.dolares, 0) * 100) AS INTEGER) ELSE 0 END), 0) AS dolares_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND(COALESCE(s.reposicion_tarjeta, 0) * 100) AS INTEGER) ELSE 0 END), 0) AS replacement_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND(COALESCE(s.fondo, 0) * 100) AS INTEGER) ELSE 0 END), 0) AS sale_fondo_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN CAST(ROUND((COALESCE(s.pago, 0) + COALESCE(s.jackpot, 0)) * 100) AS INTEGER) ELSE 0 END), 0) AS withdrawals_gross_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(d.gross_cents, 0) ELSE 0 END), 0) AS deposit_breakdown_gross_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(d.reserve_cents, 0) ELSE 0 END), 0) AS commercial_reserve_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(d.fiscal_withheld_cents, 0) ELSE 0 END), 0) AS deposit_fiscal_withheld_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(d.credited_cents, d.custody_cents, 0) ELSE 0 END), 0) AS deposit_credited_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.refund_cents, 0) ELSE 0 END), 0) AS withdrawal_refund_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.prize_cents, 0) ELSE 0 END), 0) AS withdrawal_prize_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.federal_cents, 0) ELSE 0 END), 0) AS withdrawal_federal_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.state_cents, 0) ELSE 0 END), 0) AS withdrawal_state_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.other_tax_cents, 0) ELSE 0 END), 0) AS withdrawal_other_tax_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.assumed_tax_cents, 0) ELSE 0 END), 0) AS withdrawal_assumed_tax_cents,
            COALESCE(SUM(CASE WHEN s.status = 'active' THEN COALESCE(w.unclassified_cents, CAST(ROUND((COALESCE(s.pago, 0) + COALESCE(s.jackpot, 0)) * 100) AS INTEGER)) ELSE 0 END), 0) AS withdrawal_unclassified_cents
        FROM sales s
        LEFT JOIN sale_deposit_breakdown d ON d.sale_id = s.id
        LEFT JOIN sale_withdrawal_breakdown w ON w.sale_id = s.id
        WHERE s.business_date BETWEEN ? AND ?
        GROUP BY s.business_date
        ORDER BY s.business_date ASC
    `).all(startDate, endDate);

    const dailyFunds = database.prepare(`
        SELECT business_date, COALESCE(SUM(amount_cents), 0) AS fund_cents
        FROM cashier_fund_movements
        WHERE business_date BETWEEN ? AND ?
        GROUP BY business_date
    `).all(startDate, endDate);
    const fundsByDate = new Map(dailyFunds.map((row) => [row.business_date, Number(row.fund_cents || 0)]));

    const dailySessions = database.prepare(`
        SELECT
            business_date,
            COALESCE(SUM(CAST(ROUND(COALESCE(coin_in_amount, 0) * 100) AS INTEGER)), 0) AS coin_in_cents,
            COALESCE(SUM(CAST(ROUND(COALESCE(coin_out_amount, 0) * 100) AS INTEGER)), 0) AS coin_out_cents,
            COALESCE(SUM(CAST(ROUND(COALESCE(machine_win, 0) * 100) AS INTEGER)), 0) AS machine_win_cents
        FROM machine_sessions
        WHERE business_date BETWEEN ? AND ?
          AND status = 'completed'
        GROUP BY business_date
    `).all(startDate, endDate);
    const sessionsByDate = new Map(dailySessions.map((row) => [row.business_date, row]));

    // 2. Asientos fiscales reales persistidos en A (y proyectados 1:1 en B).
    const assessments = database.prepare(`
        SELECT * FROM sale_fiscal_assessments
        WHERE business_date BETWEEN ? AND ?
        ORDER BY business_date ASC, sale_id ASC, id ASC
    `).all(startDate, endDate);

    const assessmentIds = assessments.map((row) => row.id);
    const taxLines = assessmentIds.length
        ? database.prepare(`
            SELECT l.*, a.business_date, a.fiscal_profile_id, a.fiscal_profile_version, a.fiscal_profile_name, a.entity_code
            FROM sale_fiscal_tax_lines l
            JOIN sale_fiscal_assessments a ON a.id = l.assessment_id
            WHERE a.business_date BETWEEN ? AND ?
            ORDER BY a.business_date ASC, l.id ASC
        `).all(startDate, endDate)
        : [];
    const linesByAssessment = new Map();
    for (const line of taxLines) {
        if (!linesByAssessment.has(line.assessment_id)) linesByAssessment.set(line.assessment_id, []);
        linesByAssessment.get(line.assessment_id).push(line);
    }

    // 3. Agrupación de impuestos del participante (originales, anulaciones compensatorias y neto real).
    const participantGroupMap = new Map();
    for (const line of taxLines) {
        const key = [
            line.fiscal_profile_id,
            line.fiscal_profile_version,
            line.concept_code,
            line.rate_bps,
            line.settlement_mode,
        ].join(":");
        let entry = participantGroupMap.get(key);
        if (!entry) {
            entry = {
                profileId: line.fiscal_profile_id,
                profileVersion: line.fiscal_profile_version,
                profileName: line.fiscal_profile_name,
                entityCode: line.entity_code,
                conceptCode: line.concept_code,
                conceptName: line.concept_name,
                jurisdiction: line.jurisdiction,
                taxpayerRole: line.taxpayer_role,
                eventType: line.event_type,
                taxableBaseType: line.taxable_base_type,
                causationMoment: line.causation_moment,
                settlementMode: line.settlement_mode,
                rateBps: line.rate_bps,
                rateLabel: formatRatePercent(line.rate_bps),
                legalReference: line.legal_reference,
                originalOperations: 0,
                reversalOperations: 0,
                originalBaseCents: 0,
                reversalBaseCents: 0,
                netBaseCents: 0,
                causedCents: 0,
                withheldCents: 0,
                assumedByOperatorCents: 0,
            };
            participantGroupMap.set(key, entry);
        }
        if (line.entry_kind === "original") {
            entry.originalOperations += 1;
            entry.originalBaseCents += line.taxable_base_cents;
        } else {
            entry.reversalOperations += 1;
            entry.reversalBaseCents += line.taxable_base_cents;
        }
        entry.netBaseCents += line.taxable_base_cents;
        entry.causedCents += line.caused_cents;
        entry.withheldCents += line.withheld_cents;
        entry.assumedByOperatorCents += line.assumed_by_operator_cents;
    }

    const participantTaxes = [...participantGroupMap.values()].map((entry) => ({
        ...entry,
        originalBase: centsToMoney(entry.originalBaseCents),
        reversalBase: centsToMoney(entry.reversalBaseCents),
        netBase: centsToMoney(entry.netBaseCents),
        caused: centsToMoney(entry.causedCents),
        withheld: centsToMoney(entry.withheldCents),
        assumedByOperator: centsToMoney(entry.assumedByOperatorCents),
    }));

    // 4. Conciliación diaria y acumulada.
    const assessedByDate = new Map();
    const assessedProfileByDate = new Map();
    let reversalDepositGrossCents = 0;
    let reversalWithdrawalGrossCents = 0;
    let reversalWithheldTaxCents = 0;
    let reversalAssumedTaxCents = 0;
    let fiscalDepositAssumedCents = 0;
    let fiscalDepositWithheldFromAssessmentsCents = 0;
    let fiscalWithdrawalWithheldFromAssessmentsCents = 0;
    let fiscalWithdrawalAssumedFromAssessmentsCents = 0;

    for (const row of assessments) {
        if (!assessedByDate.has(row.business_date)) {
            assessedByDate.set(row.business_date, {
                profiles: new Set(),
                depositAssumedCents: 0,
                withdrawalAssumedCents: 0,
                reversalsCount: 0,
                reversalTaxCents: 0,
            });
        }
        const bucket = assessedByDate.get(row.business_date);
        bucket.profiles.add(`${row.fiscal_profile_name} v${row.fiscal_profile_version}`);
        if (row.entry_kind === "original") {
            assessedProfileByDate.set(row.business_date, row.fiscal_profile_id);
        } else {
            bucket.reversalsCount += 1;
            bucket.reversalTaxCents += row.withheld_tax_cents;
            reversalWithheldTaxCents += row.withheld_tax_cents;
            reversalAssumedTaxCents += row.assumed_by_operator_cents;
            if (row.operation_type === "deposit") reversalDepositGrossCents += row.gross_cents;
            else reversalWithdrawalGrossCents += row.gross_cents;
        }
        if (row.operation_type === "deposit") {
            bucket.depositAssumedCents += row.assumed_by_operator_cents;
            fiscalDepositAssumedCents += row.assumed_by_operator_cents;
            fiscalDepositWithheldFromAssessmentsCents += row.withheld_tax_cents;
        } else {
            bucket.withdrawalAssumedCents += row.assumed_by_operator_cents;
            fiscalWithdrawalAssumedFromAssessmentsCents += row.assumed_by_operator_cents;
            fiscalWithdrawalWithheldFromAssessmentsCents += row.withheld_tax_cents;
        }
    }

    const allDates = [...new Set([
        ...dailySales.map((r) => r.business_date),
        ...dailyFunds.map((r) => r.business_date),
        ...dailySessions.map((r) => r.business_date),
        ...assessments.map((r) => r.business_date),
    ])].sort();
    const salesByDate = new Map(dailySales.map((row) => [row.business_date, row]));

    const totalsCents = {
        activeSalesCount: 0,
        cancelledSalesCount: 0,
        efectivoCents: 0,
        tarjetaCents: 0,
        dolaresCents: 0,
        depositsGrossCents: 0,
        depositBreakdownGrossCents: 0,
        replacementCents: 0,
        fundCents: 0,
        commercialReserveCents: 0,
        depositFiscalWithheldCents: 0,
        depositFiscalAssumedCents: fiscalDepositAssumedCents,
        depositCreditedCents: 0,
        withdrawalsGrossCents: 0,
        withdrawalRefundCents: 0,
        withdrawalPrizeCents: 0,
        withdrawalFederalCents: 0,
        withdrawalStateCents: 0,
        withdrawalOtherTaxCents: 0,
        withdrawalTaxWithheldCents: 0,
        withdrawalAssumedTaxCents: 0,
        withdrawalUnclassifiedCents: 0,
        withdrawalNetPaidCents: 0,
        coinInCents: 0,
        coinOutCents: 0,
        machineWinCents: 0,
        enCajaCents: 0,
    };

    const byDate = [];
    const operatorBucketsByProfile = new Map();

    for (const date of allDates) {
        const s = salesByDate.get(date) || {};
        const sess = sessionsByDate.get(date) || {};
        const assess = assessedByDate.get(date);
        const fundCents = (s.sale_fondo_cents || 0) + (fundsByDate.get(date) || 0);
        const efectivoCents = s.efectivo_cents || 0;
        const tarjetaCents = s.tarjeta_cents || 0;
        const dolaresCents = s.dolares_cents || 0;
        const depositsGrossCents = efectivoCents + tarjetaCents + dolaresCents;
        const replacementCents = s.replacement_cents || 0;
        const commercialReserveCents = s.commercial_reserve_cents || 0;
        const depositFiscalWithheldCents = s.deposit_fiscal_withheld_cents || 0;
        const depositCreditedCents = s.deposit_credited_cents || 0;
        const withdrawalsGrossCents = s.withdrawals_gross_cents || 0;
        const withdrawalRefundCents = s.withdrawal_refund_cents || 0;
        const withdrawalPrizeCents = s.withdrawal_prize_cents || 0;
        const withdrawalFederalCents = s.withdrawal_federal_cents || 0;
        const withdrawalStateCents = s.withdrawal_state_cents || 0;
        const withdrawalOtherTaxCents = s.withdrawal_other_tax_cents || 0;
        const withdrawalTaxWithheldCents = withdrawalFederalCents + withdrawalStateCents + withdrawalOtherTaxCents;
        const withdrawalAssumedTaxCents = s.withdrawal_assumed_tax_cents || 0;
        const withdrawalUnclassifiedCents = s.withdrawal_unclassified_cents || 0;
        const withdrawalNetPaidCents = withdrawalsGrossCents - withdrawalTaxWithheldCents;
        const coinInCents = sess.coin_in_cents || 0;
        const coinOutCents = sess.coin_out_cents || 0;
        const machineWinCents = sess.machine_win_cents || 0;
        const enCajaCents = fundCents + efectivoCents + dolaresCents + replacementCents - withdrawalsGrossCents + withdrawalTaxWithheldCents;

        totalsCents.activeSalesCount += s.active_sales_count || 0;
        totalsCents.cancelledSalesCount += s.cancelled_sales_count || 0;
        totalsCents.efectivoCents += efectivoCents;
        totalsCents.tarjetaCents += tarjetaCents;
        totalsCents.dolaresCents += dolaresCents;
        totalsCents.depositsGrossCents += depositsGrossCents;
        totalsCents.depositBreakdownGrossCents += s.deposit_breakdown_gross_cents || 0;
        totalsCents.replacementCents += replacementCents;
        totalsCents.fundCents += fundCents;
        totalsCents.commercialReserveCents += commercialReserveCents;
        totalsCents.depositFiscalWithheldCents += depositFiscalWithheldCents;
        totalsCents.depositCreditedCents += depositCreditedCents;
        totalsCents.withdrawalsGrossCents += withdrawalsGrossCents;
        totalsCents.withdrawalRefundCents += withdrawalRefundCents;
        totalsCents.withdrawalPrizeCents += withdrawalPrizeCents;
        totalsCents.withdrawalFederalCents += withdrawalFederalCents;
        totalsCents.withdrawalStateCents += withdrawalStateCents;
        totalsCents.withdrawalOtherTaxCents += withdrawalOtherTaxCents;
        totalsCents.withdrawalTaxWithheldCents += withdrawalTaxWithheldCents;
        totalsCents.withdrawalAssumedTaxCents += withdrawalAssumedTaxCents;
        totalsCents.withdrawalUnclassifiedCents += withdrawalUnclassifiedCents;
        totalsCents.withdrawalNetPaidCents += withdrawalNetPaidCents;
        totalsCents.coinInCents += coinInCents;
        totalsCents.coinOutCents += coinOutCents;
        totalsCents.machineWinCents += machineWinCents;
        totalsCents.enCajaCents += enCajaCents;

        const profileIdForDay = resolveProfileIdForDate(database, date, assessedProfileByDate);
        if (profileIdForDay != null) {
            let opBucket = operatorBucketsByProfile.get(profileIdForDay);
            if (!opBucket) {
                opBucket = {
                    profileId: profileIdForDay,
                    dates: [],
                    grossDepositsCents: 0,
                    withdrawalsGrossCents: 0,
                    prizesPaidCents: 0,
                    coinInCents: 0,
                    coinOutCents: 0,
                    machineWinCents: 0,
                };
                operatorBucketsByProfile.set(profileIdForDay, opBucket);
            }
            opBucket.dates.push(date);
            opBucket.grossDepositsCents += depositsGrossCents;
            opBucket.withdrawalsGrossCents += withdrawalsGrossCents;
            opBucket.prizesPaidCents += withdrawalPrizeCents;
            opBucket.coinInCents += coinInCents;
            opBucket.coinOutCents += coinOutCents;
            opBucket.machineWinCents += machineWinCents;
        }

        byDate.push({
            businessDate: date,
            profilesApplied: assess ? [...assess.profiles] : [],
            activeSalesCount: s.active_sales_count || 0,
            cancelledSalesCount: s.cancelled_sales_count || 0,
            depositsGross: centsToMoney(depositsGrossCents),
            commercialReserve: centsToMoney(commercialReserveCents),
            depositFiscalWithheld: centsToMoney(depositFiscalWithheldCents),
            depositFiscalAssumed: centsToMoney(assess?.depositAssumedCents || 0),
            depositCredited: centsToMoney(depositCreditedCents),
            withdrawalsGross: centsToMoney(withdrawalsGrossCents),
            withdrawalRefund: centsToMoney(withdrawalRefundCents),
            withdrawalPrize: centsToMoney(withdrawalPrizeCents),
            withdrawalTaxWithheld: centsToMoney(withdrawalTaxWithheldCents),
            withdrawalAssumedTax: centsToMoney(withdrawalAssumedTaxCents),
            withdrawalNetPaid: centsToMoney(withdrawalNetPaidCents),
            enCaja: centsToMoney(enCajaCents),
            reversalsCount: assess?.reversalsCount || 0,
        });
    }

    // 5. Disminuciones fiscales documentadas del periodo (aprobadas + revocadas para transparencia).
    const deductionsInPeriod = database.prepare(`
        SELECT d.*, p.name AS profile_name, p.version AS profile_version
        FROM fiscal_deductions d
        JOIN fiscal_profiles p ON p.id = d.fiscal_profile_id
        WHERE d.period_end_date >= ? AND d.period_start_date <= ?
          AND d.status IN ('approved', 'revoked')
        ORDER BY d.period_start_date ASC, d.id ASC
    `).all(startDate, endDate);

    // 6. Obligaciones propias del operador, separadas por perfil vigente en cada fecha del periodo.
    const operatorObligationsByProfile = [];
    let operatorTotalGrossTaxCents = 0;
    let operatorTotalAppliedBaseDeductionsCents = 0;
    let operatorTotalAppliedTaxCreditsCents = 0;
    let operatorTotalNetTaxDueCents = 0;

    const profilesUsedMap = new Map();
    for (const [profileId, bucket] of operatorBucketsByProfile.entries()) {
        const profile = loadProfileWithConcepts(database, profileId);
        if (!profile) continue;
        profilesUsedMap.set(profile.id, {
            id: profile.id,
            code: profile.code,
            name: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            version: profile.version,
            status: profile.status,
            validFromDate: profile.valid_from_date,
            validUntilDate: profile.valid_until_date,
        });
        const approvedForProfile = deductionsInPeriod.filter(
            (item) => item.fiscal_profile_id === profile.id && item.status === "approved",
        );
        const computed = calculateOperatorPeriodObligations({
            metrics: bucket,
            profile,
            approvedDeductions: approvedForProfile,
        });
        operatorTotalGrossTaxCents += computed.totals.grossTaxCents;
        operatorTotalAppliedBaseDeductionsCents += computed.totals.appliedBaseDeductionsCents;
        operatorTotalAppliedTaxCreditsCents += computed.totals.appliedTaxCreditsCents;
        operatorTotalNetTaxDueCents += computed.totals.netTaxDueCents;
        operatorObligationsByProfile.push({
            profileId: profile.id,
            profileVersion: profile.version,
            profileName: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            datesCovered: bucket.dates,
            metrics: {
                grossDeposits: centsToMoney(bucket.grossDepositsCents),
                withdrawalsGross: centsToMoney(bucket.withdrawalsGrossCents),
                prizesPaid: centsToMoney(bucket.prizesPaidCents),
                coinIn: centsToMoney(bucket.coinInCents),
                coinOut: centsToMoney(bucket.coinOutCents),
                machineWin: centsToMoney(bucket.machineWinCents),
                netGamingRevenue: centsToMoney(Math.max(0, bucket.grossDepositsCents - bucket.withdrawalsGrossCents)),
            },
            items: computed.items.map((item) => ({
                ...item,
                grossBase: centsToMoney(item.grossBaseCents),
                appliedBaseDeductions: centsToMoney(item.appliedBaseDeductionsCents),
                adjustedBase: centsToMoney(item.adjustedBaseCents),
                grossTax: centsToMoney(item.grossTaxCents),
                appliedTaxCredits: centsToMoney(item.appliedTaxCreditsCents),
                netTaxDue: centsToMoney(item.netTaxDueCents),
            })),
            totals: {
                grossTax: centsToMoney(computed.totals.grossTaxCents),
                appliedBaseDeductions: centsToMoney(computed.totals.appliedBaseDeductionsCents),
                appliedTaxCredits: centsToMoney(computed.totals.appliedTaxCreditsCents),
                netTaxDue: centsToMoney(computed.totals.netTaxDueCents),
            },
        });
    }

    // Incluir cualquier perfil aplicado en asientos que no estuviera en el mapa de arriba.
    for (const row of assessments) {
        if (!profilesUsedMap.has(row.fiscal_profile_id)) {
            const p = database.prepare("SELECT * FROM fiscal_profiles WHERE id = ?").get(row.fiscal_profile_id);
            if (p) {
                profilesUsedMap.set(p.id, {
                    id: p.id,
                    code: p.code,
                    name: p.name,
                    entityCode: p.entity_code,
                    entityName: p.entity_name,
                    version: p.version,
                    status: p.status,
                    validFromDate: p.valid_from_date,
                    validUntilDate: p.valid_until_date,
                });
            }
        }
    }

    // 7. Detalle de asientos fiscales (folios originales y anulaciones compensatorias).
    const operations = assessments.map((row) => ({
        assessmentId: row.id,
        saleId: row.sale_id,
        entryKind: row.entry_kind,
        reversesAssessmentId: row.reverses_assessment_id,
        operationType: row.operation_type,
        businessDate: row.business_date,
        profileId: row.fiscal_profile_id,
        profileVersion: row.fiscal_profile_version,
        profileName: row.fiscal_profile_name,
        entityCode: row.entity_code,
        entityName: row.entity_name,
        actorName: row.actor_name,
        paymentMethodSummary: row.payment_method_summary,
        reason: row.reason,
        createdAt: row.created_at,
        gross: centsToMoney(row.gross_cents),
        taxableBase: centsToMoney(row.taxable_base_cents),
        refund: centsToMoney(row.refund_cents),
        prize: centsToMoney(row.prize_cents),
        causedTax: centsToMoney(row.caused_tax_cents),
        withheldTax: centsToMoney(row.withheld_tax_cents),
        assumedByOperator: centsToMoney(row.assumed_by_operator_cents),
        clientNet: centsToMoney(row.client_net_cents),
        lines: (linesByAssessment.get(row.id) || []).map((line) => ({
            conceptCode: line.concept_code,
            conceptName: line.concept_name,
            jurisdiction: line.jurisdiction,
            rateBps: line.rate_bps,
            rateLabel: formatRatePercent(line.rate_bps),
            settlementMode: line.settlement_mode,
            taxableBase: centsToMoney(line.taxable_base_cents),
            caused: centsToMoney(line.caused_cents),
            withheld: centsToMoney(line.withheld_cents),
            assumedByOperator: centsToMoney(line.assumed_by_operator_cents),
        })),
    }));

    const totalParticipantWithheldCents = totalsCents.depositFiscalWithheldCents + totalsCents.withdrawalTaxWithheldCents;
    const totalParticipantAssumedCents = fiscalDepositAssumedCents + totalsCents.withdrawalAssumedTaxCents;
    const expectedCashDrawerCents = totalsCents.fundCents + totalsCents.efectivoCents + totalsCents.dolaresCents
        + totalsCents.replacementCents - totalsCents.withdrawalNetPaidCents;

    const depositTaxParityOk = totalsCents.depositFiscalWithheldCents === fiscalDepositWithheldFromAssessmentsCents;
    const depositGrossParityOk = totalsCents.depositsGrossCents >= totalsCents.depositBreakdownGrossCents;
    const cashDrawerParityOk = totalsCents.enCajaCents === expectedCashDrawerCents;
    const withdrawalSumParityOk = totalsCents.withdrawalsGrossCents
        === (totalsCents.withdrawalRefundCents + totalsCents.withdrawalPrizeCents + totalsCents.withdrawalUnclassifiedCents);

    return {
        source,
        ...(auditMetadata ? { audit: auditMetadata } : {}),
        period: { startDate, endDate },
        profilesApplied: [...profilesUsedMap.values()],
        reconciliation: {
            activeSalesCount: totalsCents.activeSalesCount,
            cancelledSalesCount: totalsCents.cancelledSalesCount,
            efectivo: centsToMoney(totalsCents.efectivoCents),
            tarjeta: centsToMoney(totalsCents.tarjetaCents),
            dolares: centsToMoney(totalsCents.dolaresCents),
            depositsGross: centsToMoney(totalsCents.depositsGrossCents),
            replacementFees: centsToMoney(totalsCents.replacementCents),
            cashierFunds: centsToMoney(totalsCents.fundCents),
            commercialReserve: centsToMoney(totalsCents.commercialReserveCents),
            depositFiscalWithheld: centsToMoney(totalsCents.depositFiscalWithheldCents),
            depositFiscalAssumed: centsToMoney(totalsCents.depositFiscalAssumedCents),
            depositCredited: centsToMoney(totalsCents.depositCreditedCents),
            withdrawalsGross: centsToMoney(totalsCents.withdrawalsGrossCents),
            withdrawalRefund: centsToMoney(totalsCents.withdrawalRefundCents),
            withdrawalPrize: centsToMoney(totalsCents.withdrawalPrizeCents),
            withdrawalFederalWithheld: centsToMoney(totalsCents.withdrawalFederalCents),
            withdrawalStateWithheld: centsToMoney(totalsCents.withdrawalStateCents),
            withdrawalOtherWithheld: centsToMoney(totalsCents.withdrawalOtherTaxCents),
            withdrawalTaxWithheld: centsToMoney(totalsCents.withdrawalTaxWithheldCents),
            withdrawalAssumedTax: centsToMoney(totalsCents.withdrawalAssumedTaxCents),
            withdrawalUnclassified: centsToMoney(totalsCents.withdrawalUnclassifiedCents),
            withdrawalNetPaid: centsToMoney(totalsCents.withdrawalNetPaidCents),
            totalParticipantWithheld: centsToMoney(totalParticipantWithheldCents),
            totalParticipantAssumedByOperator: centsToMoney(totalParticipantAssumedCents),
            operatorObligationsGross: centsToMoney(operatorTotalGrossTaxCents),
            operatorApprovedDeductionsBase: centsToMoney(operatorTotalAppliedBaseDeductionsCents),
            operatorApprovedCreditsTax: centsToMoney(operatorTotalAppliedTaxCreditsCents),
            operatorObligationsNet: centsToMoney(operatorTotalNetTaxDueCents),
            enCaja: centsToMoney(totalsCents.enCajaCents),
            cancellations: {
                reversalDepositGross: centsToMoney(reversalDepositGrossCents),
                reversalWithdrawalGross: centsToMoney(reversalWithdrawalGrossCents),
                reversalWithheldTax: centsToMoney(reversalWithheldTaxCents),
                reversalAssumedTax: centsToMoney(reversalAssumedTaxCents),
                reversalAssessmentsCount: assessments.filter((row) => row.entry_kind === "cancellation_reversal").length,
            },
            gameActivity: {
                coinIn: centsToMoney(totalsCents.coinInCents),
                coinOut: centsToMoney(totalsCents.coinOutCents),
                machineWin: centsToMoney(totalsCents.machineWinCents),
            },
        },
        parityChecks: {
            allPassed: depositTaxParityOk && depositGrossParityOk && cashDrawerParityOk && withdrawalSumParityOk,
            depositTaxParityOk,
            depositGrossParityOk,
            cashDrawerParityOk,
            withdrawalSumParityOk,
            fiscalAssessmentsCount: assessments.length,
            fiscalWithdrawalWithheldFromAssessments: centsToMoney(fiscalWithdrawalWithheldFromAssessmentsCents),
            fiscalWithdrawalAssumedFromAssessments: centsToMoney(fiscalWithdrawalAssumedFromAssessmentsCents),
        },
        participantTaxes,
        operatorObligations: {
            notice: "Estimación de obligaciones propias del operador a partir de la actividad registrada del periodo y el perfil vigente. Separada de las retenciones y saldos de clientes. Antes de declarar, concilia la base legal completa, incluidos los beneficios promocionales cuando correspondan, los premios y las devoluciones efectivamente registrados, y los acreditamientos autorizados.",
            byProfile: operatorObligationsByProfile,
            totals: {
                grossTax: centsToMoney(operatorTotalGrossTaxCents),
                appliedBaseDeductions: centsToMoney(operatorTotalAppliedBaseDeductionsCents),
                appliedTaxCredits: centsToMoney(operatorTotalAppliedTaxCreditsCents),
                netTaxDue: centsToMoney(operatorTotalNetTaxDueCents),
            },
        },
        deductions: deductionsInPeriod.map((row) => ({
            id: row.id,
            fiscalProfileId: row.fiscal_profile_id,
            profileName: row.profile_name,
            profileVersion: row.profile_version,
            conceptCode: row.concept_code,
            kind: row.kind,
            appliesTo: row.applies_to,
            businessDate: row.business_date,
            periodStartDate: row.period_start_date,
            periodEndDate: row.period_end_date,
            amount: centsToMoney(row.amount_cents),
            legalBasis: row.legal_basis,
            documentReference: row.document_reference,
            description: row.description,
            status: row.status,
            approvedAt: row.approved_at,
            approvalReason: row.approval_reason,
            revokedAt: row.revoked_at,
            revocationReason: row.revocation_reason,
        })),
        byDate,
        operations,
    };
}
