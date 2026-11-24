import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
const names = {
    balance: "Balance",
    promotion: "Promoción",
    courtesy: "Cortesía",
    promotion_withdrawable: "Promoción retirable",
};
const money = (cents) => {
    return new Intl.NumberFormat("es-MX", {
        style: "currency",
        currency: "MXN",
    }).format(Number(cents || 0) / 100);
};
const statuses = {
    proposed: "Propuesta pendiente de aprobación",
    approved: "Aprobación registrada",
    running: "Resolviendo",
    needs_review: "Incidencia pendiente",
    settled: "Sesión resuelta y máquina disponible",
    settled_retained: "Cliente liquidado; máquina retenida por el sistema",
};
const messages = {
    RESOLUTION_SNAPSHOT_CHANGED:
        "Cambió el saldo o el avance promocional. Recalcula la propuesta antes de aprobar.",
    RESOLUTION_GAME_CHANGED_REBUILD_PROPOSAL:
        "Se detectó nueva actividad de juego. Recalcula la propuesta.",
    RESOLUTION_PROPOSAL_EXPIRED:
        "La propuesta venció. Actualiza los datos antes de aprobar.",
    RESOLUTION_ALREADY_RUNNING:
        "Esta resolución ya se está ejecutando. Consulta su estado; no generes otra operación.",
    SESSION_SETTLEMENT_READING_STALE:
        "La máquina no entregó lecturas recientes. Se conservó el expediente.",
    UPDATED_GATEWAY_REQUIRED_FOR_SETTLEMENT:
        "El gateway no responde con el protocolo de resolución actualizado.",
    SESSION_PHYSICAL_CREDIT_DIFFERS_FROM_METERS:
        "El crédito físico no coincide con la reconstrucción de la sesión. Conservamos la diferencia sin abonar fondos.",
    OTHER_AFT_OPERATION_REQUIRES_REVIEW:
        "Existe otra operación AFT pendiente. No se enviará una transferencia incompatible.",
    MACHINE_ACTIVITY_AFTER_ADMINISTRATIVE_CLOSE:
        "Hubo actividad después del abono administrativo. La máquina permanece retenida para revisar esa diferencia.",
};
const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text != null) {
        element.textContent = String(text);
    }
    if (className) {
        element.className = className;
    }
    return element;
};
async function call(path, body) {
    const response = await apiFetch(`${API_URL}/recovery/${path}`, {
        method: body === undefined ? "GET" : "POST",
        cache: "no-store",
        headers: {
            "Content-Type": "application/json",
        },
        ...(body === undefined
            ? {}
            : {
                  body: JSON.stringify(body),
              }),
    });
    const text = await response.text();
    let result;
    try {
        result = text ? JSON.parse(text) : null;
    } catch {
        throw new Error(
            `Respuesta no válida del servidor (HTTP ${response.status})`,
        );
    }
    if (!response.ok || result?.ok !== true) {
        throw new Error(
            result?.code || result?.message || `HTTP ${response.status}`,
        );
    }
    return result.data;
}
function grid(headers, rows) {
    const wrapper = node("div", null, "resolution-table-wrap");
    const table = node("table");
    const head = node("thead");
    const heading = node("tr");
    const body = node("tbody");
    for (const label of headers) {
        heading.append(node("th", label));
    }
    head.append(heading);
    for (const values of rows) {
        const row = node("tr");
        for (const [index, value] of values.entries()) {
            const cell = node("td", value);
            cell.dataset.label = headers[index];
            row.append(cell);
        }
        body.append(row);
    }
    table.append(head, body);
    wrapper.append(table);
    return wrapper;
}

/* Una propuesta, un administrador. Consultar nunca mueve dinero. */
export async function openSessionResolution(sessionId, onChange = () => {}) {
    if (!Number.isSafeInteger(Number(sessionId)) || Number(sessionId) < 1) {
        return;
    }
    const previous = document.querySelector("dialog.session-resolution");
    if (previous) {
        previous.focus();
        return;
    }
    const dialog = node("dialog", null, "session-resolution");
    dialog.setAttribute("aria-label", `Resolver sesión ${sessionId}`);
    const title = node("h2", `Resolver sesión ${sessionId}`);
    const description = node(
        "p",
        "Revisa lo que se ajustará. Una sola autorización conserva las cuatro carteras y todo el historial.",
        "resolution-note",
    );
    const status = node(
        "p",
        "Consultando la sesión y las lecturas de la máquina…",
        "resolution-status",
    );
    status.setAttribute("role", "status");
    const content = node("div");
    const modeLabel = node("label", "Procedimiento");
    const mode = node("select");
    for (const [value, label] of [
        ["sas", "Recuperar por SAS y devolver a sus carteras"],
        [
            "administrative_credit",
            "Abonar administrativamente; mantener la máquina retenida",
        ],
    ]) {
        const option = node("option", label);
        option.value = value;
        mode.append(option);
    }
    modeLabel.append(mode);
    const reasonLabel = node("label", "Motivo de la resolución");
    const reason = node("textarea");
    reason.rows = 2;
    reason.maxLength = 500;
    reason.value = "Conciliación administrativa de sesión con incidencia";
    reasonLabel.append(reason);
    const settings = node("details", null, "resolution-settings");
    settings.append(
        node("summary", "Procedimiento y motivo"),
        modeLabel,
        reasonLabel,
    );
    const acceptLabel = node("label", null, "resolution-checkbox");
    const accept = node("input");
    accept.type = "checkbox";
    acceptLabel.append(
        accept,
        node(
            "span",
            "Confirmo que este abono no prueba un retiro SAS. La máquina seguirá retenida hasta conciliar su crédito y sus órdenes pendientes.",
        ),
    );
    acceptLabel.hidden = true;
    const actions = node("div", null, "resolution-actions");
    const close = node("button", "Cerrar", "button-secondary");
    close.type = "button";
    const refresh = node("button", "Actualizar propuesta", "button-secondary");
    refresh.type = "button";
    const approve = node("button", "Aprobar ajustes y resolver");
    approve.type = "button";
    const collect = node("button", "Recuperar residual sin volver a abonar");
    collect.type = "button";
    const release = node(
        "button",
        "Verificar crédito cero y liberar",
        "button-secondary",
    );
    release.type = "button";
    collect.hidden = true;
    release.hidden = true;
    approve.hidden = true;
    actions.append(close, refresh, collect, release, approve);
    dialog.append(
        title,
        description,
        status,
        content,
        settings,
        acceptLabel,
        actions,
    );
    document.body.append(dialog);
    dialog.showModal();
    let record = null;
    let busy = false;
    const setBusy = (value) => {
        busy = value;
        for (const button of actions.querySelectorAll("button")) {
            button.disabled = value;
        }
        mode.disabled = value || Boolean(record?.approvedBy);
        reason.disabled = mode.disabled;
    };
    const finish = () => {
        if (busy) {
            return;
        }
        dialog.close();
        dialog.remove();
    };
    close.addEventListener("click", finish);
    dialog.oncancel = (event) => {
        event.preventDefault();
        finish();
    };
    const showError = (error) => {
        status.textContent = `${messages[error.message] || error.message} El expediente permanece guardado.`;
        status.classList.add("is-error");
    };
    function render() {
        if (!record?.plan) {
            return;
        }
        const { plan, result } = record;
        content.replaceChildren();
        const viewNames =
            plan.allocation.policyVersion === 1
                ? {
                      ...names,
                      promotion_locked:
                          "Ganancias promocionales jugables (no cobrables)",
                  }
                : names;
        title.textContent = `Resolver sesión ${sessionId} · Máquina ${plan.machineId}`;
        status.textContent = statuses[record.status] || record.status;
        status.classList.toggle("is-error", record.status === "needs_review");
        mode.value = plan.mode;
        reason.value = plan.reason;
        content.append(
            node(
                "p",
                `Cliente ${plan.clientId} · Día operativo ${plan.businessDate} · Promoción ${plan.promotionId ?? "no vinculada"}`,
                "resolution-note",
            ),
        );
        const totals = node("div", null, "resolution-totals");
        for (const [label, value] of [
            ["Cargado", money(plan.money.loaded)],
            ["Apostado", money(plan.money.wagered)],
            ["Premios", money(plan.money.won)],
            ["Win SAS", money(plan.money.win)],
        ]) {
            const box = node("div");
            box.append(node("span", label), node("strong", value));
            totals.append(box);
        }
        content.append(
            totals,
            node("h3", "Así quedarán las carteras"),
            grid(
                [
                    "Cartera",
                    "Saldo actual al aprobar",
                    "Abono",
                    "Saldo previsto",
                ],
                Object.entries(viewNames).map(([key, name]) => {
                    return [
                        name,
                        money(plan.wallets.before[key]),
                        money(plan.wallets.credited[key]),
                        money(plan.wallets.after[key]),
                    ];
                }),
            ),
        );
        if (plan.promotionId) {
            const wager = plan.wallets.wagering;
            content.append(
                grid(
                    [
                        "Promoción",
                        "Acumulado anterior",
                        "Nuevo aporte",
                        "Acumulado previsto",
                        "Requisito pendiente",
                    ],
                    [
                        [
                            String(plan.promotionId),
                            money(wager.before),
                            money(wager.increase),
                            money(wager.after),
                            money(wager.remainingAfter),
                        ],
                    ],
                ),
            );
            content.append(
                node(
                    "p",
                    `${plan.allocation.policyVersion === 1 ? "Crédito que regresa al suborigen bloqueado antes de evaluar liberación" : "Premios que quedan bloqueados en esta sesión"}: ${money(plan.wallets.lockedAdded)}. Las restricciones promocionales no se eliminan.`,
                    "resolution-note",
                ),
            );
        }
        content.append(
            node("p", plan.evidenceNotice, "resolution-note"),
            node("p", plan.releaseNotice, "resolution-notice"),
        );
        const evidence = node("details");
        evidence.append(
            node("summary", "Atribución y referencias de esta sesión"),
        );
        evidence.append(
            grid(
                [
                    "Cartera",
                    "Cargado",
                    "Apostado",
                    "Premios",
                    "Crédito atribuido",
                ],
                Object.entries(viewNames).map(([key, name]) => {
                    return [
                        name,
                        money(plan.allocation.loaded[key]),
                        money(plan.allocation.wagered[key]),
                        money(plan.allocation.won[key]),
                        money(plan.allocation.ending[key]),
                    ];
                }),
            ),
        );
        for (const source of plan.sources) {
            evidence.append(
                node(
                    "p",
                    `Carga ${source.loadId} · ${source.transactionId} · ${source.source} · ${source.confirmedAt || "Hora física no disponible"}`,
                    "resolution-reference",
                ),
            );
        }
        content.append(evidence);
        if (record.lastError) {
            content.append(
                node(
                    "p",
                    `${messages[record.lastError] || record.lastError}. Se puede reanudar sin repetir una transferencia confirmada.`,
                    "resolution-notice",
                ),
            );
        }
        if (result) {
            content.append(
                node(
                    "p",
                    result.machineReleased
                        ? "Liquidación registrada. La máquina está disponible en CasinoWallet2; la incidencia queda en el historial."
                        : "Liquidación registrada. La máquina sigue retenida en CasinoWallet2. Esto no afirma un bloqueo físico de la IGT.",
                    "resolution-result",
                ),
            );
        }
        approve.hidden = ["settled", "settled_retained"].includes(
            record.status,
        );
        approve.textContent =
            record.status === "proposed"
                ? "Aprobar ajustes y resolver"
                : "Reanudar resolución aprobada";
        refresh.hidden = [
            "settled",
            "settled_retained",
            "running",
            "approved",
        ].includes(record.status);
        release.hidden = record.status !== "settled_retained";
        collect.hidden =
            record.status !== "settled_retained" ||
            record.mode !== "administrative_credit";
        acceptLabel.hidden =
            record.status !== "proposed" ||
            record.mode !== "administrative_credit";
        settings.hidden =
            record.status !== "proposed" && record.status !== "needs_review";
    }
    async function preview(rebuild = false) {
        if (busy) {
            return;
        }
        setBusy(true);
        try {
            if (reason.value.trim().length < 10) {
                throw new Error("Escribe un motivo de al menos 10 caracteres.");
            }
            record = await call(`sessions/${sessionId}/settlement-preview`, {
                mode: mode.value,
                reason: reason.value,
                rebuild,
            });
            render();
        } catch (error) {
            showError(error);
        } finally {
            setBusy(false);
        }
    }
    async function execute(action) {
        if (busy || !record) {
            return;
        }
        if (
            record.status === "proposed" &&
            record.mode === "administrative_credit" &&
            !accept.checked
        ) {
            showError(
                new Error(
                    "Confirma que la máquina quedará retenida después del abono administrativo.",
                ),
            );
            return;
        }
        setBusy(true);
        try {
            if (!(await authorizeAdministrator())) {
                return;
            }
            status.textContent =
                "Procesando la operación aprobada. No se enviarán cargas nuevas.";
            record = await call(`settlements/${record.id}/${action}`, {
                snapshotHash: record.snapshotHash,
                acceptRetainedMachine: accept.checked,
            });
            render();
            await onChange(record);
        } catch (error) {
            showError(error);
        } finally {
            setBusy(false);
        }
    }
    refresh.addEventListener("click", () => {
        return preview(record?.status === "needs_review");
    });
    mode.onchange = () => {
        return preview(record?.status === "needs_review");
    };
    reason.onchange = () => {
        return preview(record?.status === "needs_review");
    };
    approve.addEventListener("click", () => {
        return execute(record?.status === "proposed" ? "approve" : "resume");
    });
    release.addEventListener("click", () => {
        return execute("release");
    });
    collect.addEventListener("click", () => {
        return execute("collect-residual");
    });
    setBusy(true);
    try {
        record = await call(`sessions/${sessionId}/settlement`);
        if (record) {
            render();
        }
    } catch (error) {
        showError(error);
    } finally {
        setBusy(false);
    }
    if (!record || record.status === "proposed") {
        await preview();
    }
}
