import db from "../database/db.js";

export const saveSaleDeposit = (saleId, deposit) => {
    db.prepare(`
        INSERT INTO sale_deposit_breakdown (
            sale_id, gross_cents, base_cents, reserve_cents, custody_cents, credited_cents
        )
        VALUES (@saleId, @grossCents, @baseCents, @reserveCents, @custodyCents, @creditedCents)
    `).run({ saleId, ...deposit });
};

export const getSaleDeposit = (saleId) => {
    return db.prepare(`
        SELECT
            gross_cents AS grossCents,
            base_cents AS baseCents,
            reserve_cents AS reserveCents,
            custody_cents AS custodyCents,
            COALESCE(credited_cents, custody_cents) AS creditedCents,
            play_only_cents AS playOnlyCents
        FROM sale_deposit_breakdown
        WHERE sale_id = ?
    `).get(saleId);
};

export const getDepositPlayOnlyBalance = (clientId) => {
    return db.prepare(`
        SELECT COALESCE(SUM(d.play_only_cents), 0) / 100.0
        FROM sales s
        JOIN sale_deposit_breakdown d ON d.sale_id = s.id
        WHERE s.client_id = ? AND s.status = 'active'
    `).pluck().get(clientId);
};
