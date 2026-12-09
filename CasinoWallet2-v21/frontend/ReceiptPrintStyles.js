// La impresión tiene sus propias reglas: no depende del CSS del menú ni del modal.
export const receiptPrintStyles = `
html, body { margin: 0; padding: 0; min-height: 0; height: auto; }
body { width: 80mm; background: #fff; color: #111; }
.receipt-paper { box-sizing: border-box; width: 80mm; padding: 1mm 4mm 2mm; margin: 0;
    font: 12px/1.2 Arial, sans-serif; text-align: center; overflow-wrap: anywhere; break-inside: avoid; }
.receipt-paper p, .receipt-paper dl, .receipt-paper dd { margin: 0; }
.receipt-paper__logo { display: inline-block; width: 24px; height: 24px; object-fit: contain; vertical-align: middle; margin: 0 4px 0 0; }
.receipt-paper__brand { display: inline-block; font-size: 14px; font-weight: 700; font-style: italic; vertical-align: middle; }
.receipt-paper__title { border-top: 1px dashed #111; margin: 3px 0; padding-top: 3px; font-size: 14px; line-height: 1.15; text-transform: uppercase; }
.receipt-paper dl > div { display: block; margin: 0; padding: 0; }
.receipt-paper dt, .receipt-paper dd { display: inline; }
.receipt-paper dt::after { content: ": "; }
.receipt-paper__identity dd, .receipt-paper__customer, .receipt-paper__value, .receipt-paper__status { font-weight: 700; }
.receipt-paper__label { margin-top: 2px !important; }
.receipt-paper__amounts { border-block: 1px dashed #111; padding-block: 3px; margin-block: 4px !important; }
.receipt-paper__amounts > div { display: flex !important; justify-content: space-between; gap: 5px; text-align: left; }
.receipt-paper__amounts dt::after { content: none; }
.receipt-paper__amounts dd { white-space: nowrap; font-variant-numeric: tabular-nums; }
.receipt-paper__additional { border-bottom: 1px dashed #111; padding-bottom: 3px; margin-bottom: 4px; overflow-wrap: anywhere; }
.receipt-paper__additional[data-align="left"] { text-align: left; }
.receipt-paper__additional[data-align="center"] { text-align: center; }
.receipt-paper__additional-title { font-size: 9px; font-weight: 700; }
.receipt-paper__additional-details dt { font-weight: 600; }
.receipt-paper__total { font-weight: 700; }
.receipt-paper__signature { width: min(100%, 60mm); margin: 12px auto 6px; padding-top: 22px; text-align: center; }
.receipt-paper__signature-line { border-bottom: 1px dashed #111; margin-bottom: 3px; }
.receipt-paper__signature-name { font-size: 10px; font-weight: 700; text-transform: uppercase; }
.receipt-paper__footer { font-size: 10px; font-weight: 700; }
.receipt-paper__notice, .receipt-paper__provenance { font-size: 9px; margin-top: 2px !important; }
.receipt-paper__operator { margin: 2px 0; font-size: 9px; line-height: 1.15; }
.receipt-paper__simulation-banner { border: 1.5px solid #111; padding: 3px 4px; margin: 0 0 3px !important; font-size: 10px; font-weight: 800; letter-spacing: 0.02em; text-transform: uppercase; background: #eee; }
.receipt-paper__simulation-subbanner { margin: 0 0 4px !important; font-size: 9px; font-weight: 700; }

/* Depósito puro: encabezado y datos compactos; se imprime a la altura real. */
.receipt-paper--deposit { padding: 0 4mm; font: 11px/1.15 Arial, sans-serif; }
.receipt-paper--deposit .receipt-paper__brand { display: block; margin: 0; font-size: 14px; font-style: normal; line-height: 1.1; }
.receipt-paper--deposit .receipt-paper__operator { margin: 2px 0; font-size: 9px; line-height: 1.15; }
.receipt-paper--deposit .receipt-paper__title { margin: 2px 0; padding-top: 2px; font-size: 13px; line-height: 1.15; }
.receipt-paper--deposit .receipt-paper__identity dd, .receipt-paper--deposit .receipt-paper__customer, .receipt-paper--deposit .receipt-paper__value { font-weight: 600; }
.receipt-paper--deposit .receipt-paper__label { margin-top: 1px !important; }
.receipt-paper--deposit .receipt-paper__amounts { border-block: 1px dashed #111; margin-block: 2px !important; padding-block: 2px; }
.receipt-paper--deposit .receipt-paper__amounts > div { width: min(100%, 66mm); margin-inline: auto; align-items: baseline; justify-content: center; gap: 2px; }
.receipt-paper--deposit .receipt-paper__amounts dt { order: 0; }
.receipt-paper--deposit .receipt-paper__amounts > div::after { content: ""; flex: 1 1 0; min-width: 4px; border-bottom: 1px dotted #111; order: 1; }
.receipt-paper--deposit .receipt-paper__amounts dd { order: 2; font-weight: 700; }
.receipt-paper--deposit .receipt-paper__footer { font-size: 9px; line-height: 1.15; }
.receipt-paper--deposit .receipt-paper__notice, .receipt-paper--deposit .receipt-paper__provenance { font-size: 8px; margin-top: 1px !important; }
`;

export function receiptPageSize(height) {
    // Los 2 px de tolerancia evitan una segunda página por redondeos de Chromium.
    return `@page { size: 80mm ${Math.ceil(height) + 2}px; margin: 0 }`;
}
