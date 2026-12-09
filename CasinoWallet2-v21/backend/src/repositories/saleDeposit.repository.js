import db from "../database/db.js";
import { effectiveCommercialReserveBps } from "../fiscal/fiscalCatalog.js";

export const saveSaleDeposit = (saleId, deposit) => {
    db.prepare(`
        INSERT INTO sale_deposit_breakdown (
            sale_id, gross_cents, base_cents, reserve_cents, custody_cents, credited_cents,
            fiscal_withheld_cents, fiscal_profile_id, commercial_policy_id, commercial_policy_version
        )
        VALUES (
            @saleId, @grossCents, @baseCents, @reserveCents, @custodyCents, @creditedCents,
            @fiscalWithheldCents, @fiscalProfileId, @commercialPolicyId, @commercialPolicyVersion
        )
    `).run({
        saleId,
        grossCents: deposit.grossCents,
        baseCents: deposit.baseCents,
        reserveCents: deposit.reserveCents,
        custodyCents: deposit.custodyCents,
        creditedCents: deposit.creditedCents,
        fiscalWithheldCents: deposit.fiscalWithheldCents ?? 0,
        fiscalProfileId: deposit.fiscalProfileId ?? null,
        commercialPolicyId: deposit.commercialPolicyId ?? null,
        commercialPolicyVersion: deposit.commercialPolicyVersion ?? null,
    });
};

export const getSaleDeposit = (saleId, database = db) => {
    const row = database.prepare(`
        SELECT
            d.gross_cents AS grossCents,
            d.base_cents AS baseCents,
            d.reserve_cents AS reserveCents,
            d.custody_cents AS custodyCents,
            COALESCE(d.credited_cents, d.custody_cents) AS creditedCents,
            d.play_only_cents AS playOnlyCents,
            COALESCE(d.fiscal_withheld_cents, 0) AS fiscalWithheldCents,
            d.fiscal_profile_id AS fiscalProfileId,
            d.commercial_policy_id AS commercialPolicyId,
            d.commercial_policy_version AS commercialPolicyVersion,
            cp.code AS commercialPolicyCode,
            cp.name AS commercialPolicyName,
            cp.base_percent_bps AS commercialBasePercentBps,
            cp.reserve_percent_bps AS commercialReservePercentBps,
            fp.name AS fiscalProfileName,
            fp.version AS fiscalProfileVersion,
            fp.entity_code AS fiscalEntityCode,
            fp.entity_name AS fiscalEntityName
        FROM sale_deposit_breakdown d
        LEFT JOIN commercial_deposit_policies cp ON cp.id = d.commercial_policy_id
        LEFT JOIN fiscal_profiles fp ON fp.id = d.fiscal_profile_id
        WHERE d.sale_id = ?
    `).get(saleId);
    if (!row) return undefined;
    if (row.commercialPolicyId != null) {
        row.commercialPolicy = {
            id: row.commercialPolicyId,
            version: row.commercialPolicyVersion,
            code: row.commercialPolicyCode,
            name: row.commercialPolicyName,
            basePercentBps: row.commercialBasePercentBps,
            reservePercentBps: row.commercialReservePercentBps,
            effectiveReservePercentBps: effectiveCommercialReserveBps(
                row.commercialBasePercentBps,
                row.commercialReservePercentBps,
            ),
        };
    }
    if (row.fiscalProfileId != null) {
        row.fiscalProfile = {
            id: row.fiscalProfileId,
            version: row.fiscalProfileVersion,
            name: row.fiscalProfileName,
            entityCode: row.fiscalEntityCode,
            entityName: row.fiscalEntityName,
        };
    }
    return row;
};

export const getDepositPlayOnlyBalance = (clientId) => {
    return db.prepare(`
        SELECT COALESCE(SUM(d.play_only_cents), 0) / 100.0
        FROM sales s
        JOIN sale_deposit_breakdown d ON d.sale_id = s.id
        WHERE s.client_id = ? AND s.status = 'active'
    `).pluck().get(clientId);
};
