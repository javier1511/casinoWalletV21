import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import PromotionWagerSummary from "./PromotionWagerSummary.js";
import { escapeReportText } from "./ReportFields.js";

const currency = new CurrencyFormatter();
/* Las consultas de auditoría entregan centavos enteros. No sumamos los
   fondos reservados al saldo bloqueado: la reserva ya forma parte de él. */
const formatCents = (value) => {
    if (value == null || value === "") return "Sin verificar";
    return currency.format(Number(value) / 100);
};

/* Consulta de sólo lectura; cliente y asignación se validan en backend. */
export async function loadPromotionReplay(clientId, promotionId) {
    const response = await apiFetch(
        `${API_URL}/promotions/clients/${clientId}/${promotionId}/replay`,
        { cache: "no-store" },
    );
    const result = await response.json();
    if (!response.ok || !result.ok) {
        throw new Error(result.message || "No se pudo consultar la promoción");
    }
    return result.data;
}

/* =========================================================
   GANANCIAS BLOQUEADAS Y WAGERING
   Presenta saldos actuales separados de la actividad histórica.
   inMachineCents es lo cargado pendiente de liquidación, no el
   crédito físico restante. El progreso proviene de apuestas ya
   atribuidas por el servidor; no se estima a partir de premios.
========================================================= */
export function renderPromotionReplayPanel(container, data, promotion) {
    container.replaceChildren();
    container.className = "promotion-replay-panel";
    if (!promotion) {
        container.textContent = "No se encontró la asignación promocional.";
        return;
    }
    new PromotionWagerSummary(promotion).render(container);
    if (!data) {
        const notice = document.createElement("p");
        notice.textContent =
            "Esta asignación no utiliza la política de reutilización de ganancias bloqueadas (replay v1).";
        container.appendChild(notice);
        return;
    }
    const balance = data.balance;
    const balances = document.createElement("section");
    balances.innerHTML = `
        <h3>Ubicación de las ganancias bloqueadas</h3>
        <dl class="promotion-wager-summary__amounts">
            <div><dt>Fuera de máquina, incluye reservas</dt><dd>${escapeReportText(formatCents(balance?.lockedCents))}</dd></div>
            <div><dt>Sin reservar</dt><dd>${escapeReportText(formatCents(balance?.availableCents))}</dd></div>
            <div><dt>Reservado para transferencia</dt><dd>${escapeReportText(formatCents(balance?.reservedCents))}</dd></div>
            <div><dt>Cargado pendiente de liquidar</dt><dd>${escapeReportText(formatCents(balance?.inMachineCents))}</dd></div>
        </dl>
        <p>Las reservas están incluidas en el saldo fuera de máquina. Lo cargado pendiente de liquidar no representa el crédito físico actual ni se suma al saldo disponible.</p>`;
    const eligibility = document.createElement("p");
    eligibility.textContent =
        balance?.eligible === true
            ? "La asignación permite nuevas cargas de ganancias bloqueadas según su saldo y las validaciones de sesión."
            : "No se ha confirmado que la asignación permita nuevas cargas de ganancias bloqueadas.";
    balances.appendChild(eligibility);
    container.appendChild(balances);

    /* El avance puede confirmarse antes del cierre. Cada fila identifica
       cuánto se apostó por origen y cuánto se aplicó al requisito. */
    const progressSection = document.createElement("section");
    progressSection.className = "promotion-replay-table";
    progressSection.innerHTML = `
        <h3>Wagering verificado por sesión</h3>
        <table class="report-centered-table">
            <thead><tr>
                <th scope="col">Sesión</th>
                <th scope="col">Apostado con capital promocional</th>
                <th scope="col">Apostado con ganancias bloqueadas</th>
                <th scope="col">Apuesta elegible total</th>
                <th scope="col">Aplicado al requisito</th>
                <th scope="col">Última verificación</th>
            </tr></thead><tbody></tbody>
        </table>`;
    const progressRows = progressSection.querySelector("tbody");
    for (const progress of data.progress || []) {
        const row = document.createElement("tr");
        row.innerHTML = `
            <td>${escapeReportText(progress.session_id)}</td>
            <td>${escapeReportText(formatCents(progress.principal_attributed_cents))}</td>
            <td>${escapeReportText(formatCents(progress.locked_attributed_cents))}</td>
            <td>${escapeReportText(formatCents(progress.attributed_cents))}</td>
            <td>${escapeReportText(formatCents(progress.applied_cents))}</td>
            <td>${escapeReportText(progress.confirmed_at || "Sin verificar")}</td>`;
        progressRows.appendChild(row);
    }
    if (!data.progress?.length) {
        progressRows.innerHTML =
            '<tr><td colspan="6">No hay aportes de wagering verificados para esta asignación.</td></tr>';
    }
    container.appendChild(progressSection);

    /* La tabla de liquidación conserva importes históricos, incluso si
       las ganancias posteriormente se cargaron en otra sesión. */
    const sessionsSection = document.createElement("section");
    sessionsSection.className = "promotion-replay-table";
    sessionsSection.innerHTML = `
        <h3>Movimientos de ganancias bloqueadas por sesión</h3>
        <table class="report-centered-table">
            <thead><tr>
                <th scope="col">Sesión</th><th scope="col">Bloqueado cargado</th>
                <th scope="col">Bloqueado apostado</th><th scope="col">Premios al reapostar bloqueado</th>
                <th scope="col">Bloqueado retornado al cerrar</th><th scope="col">Liberado</th><th scope="col">Estado</th>
            </tr></thead><tbody></tbody>
        </table>`;
    const sessionRows = sessionsSection.querySelector("tbody");
    for (const session of data.sessions || []) {
        const row = document.createElement("tr");
        const settled = session.status === "settled";
        row.innerHTML = `
            <td>${escapeReportText(session.session_id)}</td>
            <td>${escapeReportText(formatCents(session.loaded_cents))}</td>
            <td>${escapeReportText(settled ? formatCents(session.wagered_cents) : "Pendiente de liquidar")}</td>
            <td>${escapeReportText(settled ? formatCents(session.won_cents) : "Pendiente de liquidar")}</td>
            <td>${escapeReportText(settled ? formatCents(session.returned_cents) : "Pendiente de liquidar")}</td>
            <td>${escapeReportText(formatCents(session.released_cents))}</td>
            <td>${settled ? "Liquidada" : "Abierta"}</td>`;
        sessionRows.appendChild(row);
    }
    if (!data.sessions?.length) {
        sessionRows.innerHTML =
            '<tr><td colspan="7">Sin sesiones registradas.</td></tr>';
    }
    container.appendChild(sessionsSection);
}
