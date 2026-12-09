import { pipeline } from "node:stream/promises";
import PDFDocument from "pdfkit";
import { raffleBases } from "./raffleProgress.logic.js";

const mm = n => n * 72 / 25.4;
const pageWidth = mm(80);
const margin = mm(4);
const width = pageWidth - 2 * margin;
const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const dateTime = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const issueDateTime = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const fullDate = new Intl.DateTimeFormat("es-MX", { timeZone: "America/Mexico_City", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const formatMoney = cents => money.format(cents / 100);
const formatDateTime = value => dateTime.format(new Date(value));
const folioText = value => String(value).padStart(6, "0");
const timestamp = value => {
    if (typeof value !== "string") return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const hour = Number(match[4]), minute = Number(match[5]), second = Number(match[6]);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return false;
    const calendar = new Date(Date.UTC(year, month - 1, day));
    if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() + 1 !== month || calendar.getUTCDate() !== day) return false;
    if (match[8] !== "Z") {
        const offsetHour = Number(match[10]), offsetMinute = Number(match[11]);
        if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute > 0)) return false;
    }
    return Number.isFinite(Date.parse(value));
};
const validPrize = value => Number.isSafeInteger(value) && value > 0;

function ticketDates(ticket) {
    const { startsAt, endsAt, claimUntil, issuedAt } = ticket;
    if (![startsAt, endsAt, claimUntil, issuedAt].every(timestamp) || Date.parse(startsAt) >= Date.parse(endsAt) ||
        !Array.isArray(ticket.draws) || !ticket.draws.length ||
        !ticket.draws.every(draw => timestamp(draw.at) && validPrize(draw.prizeCents))) throw new Error("RAFFLE_INVALID_SCHEDULE");
    const draws = [...ticket.draws].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const totalPrize = draws.reduce((sum, draw) => sum + draw.prizeCents, 0);
    if (!Number.isSafeInteger(totalPrize) || Date.parse(draws[0].at) < Date.parse(endsAt) ||
        Date.parse(issuedAt) >= Date.parse(draws[0].at) ||
        Date.parse(claimUntil) < Math.max(Date.parse(endsAt), Date.parse(draws.at(-1).at))) throw new Error("RAFFLE_INVALID_SCHEDULE");
    const dates = [...new Set(draws.map(draw => fullDate.format(new Date(draw.at))))];
    return { draws, totalPrize, dates, start: formatDateTime(startsAt), end: formatDateTime(endsAt), claim: formatDateTime(claimUntil) };
}

export function raffleTicketPaper(ticket) {
    if (!ticket?.folios?.length || !ticket.folios.every(folio => Number.isSafeInteger(folio) && folio > 0) ||
        new Set(ticket.folios).size !== ticket.folios.length || !Object.hasOwn(raffleBases, ticket.basis) ||
        !Number.isSafeInteger(ticket.thresholdCents) || ticket.thresholdCents <= 0) throw new Error("RAFFLE_INVALID_TICKET");
    const schedule = ticketDates(ticket);
    const voidedSet = new Set(Array.isArray(ticket.voidedFolios) ? ticket.voidedFolios : []);
    const validCount = ticket.folios.filter(folio => !voidedSet.has(folio)).length;
    const voidedCount = ticket.folios.length - validCount;
    const rows = [];
    for (let index = 0; index < ticket.folios.length; index += 2) {
        rows.push(ticket.folios.slice(index, index + 2).map(folio => (voidedSet.has(folio) ? `${folioText(folio)} (ANULADO)` : folioText(folio))));
    }
    const statusBanner = voidedCount === 0
        ? null
        : validCount === 0
            ? "TICKET ANULADO — SIN FOLIOS VÁLIDOS"
            : `REIMPRESIÓN — ${voidedCount} FOLIO(S) ANULADO(S)`;
    const card = ticket.cardEnding ? `********${String(ticket.cardEnding).slice(-4)}` : "No registrada";
    const drawDate = schedule.dates.join(" y ");
    const mechanism = `Por cada ${formatMoney(ticket.thresholdCents)} de ${raffleBases[ticket.basis]} que cumplan la regla de la campaña se genera un folio.`;
    const terms = [
        ticket.eligibilityText || "Participan los clientes que cumplan las condiciones de la campaña.",
        `Acumulación: desde ${schedule.start} hasta ${schedule.end}, hora local del casino.`,
        `Sorteo: ${drawDate}. Los premios y sus horarios se detallan en este comprobante.`,
        `Vigencia para reclamar premios: hasta ${schedule.claim}.`,
        mechanism,
        "Los folios se emiten en orden consecutivo y son válidos para el sorteo indicado. La reimpresión conserva los mismos números.",
        ticket.requiresWinningTicket === false ? "La entrega del premio está sujeta a la identificación del ganador conforme a la campaña." : "Para reclamar un premio, presenta el folio ganador y acredita tu identidad.",
        ...(ticket.nonTransferable ? ["La participación es personal e intransferible."] : []),
        "El importe remanente podrá acumularse en otra campaña compatible según sus reglas; no se descuenta el saldo del cliente por emitir folios.",
        ...(ticket.voidedFolios?.length ? ["FOLIOS ANULADOS: "+ticket.voidedFolios.map(folioText).join(", ")] : []),
        ...(ticket.terms ? [ticket.terms] : []),
    ];
    return {
        brand: "DIAMANTE CASINO",
        title: `SORTEO ${String(ticket.name).replace(/^sorteo\s+/i, "").toUpperCase()}`,
        drawDate: drawDate.toUpperCase(),
        prizeTotal: `${formatMoney(schedule.totalPrize)} A REPARTIR`,
        date: issueDateTime.format(new Date(ticket.issuedAt)),
        identity: [`Cajero: ${ticket.cashier || "SISTEMA"}`, `Terminal: ${ticket.terminal || "CAJA"}`],
        customer: [`Cliente: ${ticket.customer}`, `Cuenta: ${ticket.accountNumber ?? ticket.clientId}${ticket.category ? ` - ${ticket.category}` : ""}`, `Tarjeta: ${card}`],
        mechanic: `POR CADA ${formatMoney(ticket.thresholdCents)} DE ${raffleBases[ticket.basis].toUpperCase()} RECIBE UN FOLIO PARA PARTICIPAR`,
        mechanicDetail: mechanism,
        drawParticipation: `SORTEO: ${drawDate.toUpperCase()}`,
        draws: schedule.draws.map(draw => `${formatDateTime(draw.at)} · ${formatMoney(draw.prizeCents)}`),
        statusBanner,
        rows,
        ticketNumber: `Número de ticket: ${folioText(ticket.id)}`,
        total: voidedCount > 0 ? `Folios válidos: ${validCount} de ${ticket.folios.length} (${voidedCount} anulados)` : `Total de folios: ${ticket.folios.length}`,
        terms,
    };
}

// Medimos primero todo el contenido, incluyendo textos largos y folios. La
// altura no está ligada a la configuración de papel carta de la impresora.
export function writeRaffleTicketPage(doc, ticket) {
    const paper = raffleTicketPaper(ticket);
    const text = (value, size = 10, align = "left", font = "Helvetica") => ({ value, size, align, font });
    const rule = { rule: true, height: 7 };
    const blocks = [
        text(paper.brand, 14, "center", "Helvetica-Bold"),
        text(paper.title, 12, "center", "Helvetica-Bold"),
        ...(paper.statusBanner ? [text(paper.statusBanner, 10, "center", "Helvetica-Bold")] : []),
        text(paper.drawDate, 10, "center"),
        text(paper.prizeTotal, 11, "center"),
        rule,
        text(paper.date, 9, "right"),
        ...paper.identity.map(value => text(value)),
        rule,
        text(paper.mechanic, 10, "center", "Helvetica-Bold"),
        text(paper.drawParticipation, 9, "center", "Helvetica-Bold"),
        text(paper.mechanicDetail, 9, "center"),
        text("HORARIOS Y PREMIOS", 9, "center", "Helvetica-Bold"),
        ...paper.draws.map(value => text(value, 9, "center")),
        rule,
        ...paper.customer.map(value => text(value)),
        rule,
        ...paper.rows.map(row => ({ row, size: 16, font: "Helvetica-Bold", height: 22 })),
        rule,
        text(paper.ticketNumber, 10, "left", "Helvetica-Bold"),
        text(paper.total, 9),
        rule,
        text("TÉRMINOS Y CONDICIONES", 9, "center", "Helvetica-Bold"),
        ...paper.terms.map(value => text(value, 8.5, "left")),
    ];
    for (const block of blocks) {
        if (block.height != null) continue;
        doc.font(block.font).fontSize(block.size);
        block.height = doc.heightOfString(block.value, { width, align: block.align });
    }
    doc.addPage({ size: [pageWidth, mm(4) + 2 + blocks.reduce((sum, block) => sum + block.height, 0)], margins: { top: mm(1), bottom: mm(3), left: margin, right: margin } });
    let top = mm(1);
    for (const block of blocks) {
        if (block.rule) {
            doc.moveTo(margin, top + 3).lineTo(pageWidth - margin, top + 3).dash(2).lineWidth(0.5).stroke().undash();
        } else if (block.row) {
            doc.font(block.font).fontSize(block.size);
            block.row.forEach((value, index) => doc.text(value, block.row.length === 1 ? margin : margin + index * width / 2, top, { width: block.row.length === 1 ? width : width / 2, align: "center", lineBreak: false }));
        } else {
            doc.font(block.font).fontSize(block.size).text(block.value, margin, top, { width, align: block.align });
        }
        top += block.height;
    }
}

export async function streamRaffleTicketPdf(ticket, output) {
    const doc = new PDFDocument({ autoFirstPage: false });
    writeRaffleTicketPage(doc, ticket);
    const write = pipeline(doc, output);
    doc.end();
    await write;
}
