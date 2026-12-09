// Sólo presentación: el modelo financiero de receiptPaper pertenece al sistema.
// Compartido con el navegador para que vista previa, texto, PDF y papel usen
// exactamente las mismas reglas. No consulta datos ni tiene efectos secundarios.
export const RECEIPT_PRESENTATION_TARGETS = Object.freeze(["A", "B"]);
export const RECEIPT_PRESENTATION_KINDS = Object.freeze(["deposit", "refund", "prize"]);
export const RECEIPT_PRESENTATION_LIMITS = Object.freeze({ rows: 8, concept: 48, value: 120 });

const plainText = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ .,!;:?¡¿'’()–-]+$/u;
// No se admiten importes, identificadores, constancias o afirmaciones sobre
// la operación económica en texto de plantilla. El detalle adicional es para
// información de atención y mensajes institucionales; no sustituye los hechos
// monetarios, que se imprimen completos en su propia sección.
const reservedTerms = /\b(?:abon|acredit|ajust|apuest|audit|autentic|autoriz|balanc|billet|brut|cancel|capital|carg|cau[sfz]|centav|certific|cobr|coin|comision|comprob|constan|contab|copi|credit|deduc|descarg|descuent|declar|deposit|devol|diner|divis|dolar|donacion|efectiv|egres|estad|factur|firm|fiscal|foli|fond|gratuit|grav|impuest|ingres|jackpot|jurid|legal|liquid|moned|mont|net|numer|oblig|oficial|operacion|operador|original|pag|percib|permis|pes|premi|promocion|recarg|recib|reembols|reemb|regal|registr|replic|retenc|reten|retir|rfid|saldo|sell|series?|tarjet|tas|total|transac|tribut|validez|valido|valor|verific|wager|zero|cero|diez|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|cient|miles|mill|billon|trillon|porcentaje|unpaid|withheld|gross|refund|payment|tax|cash|credit|paid|deposit|amount|balance|dollar|currency)\w*/u;
const separateNumericTerms = /\b(?:mil|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|once|doce|trece|catorce|quince|diecis\w*|veinti\w*|euro\w*|por ciento|sin cargo|sin coste|gratis|libre de|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|percent|fee|free)\b/u;
const reservedAcronym = /\b(?:i[ .-]*e[ .-]*p[ .-]*s|i[ .-]*s[ .-]*r|i[ .-]*v[ .-]*a|c[ .-]*f[ .-]*d[ .-]*i|s[ .-]*a[ .-]*t|r[ .-]*f[ .-]*c|m[ .-]*x[ .-]*n|u[ .-]*s[ .-]*d|r[ .-]*f[ .-]*i[ .-]*d)\b/u;

function presentationError(message) {
    return Object.assign(new Error(message), { status: 400, code: "INVALID_RECEIPT_PRESENTATION" });
}

function normalizedText(value, max, field) {
    if (typeof value !== "string") throw presentationError(`El ${field} debe ser texto.`);
    const text = value.trim().normalize("NFC");
    if (!text || text.length > max || !plainText.test(text) || !/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/u.test(text)) {
        throw presentationError(`El ${field} admite de uno a ${max} caracteres de texto, sin números ni signos monetarios.`);
    }
    const comparable = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.,;:!?¡¿'’()–-]/g, " ").replace(/ +/g, " ");
    if (reservedTerms.test(comparable) || separateNumericTerms.test(comparable) || reservedAcronym.test(comparable)) {
        throw presentationError(`El ${field} debe ser exclusivamente informativo. Los datos financieros, legales y fiscales son automáticos.`);
    }
    return text;
}

export function validateReceiptPresentationLayout(layout) {
    if (!layout || typeof layout !== "object" || Array.isArray(layout)
        || Object.keys(layout).some(key => !["rows", "align"].includes(key))
        || !Array.isArray(layout.rows) || layout.rows.length > RECEIPT_PRESENTATION_LIMITS.rows) {
        throw presentationError("Plantilla inválida. Agrega como máximo ocho renglones informativos.");
    }
    const align = layout.align ?? "left";
    if (!["left", "center"].includes(align)) throw presentationError("La alineación no es válida.");
    const rows = layout.rows.map((row) => {
        if (!row || typeof row !== "object" || Array.isArray(row)
            || Object.keys(row).some(key => !["concept", "value"].includes(key))) {
            throw presentationError("Cada renglón permite exclusivamente concepto y texto.");
        }
        return {
            concept: normalizedText(row.concept, RECEIPT_PRESENTATION_LIMITS.concept, "concepto"),
            value: normalizedText(row.value, RECEIPT_PRESENTATION_LIMITS.value, "valor"),
        };
    });
    return { align, rows };
}

// Una operación mixta conserva todos sus importes y usa la plantilla del
// retiro; un retiro mixto de capital y premio usa Premio. No se maquilla un
// pago sin clasificar con otra clase de comprobante.
export function receiptPresentationKind(receipt) {
    const withdrawal = receipt?.withdrawal;
    if (withdrawal) {
        const prize = Number(withdrawal.prize);
        const refund = Number(withdrawal.refund);
        if (Number(withdrawal.unclassified) > 0 || !Number.isFinite(prize) || !Number.isFinite(refund)) return null;
        if (prize > 0) return "prize";
        if (refund > 0) return "refund";
        return null;
    }
    if (Number(receipt?.amounts?.pago) > 0 || Number(receipt?.amounts?.jackpot) > 0) return null;
    return receipt?.deposit && Number(receipt.deposit.gross) > 0 ? "deposit" : null;
}

export function normalizeReceiptPresentationSnapshot(snapshot, { target, kind, simulation = false } = {}) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
        || !RECEIPT_PRESENTATION_TARGETS.includes(snapshot.target)
        || !RECEIPT_PRESENTATION_KINDS.includes(snapshot.kind)
        || (target && snapshot.target !== target) || (kind && snapshot.kind !== kind)) return null;
    const validId = Number.isSafeInteger(snapshot.id) && snapshot.id > 0;
    const validVersion = Number.isSafeInteger(snapshot.version) && snapshot.version > 0;
    if (!(validId && validVersion) && !(simulation && snapshot.id == null && snapshot.version == null)) return null;
    try {
        return {
            id: validId ? snapshot.id : null,
            version: validVersion ? snapshot.version : null,
            target: snapshot.target,
            kind: snapshot.kind,
            layout: validateReceiptPresentationLayout(snapshot.layout),
        };
    } catch {
        // Una fotografía ilegible no puede sustituir ningún dato del ticket.
        return null;
    }
}

export function receiptPresentationForRender(receipt, audit) {
    const target = audit ? "B" : receipt?.receiptSource === "B" ? "B" : "A";
    const kind = receiptPresentationKind(receipt);
    if (!kind) return null;
    const snapshot = receipt?.presentations?.[target] ?? receipt?.presentation;
    return normalizeReceiptPresentationSnapshot(snapshot, { target, kind, simulation: Boolean(receipt.simulation) });
}

// El JSON interno de la venta conserva ambas versiones. La API y el registro
// publicado en B sólo exponen la versión de su propia fuente, nunca la ajena.
export function receiptForPresentationTarget(receipt, target) {
    const { presentations, presentation, receiptSource, ...publicReceipt } = receipt;
    const kind = receiptPresentationKind(receipt);
    const selected = kind && normalizeReceiptPresentationSnapshot(presentations?.[target] ?? presentation, { target, kind });
    if (selected) return { ...publicReceipt, receiptSource: target, presentation: selected };
    // Conservar los tickets anteriores: sin fotografía nueva no hay cambio de
    // plantilla ni de contenido en la reimpresión histórica.
    return publicReceipt;
}
