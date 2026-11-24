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
        "DIAMANTE CASINO",
        "================================",
        "DEPÓSITO EN CUSTODIA",
        "CAJA: Sesión 3",
        "CAJERO: cajero",
        "TURNO: Apertura 09:00",
        "JORNADA: 16/11/2026 00:20",
        "Fecha de operación: 17/11/2026",
        "No. FOLIO: 17",
        "Cliente",
        "Cliente de prueba",
        "Tarjeta RFID",
        "092333C2",
        "SERIE: CW",
        "Cancelada",
        "================================",
        "Dep Custodia: $3,712.50",
        "Reserva: $412.50",
        "================================",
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
    assert.match(mixed, /^Dep Custodia: \$675\.00$/m);
    assert.match(mixed, /^Reserva: \$75\.00$/m);
    assert.doesNotMatch(mixed, /Abono|Crédito para juego/);
    assert.match(mixed, /^Reposición de tarjeta: \$80\.00$/m);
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
