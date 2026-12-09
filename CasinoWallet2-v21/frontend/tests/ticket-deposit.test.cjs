const test = require("node:test");
const assert = require("node:assert/strict");
const ticketModule = import("../../backend/src/utils/receiptPaper.js");
const receipt = {
    folio: "CW-TEST",
    saleId: 17,
    businessDate: "2026-11-16",
    customer: "Cliente de prueba",
    cashier: "cajero",
    amounts: { efectivo: 5500 },
    notice: "Comprobante interno de operación.",
};

test("el ticket de depósito usa los importes guardados y los datos de la venta", async () => {
    const { receiptText } = await ticketModule;
    const text = receiptText({
        ...receipt,
        transactionDate: "2026-11-17",
        transactionTime: "00:20:00",
        cashierSessionId: 3,
        cashierOpeningTime: "09:00:00",
        cardUid: "092333C2",
        cardEnding: "33C2",
        currentStatus: "cancelled",
        deposit: { gross: 5500, base: 4125, reserve: 412.5, custody: 3712.5, credited: 5087.5 },
    });

    assert.equal(text, [
        "<== DIAMANTE CASINO ==>",
        "OPERADORA:",
        "COMERCIALIZADORA Y ARRENDADORA",
        "DE MEXICO S.A. DE C.V.",
        "PERSONA MORAL DEL REGIMEN",
        "GENERAL DE LEY",
        "AVENIDA HIDALGO 6806",
        "COLONIA ARENAL TAMPICO TAMAULIPAS",
        "C.P. 89344",
        "RFC CAM970528IYA",
        "EXPEDIDO EN:",
        "DIAMANTE CASINO",
        "AVENIDA HIDALGO 6806 COLONIA ARENAL TAMPICO",
        "TAMAULIPAS C.P. 89344",
        "PER: SEGOB DGAJS/DGAAD/DCRCA/P-01/2017",
        "<==============================>",
        "DEPÓSITO EN CUSTODIA",
        "CAJA: Sesión 3",
        "CAJERO: cajero",
        "TURNO: Apertura 09:00",
        "JORNADA: 16/11/2026 00:20",
        "Fecha de operación: 17/11/2026",
        "No. FOLIO: 17",
        "Cliente:",
        "Cliente de prueba",
        "Número de tarjeta digital",
        "092333C2",
        "SERIE: CW",
        "Cancelada",
        "<==============================>",
        "Dep Custodia (IEPS Inc.).. $3,712.50",
        "Reserva.. $412.50",
        "<==============================>",
        "CONSERVE ESTE COMPROBANTE",
        "ES NECESARIO PARA CUALQUIER ACLARACIÓN",
        "Comprobante interno de operación.",
    ].join("\n"));
});

test("la reposición se imprime como ingreso independiente", async () => {
    const { receiptText } = await ticketModule;
    const replacement = {
        ...receipt,
        amounts: { reposicion_tarjeta: 80 },
    };
    const text = receiptText(replacement);
    assert.match(text, /^REPOSICIÓN DE TARJETA$/m);
    assert.match(text, /^Reposición de tarjeta: \$80\.00$/m);
    assert.doesNotMatch(text, /Dep Custodia|Reserva/);

    const mixed = receiptText({
        ...replacement,
        amounts: { ...replacement.amounts, efectivo: 1000 },
        deposit: { gross: 1000, base: 750, reserve: 75, custody: 675 },
    });
    assert.match(mixed, /^DEPÓSITO EN CUSTODIA$/m);
    assert.match(mixed, /^Dep Custodia \(IEPS Inc\.\)\.\. \$675\.00$/m);
    assert.match(mixed, /^Reserva\.\. \$75\.00$/m);
    assert.doesNotMatch(mixed, /Abono|Crédito para juego/);
    assert.match(mixed, /^Reposición de tarjeta\.\. \$80\.00$/m);
    assert.doesNotMatch(mixed, /^Efectivo:/m);
});

test("el formato unificado conserva los importes originales de un ticket histórico", async () => {
    const { receiptText } = await ticketModule;
    assert.equal(receiptText(receipt), [
        "DIAMANTE CASINO",
        "================================",
        "COMPROBANTE DIGITAL",
        "CAJERO: cajero",
        "JORNADA: 16/11/2026",
        "No. FOLIO: 17",
        "Cliente",
        "Cliente de prueba",
        "SERIE: CW",
        "Registrada",
        "================================",
        "Efectivo: $5,500.00",
        "================================",
        "CONSERVE ESTE COMPROBANTE",
        "ES NECESARIO PARA CUALQUIER ACLARACIÓN",
        "Comprobante interno de operación.",
    ].join("\n"));
});

test("la copia de Auditoría solo agrega procedencia al documento", async () => {
    const { receiptText } = await ticketModule;
    const original = receiptText(receipt);
    const copy = receiptText(receipt, { generation: 4, reconstructed: true });
    assert.equal(copy, `${original}\nCopia de auditoría B\nGeneración 4\nReconstrucción histórica a partir de la venta.`);
    assert.match(receiptText({ ...receipt, cardEnding: "33C2" }), /^Tarjeta RFID\n•••• 33C2$/m);
});

test("depósito puro conserva los dos importes de la referencia sin imprimir el saldo del cliente ni datos inventados", async () => {
    const { receiptPaper, receiptText } = await ticketModule;
    const deposit = {
        ...receipt,
        deposit: { gross: 5500, base: 4125, reserve: 412.50, custody: 3712.50, credited: 5087.50 },
        cardEnding: "1234",
        wagering: { multiplier: 0.5, base: 5500, baseKind: "gross", required: 2750 },
    };
    const model = receiptPaper(deposit);
    assert.equal(model.layout, "deposit");
    assert.deepEqual(model.amounts, [["Dep Custodia (IEPS Inc.)", "$3,712.50"], ["Reserva", "$412.50"]]);
    assert.equal(model.card, "•••• 1234");
    assert.equal(model.status, "");
    const copy = receiptText(deposit, { generation: 2 });
    assert.match(copy, /Copia de auditoría B\nGeneración 2$/);
    assert.doesNotMatch(copy, /\$5,087\.50|\$5,500\.00|\$2,750\.00|Wagering de Balance|Base del depósito recibido|Apuesta requerida por abono/);
    assert.equal(deposit.wagering.required, 2750);
});

test("un retiro mixto muestra el bruto, la devolución, el premio, las retenciones y el neto una sola vez", async () => {
    const { receiptPaper, receiptText } = await ticketModule;
    const payout = {
        ...receipt,
        amounts: { pago: 1500, pago_balance: 1500 },
        withdrawal: { gross: 1500, refund: 925, prize: 575, federal: 5.75, state: 34.5, unclassified: 0, net: 1459.75,
            origin: { depositGross: 1000, redeemableCapital: 925, deposits: [{ saleId: 13, gross: 1000, redeemable: 925 }] }, balanceAfter: 0 },
    };
    assert.equal(receiptPaper(payout).title, "Ticket de pago de premio");
    assert.equal(receiptPaper(payout).signature, "Cliente de prueba");
    assert.deepEqual(receiptPaper(payout).amounts, [
        ["Pago bruto", "$1,500.00"],
        ["Devolución", "$925.00"],
        ["Premio gravable", "$575.00"],
        ["ISR federal (1%)", "$5.75"],
        ["Impuesto estatal (6%)", "$34.50"],
        ["Total retenciones", "$40.25"],
        ["Total pagado", "$1,459.75"],
        ["Saldo final", "$0.00"],
    ]);
    assert.doesNotMatch(receiptText(payout), /Pago de balance|Pago total|Depósito de origen|Capital redimible/);
    assert.match(receiptText(payout), /-{10,}\nCliente de prueba/);
    const mixedSource = {
        ...payout,
        amounts: { pago: 1000, pago_balance: 750, pago_courtesy: 250, jackpot: 500 },
    };
    assert.deepEqual(receiptPaper(mixedSource).amounts.slice(0, 4), [
        ["Pago de balance", "$750.00"], ["Pago de cortesía", "$250.00"],
        ["Pago bruto", "$1,500.00"], ["Incluye jackpot", "$500.00"],
    ]);
    const combined = receiptPaper({ ...payout, amounts: { ...payout.amounts, efectivo: 1000 },
        deposit: { gross: 1000, custody: 675, reserve: 75 } });
    assert.equal(combined.title, "Depósito y pago");
    assert.deepEqual(combined.amounts.slice(0, 2), [["Dep Custodia", "$675.00"], ["Reserva", "$75.00"]]);
    assert.deepEqual(combined.amounts.at(-2), ["Total pagado", "$1,459.75"]);
});

test("una devolución completa se titula Ticket de devolución, incluye firma y conserva el premio y los impuestos en cero", async () => {
    const { receiptPaper } = await ticketModule;
    const paper = receiptPaper({
        ...receipt,
        amounts: { pago: 492.4, pago_balance: 492.4 },
        withdrawal: { gross: 492.4, refund: 492.4, prize: 0, federal: 0, state: 0, unclassified: 0, net: 492.4 },
    });
    assert.equal(paper.title, "Ticket de devolución");
    assert.equal(paper.signature, "Cliente de prueba");
    assert.deepEqual(paper.amounts, [
        ["Pago bruto", "$492.40"], ["Devolución", "$492.40"],
        ["Premio gravable", "$0.00"], ["ISR federal (1%)", "$0.00"],
        ["Impuesto estatal (6%)", "$0.00"], ["Total retenciones", "$0.00"], ["Total pagado", "$492.40"],
    ]);
});

test("el retiro de premio conserva capital y distingue retenciones actuales y anteriores", async () => {
    const { receiptPaper } = await ticketModule;
    const paper = receiptPaper({ ...receipt, amounts: { pago: 275, pago_balance: 275 }, withdrawal: {
        kind: "prize_only", gross: 275, refund: 0, prize: 275, federal: 2.75, state: 16.5, unclassified: 0, net: 255.75,
        balanceAfter: 925, remainingCapital: 925, priorPrizePaid: 300, priorFederal: 3, priorState: 18, priorNetPaid: 279,
    } });
    assert.deepEqual(paper.amounts.filter(([label]) => ["Retiro", "Total retenciones", "Total pagado", "Capital restante", "Premios pagados antes", "Retenciones anteriores"].includes(label)), [
        ["Retiro", "Sólo premio"], ["Total retenciones", "$19.25"], ["Total pagado", "$255.75"],
        ["Capital restante", "$925.00"], ["Premios pagados antes", "$300.00"], ["Retenciones anteriores", "$21.00"],
    ]);
});

test("los pagos históricos e indeterminados conservan el importe registrado sin atribuir impuestos", async () => {
    const { receiptPaper } = await ticketModule;
    const historical = { ...receipt, amounts: { pago: 500 }, status: "cancelled" };
    assert.equal(receiptPaper(historical).title, "Ticket de pago");
    assert.equal(receiptPaper(historical).status, "Cancelada");
    assert.deepEqual(receiptPaper(historical).amounts, [
        ["Pago total", "$500.00"], ["Retiro sin desglose fiscal", "Consultar historial"],
    ]);
    const unresolved = receiptPaper({
        ...historical,
        withdrawal: { gross: 500, refund: 0, prize: 0, federal: 0, state: 0, unclassified: 500, net: 500 },
    }, { generation: 8, reconstructed: true });
    assert.deepEqual(unresolved.amounts, [
        ["Pago bruto", "$500.00"], ["Retiro pendiente de clasificación", "$500.00"], ["Total pagado", "$500.00"],
    ]);
    assert.equal(unresolved.provenance[1], "Generación 8");
});

test("el comprobante oculta depósito de origen y capital redimible al cliente pero conserva devolución, saldo final y firma", async () => {
    const { receiptPaper } = await ticketModule;
    const origin = { depositGross: 1000, redeemableCapital: 925, deposits: [{ saleId: 5 }, { saleId: 13 }] };
    const paper = receiptPaper({ ...receipt, amounts: { pago: 400 }, withdrawal: {
        gross: 400, refund: 400, prize: 0, federal: 0, state: 0, unclassified: 0, net: 400, origin, balanceAfter: 0,
    } });
    assert.equal(paper.title, "Ticket de devolución");
    assert.equal(paper.signature, "Cliente de prueba");
    assert.equal(paper.amounts.some(([label]) => /origen|Capital redimible/i.test(label)), false);
    assert.deepEqual(paper.amounts.slice(0, 2), [
        ["Pago bruto", "$400.00"], ["Devolución", "$400.00"],
    ]);
    assert.deepEqual(paper.amounts.at(-1), ["Saldo final", "$0.00"]);
});

test("una reproducción histórica conserva la foto fiscal y solo complementa su origen comprobado", async () => {
    const { mergeReceiptWithdrawal, receiptPaper } = await ticketModule;
    const saved = { gross: 500, refund: 200, prize: 300, federal: 3, state: 18, unclassified: 0, net: 478.99 };
    const origin = { depositGross: 250, redeemableCapital: 200, deposits: [{ saleId: 3 }] };
    const persisted = { ...saved, net: 479, origin, balanceAfter: 0 };
    assert.deepEqual(mergeReceiptWithdrawal(saved, persisted), { ...saved, origin, balanceAfter: 0 });
    assert.deepEqual(mergeReceiptWithdrawal(saved, { ...persisted, gross: 600 }), saved);
    const raw = receiptPaper({ ...receipt, amounts: { pago: 500 }, withdrawal: saved });
    assert.equal(raw.amounts.some(([label]) => /origen|Capital redimible|Saldo final/.test(label)), false);
    assert.deepEqual(raw.amounts.at(-1), ["Total pagado", "$478.99"]);
});
