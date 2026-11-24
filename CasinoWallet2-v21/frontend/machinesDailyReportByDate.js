import { escapeReportText, formatReportValue } from "./ReportFields.js";
import { createIncidentDailyPanel } from "./IncidentDailyPanel.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import ExportExcel from "./ExportExcel.js";
import ReportChart from "./ReportChart.js";
const currency = new CurrencyFormatter();
const updateIncidents = createIncidentDailyPanel(
    document.querySelector(".machinesDaily__data-container").parentElement
        .parentElement,
    "máquinas",
);
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const machineSessionsAlertModal = new Modal();
const reportTextContainer = document.querySelector(".report__text-container");
const reportTitleClass = new Title({
    text: "Reporte diario de máquinas",
    className: "report__title",
});
reportTitleClass.render(reportTextContainer);
const reportSubtitleClass = new TextContent({
    parraf: "Juego, carteras e incidencias por día operativo",
    className: "report-subtitle",
});
reportSubtitleClass.render(reportTextContainer);
const searchInputContainer = document.querySelector(
    ".machinesDaily__search-input-container",
);
const startDateClass = new Inputs({
    type: "date",
    labelTextContent: "Fecha Inicial",
    id: "startDate",
});
startDateClass.render(searchInputContainer);
const endDateClass = new Inputs({
    type: "date",
    labelTextContent: "Fecha Final",
    id: "endDate",
});
endDateClass.render(searchInputContainer);
const clientIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Cliente",
    id: "clientId",
    placeholder: "Id cliente",
});
clientIdClass.render(searchInputContainer);
const promotionIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Promoción",
    id: "promotionId",
    placeholder: "Promocion id",
});
promotionIdClass.render(searchInputContainer);
const machineIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Máquina",
    id: "machineId",
    placeholder: "Id maquina",
});
machineIdClass.render(searchInputContainer);
const zoneClass = new Inputs({
    type: "text",
    labelTextContent: "Zona",
    id: "zone",
    placeholder: "Zona",
});
zoneClass.render(searchInputContainer);
const inputsSearchButton = document.querySelector(
    ".machinesDaily__search-button",
);
const startDateInput = document.querySelector("#startDate");
const endDateInput = document.querySelector("#endDate");
const clientIdInput = document.querySelector("#clientId");
const promotionIdInput = document.querySelector("#promotionId");
const machineIdInput = document.querySelector("#machineId");
const zoneInput = document.querySelector("#zone");
const machinesReportAlertModal = new Modal();
const machineSessionsReportValidator = () => {
    const errors = [];
    if (!startDateInput.value) {
        errors.push("La fecha inicial es requerida");
    }
    if (!endDateInput.value) {
        errors.push("La fecha final es requerida");
    }
    if (
        startDateInput.value &&
        endDateInput.value &&
        startDateInput.value > endDateInput.value
    ) {
        errors.push("La fecha inicial no puede ser mayor que la fecha final");
    }
    if (clientIdInput.value && Number(clientIdInput.value) <= 0) {
        errors.push("El ID del cliente debe ser mayor a 0");
    }
    if (promotionIdInput.value && Number(promotionIdInput.value) <= 0) {
        errors.push("El ID de la promoción debe ser mayor a 0");
    }
    if (machineIdInput.value && Number(machineIdInput.value) <= 0) {
        errors.push("El ID de la máquina debe ser mayor a 0");
    }
    return errors;
};
const headers = [
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "Historial de incidencia",
        field: "incident_history",
    },
    {
        text: "Devolución administrativa",
        field: "administrative_return_amount",
    },
    {
        text: "Fecha real de inicio",
        field: "started_date",
    },
    {
        text: "ID",
        field: "id",
    },
    {
        text: "ID de máquina",
        field: "machine_id",
    },
    {
        text: "Zona",
        field: "zone",
    },
    {
        text: "ID de cliente",
        field: "client_id",
    },
    {
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "ID de asignación promocional",
        field: "client_promotion_id",
    },
    {
        text: "ID de campaña promocional",
        field: "promotion_id",
    },
    {
        text: "Nombre de promoción",
        field: "promotion_name",
    },
    {
        text: "Estado",
        field: "status",
    },
    {
        text: "Cargado desde balance",
        field: "balance_used",
    },
    {
        text: "Cargado desde promoción",
        field: "promotion_used",
    },
    {
        text: "Cargado desde promoción retirable",
        field: "promotion_withdrawable_used",
    },
    {
        text: "Cargado desde cortesía",
        field: "courtesy_used",
    },
    {
        text: "Apuestas con balance",
        field: "balance_coin_in_amount",
    },
    {
        text: "Principal consumido de balance",
        field: "balance_machine_win",
    },
    {
        text: "Premios generados con balance",
        field: "balance_winnings",
    },
    {
        text: "Apuestas con promoción",
        field: "promotion_coin_in_amount",
    },
    {
        text: "Principal consumido de promoción",
        field: "promotion_machine_win",
    },
    {
        text: "Premios generados con promoción",
        field: "promotion_winnings",
    },
    {
        text: "Apuestas con promoción retirable",
        field: "promotion_withdrawable_coin_in_amount",
    },
    {
        text: "Principal consumido de promoción retirable",
        field: "promotion_withdrawable_machine_win",
    },
    {
        text: "Premios generados con promoción retirable",
        field: "promotion_withdrawable_winnings",
    },
    {
        text: "Apuestas con cortesía",
        field: "courtesy_coin_in_amount",
    },
    {
        text: "Principal consumido de cortesía",
        field: "courtesy_machine_win",
    },
    {
        text: "Premios generados con cortesía",
        field: "courtesy_winnings",
    },
    {
        text: "Total apostado · Coin in",
        field: "coin_in_amount",
    },
    {
        text: "Premios del juego · Coin out",
        field: "coin_out_amount",
    },
    {
        text: "Resultado neto de la máquina",
        field: "machine_win",
    },
    {
        text: "Saldo inicial · balance",
        field: "initial_balance",
    },
    {
        text: "Saldo inicial · promoción",
        field: "initial_promotion_balance",
    },
    {
        text: "Saldo inicial · promoción retirable",
        field: "initial_promotion_withdrawable_balance",
    },
    {
        text: "Saldo inicial · cortesía",
        field: "initial_courtesy_balance",
    },
    {
        text: "Saldo final · balance",
        field: "final_balance",
    },
    {
        text: "Saldo final · promoción",
        field: "final_promotion_balance",
    },
    {
        text: "Saldo final · promoción retirable",
        field: "final_promotion_withdrawable_balance",
    },
    {
        text: "Saldo final · cortesía",
        field: "final_courtesy_balance",
    },
    {
        text: "Importe recuperado al cerrar",
        field: "cashout_amount",
    },
    {
        text: "Contador de giros · diferencia",
        field: "games_played_delta",
    },
    {
        text: "Tiempo jugado",
        field: "play_time",
    },
    {
        text: "Tiempo jugado · segundos",
        field: "play_time_seconds",
    },
    {
        text: "Hora de inicio",
        field: "started_time",
    },
    {
        text: "Fecha real de cierre",
        field: "ended_date",
    },
    {
        text: "Hora de cierre",
        field: "ended_time",
    },
    {
        text: "Fecha real de creación",
        field: "created_date",
    },
    {
        text: "Hora de creación",
        field: "created_time",
    },
    {
        text: "Fecha real de actualización",
        field: "updated_date",
    },
    {
        text: "Hora de actualización",
        field: "updated_time",
    },
];
/* Ganancias bloqueadas se muestran aparte: cargar no equivale a liberar. */
headers.push(
    {
        text: "Cargado desde ganancias bloqueadas",
        field: "promotion_locked_used",
    },
    {
        text: "Apuestas con ganancias bloqueadas",
        field: "promotion_locked_coin_in_amount",
    },
    {
        text: "Principal consumido de ganancias bloqueadas",
        field: "promotion_locked_machine_win",
    },
    {
        text: "Premios generados con ganancias bloqueadas",
        field: "promotion_locked_winnings",
    },
);
const headersContainer = document.querySelector(
    ".machinesDaily__headers-container",
);
const dataContainer = document.querySelector(".machinesDaily__data-container");
// Encabezados y filas comparten exactamente el mismo ancho por columna.

headers.forEach((item) => {
    const header = new Headers(item);
    header.render(headersContainer);
});
inputsSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();

    /* =========================================================
  VALIDATE
  ========================================================= */

    const errors = machineSessionsReportValidator();
    if (errors.length > 0) {
        machinesReportAlertModal.open(errors[0]);
        return;
    }

    /* =========================================================
  PARAMETERS
  ========================================================= */

    const params = new URLSearchParams();
    params.append("startDate", startDateInput.value);
    params.append("endDate", endDateInput.value);
    if (clientIdInput.value) {
        params.append("client_id", clientIdInput.value);
    }
    if (promotionIdInput.value) {
        params.append("promotion_id", promotionIdInput.value);
    }
    if (machineIdInput.value) {
        params.append("machine_id", machineIdInput.value);
    }
    if (zoneInput.value) {
        params.append("zone", zoneInput.value.trim());
    }

    /* =========================================================
  REQUEST
  ========================================================= */

    try {
        const response = await fetch(
            `${API_URL}/machine-sessions/dailyReport?${params.toString()}`,
            {
                method: "GET",
            },
        );
        const data = await response.json();
        if (!response.ok) {
            machinesReportAlertModal.open(data.message);
            return;
        }
        renderDailyReport(data);
        renderMachinesDailyChart(data);
        await updateIncidents({
            startDate: startDateInput.value,
            endDate: endDateInput.value,
            machineId: machineIdInput.value,
            clientId: clientIdInput.value,
            promotionId: promotionIdInput.value,
            zone: zoneInput.value.trim(),
        });
    } catch (error) {
        console.error(error);
        machinesReportAlertModal.open(error.message);
    }
});
const renderDailyReport = (data) => {
    dataContainer.innerHTML = "";
    dataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const dailyReportRow = document.createElement("div");
        dailyReportRow.classList.add("daily__report-row");
        dailyReportRow.innerHTML = `
            <p class="data__row">${escapeReportText(formatReportValue("business_date", item.business_date ?? ""))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("incident_history", item.incident_history ?? "Sin incidencias"))}</p>
            <p class="data__row">${escapeReportText(formatReportValue("administrative_return_amount", currency.format(item.administrative_return_amount || 0)))}</p>
            <p class="data__row">
                    ${escapeReportText(formatReportValue("started_date", item.started_date ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("id", item.id ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("machine_id", item.machine_id ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("zone", item.zone ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("client_id", item.client_id ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("card_uid", item.card_uid ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("client_promotion_id", item.client_promotion_id ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("promotion_id", item.promotion_id ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("promotion_name", item.promotion_name ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("status", item.status ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.balance_used))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_used))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_withdrawable_used))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.courtesy_used))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.balance_coin_in_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.balance_machine_win))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.balance_winnings))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_coin_in_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_machine_win))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_winnings))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_withdrawable_coin_in_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_withdrawable_machine_win))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.promotion_withdrawable_winnings))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.courtesy_coin_in_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.courtesy_machine_win))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.courtesy_winnings))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.coin_in_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.coin_out_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.machine_win))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.initial_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.initial_promotion_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.initial_promotion_withdrawable_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.initial_courtesy_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.final_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.final_promotion_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.final_promotion_withdrawable_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.final_courtesy_balance))}
                </p>

                <p class="data__row">
                    ${escapeReportText(currency.format(item.cashout_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("games_played_delta", item.games_played_delta ?? 0))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("play_time", item.play_time ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("play_time_seconds", item.play_time_seconds ?? ""))}
                </p>

                

                <p class="data__row">
                    ${escapeReportText(formatReportValue("started_time", item.started_time ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("ended_date", item.ended_date ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("ended_time", item.ended_time ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("created_date", item.created_date ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("created_time", item.created_time ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("updated_date", item.updated_date ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("updated_time", item.updated_time ?? ""))}
                </p>

            `;
        for (const key of [
            "promotion_locked_used",
            "promotion_locked_coin_in_amount",
            "promotion_locked_machine_win",
            "promotion_locked_winnings",
        ]) {
            const cell = document.createElement("p");
            cell.className = "data__row";
            cell.textContent = currency.format(item[key] ?? 0);
            dailyReportRow.appendChild(cell);
        }
        dataContainer.appendChild(dailyReportRow);
    });
};
const machinesDailyChart = new ReportChart(
    document.querySelector(".machinesDaily__chart-container"),
);
/* Juego liquidado agrupado por fecha operativa, no por ID de sesión. */
const renderMachinesDailyChart = (data) => {
    const days = new Map();
    data.filter((item) => {
        return (
            item.business_date !== "TOTAL" &&
            item.started_date !== "TOTAL" &&
            item.status === "completed"
        );
    }).forEach((item) => {
        if (!days.has(item.business_date)) {
            days.set(item.business_date, {
                coinIn: 0,
                coinOut: 0,
                machineWin: 0,
            });
        }
        const day = days.get(item.business_date);
        day.coinIn += Number(item.coin_in_amount || 0);
        day.coinOut += Number(item.coin_out_amount || 0);
        day.machineWin += Number(item.machine_win || 0);
    });
    const dates = [...days.keys()].sort();
    machinesDailyChart.render({
        title: "Juego liquidado por fecha operativa",
        labels: dates,
        series: [
            {
                name: "Total apostado",
                data: dates.map((date) => {
                    return days.get(date).coinIn;
                }),
            },
            {
                name: "Premios",
                data: dates.map((date) => {
                    return days.get(date).coinOut;
                }),
            },
            {
                name: "Resultado neto",
                data: dates.map((date) => {
                    return days.get(date).machineWin;
                }),
            },
        ],
    });
};
const machinesDailyExportContainer = document.querySelector(
    ".machinesDaily__export-container",
);
const machinesDailyExport = new ExportExcel({
    id: "machinesDailyExport",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "reporte-diario-maquinas.xlsx",
});
machinesDailyExport.render(machinesDailyExportContainer);
document.querySelector("#machinesDailyExport").addEventListener("click", () => {
    machinesDailyExport.export(
        ".machinesDaily__headers-container",
        ".machinesDaily__data-container",
    );
});
