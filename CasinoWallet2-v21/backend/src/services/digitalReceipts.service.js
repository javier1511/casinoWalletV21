import { createHash, randomUUID } from "node:crypto";
import db from "../database/db.js";
import reportDatabase from "../audit/auditReportContext.js";
import { hasRole, ROLES } from "../config/roles.js";
import { getSaleDeposit } from "../repositories/saleDeposit.repository.js";

// Se conserva la fotografía de la venta registrada, no los valores del formulario.
export function createReceipt(saleId) {
    const existing = db
        .prepare(
            `
        SELECT
            snapshot_json
        FROM
            digital_receipts
        WHERE
            sale_id = ?
        `,
        )
        .get(saleId);
    if (existing) {
        return JSON.parse(existing.snapshot_json);
    }
    const sale = db
        .prepare(
            `
        SELECT
            sales.*,
            cashier_sessions.opening_time AS cashier_opening_time
        FROM
            sales
        LEFT JOIN
            cashier_sessions ON cashier_sessions.id = sales.cashier_session_id
        WHERE
            sales.id = ?
        `,
        )
        .get(saleId);
    if (!sale) {
        throw new Error("SALE_NOT_FOUND");
    }
    const folio = "CW-" + randomUUID().toUpperCase();
    const receipt = {
        folio,
        saleId: sale.id,
        businessDate: sale.business_date,
        recordedAt: sale.created_at,
        customer: [sale.nombre, sale.primer_apellido, sale.segundo_apellido]
            .filter(Boolean)
            .join(" "),
        cashier: sale.usuario,
        currency: "MXN",
        status: sale.status,
        amounts: Object.fromEntries(
            [
                "fondo",
                "efectivo",
                "tarjeta",
                "dolares",
                "promocion",
                "cortesia",
                "pago",
                "pago_balance",
                "pago_promotion_withdrawable",
                "pago_courtesy",
                "jackpot",
            ].map((key) => {
                return [key, sale[key] ?? 0];
            }),
        ),
        notice: "Comprobante interno de operación. No es un CFDI ni una orden de pago.",
    };
    const deposit = getSaleDeposit(saleId);
    const replacementFee = Number(sale.reposicion_tarjeta) || 0;
    if (replacementFee > 0) {
        receipt.amounts.reposicion_tarjeta = replacementFee;
    }
    if (deposit || replacementFee > 0) {
        receipt.cashierSessionId = sale.cashier_session_id;
        receipt.cashierOpeningTime = sale.cashier_opening_time ?? null;
        receipt.transactionDate = sale.fecha_real;
        receipt.transactionTime = sale.hora_real;
        receipt.cardEnding =
            sale.card_uid?.length > 4 ? sale.card_uid.slice(-4) : null;
    }
    if (deposit) {
        receipt.deposit = {
            gross: deposit.grossCents / 100,
            base: deposit.baseCents / 100,
            reserve: deposit.reserveCents / 100,
            custody: deposit.custodyCents / 100,
            credited: deposit.creditedCents / 100,
            ...(deposit.playOnlyCents != null ? { playOnly: deposit.playOnlyCents / 100 } : {}),
        };
    }
    db.prepare(
        `
        INSERT INTO
            digital_receipts (sale_id, folio, snapshot_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
    ).run(saleId, folio, JSON.stringify(receipt), new Date().toISOString());
    return receipt;
}
export function saleRequestIdentity(req) {
    const key = req.get?.("idempotency-key");
    if (key == null && process.env.SALES_REQUIRE_IDEMPOTENCY === "0") {
        return null;
    }
    if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key || "")) {
        throw new Error("SALE_REQUEST_KEY_REQUIRED");
    }
    const canonical = JSON.stringify(
        Object.fromEntries(
            Object.entries(req.body || {}).sort(([a], [b]) => {
                return a.localeCompare(b);
            }),
        ),
    );
    return {
        key,
        userId: req.user.id,
        fingerprint: createHash("sha256").update(canonical).digest("hex"),
    };
}
export function replaySale(identity) {
    if (!identity) {
        return null;
    }
    const row = db
        .prepare(
            `
        SELECT
            sale_requests.fingerprint,
            sale_requests.response_json,
            sales.card_uid
        FROM
            sale_requests
        JOIN sales ON sales.id = sale_requests.sale_id
        WHERE
            sale_requests.user_id = ?
            AND request_key = ?
        `,
        )
        .get(identity.userId, identity.key);
    if (!row) {
        return null;
    }
    if (row.fingerprint !== identity.fingerprint) {
        throw new Error("SALE_REQUEST_CONTENT_CONFLICT");
    }
    const result = JSON.parse(row.response_json);
    return {
        ...result,
        receipt: { ...result.receipt, cardUid: row.card_uid },
    };
}
export function persistSaleRequest(identity, response) {
    if (!identity) {
        return;
    }
    db.prepare(
        `
        INSERT INTO
            sale_requests (user_id, request_key, fingerprint, sale_id, response_json, created_at)
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
    ).run(
        identity.userId,
        identity.key,
        identity.fingerprint,
        response.saleId,
        JSON.stringify(response),
        new Date().toISOString(),
    );
}
export function visibleReceipt(user, saleId) {
    const sale = db
        .prepare(
            `
        SELECT
            id,
            user_id,
            status,
            card_uid
        FROM
            sales
        WHERE
            id = ?
        `,
        )
        .get(Number(saleId));
    if (
        !sale ||
        (!hasRole(user.role, [ROLES.ADMIN, ROLES.MODERATOR]) &&
            sale.user_id !== user.id)
    ) {
        throw new Error("RECEIPT_NOT_FOUND");
    }
    const row = db
        .prepare(
            `
        SELECT
            snapshot_json
        FROM
            digital_receipts
        WHERE
            sale_id = ?
        `,
        )
        .get(sale.id);
    // Los tickets antiguos se generan al consultarlos, sin tocar el asiento de la venta.
    const receipt = row
        ? JSON.parse(row.snapshot_json)
        : createReceipt(sale.id);
    return {
        ...receipt,
        cardUid: sale.card_uid,
        currentStatus: sale.status,
    };
}
export function listReceipts(user, query, { allUsers = false } = {}) {
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
    const admin = allUsers || hasRole(user.role, [ROLES.ADMIN, ROLES.MODERATOR]);
    return reportDatabase
        .prepare(
            `
        SELECT
            sales.id,
            sales.usuario,
            sales.nombre,
            sales.primer_apellido,
            sales.business_date,
            sales.created_at,
            sales.status,
            sales.efectivo,
            sales.tarjeta,
            sales.dolares,
            sales.pago,
            sales.reposicion_tarjeta,
            sale_deposit_breakdown.custody_cents / 100.0 AS deposit_custody,
            COALESCE(sale_deposit_breakdown.credited_cents, sale_deposit_breakdown.custody_cents)
                / 100.0 AS deposit_credited,
            sale_deposit_breakdown.play_only_cents / 100.0 AS deposit_play_only
        FROM
            sales
        LEFT JOIN
            sale_deposit_breakdown ON sale_deposit_breakdown.sale_id = sales.id
        WHERE
            (
                ? = 1
                OR user_id = ?
            )
            AND (
                ? IS NULL
                OR business_date = ?
            )
        ORDER BY
            id DESC
        LIMIT
            ?
        `,
        )
        .all(
            admin ? 1 : 0,
            user.id,
            query.business_date || null,
            query.business_date || null,
            limit,
        );
}
