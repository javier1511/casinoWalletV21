const assignmentSelect = `SELECT w.sale_id AS saleId, r.multiplier_tenths AS multiplierTenths,
    w.required_cents AS requiredCents, w.basis_cents AS basisCents,
    COALESCE(d.credited_cents,d.custody_cents) AS creditedCents
    FROM sale_balance_wagering w JOIN balance_wagering_rules r ON r.id=w.rule_id
    LEFT JOIN sale_deposit_breakdown d ON d.sale_id=w.sale_id`;

function formatAssignment(row) {
    if (!row) return undefined;
    const creditedMatchesHistorical = row.basisCents == null && Number.isSafeInteger(row.creditedCents) &&
        (BigInt(row.creditedCents) * BigInt(row.multiplierTenths) + 9n) / 10n === BigInt(row.requiredCents);
    return {
        multiplier: row.multiplierTenths / 10,
        required: row.requiredCents / 100,
        base: row.basisCents != null ? row.basisCents / 100 : creditedMatchesHistorical ? row.creditedCents / 100 : null,
        baseKind: row.basisCents != null ? "gross" : creditedMatchesHistorical ? "credited" : "legacy",
    };
}

export function getStoredBalanceWageringDeposit(database, saleId) {
    return formatAssignment(database.prepare(`${assignmentSelect} WHERE w.sale_id=?`).get(saleId));
}

export function listBalanceWageringDeposits(database) {
    return database.prepare(assignmentSelect).all().map(row => ({ saleId: row.saleId, ...formatAssignment(row) }));
}

export function mergeReceiptWagering(saved, persisted) {
    if (!saved || !persisted) return saved || persisted;
    if (saved.multiplier !== persisted.multiplier || saved.required !== persisted.required) return saved;
    return {
        ...saved,
        ...(saved.base == null && persisted.base != null ? { base: persisted.base } : {}),
        ...(saved.baseKind == null ? { baseKind: persisted.baseKind } : {}),
    };
}
