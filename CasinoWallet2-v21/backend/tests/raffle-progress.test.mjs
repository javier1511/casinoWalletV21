import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import PDFDocument from "pdfkit";
import { calculateRaffleProgress } from "../src/loyalty/raffleProgress.logic.js";
import { raffleTicketPaper, writeRaffleTicketPage } from "../src/loyalty/raffleTicketPdf.service.js";

const rule = { recurrence: "per_threshold", threshold_parameter: "coin_in", threshold_amount: 200, max_grants: 100 };
test("regla de $200 por folio conserva $150 para una campaña posterior", () => {
    const first = calculateRaffleProgress({ rule, previousCents: 0, eventCents: 115000 });
    assert.deepEqual(first, { basis: "coin_in", thresholdCents: 20000, folios: 5, appliedCents: 100000, remainingCents: 15000 });
    const second = calculateRaffleProgress({ rule, previousCents: first.remainingCents, eventCents: 5000 });
    assert.equal(second.folios, 1);
    assert.equal(second.remainingCents, 0);
});

test("usa la base y tramo de la regla, conserva importe al llegar al límite", () => {
    for (const basis of ["total_deposits", "machine_win", "coin_in"]) {
        assert.equal(calculateRaffleProgress({ rule: { ...rule, threshold_parameter: basis, max_grants: 1 }, previousCents: 0, eventCents: 45000 }).remainingCents, 25000);
    }
    assert.throws(() => calculateRaffleProgress({ rule: { ...rule, threshold_amount: 0 }, previousCents: 0, eventCents: 100 }), /RAFFLE_INVALID_PROGRESS/);
    assert.throws(() => calculateRaffleProgress({ rule, previousCents: -1, eventCents: 20000 }), /RAFFLE_INVALID_PROGRESS/);
});

const ticket = {
    id: 1001, name: "SORTEO DE LA TARDE", issuedAt: "2026-11-30T23:45:08Z", clientId: 17, category: "FRECUENTE",
    customer: "CLIENTE FICTICIO DE PRUEBAS", cardEnding: "0000", cashier: "ADMIN", terminal: "CAJA 1",
    basis: "coin_in", thresholdCents: 20000, folios: [17986, 17987, 17988, 17989, 17990],
    startsAt: "2026-11-30T23:00:00Z", endsAt: "2026-12-01T00:00:00Z", claimUntil: "2026-12-01T18:30:00Z",
    draws: [
        { at: "2026-12-01T00:30:00Z", prizeCents: 200000 },
        { at: "2026-12-01T01:00:00Z", prizeCents: 400000 },
        { at: "2026-12-01T02:00:00Z", prizeCents: 600000 },
        { at: "2026-12-01T03:00:00Z", prizeCents: 800000 },
        { at: "2026-12-01T04:30:00Z", prizeCents: 1000000 },
        { at: "2026-12-01T05:30:00Z", prizeCents: 1200000 },
        { at: "2026-12-01T06:30:00Z", prizeCents: 1800000 },
    ],
    nonTransferable: true, terms: "Ejemplo de diseño; datos ficticios.",
};

test("un ticket térmico agrupa cinco folios en dos columnas y en una sola página", async () => {
    const paper = raffleTicketPaper(ticket);
    assert.deepEqual(paper.rows, [["017986", "017987"], ["017988", "017989"], ["017990"]]);
    assert.equal(paper.customer.at(-1), "Tarjeta: ********0000");
    assert.equal(paper.customer[1], "Cuenta: 17 - FRECUENTE");
    assert.equal(paper.title, "SORTEO DE LA TARDE");
    assert.equal(paper.prizeTotal, "$60,000.00 A REPARTIR");
    assert.match(paper.drawDate, /LUNES,? 30 DE NOVIEMBRE DE 2026.*MARTES,? 1 DE DICIEMBRE DE 2026/);
    assert.match(paper.date, /17:45:08/);
    assert.equal(paper.draws.length, 7);
    assert.match(paper.draws.at(-1), /01\/12\/2026.*00:30.*\$18,000\.00/);
    assert.ok(paper.terms.some(term => /Acumulación: desde.*17:00.*18:00/.test(term)));
    assert.ok(paper.terms.some(term => /Vigencia para reclamar premios: hasta.*12:30/.test(term)));
    assert.ok(paper.terms.some(term => /personal e intransferible/.test(term)));
    assert.ok(paper.terms.some(term => /remanente podrá acumularse/.test(term)));
    const doc = new PDFDocument({ autoFirstPage: false, compress: false });
    const pieces = [];
    const stream = new Writable({ write(chunk, _, done) { pieces.push(chunk); done(); } });
    const finished = new Promise((resolve, reject) => { stream.once("finish", resolve); stream.once("error", reject); });
    doc.pipe(stream);
    writeRaffleTicketPage(doc, ticket);
    doc.end();
    await finished;
    const data = Buffer.concat(pieces).toString("latin1");
    const pages = [...data.matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
    assert.equal(pages.length, 1);
    assert.ok(Math.abs(Number(pages[0][1]) - 80 * 72 / 25.4) < 0.01);
    assert.ok(Number(pages[0][2]) < 260 * 72 / 25.4);
    const decoded = [...data.matchAll(/<([0-9a-f]+)>/gi)].map(m => Buffer.from(m[1], "hex").toString("latin1")).join("");
    for (const folio of paper.rows.flat()) assert.match(decoded, new RegExp(folio));
    assert.match(decoded, /TÉRMINOS Y CONDICIONES/);
    assert.match(decoded, /\$60,000\.00 A REPARTIR/);
    assert.match(decoded, /Vigencia para reclamar premios/);
});

test("rechaza horarios incoherentes y los premios sin importe válido", () => {
    assert.throws(() => raffleTicketPaper({ ...ticket, endsAt: ticket.startsAt }), /RAFFLE_INVALID_SCHEDULE/);
    assert.throws(() => raffleTicketPaper({ ...ticket, claimUntil: ticket.endsAt }), /RAFFLE_INVALID_SCHEDULE/);
    assert.throws(() => raffleTicketPaper({ ...ticket, draws: [{ at: ticket.endsAt, prizeCents: -1 }] }), /RAFFLE_INVALID_SCHEDULE/);
});
