import { escapeReportText, formatReportValue } from "./ReportFields.js";
import ReportChart from "./ReportChart.js";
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
const currency = new CurrencyFormatter();

/* =========================================================
   AUTH
========================================================= */

const auth = new Auth();
auth.protectPage();

/* =========================================================
   MENU
========================================================= */

const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);

/* =========================================================
   MODAL
========================================================= */

const machinesReportAlertModal = new Modal();

/* =========================================================
   TITLE
========================================================= */

const reportTextContainer = document.querySelector(".report__text-container");
const reportTitleClass = new Title({
    text: "Reporte mensual de máquinas",
    className: "report__title",
});
reportTitleClass.render(reportTextContainer);
const reportSubtitleClass = new TextContent({
    parraf: "Resumen mensual de sesiones y actividad de máquinas",
    className: "report-subtitle",
});
reportSubtitleClass.render(reportTextContainer);

/* =========================================================
   SEARCH INPUT CONTAINER
========================================================= */

const searchInputContainer = document.querySelector(
    ".machinesMonthly__search-input-container",
);

/* =========================================================
   START DATE
========================================================= */

const startDateClass = new Inputs({
    type: "date",
    labelTextContent: "Fecha Inicial",
    id: "startDate",
});
startDateClass.render(searchInputContainer);

/* =========================================================
   END DATE
========================================================= */

const endDateClass = new Inputs({
    type: "date",
    labelTextContent: "Fecha Final",
    id: "endDate",
});
endDateClass.render(searchInputContainer);

/* =========================================================
   CLIENT ID
========================================================= */

const clientIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Cliente",
    id: "clientId",
    placeholder: "Cliente id",
});
clientIdClass.render(searchInputContainer);

/* =========================================================
   PROMOTION ID
========================================================= */

const promotionIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Promoción",
    id: "promotionId",
    placeholder: "Id promocion",
});
promotionIdClass.render(searchInputContainer);

/* =========================================================
   MACHINE ID
========================================================= */

const machineIdClass = new Inputs({
    type: "number",
    labelTextContent: "ID Máquina",
    id: "machineId",
    placeholder: "Id maquina",
});
machineIdClass.render(searchInputContainer);

/* =========================================================
   INPUTS
========================================================= */

const inputsSearchButton = document.querySelector(
    ".machinesMonthly__search-button",
);
const startDateInput = document.querySelector("#startDate");
const endDateInput = document.querySelector("#endDate");
const clientIdInput = document.querySelector("#clientId");
const promotionIdInput = document.querySelector("#promotionId");
const machineIdInput = document.querySelector("#machineId");

/* =========================================================
   VALIDATOR
========================================================= */

const machineSessionsMonthlyReportValidator = () => {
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

/* =========================================================
   HEADERS
========================================================= */

const headers = [
    {
        text: "Mes operativo",
        field: "month",
    },
    {
        text: "Sesiones",
        field: "sessions",
    },
    {
        text: "Clientes únicos",
        field: "clients",
    },
    {
        text: "Máquinas",
        field: "machines",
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

/* =========================================================
   TABLE CONTAINERS
========================================================= */

const headersContainer = document.querySelector(
    ".machinesMonthly__headers-container",
);
const dataContainer = document.querySelector(
    ".machinesMonthly__data-container",
);

/* =========================================================
   RENDER HEADERS
========================================================= */

// Encabezados y filas comparten exactamente el mismo ancho por columna.

headers.forEach((item) => {
    const header = new Headers(item);
    header.render(headersContainer);
});

/* =========================================================
   SEARCH REPORT
========================================================= */

inputsSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();

    /* =========================================================
  VALIDATE
  ========================================================= */

    const errors = machineSessionsMonthlyReportValidator();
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

    /* =========================================================
  REQUEST
  ========================================================= */

    try {
        const response = await fetch(
            `${API_URL}/machine-sessions/monthlyReport?${params.toString()}`,
            {
                method: "GET",
            },
        );
        const data = await response.json();
        if (!response.ok) {
            machinesReportAlertModal.open(
                data.message ?? "No se pudo obtener el reporte mensual",
            );
            return;
        }

        /* =====================================================
    RENDER
    ===================================================== */

        renderMonthlyReport(data);
        renderMonthlyReportCharts(data);
    } catch (error) {
        console.error(error);
        machinesReportAlertModal.open(error.message);
    }
});

/* =========================================================
   FORMAT MONEY
========================================================= */

/* =========================================================
   FORMAT NUMBER
========================================================= */

/* =========================================================
   FORMAT PLAY TIME
========================================================= */

/* =========================================================
   GET CHART DATA
========================================================= */

/* GRÁFICAS DEL REPORTE MENSUAL
   Cada panel conserva todos los meses y utiliza una sola unidad.
   Sin ID de máquina el reporte agrega las máquinas del filtro.
   Los únicos mensuales no se suman para calcular únicos del periodo. */
const monthlyGeneralChart = new ReportChart(
    document.querySelector("#monthlyGeneralChart"),
);
const monthlyFundsChart = new ReportChart(
    document.querySelector("#monthlyFundsChart"),
);
const monthlyWalletsChart = new ReportChart(
    document.querySelector("#monthlyWalletsChart"),
);
const monthlyActivityChart = new ReportChart(
    document.querySelector("#monthlyActivityChart"),
);
const monthlySessionsChart = new ReportChart(
    document.querySelector("#monthlySessionsChart"),
);
const monthlyDurationChart = new ReportChart(
    document.querySelector("#monthlyDurationChart"),
);
const renderMonthlyReportCharts = (data) => {
    const rows = data.filter((item) => {
        return item.month !== "TOTAL";
    });
    monthlyGeneralChart.render({
        title: "Resultado por mes operativo",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: true,
        initialVisible: 3,
        series: [
            {
                name: "Total apostado",
                data: rows.map((item) => {
                    return item.coin_in_amount;
                }),
            },
            {
                name: "Premios",
                data: rows.map((item) => {
                    return item.coin_out_amount;
                }),
            },
            {
                name: "Resultado neto",
                data: rows.map((item) => {
                    return item.machine_win;
                }),
            },
        ],
    });
    monthlyFundsChart.render({
        title: "Fondos cargados por origen",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: true,
        initialVisible: 3,
        series: [
            {
                name: "Balance",
                data: rows.map((item) => {
                    return item.balance_used;
                }),
            },
            {
                name: "Promoción",
                data: rows.map((item) => {
                    return item.promotion_used;
                }),
            },
            {
                name: "Ganancias bloqueadas",
                data: rows.map((item) => {
                    return item.promotion_locked_used;
                }),
            },
            {
                name: "Promoción retirable",
                data: rows.map((item) => {
                    return item.promotion_withdrawable_used;
                }),
            },
            {
                name: "Cortesía",
                data: rows.map((item) => {
                    return item.courtesy_used;
                }),
            },
        ],
    });
    monthlyWalletsChart.render({
        title: "Apuestas por origen",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: true,
        initialVisible: 3,
        series: [
            {
                name: "Balance",
                data: rows.map((item) => {
                    return item.balance_coin_in_amount;
                }),
            },
            {
                name: "Promoción",
                data: rows.map((item) => {
                    return item.promotion_coin_in_amount;
                }),
            },
            {
                name: "Ganancias bloqueadas",
                data: rows.map((item) => {
                    return item.promotion_locked_coin_in_amount;
                }),
            },
            {
                name: "Promoción retirable",
                data: rows.map((item) => {
                    return item.promotion_withdrawable_coin_in_amount;
                }),
            },
            {
                name: "Cortesía",
                data: rows.map((item) => {
                    return item.courtesy_coin_in_amount;
                }),
            },
        ],
    });
    monthlyActivityChart.render({
        title: "Giros por mes operativo",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: false,
        initialVisible: 1,
        series: [
            {
                name: "Giros",
                data: rows.map((item) => {
                    return item.games_played_delta;
                }),
            },
        ],
    });
    monthlySessionsChart.render({
        title: "Sesiones, clientes y máquinas por mes",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: false,
        initialVisible: 3,
        series: [
            {
                name: "Sesiones",
                data: rows.map((item) => {
                    return item.sessions;
                }),
            },
            {
                name: "Clientes únicos del mes",
                data: rows.map((item) => {
                    return item.clients;
                }),
            },
            {
                name: "Máquinas",
                data: rows.map((item) => {
                    return item.machines;
                }),
            },
        ],
    });
    monthlyDurationChart.render({
        title: "Tiempo de juego por mes",
        labels: rows.map((item) => {
            return item.month;
        }),
        currency: false,
        initialVisible: 1,
        unit: "min",
        decimals: 1,
        series: [
            {
                name: "Minutos",
                data: rows.map((item) => {
                    if (item.play_time_seconds == null) {
                        return null;
                    } else {
                        return item.play_time_seconds / 60;
                    }
                }),
            },
        ],
    });
};
const renderMonthlyReport = (data) => {
    dataContainer.innerHTML = "";
    dataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const monthlyReportRow = document.createElement("div");
        monthlyReportRow.classList.add("monthly__report-row");
        monthlyReportRow.innerHTML = `

                <p class="data__row">
                    ${escapeReportText(formatReportValue("month", item.month ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("sessions", item.sessions ?? 0))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("clients", item.clients ?? 0))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("machines", item.machines ?? 0))}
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
                    ${escapeReportText(currency.format(item.cashout_amount))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("games_played_delta", item.games_played_delta ?? 0))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("play_time", item.play_time ?? ""))}
                </p>

                <p class="data__row">
                    ${escapeReportText(formatReportValue("play_time_seconds", item.play_time_seconds ?? 0))}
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
            monthlyReportRow.appendChild(cell);
        }
        dataContainer.appendChild(monthlyReportRow);
    });
};
const machinesMonthlyExportContainer = document.querySelector(
    ".machinesMonthly__export-container",
);
const machinesMonthlyExport = new ExportExcel({
    id: "machinesMonthlyExport",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "reporte-mensual-maquinas.xlsx",
});
machinesMonthlyExport.render(machinesMonthlyExportContainer);
document
    .querySelector("#machinesMonthlyExport")
    .addEventListener("click", () => {
        machinesMonthlyExport.export(
            ".machinesMonthly__headers-container",
            ".machinesMonthly__data-container",
        );
    });
