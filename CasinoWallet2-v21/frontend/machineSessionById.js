import { escapeReportText } from "./ReportFields.js";
import { hasRole } from "./RoleHome.js";
import IndicatorCard from "./IndicatorCard.js";
import DetailsModal from "./DetailsModal.js";
import renderMenu from "./menuItems.js";
import Headers from "./Headers.js";
import { renderPromotionReplayPanel } from "./PromotionReplayPanel.js";
import { openSessionResolution } from "./SessionResolution.js";
import { sessionUser, apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import RecoveryConfirm from "./RecoveryConfirm.js";
import SessionDetailsModal from "./SessionDetailsModal.js";
/* Consulta de lectura: envía filtros al reporte y valida la respuesta. */
import Pagination from "./Pagination.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import FileDownload from "./FileDownload.js";
import { walletNames } from "./WalletNames.js";
import { reportStates } from "./ReportFields.js";
import AutoRefresh from "./AutoRefresh.js";
import "./PageSession.js";
const reportPagination = new Pagination();
const reportCurrency = new CurrencyFormatter();
const reportNumber = new NumberFormatter();
const reportDateTime = new DateTimeFormatter();
const fileDownload = new FileDownload();
const getReportData = async (reportPath, filters = {}) => {
    const parameters = new URLSearchParams();
    Object.entries(filters).forEach(([field, value]) => {
        if (value !== null && value !== undefined && value !== "") {
            parameters.set(field, value);
        }
    });
    const response = await apiFetch(
        `${API_URL}/analytics/${reportPath}?${parameters}`,
        {
            method: "GET",
        },
    );
    const result = await response.json();
    if (!response.ok || result.ok !== true) {
        throw new Error(result.message || "No se pudo consultar el reporte.");
    }
    return result.data;
};
/* Inicializa el menú y comunica resultados o errores de esta página. */
const initializeReportPage = () => {
    renderMenu(document.querySelector(".menu-container"));
    const status = document.querySelector("#page-status");
    return {
        status,
        setStatus(message, isError = false) {
            status.textContent = message;
            status.classList.toggle("is-error", isError);
            if (isError) {
                status.setAttribute("role", "alert");
            } else {
                status.setAttribute("role", "status");
            }
        },
    };
};
const detailsModal = new SessionDetailsModal();
const timelineDetailsModal = new DetailsModal();
const ui = initializeReportPage();
const form = document.querySelector("#session-search");
const initial = new URLSearchParams(location.search);
form.elements.sessionId.value =
    initial.get("sessionId") || initial.get("id") || "";
let sessionId = null;
let timelinePage = 1;
let current = null;
let sequence = 0;
async function timeline() {
    if (!sessionId) {
        return;
    }
    const selectedId = sessionId;
    try {
        const result = await getReportData(`sessions/${selectedId}/timeline`, {
            source: document.querySelector("#source").value,
            page: timelinePage,
            pageSize: 40,
        });
        if (selectedId !== sessionId) {
            return;
        }
        const container = document.querySelector("#timeline");
        container.replaceChildren();
        for (const event of result.rows) {
            const _reportElement = document.createElement("article");
            _reportElement.className = "ops-timeline-item";
            const item = _reportElement;
            const _reportElement2 = document.createElement("div");
            const title = _reportElement2;
            const _reportElement3 = document.createElement("time");
            _reportElement3.textContent = reportDateTime.format(event.at) ?? "";
            const _reportElement4 = document.createElement("strong");
            _reportElement4.textContent = event.title ?? "";
            const _statusValue = event.source;
            const _statusText = document.createElement("span");
            _statusText.textContent =
                reportStates[_statusValue] || _statusValue || "Sin registro";
            _statusText.className = "ops-badge";
            _statusText.dataset.state = _statusValue || "unknown";
            title.append(_reportElement3, _reportElement4, _statusText);
            const viewButton = document.createElement("button");
            viewButton.type = "button";
            viewButton.textContent = "Ver detalle del evento";
            viewButton.addEventListener("click", () => {
                const content = document.createElement("pre");
                content.textContent = JSON.stringify(event.detail, null, 2);
                timelineDetailsModal.open(event.title, content);
            });
            const _reportElement5 = document.createElement("p");
            _reportElement5.textContent =
                (event.relation === "session"
                    ? "Vinculado a esta sesión"
                    : "Correlación por intervalo de máquina/gateway") ?? "";
            _reportElement5.className = "ops-note";
            item.append(title, _reportElement5, viewButton);
            container.append(item);
        }
        if (!result.rows.length) {
            const _reportElement6 = document.createElement("p");
            _reportElement6.textContent = "Sin eventos en esta fuente." ?? "";
            _reportElement6.className = "ops-empty";
            container.append(_reportElement6);
        }
        reportPagination.render(
            document.querySelector("#timeline-pager"),
            result,
            (next) => {
                timelinePage = next;
                timeline();
            },
        );
    } catch (error) {
        ui.setStatus(error.message, true);
    }
}
async function loadReportData() {
    const requested = Number(form.elements.sessionId.value);
    if (!Number.isSafeInteger(requested) || requested < 1) {
        return;
    }
    const version = ++sequence;
    sessionId = requested;
    ui.setStatus("Abriendo expediente…");
    try {
        const result = await getReportData(`sessions/${requested}`);
        if (version !== sequence) {
            return;
        }
        current = result;
        const session = result.session;
        const heading = document.querySelector("#session-heading");
        heading.hidden = false;
        const _reportElement7 = document.createElement("h2");
        _reportElement7.textContent =
            `Sesión ${session.id} · ${session.machine_name}` ?? "";
        const _reportElement8 = document.createElement("p");
        _reportElement8.textContent =
            `${session.client_name} · Cliente ${session.client_id} · Zona ${session.zone} · Día operativo ${session.business_date}` ??
            "";
        const _statusValue2 =
            session.recovery_status === "needs_review"
                ? "needs_review"
                : session.status;
        const _statusText2 = document.createElement("span");
        _statusText2.textContent =
            reportStates[_statusValue2] || _statusValue2 || "Sin registro";
        _statusText2.className = "ops-badge";
        _statusText2.dataset.state = _statusValue2 || "unknown";
        heading.replaceChildren(_reportElement7, _reportElement8, _statusText2);
        if (session.had_incident) {
            const _reportElement9 = document.createElement("p");
            _reportElement9.textContent =
                `Historial de incidencia: ${session.incidentHistory}` ?? "";
            _reportElement9.className = "resolution-notice";
            heading.append(_reportElement9);
        }
        if (result.operationalHold?.status === "held") {
            const _reportElement0 = document.createElement("p");
            _reportElement0.textContent =
                "Retención operativa en CasinoWallet2. No implica bloqueo físico de la IGT." ??
                "";
            _reportElement0.className = "resolution-notice";
            heading.append(_reportElement0);
        }
        if (session.last_error) {
            const _reportElement1 = document.createElement("p");
            _reportElement1.textContent =
                `Último error: ${session.last_error}` ?? "";
            _reportElement1.className = "ops-error";
            heading.append(_reportElement1);
        }
        if (hasRole(sessionUser()?.role, ["admin", "moderator"])) {
            const _reportLink = document.createElement("a");
            _reportLink.textContent = "Gestionar recuperación con autorización";
            _reportLink.className = "ops-link";
            _reportLink.href = `./operacionesSas.html?sessionId=${session.id}`;
            heading.append(_reportLink);
        }
        document.querySelector("#summary").replaceChildren();
        const cargadoIndicator = new IndicatorCard({
            title: "Cargado",
            value: reportCurrency.format(session.loaded),
            description: "Transferencias confirmadas",
        });
        cargadoIndicator.render(document.querySelector("#summary"));
        const apostadoIndicator = new IndicatorCard({
            title: "Apostado",
            value: reportCurrency.format(session.wagered),
            description:
                session.metricsExplanation || "Contabilidad de la sesión",
        });
        apostadoIndicator.render(document.querySelector("#summary"));
        const premiosIndicator = new IndicatorCard({
            title: "Premios",
            value: reportCurrency.format(session.won),
            description:
                session.metricsStatus === "observed_unattributed"
                    ? "Lectura provisional sin atribución final"
                    : "No equivale a retiro",
        });
        premiosIndicator.render(document.querySelector("#summary"));
        const winSASIndicator = new IndicatorCard({
            title: "Win SAS",
            value: reportCurrency.format(session.net),
            description: session.metricsExplanation,
        });
        winSASIndicator.render(document.querySelector("#summary"));
        const juegosIndicator = new IndicatorCard({
            title: "Juegos",
            value: reportNumber.format(session.games),
            description: session.metricsExplanation,
        });
        juegosIndicator.render(document.querySelector("#summary"));
        const creditoFisicoIndicator = new IndicatorCard({
            title: "Crédito físico",
            value: reportCurrency.format(session.physicalCredit?.amount),
            description: session.physicalCredit
                ? reportDateTime.format(session.physicalCredit.updatedAt)
                : "Sin lectura reciente verificada",
        });
        creditoFisicoIndicator.render(document.querySelector("#summary"));
        const retiroSASIndicator = new IndicatorCard({
            title: "Retiro SAS",
            value:
                session.status === "completed" && session.cashout_amount != null
                    ? reportCurrency.format(session.cashout_amount)
                    : "Sin retiro contabilizado",
            description:
                session.cashout_transaction_id || "Sin identificador de retiro",
        });
        retiroSASIndicator.render(document.querySelector("#summary"));
        const devolucionAdministrativaIndicator = new IndicatorCard({
            title: "Devolución administrativa",
            value: reportCurrency.format(
                session.administrative_return_amount || 0,
            ),
            description: "No es un premio de máquina ni efectivo de caja",
        });
        devolucionAdministrativaIndicator.render(
            document.querySelector("#summary"),
        );
        const _reportElement10 = document.createElement("button");
        _reportElement10.textContent = "Ver datos de la sesión" ?? "";
        _reportElement10.className = "button-secondary";
        const viewSessionButton = _reportElement10;
        viewSessionButton.type = "button";
        viewSessionButton.addEventListener("click", () => {
            return detailsModal.open(session);
        });
        document
            .querySelector("#session-fields")
            .replaceChildren(viewSessionButton);
        let replayContainer = document.querySelector("#session-replay-panel");
        if (!replayContainer) {
            replayContainer = document.createElement("section");
            replayContainer.id = "session-replay-panel";
            document.querySelector("#session-fields").after(replayContainer);
        }
        renderPromotionReplayPanel(
            replayContainer,
            result.promotionReplay,
            result.promotion,
            false,
        );
        const releaseButton = document.querySelector("#release-session");
        releaseButton.hidden =
            (session.status !== "active" &&
                result.operationalHold?.status !== "held") ||
            !hasRole(sessionUser()?.role, ["admin", "moderator"]);
        releaseButton.textContent =
            hasRole(sessionUser()?.role, ["admin"])
                ? "Resolver sesión · revisar y aprobar"
                : "Recuperar saldo y liberar máquina";
        releaseButton.disabled = false;
        /* Renderiza 6 encabezados y 6 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderSessionWallets = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderSessionWallets";
            const headers = [
                {
                    text: "Cartera",
                    field: "source",
                },
                {
                    text: "Cargado",
                    field: "loaded",
                },
                {
                    text: "Pendiente",
                    field: "pending",
                },
                {
                    text: "Apostado",
                    field: "wagered",
                },
                {
                    text: "Premios",
                    field: "won",
                },
                {
                    text: "Devuelto",
                    field: "returned",
                },
            ];
            headers.forEach((header) => {
                const headerClass = new Headers(header);
                headerClass.render(headersContainer);
            });
            container.appendChild(headersContainer);
            data.forEach((item) => {
                const rowContainer = document.createElement("div");
                rowContainer.className =
                    "explicit-report__row renderSessionWallets";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(walletNames[item.source])}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.pending))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
`;
                container.appendChild(rowContainer);
            });
        };
        renderSessionWallets(
            document.querySelector("#wallets"),
            result.wallets,
        );
        const currentWalletsContainer =
            document.querySelector("#current-wallets");
        currentWalletsContainer.replaceChildren();
        Object.entries(walletNames).forEach(([key, name]) => {
            let balanceField = key + "_balance";
            if (key === "balance") {
                balanceField = "balance";
            }
            const walletIndicator = new IndicatorCard({
                title: name,
                value: reportCurrency.format(result.walletNow?.[balanceField]),
                description: "Cartera actual, fuera de máquina",
            });
            walletIndicator.render(currentWalletsContainer);
        });
        const progress = result.promotionWagerProgress || [];
        const appliedInSession = progress.find((row) => {
            return Number(row.session_id) === Number(session.id);
        });
        document.querySelector("#promotion-wager-summary").replaceChildren();
        const promocionIndicator = new IndicatorCard({
            title: "Promoción",
            value: result.promotion?.id ?? "Sin promoción",
            description: "Asignación del cliente",
        });
        promocionIndicator.render(
            document.querySelector("#promotion-wager-summary"),
        );
        const aportacionAcreditadaEnEstaSesionIndicator = new IndicatorCard({
            title: "Aportación acreditada en esta sesión",
            value: reportCurrency.format(
                (appliedInSession?.applied_cents ?? 0) / 100,
            ),
            description: "No suma otra vez al cerrar",
        });
        aportacionAcreditadaEnEstaSesionIndicator.render(
            document.querySelector("#promotion-wager-summary"),
        );
        const wageringAcumuladoIndicator = new IndicatorCard({
            title: "Wagering acumulado",
            value: result.promotion
                ? reportCurrency.format(result.promotion.wagered_amount)
                : "No aplica",
            description: "Todas las sesiones de la asignación",
        });
        wageringAcumuladoIndicator.render(
            document.querySelector("#promotion-wager-summary"),
        );
        const requisitoPendienteIndicator = new IndicatorCard({
            title: "Requisito pendiente",
            value: result.promotion
                ? reportCurrency.format(result.promotion.remaining_amount)
                : "No aplica",
            description: "Según la promoción vigente",
        });
        requisitoPendienteIndicator.render(
            document.querySelector("#promotion-wager-summary"),
        );
        /* Renderiza 7 encabezados y 7 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
        const renderSessionFundActivity = (container, data) => {
            container.replaceChildren();
            container.classList.add("explicit-report");
            if (data.length === 0) {
                container.textContent = "No hay registros para estos filtros.";
                return;
            }
            const headersContainer = document.createElement("div");
            headersContainer.className =
                "explicit-report__headers renderSessionFundActivity";
            const headers = [
                {
                    text: "Sesión",
                    field: "session_id",
                },
                {
                    text: "Apostado atribuido",
                    field: "attributed_cents",
                },
                {
                    text: "Capital promocional",
                    field: "principal_attributed_cents",
                },
                {
                    text: "Ganancias bloqueadas",
                    field: "locked_attributed_cents",
                },
                {
                    text: "Aplicado al requisito",
                    field: "applied_cents",
                },
                {
                    text: "Contador final",
                    field: "coin_in_end",
                },
                {
                    text: "Confirmado",
                    field: "confirmed_at",
                },
            ];
            headers.forEach((header) => {
                const headerClass = new Headers(header);
                headerClass.render(headersContainer);
            });
            container.appendChild(headersContainer);
            data.forEach((item) => {
                const rowContainer = document.createElement("div");
                rowContainer.className =
                    "explicit-report__row renderSessionFundActivity";
                rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(String(item.session_id))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.attributed_cents / 100))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format((item.principal_attributed_cents || 0) / 100))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format((item.locked_attributed_cents || 0) / 100))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.applied_cents / 100))}</p>
<p class="explicit-report__cell">${escapeReportText(String(item.coin_in_end))}</p>
<p class="explicit-report__cell">${escapeReportText(reportDateTime.format(item.confirmed_at))}</p>
`;
                container.appendChild(rowContainer);
            });
        };
        renderSessionFundActivity(
            document.querySelector("#promotion-wager-history"),
            progress,
        );
        const evidence = document.querySelector("#evidence");
        evidence.replaceChildren();
        for (const [title, key] of [
            ["Sesión completa", "session"],
            ["Cargas", "loads"],
            ["Comandos y respuestas", "commands"],
            ["Recibos AFT de cargas", "loadConfirmationAudit"],
            ["Despacho y evidencia del retiro", "cashoutAudit"],
            ["Revisiones excepcionales", "exceptionalReviews"],
            [
                "Movimientos de cartera (últimos 500; todos en cronología)",
                "movements",
            ],
            ["Recuperación", "recovery"],
            ["Diagnóstico guardado", "diagnosis"],
            [
                "Lecturas de medidores de esta sesión (últimas 250)",
                "meterObservations",
            ],
            ["Medidores reservados para retiro", "cashoutSnapshot"],
            [
                "Última telemetría de la máquina, no historial de la sesión",
                "telemetry",
            ],
            ["Ganancias promocionales jugables", "promotionReplay"],
            ["Promoción vinculada", "promotion"],
            ["Avance de wagering por sesión", "promotionWagerProgress"],
            ["Compensaciones administrativas", "compensation"],
            ["Resolución administrativa", "resolution"],
            ["Auditoría de ajustes", "resolutionEvents"],
            ["Retención operativa", "operationalHold"],
        ]) {
            const _evidenceButton = document.createElement("button");
            _evidenceButton.type = "button";
            _evidenceButton.className = "button-secondary";
            const _evidenceModal = new DetailsModal();
            _evidenceButton.textContent = title;
            _evidenceButton.addEventListener("click", () => {
                const evidenceContent = document.createElement("pre");
                evidenceContent.textContent = JSON.stringify(
                    result[key],
                    null,
                    2,
                );
                _evidenceModal.open(title, evidenceContent);
            });
            evidence.appendChild(_evidenceButton);
        }
        document.querySelector("#export").disabled = false;
        history.replaceState({}, "", `?sessionId=${requested}`);
        ui.setStatus(
            `Expediente disponible · Consultado ${reportDateTime.format(result.generatedAt)}`,
        );
        await timeline();
    } catch (error) {
        if (version === sequence) {
            ui.setStatus(error.message, true);
        }
    }
}
form.addEventListener("submit", (event) => {
    event.preventDefault();
    timelinePage = 1;
    loadReportData();
});
document.querySelector("#source").onchange = () => {
    timelinePage = 1;
    timeline();
};
document.querySelector("#export").addEventListener("click", async (event) => {
    if (!current) {
        return;
    }
    const button = event.currentTarget;
    button.disabled = true;
    const snapshot = current;
    try {
        const events = [];
        const asOf = new Date().toISOString();
        let page = 1;
        let total = Infinity;
        while (events.length < total) {
            const result = await getReportData(
                `sessions/${snapshot.session.id}/timeline`,
                {
                    page,
                    pageSize: 250,
                    asOf,
                },
            );
            events.push(...result.rows);
            total = result.total;
            page++;
            if (!result.rows.length) {
                break;
            }
        }
        fileDownload.save(
            `sesion-${snapshot.session.id}-expediente.json`,
            JSON.stringify(
                {
                    ...snapshot,
                    timeline: events,
                    asOf,
                    exportNote:
                        "Hechos hasta la fecha de corte. Cargas, comandos y auditoría muestran su último estado; no sustituyen el historial inmutable de eventos.",
                },
                null,
                2,
            ),
        );
    } catch (error) {
        ui.setStatus(error.message, true);
    } finally {
        button.disabled = false;
    }
});
// El botón usa el procedimiento financiero existente y su autorización.
// No altera balances cuando la evidencia del retiro sigue siendo incierta.
const releaseConfirmation = new RecoveryConfirm();
const releaseButton = document.querySelector("#release-session");
releaseButton.addEventListener("click", async () => {
    if (!current) {
        return;
    }
    if (hasRole(sessionUser()?.role, ["admin"])) {
        await openSessionResolution(current.session.id, () => {
            return loadReportData();
        });
        return;
    }
    if (current.session.status !== "active") {
        return;
    }
    const id = current.session.id;
    const authorization = await releaseConfirmation.open(1);
    if (!authorization) {
        return;
    }
    releaseButton.disabled = true;
    try {
        const submit = async (path) => {
            const response = await apiFetch(`${API_URL}${path}`, {
                method: "POST",
                cache: "no-store",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(authorization),
            });
            const data = await response.json();
            if (!response.ok || data.ok !== true) {
                throw new Error(data.message || `HTTP ${response.status}`);
            }
            return data.data;
        };
        const job = await submit(`/recovery/sessions/${id}`);
        const result = await submit(`/recovery/jobs/${job.id}/run`);
        await loadReportData();
        if (result.status !== "completed") {
            ui.setStatus(
                `Alerta conservada: ${result.last_error || "Retiro sin evidencia suficiente"}. No se devolvió saldo sin comprobar.`,
                true,
            );
        } else {
            ui.setStatus(
                "Retiro confirmado y sesión liquidada. Consulta las carteras y la auditoría.",
            );
        }
    } catch (error) {
        ui.setStatus(
            `No se liberó la máquina: ${error.message}. Conservamos el expediente.`,
            true,
        );
    } finally {
        authorization.adminPassword = "";
        releaseButton.disabled = false;
    }
});
new AutoRefresh(loadReportData, document.querySelector("#live")).start();
loadReportData();
