export const FISCAL_JURISDICTIONS = Object.freeze({
    federal: "Federal",
    state: "Estatal",
    municipal: "Municipal",
});

export const FISCAL_TAXPAYER_ROLES = Object.freeze({
    participant: "Participante (cliente)",
    operator: "Operador (establecimiento)",
});

export const FISCAL_EVENT_TYPES = Object.freeze({
    deposit: "Recarga / depósito",
    prize: "Pago de premio",
    period_operator: "Obligación de periodo del operador",
});

export const FISCAL_TAXABLE_BASE_TYPES = Object.freeze({
    gross_deposit: "Importe bruto recibido en recarga",
    prize_amount: "Premio gravable (exceso sobre devolución de capital)",
    operator_net_gaming_revenue: "Ingreso neto de juegos (recargas brutas menos pagos/devoluciones del periodo, mínimo $0)",
    operator_gross_deposits: "Recargas / depósitos brutos recibidos en el periodo",
    operator_coin_in: "Total apostado (Coin In de sesiones liquidadas)",
    operator_machine_win: "Resultado neto de máquina (GGR de sesiones liquidadas, mínimo $0)",
    operator_prizes_paid: "Premios gravables pagados en el periodo",
});

export const FISCAL_SETTLEMENT_MODES = Object.freeze({
    withheld_from_client: "Retenido / descontado al cliente",
    assumed_by_operator: "Asumido por el operador (sin descuento al cliente)",
    operator_obligation: "Obligación propia del operador",
});

export const FISCAL_CAUSATION_MOMENTS = Object.freeze({
    deposit_receipt: "Al recibir el depósito / recarga",
    prize_payment: "Al pagar o entregar el premio",
    period_close: "Al cierre del periodo operativo / mensual",
});

export const FISCAL_DEDUCTION_KINDS = Object.freeze({
    acreditamiento: "Acreditamiento legal",
    deduccion_autorizada: "Deducción autorizada",
    compensacion_legal: "Compensación legal",
});

export const FISCAL_DEDUCTION_APPLIES_TO = Object.freeze({
    tax_due: "Sobre el impuesto causado",
    tax_base: "Sobre la base gravable",
});

export const FISCAL_WITHDRAWAL_RULE_MODES = Object.freeze({
    full_or_prize_only: "Retiro total o sólo premio (seguir jugando)",
    full_only: "Sólo retiro total obligatorio",
});

export const FISCAL_VALIDATION_CHECKLIST = Object.freeze([
    {
        id: "tamaulipas_participation_10",
        title: "Participación estatal en apuestas (10%) — Ley de Hacienda de Tamaulipas arts. 24 Bis a 24 Septies",
        detail: "Validar vigencia 2026, hecho generador sobre erogaciones/recargas destinadas a apostar, base gravable exacta, momento de causación/retención y tratamiento en devoluciones sin juego.",
        legalUrl: "https://www.congresotamaulipas.gob.mx/Parlamentario/Archivos/Leyes/Ley%20de%20Hacienda%2012-feb-2026-2.pdf",
    },
    {
        id: "lisr_prizes_1_and_state_6",
        title: "ISR federal sobre premios (1%) y Estatal sobre premios (6%) — LISR arts. 137 a 139",
        detail: "Revisar el tratamiento específico del ISR sobre premios de juegos con apuestas (art. 138 LISR), la base estatal y la obligación de retiro total sin remanentes prevista en el art. 24 Ter, fracción II de la ley de Tamaulipas.",
        legalUrl: "https://www.diputados.gob.mx/LeyesBiblio/pdf/LISR.pdf",
    },
    {
        id: "operator_state_6_and_ieps_50",
        title: "Obligaciones propias del operador: Estatal sobre juegos (6%) e IEPS federal (50%) — Ley del IEPS arts. 2 II B, 18 y 5-B",
        detail: "Validar tasa IEPS, base gravable art. 18 LIEPS, acreditamientos procedentes (art. 5-B LIEPS), así como la base estatal del art. 24 Ter, incluidas cantidades y beneficios promocionales y devoluciones efectivamente registradas. La estimación a partir de recargas y pagos no sustituye esa conciliación ni las obligaciones del operador.",
        legalUrl: "https://www.diputados.gob.mx/LeyesBiblio/pdf_mov/Ley_del_Impuesto_Especial_sobre_Produccion_y_Servicios.pdf",
    },
    {
        id: "receipts_cfdi_and_commercial_policy",
        title: "Comprobantes, CFDI y separación de política comercial",
        detail: "Confirmar que los tickets internos no sustituyen un CFDI ni constancia de retenciones cuando proceda; verificar que la reserva comercial (incluida la opción 0%) se mantenga separada de cualquier impuesto legal y no desactive obligaciones debidas.",
        legalUrl: null,
    },
]);

export const TAMAULIPAS_2026_REFERENCE_PROFILE = Object.freeze({
    code: "MX-TAM-2026-REF",
    name: "Tamaulipas 2026 · Perfil de referencia",
    entity_code: "MX-TAM",
    entity_name: "Tamaulipas",
    valid_from_date: "2026-01-01",
    valid_until_date: null,
    withdrawal_rule_mode: "full_only",
    validation_notes: "Perfil inicial de referencia en borrador. Requiere validación del responsable fiscal antes de activarse.",
    concepts: [
        {
            code: "state_betting_participation",
            name: "Participación estatal en apuestas",
            jurisdiction: "state",
            taxpayer_role: "participant",
            event_type: "deposit",
            taxable_base_type: "gross_deposit",
            rate_bps: 1000,
            settlement_mode: "withheld_from_client",
            causation_moment: "deposit_receipt",
            enabled: 1,
            display_order: 10,
            legal_reference: "Ley de Hacienda del Estado de Tamaulipas, arts. 24 Bis a 24 Septies",
            validation_note: "Revisar base gravable y vigencia. El art. 24 Sexies establece que la retención causada no se devuelve; distinguirla de una devolución de capital disponible.",
        },
        {
            code: "federal_isr_prize",
            name: "ISR federal sobre premios",
            jurisdiction: "federal",
            taxpayer_role: "participant",
            event_type: "prize",
            taxable_base_type: "prize_amount",
            rate_bps: 100,
            settlement_mode: "withheld_from_client",
            causation_moment: "prize_payment",
            enabled: 1,
            display_order: 20,
            legal_reference: "Ley del ISR, arts. 137 a 139",
            validation_note: "Revisar la disposición específica de premios de juegos con apuestas del art. 138 LISR, su base y retención aplicable.",
        },
        {
            code: "state_prize_tax",
            name: "Impuesto estatal sobre premios",
            jurisdiction: "state",
            taxpayer_role: "participant",
            event_type: "prize",
            taxable_base_type: "prize_amount",
            rate_bps: 600,
            settlement_mode: "withheld_from_client",
            causation_moment: "prize_payment",
            enabled: 1,
            display_order: 30,
            legal_reference: "Ley de Hacienda del Estado de Tamaulipas (Impuesto sobre premios de juegos con apuestas)",
            validation_note: "Confirmar vigencia estatal y base específica de premios. El art. 24 Ter, fracción II exige retiro total sin remanente.",
        },
        {
            code: "state_operator_gaming",
            name: "Impuesto estatal sobre juegos con apuestas (operador)",
            jurisdiction: "state",
            taxpayer_role: "operator",
            event_type: "period_operator",
            taxable_base_type: "operator_net_gaming_revenue",
            rate_bps: 600,
            settlement_mode: "operator_obligation",
            causation_moment: "period_close",
            enabled: 1,
            display_order: 40,
            legal_reference: "Ley de Hacienda del Estado de Tamaulipas (Juegos con apuestas y sorteos — operador)",
            validation_note: "Obligación propia del operador. Conciliar la base del art. 24 Ter, incluidos beneficios promocionales y conceptos de premio/devolución efectivamente registrados; esta estimación no es una declaración. No es retención del cliente.",
        },
        {
            code: "federal_ieps_operator",
            name: "IEPS federal juegos con apuestas y sorteos (operador)",
            jurisdiction: "federal",
            taxpayer_role: "operator",
            event_type: "period_operator",
            taxable_base_type: "operator_net_gaming_revenue",
            rate_bps: 5000,
            settlement_mode: "operator_obligation",
            causation_moment: "period_close",
            enabled: 1,
            display_order: 50,
            legal_reference: "Ley del IEPS, arts. 2 fracc. II inciso B, 18 y 5-B",
            validation_note: "Obligación propia del operador. Conciliar la base y los conceptos que legalmente pueden disminuirse conforme al art. 18 LIEPS; validar acreditamientos del art. 5-B. No es retención del cliente.",
        },
    ],
});

export const COMMERCIAL_POLICY_TEMPLATES = Object.freeze({
    zero_reserve: Object.freeze({
        code: "COM-RES-0",
        name: "Sin reserva comercial (0%)",
        base_percent_bps: 10000,
        reserve_percent_bps: 0,
        notes: "Acreditación comercial sin reserva (0%). No desactiva ni altera impuestos legalmente debidos cuando exista un perfil fiscal activo.",
    }),
    legacy_standard: Object.freeze({
        code: "COM-RES-750",
        name: "Reserva comercial estándar (10% sobre base 75% = 7.5%)",
        base_percent_bps: 7500,
        reserve_percent_bps: 1000,
        notes: "Reserva comercial equivalente al esquema histórico de caja (10% de base interna del 75%, es decir $7.50 por cada $100.00). Es una reserva comercial, no un impuesto.",
    }),
});

export function formatRatePercent(rateBps) {
    const pct = Number(rateBps || 0) / 100;
    return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/0$/, "")}%`;
}

export function effectiveCommercialReserveBps(basePercentBps, reservePercentBps) {
    return Number((BigInt(basePercentBps) * BigInt(reservePercentBps) + 5000n) / 10000n);
}
