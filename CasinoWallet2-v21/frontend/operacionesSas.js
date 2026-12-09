import DetailsModal from "./DetailsModal.js";
import { hasRole } from "./RoleHome.js";
const recoveryDetailsModal = new DetailsModal();
import { openSessionResolution } from "./SessionResolution.js";
import { openExceptionalResolution } from "./ExceptionalResolution.js";
import "./PageSession.js";
import { apiFetch as fetch, sessionUser } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import RecoveryConfirm from "./RecoveryConfirm.js";
import { API_URL } from "./config.js";
const labels = {
    queued: "En cola",
    running: "En proceso",
    waiting_gateway: "Esperando gateway",
    needs_review: "Revisión necesaria",
    completed: "Completada",
};
const reasons = {
    CARGAS_PENDIENTES_DE_CONFIRMAR: "Carga pendiente de confirmar",
    GATEWAY_O_SAS_SIN_COMUNICACION_RECIENTE: "Sin comunicación reciente",
    RETIRO_RESERVADO_SIN_LIQUIDAR: "Retiro sin liquidar",
    SESION_CANCELADA_CON_FONDOS_REGISTRADOS: "Sesión cancelada con fondos",
    CARGA_FALLIDA_REQUIERE_EVIDENCIA: "Carga fallida por revisar",
    REVISION_NECESARIA: "Revisión necesaria",
    RECUPERACION_PENDIENTE: "Recuperación pendiente",
    MAQUINA_RETENIDA_POR_RESOLUCION: "Retenida por resolución administrativa",
};
export const recoveryColumns = [
    {
        label: "Historial de incidencia",
        value: (row) => {
            return row.incident_history || "Sin incidencias";
        },
    },
    {
        label: "Sesión",
        value: (row) => {
            return row.session_id;
        },
    },
    {
        label: "Máquina",
        value: (row) => {
            return `${row.machine_id} · ${row.machine_code || "Sin código"}`;
        },
    },
    {
        label: "Cliente",
        value: (row) => {
            return row.client_id;
        },
    },
    {
        label: "Día operativo",
        value: (row) => {
            return displayDate(row.business_date);
        },
    },
    {
        label: "Estado de sesión",
        value: (row) => {
            return (
                {
                    active: "Activa",
                    completed: "Completada",
                    cancelled: "Cancelada",
                }[row.status] || row.status
            );
        },
    },
    {
        label: "Cargado registrado",
        value: (row) => {
            return money(row.loaded_amount);
        },
    },
    {
        label: "Carga pendiente",
        value: (row) => {
            return money(row.pending_amount);
        },
    },
    {
        label: "Crédito físico",
        value: (row) => {
            if (row.physical_amount == null) {
                return "Sin lectura reciente";
            } else {
                return money(row.physical_amount);
            }
        },
    },
    {
        label: "Diagnóstico / siguiente acción",
        value: (row) => {
            if (row.credit_review) {
                const evidence = JSON.parse(row.credit_review.detail_json);
                if (row.credit_review.event_type === "previous_credit_held")
                    return `Retiro físico ${money(evidence.receiptCents / 100)} · Cliente ${money(evidence.customerCents / 100)} · Saldo anterior por identificar ${money(evidence.excessCents / 100)}`;
                if (row.status === "active" && evidence.code === "SESSION_RECEIPT_AMOUNT_REVIEW")
                    return "Retiro confirmado. Revisar el importe y el expediente antes de acreditar carteras.";
                if (row.status === "active")
                    return "Verificar crédito y medidores de la máquina antes de continuar.";
            }
            if (row.diagnostic) {
                return `${row.diagnostic.title}. ${row.diagnostic.action}`;
            } else {
                return (
                    row.reasons
                        .map((reason) => {
                            return reasons[reason] || reason;
                        })
                        .join(" · ") || "Sin alerta contable"
                );
            }
        },
    },
    {
        label: "Recuperación / último error",
        value: (row) => {
            return `${labels[row.recovery?.status] || "No solicitada"}${row.latest_error ? " · " + row.latest_error : ""}`;
        },
    },
];
function displayDate(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
        return value.split("-").reverse().join("/");
    } else {
        return value || "Sin asignar";
    }
}
function money(value) {
    return new Intl.NumberFormat("es-MX", {
        style: "currency",
        currency: "MXN",
    }).format(Number(value) || 0);
}
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) {
        node.textContent = String(text);
    }
    if (className) {
        node.className = className;
    }
    return node;
}
class RecoveryPanel {
    constructor() {
        this.auth = new Auth();
        this.auth.protectPage();
        this.alert = new Modal();
        this.confirm = new RecoveryConfirm();
        this.selected = new Set();
        this.rows = [];
        this.busy = false;
        this.loading = false;
        this.batchId = localStorage.getItem("recoveryBatchId");
        this.batchTotal = 0;
        this.filters = {};
        renderMenu(document.querySelector(".menu-container"));
        const compLink = document.querySelector('a[href="./reporteCompensacionesSas.html"]');
        if (compLink && sessionUser()?.role !== "admin") {
            compLink.closest("p")?.setAttribute("hidden", "hidden");
        }
        for (const [key, id, label, type] of [
            ["sessionId", "session", "ID sesión", "number"],
            ["machineId", "machine", "ID máquina", "number"],
            ["clientId", "client", "ID cliente", "number"],
            ["businessDate", "date", "Día operativo", "date"],
        ]) {
            const input = new Inputs({
                type,
                id: `recovery-${id}`,
                labelTextContent: label,
                className: "recovery-input",
            });
            input.render(document.getElementById(`filter-${id}`));
            this.filters[key] = input.input;
        }
        const fromUrl = new URLSearchParams(location.search).get("sessionId");
        if (fromUrl) {
            this.filters.sessionId.value = fromUrl;
        }
        const header = document.querySelector(".recovery-table__headers");
        [
            "Elegir",
            ...recoveryColumns.map((column) => {
                return column.label;
            }),
            "Acciones",
        ].forEach((label) => {
            return new Headers(label).render(header);
        });
        document.getElementById("search").addEventListener("click", () => {
            return this.load();
        });
        document
            .getElementById("diagnose-visible")
            .addEventListener("click", () => {
                return this.diagnoseVisible();
            });
        document
            .getElementById("select-visible")
            .addEventListener("click", () => {
                this.rows
                    .filter((row) => {
                        return (
                            row.can_request &&
                            row.recovery?.status !== "completed"
                        );
                    })
                    .forEach((row) => {
                        return this.selected.add(row.session_id);
                    });
                this.render();
            });
        document
            .getElementById("recover-selected")
            .addEventListener("click", () => {
                return this.recover([...this.selected]);
            });
        document
            .getElementById("resume-batch")
            .addEventListener("click", () => {
                return this.resumeBatch();
            });
        this.load();
        this.timer = setInterval(() => {
            if (!document.hidden && !this.busy) {
                this.load(false);
            }
            if (this.batchId) {
                this.pollBatch();
            }
        }, 10000);
        window.addEventListener(
            "pagehide",
            () => {
                return clearInterval(this.timer);
            },
            {
                once: true,
            },
        );
    }
    async request(path, method = "GET", body) {
        const response = await fetch(`${API_URL}${path}`, {
            method,
            cache: "no-store",
            headers: {
                "Content-Type": "application/json",
            },
            ...(body
                ? {
                      body: JSON.stringify(body),
                  }
                : {}),
        });
        let data;
        try {
            data = await response.json();
        } catch {
            throw new Error(`Respuesta no válida: HTTP ${response.status}`);
        }
        if (response.status === 401) {
            this.auth.logout();
            throw new Error("La sesión venció");
        }
        if (!response.ok || data.ok === false) {
            throw new Error(data.message || `HTTP ${response.status}`);
        }
        return data.data;
    }
    async load(showError = true) {
        if (this.loading) {
            return;
        }
        this.loading = true;
        try {
            const query = new URLSearchParams();
            for (const [key, input] of Object.entries(this.filters)) {
                if (input.value) {
                    query.set(key, input.value);
                }
            }
            if (document.getElementById("show-all").checked) {
                query.set("all", "1");
            }
            const result = await this.request(`/recovery/sessions?${query}`);
            this.rows = result.rows;
            const visible = new Set(
                this.rows
                    .filter((row) => {
                        return (
                            row.can_request &&
                            row.recovery?.status !== "completed"
                        );
                    })
                    .map((row) => {
                        return row.session_id;
                    }),
            );
            this.selected = new Set(
                [...this.selected].filter((id) => {
                    return visible.has(id);
                }),
            );
            this.render();
            document.getElementById("recovery-status").textContent =
                `${result.rows.length} de ${result.total} sesiones mostradas.${result.truncated ? " Refina los filtros para ver las restantes." : ""} Última consulta: ${new Date().toLocaleTimeString("es-MX")}`;
        } catch (error) {
            document.getElementById("recovery-status").textContent =
                error.message;
            if (showError) {
                this.alert.open(error.message);
            }
        } finally {
            this.loading = false;
        }
    }
    render() {
        const body = document.querySelector(".recovery-table__body");
        body.replaceChildren();
        for (const row of this.rows) {
            const line = element("div", null, "recovery-table__row");
            const check = document.createElement("input");
            check.type = "checkbox";
            check.checked = this.selected.has(row.session_id);
            check.disabled =
                !row.can_request || row.recovery?.status === "completed";
            check.setAttribute(
                "aria-label",
                `Seleccionar sesión ${row.session_id}`,
            );
            check.onchange = () => {
                check.checked
                    ? this.selected.add(row.session_id)
                    : this.selected.delete(row.session_id);
                this.updateActions();
            };
            const cell = element("div");
            cell.appendChild(check);
            line.appendChild(cell);
            recoveryColumns.forEach((column) => {
                const cell = element("p", column.value(row), "data__row");
                cell.dataset.label = column.label;
                line.appendChild(cell);
            });
            const actions = element("div", null, "recovery-row-actions");
            const view = element("button", "Ver detalle");
            view.type = "button";
            view.addEventListener("click", () => {
                return this.detail(row.session_id);
            });
            actions.appendChild(view);
            const dossier = element("a", "Expediente completo");
            dossier.href = `./machineSessionById.html?sessionId=${row.session_id}`;
            dossier.className = "ops-link";
            actions.appendChild(dossier);
            if (
                hasRole(sessionUser()?.role, ["admin"]) &&
                ((row.status === "active" &&
                    Number(row.pending_amount) === 0) ||
                    row.operational_hold === "held")
            ) {
                const resolve = element(
                    "button",
                    "Resolver sesión · revisar y aprobar",
                );
                resolve.type = "button";
                resolve.disabled = this.busy;
                resolve.addEventListener("click", () => {
                    return openSessionResolution(row.session_id, () => {
                        return this.load(false);
                    }).catch((error) => {
                        return this.alert.open(error.message);
                    });
                });
                actions.appendChild(resolve);
            }
            if (row.can_request && row.recovery?.status !== "completed") {
                if (Number(row.pending_amount) > 0) {
                    const reconcile = element("button", "Conciliar AFT");
                    reconcile.type = "button";
                    reconcile.disabled = this.busy;
                    reconcile.title =
                        "Verifica y contabiliza una carga original confirmada. No cierra la sesión ni retira fondos.";
                    reconcile.addEventListener("click", () => {
                        return this.reconcileLoads(row.session_id);
                    });
                    actions.appendChild(reconcile);
                }
                const run = element("button", "Recuperar y cerrar");
                run.type = "button";
                run.disabled = this.busy;
                run.addEventListener("click", () => {
                    return this.recover([row.session_id]);
                });
                actions.appendChild(run);
            }
            if (
                hasRole(sessionUser()?.role, ["admin"]) &&
                row.recovery?.status === "needs_review" &&
                Number(row.pending_amount) > 0
            ) {
                const exceptional = element("button", "Resolver excepción");
                exceptional.type = "button";
                exceptional.disabled = this.busy;
                exceptional.title =
                    "Expediente automático, dos administradores y bloqueo del envío tardío. No abona ni descuenta dinero.";
                exceptional.addEventListener("click", () => {
                    return openExceptionalResolution(row.session_id, () => {
                        return this.load(false);
                    }).catch((error) => {
                        return this.alert.open(error.message);
                    });
                });
                actions.appendChild(exceptional);
                const compensate = element(
                    "button",
                    "Compensar cliente y liberar máquina",
                );
                compensate.type = "button";
                compensate.disabled = this.busy;
                compensate.title =
                    "Compensación contable extraordinaria (NO devolución SAS). Requiere dos administradores y cuarentena del envío anterior.";
                compensate.addEventListener("click", () => {
                    return openExceptionalResolution(
                        row.session_id,
                        () => {
                            return this.load(false);
                        },
                        {
                            compensateClient: true,
                        },
                    ).catch((error) => {
                        return this.alert.open(error.message);
                    });
                });
                actions.appendChild(compensate);
            }
            const diagnose = element("button", "Diagnosticar");
            diagnose.type = "button";
            diagnose.disabled = this.busy;
            diagnose.addEventListener("click", () => {
                return this.diagnose(row.session_id);
            });
            actions.appendChild(diagnose);
            if (
                row.diagnostic?.code === "INTENT_MISSING" ||
                row.recovery?.status === "needs_review"
            ) {
                line.classList.add("recovery-table__row--review");
            }
            line.appendChild(actions);
            body.appendChild(line);
        }
        if (!this.rows.length) {
            body.appendChild(
                element(
                    "p",
                    "No hay sesiones para estos filtros.",
                    "recovery-empty",
                ),
            );
        }
        const summary = document.querySelector(".recovery-summary");
        summary.replaceChildren();
        for (const [label, count] of [
            [
                "Activas",
                this.rows.filter((row) => {
                    return row.status === "active";
                }).length,
            ],
            [
                "Con alertas",
                this.rows.filter((row) => {
                    return row.reasons.length;
                }).length,
            ],
            [
                "En revisión",
                this.rows.filter((row) => {
                    return row.recovery?.status === "needs_review";
                }).length,
            ],
        ]) {
            const card = element("div");
            card.append(element("strong", count), element("span", label));
            summary.append(card);
        }
        this.updateActions();
    }
    updateActions() {
        const button = document.getElementById("recover-selected");
        button.disabled = this.busy || !this.selected.size;
        button.textContent = `Recuperar seleccionadas (${this.selected.size})`;
    }
    async detail(id) {
        try {
            const data = await this.request(`/recovery/sessions/${id}`);
            const panel = document.getElementById("session-detail");
            panel.hidden = false;
            panel.replaceChildren(element("h2", `Sesión ${id}`));
            if (data.diagnostic) {
                const diagnosis = element("div", null, "recovery-diagnosis");
                diagnosis.append(
                    element("h3", data.diagnostic.title),
                    element("p", data.diagnostic.action),
                );
                diagnosis.appendChild(
                    element(
                        "p",
                        `Última verificación: ${new Date(data.diagnostic.checkedAt).toLocaleString("es-MX")}`,
                    ),
                );
                for (const load of data.diagnostic.loads || []) {
                    const section = element(
                        "section",
                        null,
                        "recovery-diagnosis__transfer",
                    );
                    section.append(
                        element(
                            "h4",
                            `Carga ${load.loadId} · Comando ${load.commandId}`,
                        ),
                        element(
                            "p",
                            `Transferencia SAS: ${load.transactionId || "Sin identificar"}`,
                        ),
                        element(
                            "p",
                            `${load.diagnosis?.title || "Sin clasificación"}: ${load.error || load.gateway?.receipt?.error || "Sin error adicional"}`,
                        ),
                    );
                    const gateway = load.gateway;
                    if (gateway) {
                        section.append(
                            element(
                                "p",
                                `Almacén AFT: ${gateway.storage?.storeId || "No informado"}`,
                            ),
                            element(
                                "p",
                                `Intención: ${gateway.intent ? "registrada" : "no localizada"}. Etapa: ${gateway.receipt?.phase || "sin recibo de despacho"}.`,
                            ),
                            element(
                                "p",
                                `SAS: ${gateway.sas?.online ? "con respuesta" : "sin respuesta"}. Alertas: ${(gateway.faults || []).join(", ") || "Sin alertas en los datos recibidos"}.`,
                            ),
                            element(
                                "p",
                                "Crédito físico actual: no verificado. PAID y los contadores acumulados no equivalen a saldo disponible.",
                            ),
                        );
                    }
                    diagnosis.appendChild(section);
                }
                const cashout = data.diagnostic.cashout;
                if (cashout) {
                    const section = element(
                        "section",
                        null,
                        "recovery-diagnosis__transfer",
                    );
                    section.append(
                        element("h4", `Retiro SAS: ${cashout.transactionId}`),
                        element("p", cashout.diagnosis?.title),
                        element("p", cashout.diagnosis?.action),
                        element(
                            "p",
                            `Recibo: ${cashout.gateway?.intent?.result ? "disponible" : "no localizado"}. ${cashout.error || ""}`,
                        ),
                    );
                    diagnosis.appendChild(section);
                }
                panel.appendChild(diagnosis);
            }
            const exceptionalReviews = await this.request(
                `/recovery/sessions/${id}/exceptional-reviews`,
            );
            if (exceptionalReviews.length) {
                const section = document.createElement("button");
                section.type = "button";
                section.textContent = `Revisiones excepcionales (${exceptionalReviews.length})`;
                section.addEventListener("click", () => {
                    const content = element(
                        "pre",
                        JSON.stringify(exceptionalReviews, null, 2),
                    );
                    recoveryDetailsModal.open(
                        "Revisiones excepcionales",
                        content,
                    );
                });
                panel.appendChild(section);
                const pending = exceptionalReviews.find((r) => {
                    return r.status === "pending_second_review";
                });
                if (pending && false) {
                    const ackButton = element(
                        "button",
                        "Segunda revisión administrativa",
                    );
                    ackButton.type = "button";
                    ackButton.addEventListener("click", () => {
                        return this.acknowledgeExceptional(pending.id, id);
                    });
                    panel.appendChild(ackButton);
                }
            }
            panel.appendChild(
                element(
                    "p",
                    data.recovery?.last_error
                        ? `Último error guardado de recuperación: ${data.recovery.last_error}. No es el resultado de una consulta nueva.`
                        : "Consulta las cargas, retiros y movimientos de esta sesión.",
                ),
            );
            for (const [title, value] of [
                ["Sesión", data.session],
                ["Cargas", data.loads],
                ["Movimientos del cliente", data.ledger],
                ["Actividad por cartera", data.activity],
                ["Bitácora de recuperación", data.events],
            ]) {
                const details = document.createElement("button");
                details.type = "button";
                details.textContent = `Ver ${title.toLowerCase()}`;
                details.addEventListener("click", () => {
                    recoveryDetailsModal.open(
                        title,
                        element("pre", JSON.stringify(value, null, 2)),
                    );
                });
                panel.appendChild(details);
            }
            panel.scrollIntoView({
                behavior: "smooth",
                block: "start",
            });
        } catch (error) {
            this.alert.open(error.message);
        }
    }
    async diagnose(id) {
        if (this.busy) {
            return;
        }
        this.busy = true;
        this.updateActions();
        try {
            await this.request(`/recovery/sessions/${id}/diagnose`, "POST", {});
            await this.load(false);
            await this.detail(id);
        } catch (error) {
            this.alert.open(error.message);
        } finally {
            this.busy = false;
            this.render();
        }
    }
    async diagnoseVisible() {
        if (this.busy) {
            return;
        }
        this.busy = true;
        this.updateActions();
        const ids = this.rows
            .filter((row) => {
                return (
                    row.status === "active" ||
                    row.recovery?.status === "needs_review"
                );
            })
            .map((row) => {
                return row.session_id;
            });
        const errors = [];
        try {
            for (let offset = 0; offset < ids.length; offset += 4) {
                await Promise.all(
                    ids.slice(offset, offset + 4).map(async (id) => {
                        try {
                            await this.request(
                                `/recovery/sessions/${id}/diagnose`,
                                "POST",
                                {},
                            );
                        } catch (error) {
                            errors.push(`Sesión ${id}: ${error.message}`);
                        }
                    }),
                );
            }
            await this.load(false);
            if (errors.length) {
                this.alert.open(errors.join("\n"));
            }
        } finally {
            this.busy = false;
            this.render();
        }
    }
    async reconcileLoads(id) {
        if (this.busy) {
            return;
        }
        const authorization = await this.confirm.open(1, "reconcile");
        if (!authorization) {
            return;
        }
        this.busy = true;
        this.updateActions();
        try {
            const job = await this.request(
                `/recovery/sessions/${id}`,
                "POST",
                authorization,
            );
            const result = await this.request(
                `/recovery/jobs/${job.id}/reconcile-loads`,
                "POST",
                authorization,
            );
            this.alert.open(
                result.last_error === "AWAITING_EXPLICIT_CLOSE_AUTHORIZATION"
                    ? "Carga conciliada. La sesión permanece abierta; para retirar fondos y cerrarla necesitas una autorización distinta."
                    : `${labels[result.status] || result.status}: ${result.last_error || "Consulta el detalle"}`,
            );
            await this.load(false);
            await this.detail(id);
        } catch (error) {
            this.alert.open(error.message);
        } finally {
            authorization.adminPassword = "";
            this.busy = false;
            this.render();
        }
    }
    async recover(ids) {
        if (this.busy || !ids.length) {
            return;
        }
        const authorization = await this.confirm.open(ids.length);
        if (!authorization) {
            return;
        }
        this.busy = true;
        this.updateActions();
        try {
            if (ids.length === 1) {
                const job = await this.request(
                    `/recovery/sessions/${ids[0]}`,
                    "POST",
                    authorization,
                );
                const result = await this.request(
                    `/recovery/jobs/${job.id}/run`,
                    "POST",
                    authorization,
                );
                this.alert.open(
                    result.status === "completed"
                        ? JSON.parse(result.result_json || "{}").message ||
                              "Recuperación finalizada."
                        : `${labels[result.status] || result.status}: ${result.last_error || "Consulta el detalle"}`,
                );
                await this.detail(ids[0]);
            } else {
                const batch = await this.request("/recovery/batches", "POST", {
                    ...authorization,
                    sessionIds: ids,
                });
                this.batchId = batch.id;
                this.batchTotal = batch.total;
                localStorage.setItem("recoveryBatchId", batch.id);
                await this.request(
                    `/recovery/batches/${batch.id}/run`,
                    "POST",
                    authorization,
                );
                await this.pollBatch();
            }
            this.selected.clear();
            await this.load(false);
        } catch (error) {
            this.alert.open(error.message);
        } finally {
            authorization.adminPassword = "";
            this.busy = false;
            this.updateActions();
        }
    }
    async pollBatch() {
        try {
            const batch = await this.request(
                `/recovery/batches/${this.batchId}`,
            );
            const panel = document.getElementById("batch-progress");
            panel.hidden = false;
            this.batchTotal = batch.total;
            panel.replaceChildren(
                element("h2", "Progreso del lote"),
                element("p", `ID: ${batch.id}`),
                element(
                    "p",
                    `${batch.completed} de ${batch.total} completadas`,
                ),
            );
            batch.items.forEach((job) => {
                return panel.appendChild(
                    element(
                        "p",
                        `Sesión ${job.session_id}: ${labels[job.status] || job.status}${job.last_error ? " · " + job.last_error : ""}`,
                    ),
                );
            });
            document.getElementById("resume-batch").hidden =
                batch.completed === batch.total;
        } catch (error) {
            document.getElementById("recovery-status").textContent =
                error.message;
        }
    }
    async resumeBatch() {
        if (!this.batchId) {
            return;
        }
        const auth = await this.confirm.open(this.batchTotal || 1);
        if (!auth) {
            return;
        }
        try {
            await this.request(
                `/recovery/batches/${this.batchId}/run`,
                "POST",
                auth,
            );
            await this.pollBatch();
        } catch (error) {
            this.alert.open(error.message);
        } finally {
            auth.adminPassword = "";
        }
    }
}
new RecoveryPanel();
