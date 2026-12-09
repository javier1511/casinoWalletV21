import { escapeReportText } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Modal from "./AlertModal.js";
import Inputs from "./Inputs.js";
import { API_URL } from "./config.js";
const menuContainer = document.querySelector(".menu-container");
const reportTextContainer = document.querySelector(".report__text-container");
renderMenu(menuContainer);
const gatewaysTitle = new Title({
    text: "Gateways",
    className: "cashiersReport__title",
});
gatewaysTitle.render(reportTextContainer);
const gatewaysSubtitle = new TextContent({
    parraf: "Obtener historial de comandos",
    className: "cashier__report-subtitle",
});
gatewaysSubtitle.render(reportTextContainer);
const searchGatewayInputContainer = document.querySelector(
    ".commands__search-input-container",
);
const searchGatewayInputClass = new Inputs({
    type: "text",
    placeholder: "Ingresa el id del gateway",
    id: "searchGatewayInput",
});
searchGatewayInputClass.render(searchGatewayInputContainer);
const searchGatewayInput = document.querySelector("#searchGatewayInput");
const searchGatewayValidator = () => {
    const errors = [];
    if (searchGatewayInput.value.trim() === "") {
        errors.push("Debes ingresar el id del gateway");
    }
    return errors;
};
const gatewaySearchButton = document.querySelector(".commands__search-button");
const gatewayAlerts = new Modal();
const commandsHistoryContainer = document.querySelector(
    ".commands__history-container",
);
gatewaySearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = searchGatewayValidator();
    if (errors.length > 0) {
        gatewayAlerts.open(errors[0]);
        return;
    }
    try {
        const gatewayId = searchGatewayInput.value.trim();
        const response = await fetch(
            `${API_URL}/gateway/${gatewayId}/commands/history`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            gatewayAlerts.open(data.message);
            return;
        }
        renderCommandsHistory(data.data?.commands ?? []);
    } catch (error) {
        console.error(error);
        gatewayAlerts.open(error.message);
    }
});
const renderCommandsHistory = (commands) => {
    commandsHistoryContainer.innerHTML = "";
    if (commands.length === 0) {
        commandsHistoryContainer.innerHTML = `
            <p class="commands__empty">
                No hay comandos registrados
            </p>
        `;
        return;
    }
    commands.forEach((command) => {
        const commandContainer = document.createElement("div");
        commandContainer.classList.add("commands__history-card");
        commandContainer.innerHTML = `
            <p class="commands__history-text">
                <span class="commands__history-label">
                    ID:
                </span>
                ${escapeReportText(command.id ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Comando:
                </span>
                ${escapeReportText(command.command ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Estado:
                </span>
                ${escapeReportText(command.status ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Creado:
                </span>
                ${escapeReportText(command.created_date ?? "")}
                ${escapeReportText(command.created_time ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Iniciado:
                </span>
                ${escapeReportText(command.started_date ?? "")}
                ${escapeReportText(command.started_time ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Completado:
                </span>
                ${escapeReportText(command.completed_date ?? "")}
                ${escapeReportText(command.completed_time ?? "")}
            </p>

            <p class="commands__history-text">
                <span class="commands__history-label">
                    Error:
                </span>
                ${escapeReportText(command.error_message ?? "")}
            </p>

            <p class="commands__history-result-title">
                Resultado:
            </p>

            <pre class="commands__history-result">${escapeReportText(command.result ? JSON.stringify(command.result, null, 2) : "")}</pre>
        `;
        commandsHistoryContainer.appendChild(commandContainer);
    });
};
