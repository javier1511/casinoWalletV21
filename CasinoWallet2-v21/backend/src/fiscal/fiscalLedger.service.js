import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { formatRatePercent } from "./fiscalCatalog.js";

export function formatPaymentMethodSummary({ efectivo = 0, tarjeta = 0, dolares = 0, pago = 0, jackpot = 0 } = {}, operationType = "deposit") {
    if (operationType === "deposit") {
        const methods = [];
        if (Number(efectivo) > 0) methods.push("Efectivo");
        if (Number(tarjeta) > 0) methods.push("Tarjeta");
        if (Number(dolares) > 0) methods.push("Dólares (MXN)");
        return methods.join(" + ") || "Caja";
    }
    const methods = [];
    if (Number(pago) > 0) methods.push("Pago en caja");
    if (Number(jackpot) > 0) methods.push("Jackpot");
    return methods.join(" + ") || "Pago en caja";
}

export function saveSaleFiscalAssessment({
    saleId,
    operationType,
    businessDate,
    calculation,
    actor,
    paymentMethodSummary = "",
    database = db,
}) {
    if (!calculation || !calculation.profileId) return null;
    const { timestamp } = getCurrentDateTime();
    const actorId = Number(actor?.id);
    const actorName = String(actor?.username || actor?.name || actorId || "sistema");

    const info = database.prepare(`
        INSERT INTO sale_fiscal_assessments (
            sale_id, entry_kind, reverses_assessment_id, operation_type, business_date,
            fiscal_profile_id, fiscal_profile_version, fiscal_profile_name,
            entity_code, entity_name, actor_id, actor_name,
            gross_cents, taxable_base_cents, refund_cents, prize_cents,
            caused_tax_cents, withheld_tax_cents, assumed_by_operator_cents, client_net_cents,
            payment_method_summary, reason, created_at
        ) VALUES (
            @saleId, 'original', NULL, @operationType, @businessDate,
            @profileId, @profileVersion, @profileName,
            @entityCode, @entityName, @actorId, @actorName,
            @grossCents, @taxableBaseCents, @refundCents, @prizeCents,
            @causedTaxCents, @withheldTaxCents, @assumedByOperatorCents, @clientNetCents,
            @paymentMethodSummary, NULL, @createdAt
        )
    `).run({
        saleId,
        operationType,
        businessDate,
        profileId: calculation.profileId,
        profileVersion: calculation.profileVersion,
        profileName: calculation.profileName,
        entityCode: calculation.entityCode,
        entityName: calculation.entityName,
        actorId,
        actorName,
        grossCents: calculation.grossCents,
        taxableBaseCents: calculation.taxableBaseCents,
        refundCents: calculation.refundCents ?? 0,
        prizeCents: calculation.prizeCents ?? 0,
        causedTaxCents: calculation.causedTaxCents,
        withheldTaxCents: calculation.withheldTaxCents,
        assumedByOperatorCents: calculation.assumedByOperatorCents,
        clientNetCents: calculation.clientNetCents,
        paymentMethodSummary,
        createdAt: timestamp,
    });

    const assessmentId = Number(info.lastInsertRowid);
    const insertLine = database.prepare(`
        INSERT INTO sale_fiscal_tax_lines (
            assessment_id, sale_id, entry_kind, concept_code, concept_name,
            jurisdiction, taxpayer_role, event_type, taxable_base_type,
            causation_moment, settlement_mode, rate_bps, taxable_base_cents,
            caused_cents, withheld_cents, assumed_by_operator_cents, legal_reference
        ) VALUES (
            @assessmentId, @saleId, 'original', @conceptCode, @conceptName,
            @jurisdiction, @taxpayerRole, @eventType, @taxableBaseType,
            @causationMoment, @settlementMode, @rateBps, @taxableBaseCents,
            @causedCents, @withheldCents, @assumedByOperatorCents, @legalReference
        )
    `);
    for (const line of calculation.lines || []) {
        insertLine.run({
            assessmentId,
            saleId,
            conceptCode: line.conceptCode,
            conceptName: line.conceptName,
            jurisdiction: line.jurisdiction,
            taxpayerRole: line.taxpayerRole,
            eventType: line.eventType,
            taxableBaseType: line.taxableBaseType,
            causationMoment: line.causationMoment,
            settlementMode: line.settlementMode,
            rateBps: line.rateBps,
            taxableBaseCents: line.taxableBaseCents,
            causedCents: line.causedCents,
            withheldCents: line.withheldCents,
            assumedByOperatorCents: line.assumedByOperatorCents,
            legalReference: line.legalReference || "",
        });
    }
    return assessmentId;
}

/**
 * Registra asientos fiscales compensatorios inmutables al anular legítimamente
 * una venta, sin borrar ni modificar los asientos originales ni los comprobantes.
 */
export function reverseSaleFiscalAssessments({ saleId, actor, reason, database = db }) {
    const originals = database.prepare(`
        SELECT * FROM sale_fiscal_assessments
        WHERE sale_id = ? AND entry_kind = 'original'
        ORDER BY id
    `).all(saleId);
    if (!originals.length) return [];

    const { timestamp } = getCurrentDateTime();
    const actorId = Number(actor?.id);
    const actorName = String(actor?.username || actor?.name || actorId || "sistema");
    const reversalIds = [];

    for (const original of originals) {
        const existing = database.prepare(`
            SELECT id FROM sale_fiscal_assessments
            WHERE sale_id = ? AND operation_type = ? AND entry_kind = 'cancellation_reversal'
        `).get(saleId, original.operation_type);
        if (existing) continue;

        const info = database.prepare(`
            INSERT INTO sale_fiscal_assessments (
                sale_id, entry_kind, reverses_assessment_id, operation_type, business_date,
                fiscal_profile_id, fiscal_profile_version, fiscal_profile_name,
                entity_code, entity_name, actor_id, actor_name,
                gross_cents, taxable_base_cents, refund_cents, prize_cents,
                caused_tax_cents, withheld_tax_cents, assumed_by_operator_cents, client_net_cents,
                payment_method_summary, reason, created_at
            ) VALUES (
                @saleId, 'cancellation_reversal', @reversesId, @operationType, @businessDate,
                @profileId, @profileVersion, @profileName,
                @entityCode, @entityName, @actorId, @actorName,
                @grossCents, @taxableBaseCents, @refundCents, @prizeCents,
                @causedTaxCents, @withheldTaxCents, @assumedByOperatorCents, @clientNetCents,
                @paymentMethodSummary, @reason, @createdAt
            )
        `).run({
            saleId,
            reversesId: original.id,
            operationType: original.operation_type,
            businessDate: original.business_date,
            profileId: original.fiscal_profile_id,
            profileVersion: original.fiscal_profile_version,
            profileName: original.fiscal_profile_name,
            entityCode: original.entity_code,
            entityName: original.entity_name,
            actorId,
            actorName,
            grossCents: -original.gross_cents,
            taxableBaseCents: -original.taxable_base_cents,
            refundCents: -original.refund_cents,
            prizeCents: -original.prize_cents,
            causedTaxCents: -original.caused_tax_cents,
            withheldTaxCents: -original.withheld_tax_cents,
            assumedByOperatorCents: -original.assumed_by_operator_cents,
            clientNetCents: -original.client_net_cents,
            paymentMethodSummary: original.payment_method_summary,
            reason: String(reason || "Anulación de operación").trim(),
            createdAt: timestamp,
        });
        const reversalId = Number(info.lastInsertRowid);
        reversalIds.push(reversalId);

        const lines = database.prepare(`
            SELECT * FROM sale_fiscal_tax_lines WHERE assessment_id = ? ORDER BY id
        `).all(original.id);
        const insertLine = database.prepare(`
            INSERT INTO sale_fiscal_tax_lines (
                assessment_id, sale_id, entry_kind, concept_code, concept_name,
                jurisdiction, taxpayer_role, event_type, taxable_base_type,
                causation_moment, settlement_mode, rate_bps, taxable_base_cents,
                caused_cents, withheld_cents, assumed_by_operator_cents, legal_reference
            ) VALUES (
                @assessmentId, @saleId, 'cancellation_reversal', @conceptCode, @conceptName,
                @jurisdiction, @taxpayerRole, @eventType, @taxableBaseType,
                @causationMoment, @settlementMode, @rateBps, @taxableBaseCents,
                @causedCents, @withheldCents, @assumedByOperatorCents, @legalReference
            )
        `);
        for (const line of lines) {
            insertLine.run({
                assessmentId: reversalId,
                saleId,
                conceptCode: line.concept_code,
                conceptName: line.concept_name,
                jurisdiction: line.jurisdiction,
                taxpayerRole: line.taxpayer_role,
                eventType: line.event_type,
                taxableBaseType: line.taxable_base_type,
                causationMoment: line.causation_moment,
                settlementMode: line.settlement_mode,
                rateBps: line.rate_bps,
                taxableBaseCents: -line.taxable_base_cents,
                causedCents: -line.caused_cents,
                withheldCents: -line.withheld_cents,
                assumedByOperatorCents: -line.assumed_by_operator_cents,
                legalReference: line.legal_reference,
            });
        }
    }
    return reversalIds;
}

export function getSaleFiscalSnapshot(saleId, database = db) {
    const assessments = database.prepare(`
        SELECT * FROM sale_fiscal_assessments
        WHERE sale_id = ? AND entry_kind = 'original'
        ORDER BY id
    `).all(saleId);
    if (!assessments.length) return null;

    const lineQuery = database.prepare(`
        SELECT * FROM sale_fiscal_tax_lines
        WHERE assessment_id = ?
        ORDER BY id
    `);

    const byType = {};
    for (const row of assessments) {
        const lines = lineQuery.all(row.id).map((line) => ({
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
            taxableBase: line.taxable_base_cents / 100,
            caused: line.caused_cents / 100,
            withheld: line.withheld_cents / 100,
            assumedByOperator: line.assumed_by_operator_cents / 100,
            legalReference: line.legal_reference,
        }));
        byType[row.operation_type] = {
            assessmentId: row.id,
            operationType: row.operation_type,
            businessDate: row.business_date,
            profileId: row.fiscal_profile_id,
            profileVersion: row.fiscal_profile_version,
            profileName: row.fiscal_profile_name,
            entityCode: row.entity_code,
            entityName: row.entity_name,
            actorName: row.actor_name,
            paymentMethodSummary: row.payment_method_summary,
            gross: row.gross_cents / 100,
            taxableBase: row.taxable_base_cents / 100,
            refund: row.refund_cents / 100,
            prize: row.prize_cents / 100,
            causedTax: row.caused_tax_cents / 100,
            withheldTax: row.withheld_tax_cents / 100,
            assumedByOperator: row.assumed_by_operator_cents / 100,
            clientNet: row.client_net_cents / 100,
            lines,
        };
    }

    const first = assessments[0];
    return {
        profileId: first.fiscal_profile_id,
        profileVersion: first.fiscal_profile_version,
        profileName: first.fiscal_profile_name,
        entityCode: first.entity_code,
        entityName: first.entity_name,
        ...(byType.deposit ? { deposit: byType.deposit } : {}),
        ...(byType.withdrawal ? { withdrawal: byType.withdrawal } : {}),
    };
}
