const money = new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
});
const amountLabels = {
    fondo: "Fondo",
    efectivo: "Efectivo",
    tarjeta: "Tarjeta",
    dolares: "Dólares (importe registrado en MXN)",
    promocion: "Promoción informativa",
    cortesia: "Cortesía",
    pago: "Pago total",
    pago_balance: "Pago de balance",
    pago_promotion_withdrawable: "Pago de promoción retirable",
    pago_courtesy: "Pago de cortesía",
    jackpot: "Jackpot",
    reposicion_tarjeta: "Reposición de tarjeta",
};
const paymentFields = new Set(["efectivo", "tarjeta", "dolares"]);

export function receiptStatusLabel(value) {
    return {
        active: "Registrada",
        cancelled: "Cancelada",
        canceled: "Cancelada",
        completed: "Completada",
    }[value] || value || "Registrada";
}

function receiptDate(value) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
    return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : value || "";
}

function amountRows(receipt) {
    const rows = receipt.deposit
        ? [
            ["Dep Custodia", money.format(receipt.deposit.custody)],
            ["Reserva", money.format(receipt.deposit.reserve)],
        ]
        : [];
    for (const [key, value] of Object.entries(receipt.amounts || {})) {
        const amount = Number(value);
        if (!Number.isFinite(amount) || !amount || (receipt.deposit && paymentFields.has(key))) {
            continue;
        }
        rows.push([amountLabels[key] || key, money.format(amount)]);
    }
    return rows;
}

export function receiptPaper(receipt, audit) {
    const jornada = receiptDate(receipt.businessDate);
    const operationDate = receiptDate(receipt.transactionDate);
    const operationTime = receipt.transactionTime?.slice(0, 5);
    const series = /^([A-Z]+)-/.exec(receipt.folio || "")?.[1];
    const title = receipt.deposit
        ? "Depósito en custodia"
        : Number(receipt.amounts?.reposicion_tarjeta) > 0
            ? amountLabels.reposicion_tarjeta
            : "Comprobante digital";
    const status = receiptStatusLabel(receipt.currentStatus || receipt.status);
    const identity = [
        ["CAJA", receipt.cashierSessionId != null ? `Sesión ${receipt.cashierSessionId}` : ""],
        ["CAJERO", receipt.cashier],
        ["TURNO", receipt.cashierOpeningTime ? `Apertura ${receipt.cashierOpeningTime.slice(0, 5)}` : ""],
        ["JORNADA", [jornada, operationTime].filter(Boolean).join(" ")],
        ["Fecha de operación", operationDate !== jornada ? operationDate : ""],
        ["No. FOLIO", receipt.saleId],
    ].filter(([, value]) => value);
    const provenance = [];
    if (audit) {
        provenance.push("Copia de auditoría B");
        if (audit.generation) provenance.push(`Generación ${audit.generation}`);
        if (audit.reconstructed) provenance.push("Reconstrucción histórica a partir de la venta.");
    }
    return {
        brand: "DIAMANTE CASINO",
        title,
        identity,
        customer: receipt.customer || "",
        cardLabel: "Tarjeta RFID",
        card: receipt.cardUid || (receipt.cardEnding ? `•••• ${String(receipt.cardEnding).slice(-4)}` : null),
        series: series ? `SERIE: ${series}` : null,
        status: title !== "Comprobante digital" && ["Registrada", "Completada"].includes(status) ? "" : status,
        amounts: amountRows(receipt),
        footer: ["CONSERVE ESTE COMPROBANTE", "ES NECESARIO PARA CUALQUIER ACLARACIÓN"],
        notice: receipt.notice || "",
        provenance,
    };
}

export function receiptText(receipt, audit) {
    const paper = receiptPaper(receipt, audit);
    const lines = (rows) => rows.map(([label, value]) => `${label}: ${value}`);
    const separator = "================================";
    return [
        paper.brand, separator, paper.title.toUpperCase(),
        ...lines(paper.identity), "Cliente", paper.customer,
        ...(paper.card ? [paper.cardLabel, paper.card] : []),
        ...(paper.series ? [paper.series] : []),
        ...(paper.status ? [paper.status] : []),
        separator, ...lines(paper.amounts), separator, ...paper.footer,
        ...(paper.notice ? [paper.notice] : []),
        ...paper.provenance,
    ].join("\n");
}
