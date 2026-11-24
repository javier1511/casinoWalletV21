import db from "../database/db.js";

// Los importes se guardan en centavos para no acumular errores de redondeo.
function filters(query = {}) {
    const conditions = [];
    const params = {};
    for (const key of ["from", "to"]) {
        if (query[key] != null && query[key] !== "") {
            if (
                !/^\d{4}-\d{2}-\d{2}$/.test(query[key]) ||
                Number.isNaN(Date.parse(query[key]))
            ) {
                throw new Error("INVALID_REPORT_DATE");
            }
            params[key] = query[key];
            conditions.push(
                `c.business_date ${key === "from" ? ">=" : "<="} @${key}`,
            );
        }
    }
    if (params.from && params.to && params.from > params.to) {
        throw new Error("INVALID_REPORT_RANGE");
    }
    for (const key of ["sessionId", "machineId", "clientId"]) {
        if (query[key] == null || query[key] === "") {
            continue;
        }
        const id = Number(query[key]);
        if (!Number.isSafeInteger(id) || id < 1) {
            throw new Error("INVALID_REPORT_FILTER");
        }
        params[key] = id;
        const col = {
            sessionId: "session_id",
            machineId: "machine_id",
            clientId: "client_id",
        }[key];
        conditions.push(`c.${col}=@${key}`);
    }
    return {
        where: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "",
        params,
    };
}
export function compensationReport(query = {}) {
    const { where, params } = filters(query);
    const totals = db
        .prepare(
            `
        SELECT
            COUNT(*) AS count,
            COALESCE(SUM(c.amount_cents), 0) AS amountCents
        FROM
            exceptional_compensations c ${where}
        `,
        )
        .get(params);
    const rows = db
        .prepare(
            `
        SELECT
            c.resolution_id AS resolutionId,
            c.session_id AS sessionId,
            c.business_date AS businessDate,
            c.machine_id AS machineId,
            c.client_id AS clientId,
            c.load_id AS loadId,
            c.command_id AS commandId,
            c.original_transaction_id AS originalTransactionId,
            c.wallet_transaction_id AS walletTransactionId,
            c.amount_cents AS amountCents,
            c.balance_before_cents AS balanceBeforeCents,
            c.balance_after_cents AS balanceAfterCents,
            c.concept,
            c.outcome,
            c.created_by AS createdBy,
            u1.username AS proposedBy,
            c.approved_by AS approvedBy,
            u2.username AS approvedByName,
            c.created_at AS createdAt
        FROM
            exceptional_compensations c
            LEFT JOIN users u1 ON u1.id = c.created_by
            LEFT JOIN users u2 ON u2.id = c.approved_by ${where}
        ORDER BY
            c.created_at DESC,
            c.session_id DESC
        LIMIT
            5000
        `,
        )
        .all(params);
    return {
        count: totals.count,
        totalAmountCents: totals.amountCents,
        shown: rows.length,
        truncated: totals.count > rows.length,
        concept: "Compensación administrativa, no recuperación SAS confirmada",
        rows,
    };
}
// CSV legible en Excel. Prefijo protector para evitar ejecución de fórmulas.
const csvCell = (value) => {
    let output = value == null ? "" : String(value);
    if (/^[\s]*[=+@\-\t\r]/.test(output) && !/^-?\d+(\.\d+)?$/.test(output)) {
        output = "'" + output;
    }
    return `"${output.replaceAll('"', '""')}"`;
};
export function compensationReportCsv(query = {}) {
    const report = compensationReport(query);
    const headers = [
        "Folio resolución",
        "Día operativo",
        "Fecha registro",
        "Sesión",
        "Máquina",
        "Cliente",
        "Carga",
        "Comando",
        "Transferencia SAS original",
        "Movimiento cartera",
        "Concepto",
        "Estado SAS",
        "Importe MXN",
        "Saldo antes MXN",
        "Saldo después MXN",
        "Propuesto por",
        "Aprobado por",
    ];
    const columns = (row) => {
        return [
            row.resolutionId,
            row.businessDate,
            row.createdAt,
            row.sessionId,
            row.machineId,
            row.clientId,
            row.loadId,
            row.commandId,
            row.originalTransactionId,
            row.walletTransactionId,
            row.concept,
            row.outcome,
            (row.amountCents / 100).toFixed(2),
            (row.balanceBeforeCents / 100).toFixed(2),
            (row.balanceAfterCents / 100).toFixed(2),
            `${row.proposedBy || ""} (#${row.createdBy})`,
            `${row.approvedByName || ""} (#${row.approvedBy})`,
        ];
    };
    const lines = [
        headers.map(csvCell).join(","),
        ...report.rows.map((r) => {
            return columns(r).map(csvCell).join(",");
        }),
    ];
    lines.push(
        [
            "TOTAL",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            (report.totalAmountCents / 100).toFixed(2),
            "",
            "",
            "",
            "",
        ]
            .map(csvCell)
            .join(","),
    );
    if (report.truncated) {
        lines.push(
            csvCell(
                `AVISO: solo se exportaron ${report.shown} de ${report.count} movimientos. Aplica filtros de fechas para exportación completa.`,
            ),
        );
    }
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
