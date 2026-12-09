import { confirmOperation } from "./ConfirmationDialog.js";
import "./PageSession.js";
import { hasRole } from "./RoleHome.js";
import { apiFetch as fetch, hasPermission } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Inputs from "./Inputs.js";
import Select from "./SelectInputs.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import Auth from "./Auth.js";
import Modal from "./AlertModal.js";
import { API_URL } from "./config.js";
class CardSecurityPanel {
    constructor() {
        this.auth = new Auth();
        this.auth.protectPage();
        this.alert = new Modal();
        this.busy = false;
        this.inputs = {};
        this.status = document.getElementById("card-status");
        this.isAdministrator = hasPermission("cards_security");
        renderMenu(document.querySelector(".menu-container"));
        this.createInput("client", "ID del cliente", "number");
        this.inputs.client.min = "1";
        this.inputs.client.step = "1";
        const reasons = new Select({
            id: "card-reason-value",
            labelTextContent: "Motivo",
            options: [
                {
                    value: "",
                    text: "Selecciona el motivo",
                },
                {
                    value: "Tarjeta extraviada reportada por cliente",
                    text: "Tarjeta extraviada",
                },
                {
                    value: "Uso sospechoso reportado para revisión",
                    text: "Uso sospechoso",
                },
                {
                    value: "Sustitución de tarjeta verificada",
                    text: "Sustitución verificada",
                },
                {
                    value: "Rehabilitación con identidad verificada",
                    text: "Rehabilitación verificada",
                },
            ],
        });
        reasons.render(document.getElementById("card-reason"));
        this.inputs.reason = reasons.select;
        document.getElementById("card-administration").hidden =
            !this.isAdministrator;
        document
            .getElementById("card-consult")
            .addEventListener("click", () => {
                return this.processAction("consult");
            });
        document.getElementById("card-enable").addEventListener("click", () => {
            return this.processAction("enable");
        });
        document.getElementById("card-revoke").addEventListener("click", () => {
            return this.processAction("revoke");
        });
    }
    createInput(key, label, type) {
        const input = new Inputs({
            type,
            id: `card-${key}-value`,
            labelTextContent: label,
            className: "recovery-input",
        });
        input.render(document.getElementById(`card-${key}`));
        this.inputs[key] = input.input;
    }
    showCard(card) {
        const labels = {
            enabled: "Habilitada",
            revoked: "Bloqueada",
            needs_review: "Requiere revisar el cambio de tarjeta",
        };
        const status = card.security?.status;
        this.status.dataset.status = status ?? "unknown";
        this.status.textContent = `Cliente ${card.clientId} · Tarjeta ${card.cardUid} · ${labels[status] ?? "Estado no disponible"}.`;
    }
    setBusy(value) {
        this.busy = value;
        for (const id of ["card-consult", "card-enable", "card-revoke"]) {
            document.getElementById(id).disabled = value;
        }
    }
    async processAction(action) {
        if (this.busy) {
            return;
        }
        const clientId = Number(this.inputs.client.value);
        const isChange = action !== "consult";
        const reason = this.inputs.reason.value.trim();
        if (!Number.isSafeInteger(clientId) || clientId <= 0) {
            this.alert.open("Indica un ID de cliente válido");
            return;
        }
        if (isChange && !this.isAdministrator) {
            return;
        }
        if (isChange && reason.length < 8) {
            this.alert.open("Selecciona el motivo del cambio");
            return;
        }
        if (
            isChange &&
            !await confirmOperation(
                `${action === "revoke" ? "Bloquear" : "Rehabilitar"} la tarjeta del cliente ${clientId}?`,
            )
        ) {
            return;
        }
        const paths = {
            consult: "",
            enable: "/enable",
            revoke: "/revoke",
        };
        const body = {
            reason,
            adminPassword: "",
        };
        this.setBusy(true);
        try {
            if (isChange && !(await authorizeAdministrator())) {
                return;
            }
            const response = await fetch(
                `${API_URL}/card-security/${clientId}${paths[action]}`,
                {
                    method: isChange ? "PUT" : "GET",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    ...(isChange
                        ? {
                              body: JSON.stringify(body),
                          }
                        : {}),
                },
            );
            const result = await response.json();
            if (response.status === 401) {
                this.auth.logout();
                return;
            }
            if (!response.ok || !result.ok) {
                throw new Error(
                    result.message ||
                        "No se pudo consultar o actualizar la tarjeta",
                );
            }
            this.showCard(result.data);
        } catch (error) {
            this.alert.open(error.message);
        } finally {
            body.adminPassword = "";
            this.setBusy(false);
        }
    }
}
new CardSecurityPanel();
