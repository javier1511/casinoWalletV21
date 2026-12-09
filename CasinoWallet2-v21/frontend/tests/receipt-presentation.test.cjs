const test = require("node:test");
const assert = require("node:assert/strict");
const utils = import("../../backend/src/utils/receiptPresentation.js");
const model = import("../../backend/src/utils/receiptPaper.js");

const deposit = {
    saleId: 17, folio: "CW-TEST", businessDate: "2026-12-03", customer: "Cliente sintético",
    cashier: "caja", cashierSessionId: 1, status: "cancelled",
    notice: "Comprobante interno de operación.", amounts: { efectivo: 1000 },
    deposit: { gross: 1000, base: 1000, reserve: 0, custody: 1000, credited: 900, structured: true, fiscalWithheld: 100 },
    fiscal: { profileName: "Perfil de prueba", profileVersion: 1, deposit: { taxableBase: 1000, withheldTax: 100,
        lines: [{ conceptName: "Participación estatal en apuestas", rateBps: 1000, settlementMode: "withheld_from_client", withheld: 100 }] } },
};
const row = (concept, value) => ({ concept, value });
const snap = (target, kind, value, align = "left") => ({ id: 1, version: 1, target, kind, layout: { rows: [row("Mensaje", value)], align } });

test("plantilla validada sólo acepta conceptos de texto, orden y alineación", async () => {
    const { validateReceiptPresentationLayout, RECEIPT_PRESENTATION_LIMITS } = await utils;
    assert.deepEqual(validateReceiptPresentationLayout({ rows: [row(" Mensaje ", "¡Gracias por su visita!")] }), {
        align: "left", rows: [row("Mensaje", "¡Gracias por su visita!")],
    });
    assert.deepEqual(validateReceiptPresentationLayout({ rows: [row("Aviso", "Bienvenido"), row("Mensaje", "Vuelva pronto")], align: "center" }), {
        align: "center", rows: [row("Aviso", "Bienvenido"), row("Mensaje", "Vuelva pronto")],
    });
    const invalid = [
        { rows: [] , amounts: { bruto: 100 } }, { rows: [], align: "justify" },
        { rows: [row("Saldo", "Sin cambios")] }, { rows: [row("Mensaje", "Retención cero")] },
        { rows: [row("Mensaje", "Certificado oficial")] }, { rows: [row("Mensaje", "Autorizado y validado")] },
        { rows: [row("Mensaje", "Novecientos pesos")] },
        { rows: [row("Mensaje", "$100")] }, { rows: [row("Mensaje", "I E P S")] },
        { rows: [row("Mensaje", "mil pesos")] }, { rows: [row("Mensaje", "\u200B Gracias")] },
        { rows: [row("Mensaje", "12%")] }, { rows: [row("Mensaje", "\uFF11")] },
        { rows: [{ concept: "Aviso", value: "Hola", amount: 1 }] },
        { rows: Array.from({length: RECEIPT_PRESENTATION_LIMITS.rows + 1}, () => row("Aviso", "Hola")) },
        { rows: [row("a".repeat(RECEIPT_PRESENTATION_LIMITS.concept + 1), "Hola")] },
    ];
    for (const layout of invalid) assert.throws(() => validateReceiptPresentationLayout(layout), { code: "INVALID_RECEIPT_PRESENTATION" });
});

test("A y B muestran sólo su fotografía, sin tocar las líneas fiscales, identidad o estado", async () => {
    const { receiptPaper, receiptText } = await model;
    const { receiptForPresentationTarget } = await utils;
    const receipt = { ...deposit, presentations: { A: snap("A", "deposit", "Gracias por su visita"), B: snap("B", "deposit", "Vuelva pronto", "center") } };
    const original = receiptPaper(deposit);
    const a = receiptPaper(receiptForPresentationTarget(receipt,"A"));
    const b = receiptPaper(receiptForPresentationTarget(receipt,"B"));
    for (const rendered of [a,b]) for (const key of ["title", "identity", "amounts", "status", "footer", "notice"]) assert.deepEqual(rendered[key], original[key], key);
    assert.deepEqual(a.additionalDetails, [["Mensaje","Gracias por su visita"]]);
    assert.deepEqual(b.additionalDetails, [["Mensaje","Vuelva pronto"]]);
    assert.equal(b.additionalAlign, "center");
    assert.match(receiptText(receiptForPresentationTarget(receipt,"B")), /Copia de auditoría B/);
    assert.doesNotMatch(receiptText(receiptForPresentationTarget(receipt,"A")), /Vuelva pronto/);
    assert.doesNotMatch(receiptText(receiptForPresentationTarget(receipt,"B")), /Gracias por su visita/);
    assert.equal(receiptPaper(receiptForPresentationTarget({...deposit,presentations:{ A: receipt.presentations.A, B:null }},"B")).additionalDetails, undefined);
    assert.deepEqual(receiptPaper(deposit), original);
});

test("los retiros mixtos conservan todos los datos y sólo toman la presentación correspondiente", async () => {
    const { receiptPaper, receiptText } = await model;
    const { receiptPresentationKind } = await utils;
    const prize = { ...deposit, withdrawal: { gross: 5900, refund: 900, prize: 5000, federal: 50, state: 300, net: 5550, kind: "full", unclassified: 0 } };
    assert.equal(receiptPresentationKind(prize), "prize");
    assert.equal(receiptPresentationKind({...prize,withdrawal:{gross:900,refund:900,prize:0,unclassified:0}}), "refund");
    assert.equal(receiptPresentationKind({...prize,withdrawal:{...prize.withdrawal,unclassified:1}}), null);
    assert.equal(receiptPresentationKind({amounts:{pago:500}}), null);
    const preview = {...prize,presentation: snap("A","prize","Bienvenido"),receiptSource:"A"};
    assert.deepEqual(receiptPaper(preview).amounts,receiptPaper(prize).amounts);
    assert.match(receiptText(preview), /Bienvenido/);
    assert.doesNotMatch(receiptText({...preview,presentation:snap("A","refund","Bienvenido")}), /Bienvenido/);
    assert.equal(receiptPaper({...preview,presentation:snap("B","prize","Bienvenido")}).additionalDetails,undefined);
    assert.equal(receiptPaper({...preview,presentation:snap("A","prize","Retención cero")}).additionalDetails,undefined);
});
