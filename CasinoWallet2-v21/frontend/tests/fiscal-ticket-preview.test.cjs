const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const receiptPaperUrl = pathToFileURL(
    path.resolve(__dirname, "../../backend/src/utils/receiptPaper.js"),
).href;

test("ticket comercial nuevo con reserva 0% muestra bruto y acreditado sin etiquetar IEPS", async () => {
    const { receiptPaper, receiptText } = await import(receiptPaperUrl);
    const receipt = {
        folio: "CW-101",
        saleId: 101,
        businessDate: "2026-11-28",
        transactionDate: "2026-11-28",
        transactionTime: "14:00:00",
        cashierSessionId: 5,
        cashier: "cajero1",
        customer: "ANA LOPEZ",
        cardEnding: "4321",
        amounts: { efectivo: 100 },
        deposit: {
            gross: 100,
            base: 100,
            reserve: 0,
            custody: 100,
            credited: 100,
            fiscalWithheld: 0,
            structured: true,
            commercialPolicy: {
                id: 1,
                version: 1,
                name: "Sin reserva comercial (0%)",
                basePercentBps: 10000,
                reservePercentBps: 0,
                effectiveReservePercentBps: 0,
            },
        },
        notice: "Comprobante interno de operación.",
    };
    const model = receiptPaper(receipt);
    const text = receiptText(receipt);
    assert.equal(model.layout, undefined);
    assert.equal(model.title, "Recarga / depósito");
    assert.match(text, /Importe bruto recibido: \$100\.00/);
    assert.match(text, /Reserva comercial \(0%\): \$0\.00/);
    assert.match(text, /Saldo acreditado: \$100\.00/);
    assert.doesNotMatch(text, /IEPS Inc\./);
    assert.doesNotMatch(text, /Dep Custodia/);
});

test("ticket fiscal de depósito y premio distingue retenido vs asumido y nunca incluye impuestos del operador", async () => {
    const { receiptText } = await import(receiptPaperUrl);
    const depositReceipt = {
        folio: "CW-201",
        saleId: 201,
        businessDate: "2026-11-28",
        transactionDate: "2026-11-28",
        transactionTime: "15:00:00",
        cashier: "cajero1",
        customer: "CARLOS RUIZ",
        amounts: { efectivo: 1000 },
        deposit: {
            gross: 1000,
            base: 1000,
            reserve: 0,
            custody: 900,
            credited: 900,
            fiscalWithheld: 100,
            structured: true,
            commercialPolicy: { id: 1, version: 1, name: "Sin reserva comercial (0%)", basePercentBps: 10000, reservePercentBps: 0, effectiveReservePercentBps: 0 },
        },
        fiscal: {
            profileId: 1,
            profileVersion: 1,
            profileName: "Tamaulipas 2026",
            deposit: {
                taxableBase: 1000,
                withheldTax: 100,
                assumedByOperator: 0,
                lines: [{
                    conceptName: "Participación estatal en apuestas",
                    rateBps: 1000,
                    rateLabel: "10%",
                    settlementMode: "withheld_from_client",
                    withheld: 100,
                    assumedByOperator: 0,
                }],
            },
        },
    };
    const depText = receiptText(depositReceipt);
    assert.match(depText, /Importe bruto recibido: \$1,000\.00/);
    assert.match(depText, /Base gravable: \$1,000\.00/);
    assert.match(depText, /Participación estatal en apuestas \(10%\): \$100\.00/);
    assert.match(depText, /Saldo acreditado: \$900\.00/);
    assert.match(depText, /Perfil fiscal: Tamaulipas 2026 · v1/);
    assert.doesNotMatch(depText, /IEPS/);

    const simulatedDepositText = receiptText({
        ...depositReceipt,
        simulation: true,
        simulationBanner: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
    });
    assert.match(simulatedDepositText, /SIMULACIÓN/);
    assert.match(simulatedDepositText, /Saldo acreditado: \$900\.00/);
    assert.doesNotMatch(simulatedDepositText, /Importe neto acreditado/);

    const assumedReceipt = {
        ...depositReceipt,
        saleId: 202,
        deposit: { ...depositReceipt.deposit, credited: 1000, custody: 1000, fiscalWithheld: 0 },
        fiscal: {
            ...depositReceipt.fiscal,
            deposit: {
                taxableBase: 1000,
                withheldTax: 0,
                assumedByOperator: 100,
                lines: [{
                    conceptName: "Participación estatal en apuestas",
                    rateBps: 1000,
                    rateLabel: "10%",
                    settlementMode: "assumed_by_operator",
                    withheld: 0,
                    assumedByOperator: 100,
                }],
            },
        },
    };
    const assumedText = receiptText(assumedReceipt);
    assert.match(assumedText, /asumido operador\): \$0\.00 \(op: \$100\.00\)/);
    assert.match(assumedText, /Saldo acreditado: \$1,000\.00/);
});

test("tickets de simulación llevan leyendas SIMULACIÓN obligatorias (demo $100 0%, SIM-00001 y SIM-00002)", async () => {
    const { receiptText } = await import(receiptPaperUrl);

    const commercialDemo = {
        simulation: true,
        simulationKind: "commercial_accreditation_only",
        simulationBanner: "SIMULACIÓN — SIN VALIDEZ FISCAL",
        simulationSubbanner: "SIMULACIÓN — SIN VALIDEZ FISCAL; impuestos no calculados",
        folio: "SIM-COM-00001",
        saleId: "SIM-COM-00001",
        businessDate: "2026-11-28",
        amounts: { efectivo: 100 },
        deposit: {
            gross: 100,
            base: 100,
            reserve: 0,
            custody: 100,
            credited: 100,
            structured: true,
            commercialPolicy: { name: "Sin reserva comercial (0%)", basePercentBps: 10000, reservePercentBps: 0, effectiveReservePercentBps: 0 },
        },
    };
    const demoText = receiptText(commercialDemo);
    assert.match(demoText, /SIMULACIÓN — SIN VALIDEZ FISCAL; impuestos no calculados/);
    assert.match(demoText, /Importe recibido \(simulado\): \$100\.00/);
    assert.match(demoText, /Reserva comercial \(0%\): \$0\.00/);
    assert.match(demoText, /Saldo acreditado \(simulado\): \$100\.00/);
    assert.match(demoText, /Impuestos: no calculados en esta simulación/);
    assert.match(demoText, /NO REPRESENTA UNA OPERACIÓN REAL/);
    assert.doesNotMatch(demoText, /IEPS/);

    const prizeSim = {
        simulation: true,
        simulationKind: "fiscal_prize",
        simulationBanner: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
        folio: "SIM-00002",
        saleId: "SIM-00002",
        businessDate: "2026-11-28",
        amounts: { pago: 5000, pago_balance: 5000 },
        withdrawal: {
            kind: "prize_only",
            gross: 5000,
            refund: 0,
            prize: 5000,
            federal: 50,
            state: 300,
            net: 4650,
            fiscal: {
                profileName: "Tamaulipas 2026",
                profileVersion: 1,
                withheldTax: 350,
                lines: [
                    { conceptName: "ISR federal sobre premios", rateBps: 100, rateLabel: "1%", settlementMode: "withheld_from_client", withheld: 50, assumedByOperator: 0 },
                    { conceptName: "Impuesto estatal sobre premios", rateBps: 600, rateLabel: "6%", settlementMode: "withheld_from_client", withheld: 300, assumedByOperator: 0 },
                ],
            },
        },
    };
    const prizeText = receiptText(prizeSim);
    assert.match(prizeText, /SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE/);
    assert.match(prizeText, /Folio prueba: SIM-00002/);
    assert.match(prizeText, /ISR federal sobre premios \(1%\): \$50\.00/);
    assert.match(prizeText, /Impuesto estatal sobre premios \(6%\): \$300\.00/);
    assert.match(prizeText, /Importe neto a pagar: \$4,650\.00/);
});

test("una simulación de devolución íntegra de capital se distingue de un pago de premio", async () => {
    const { receiptPaper, receiptText } = await import(receiptPaperUrl);
    const base = { folio: "SIM-00002", businessDate: "2026-12-02", amounts: { pago: 650, pago_balance: 650 }, withdrawal: { kind: "full", gross: 650, refund: 650, prize: 0, federal: 0, state: 0, net: 650 } };
    const simulated = { ...base, simulation: true, simulationKind: "fiscal_prize", simulationBanner: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE" };
    assert.equal(receiptPaper(simulated).title, "Devolución de capital");
    assert.match(receiptText(simulated), /SIMULACIÓN/);
    assert.equal(receiptPaper({ ...simulated, withdrawal: { ...base.withdrawal, refund: 600, prize: 50 } }).title, "Pago de premio");
    assert.equal(receiptPaper(base).title, "Ticket de devolución");
    assert.equal(receiptPaper({ ...base, withdrawal: { ...base.withdrawal, refund: 600, prize: 50 } }).title, "Ticket de pago de premio");
    assert.equal(receiptPaper({ ...base, withdrawal: null }).title, "Ticket de pago");
});
