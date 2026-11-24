import db from "../audit/auditReportContext.js";
const explanations = {
    PREVIOUS_MACHINE_CREDIT_HELD: "El recibo incluye crédito anterior. El expediente distingue el importe devuelto al cliente y el saldo pendiente de identificar.",
    SESSION_PHYSICAL_CREDIT_MISMATCH: "El crédito de la máquina difiere del importe reconstruido. Se detuvo el retiro.",
    SESSION_RECEIPT_AMOUNT_REVIEW: "Existe un retiro confirmado. Falta conciliar el importe y los medidores.",
    SESSION_CREDIT_METERS_CHANGED: "Los contadores cambiaron durante el cierre.",
    SOURCE_PRIZE_ORIGIN_AMBIGUOUS:
        "La lectura agrupa apuestas de varias carteras; no demuestra a cuál pertenecen los premios.",
    PROMOTION_REPLAY_LOAD_TIME_UNKNOWN:
        "Falta demostrar el momento de una carga promocional respecto a las apuestas.",
    SOURCE_LOAD_TIME_OR_SOURCE_MISSING:
        "Falta evidencia de la cartera o del momento de una carga.",
    AUTOMATIC_CLOSURE_NOT_ELIGIBLE:
        "La sesión requiere revisión del operador o tiene otra recuperación en curso.",
    AUTOMATIC_CLOSURE_METERS_CHANGED:
        "Los medidores cambiaron después del retiro; requiere revisión.",
    AUTOMATIC_CLOSURE_ZERO_CREDIT_REQUIRED:
        "Falta una lectura reciente que confirme crédito cero en la máquina.",
};
export function explainSessionIncident(session) {
    if (!session.had_incident) {
        return {
            source_issue: "Sin incidencias",
            automatic_closure_status: "No aplica",
        };
    }
    const attempt = db
        .prepare(
            `
        SELECT
            state,
            cause_code
        FROM
            automatic_session_closures
        WHERE
            session_id = ?
            AND session_created_at = ?
        `,
        )
        .get(session.id, session.created_at);
    const event = db
        .prepare(
            `
        SELECT
            detail_json
        FROM
            machine_session_events
        WHERE
            session_id = ?
            AND event_type = 'cashout_confirmed_source_pending'
        ORDER BY
            id DESC
        LIMIT
            1
        `,
        )
        .get(session.id);
    let code = attempt?.cause_code;
    if (!code && event) {
        try {
            code = JSON.parse(event.detail_json).causeCode;
        } catch {
            code = null;
        }
    }
    let status = "Pendiente de evidencia o revisión";
    if (session.status === "completed") {
        status = "Sesión liquidada";
    } else if (attempt?.state === "awaiting_evidence") {
        status = "Esperando evidencia; sin abonar carteras";
    } else if (attempt?.state === "pending") {
        status = "Reintento pendiente; sin un nuevo retiro";
    }
    return {
        source_issue:
            explanations[code] ||
            code ||
            explanations[session.last_incident_code] || session.last_incident_code ||
            "Sin causa registrada",
        automatic_closure_status: status,
    };
}
