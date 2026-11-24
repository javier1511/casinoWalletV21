import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import DetailsModal from "./DetailsModal.js";
import InputHelp from "./InputHelp.js";
import ExportExcel from "./ExportExcel.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import ReportChart from "./ReportChart.js";
import { validateReportDates } from "./ReportFilters.js";
import { API_URL } from "./config.js";
const currency = new CurrencyFormatter();
const alert = new Modal();
const balancesModal = new DetailsModal();
renderMenu(document.querySelector(".menu-container"));
new TextContent({
    parraf: localStorage.getItem("username") || "",
    id: "sesionData",
}).render(document.querySelector(".sesion-data-container"));
new Title({
    text: "Movimientos de promociones por día operativo",
    className: "report__title",
}).render(document.querySelector(".report__text-container"));
const datesContainer = document.querySelector(
    ".promotionReport__startAndEndDates-container",
);
new Inputs({
    type: "date",
    id: "startDate",
    className: "dias__header-fechaInicio",
    labelTextContent: "Fecha operativa inicial",
}).render(datesContainer);
new Inputs({
    type: "date",
    id: "endDate",
    className: "dias__header-fechaFinal",
    labelTextContent: "Fecha operativa final",
}).render(datesContainer);
const startDate = document.querySelector("#startDate");
const endDate = document.querySelector("#endDate");
new InputHelp({
    title: "Movimientos del periodo",
    description:
        "Consulta hasta 31 días operativos. Cada importe corresponde al día en que se reconoce el movimiento. Las conciliaciones de sesiones conservan el día operativo de la sesión. El popup presenta saldos actuales, no el saldo al cierre de ese periodo.",
    example:
        "Una promoción asignada el lunes y activada el martes aparece como asignada el lunes y activada el martes. Son etapas del mismo beneficio: no debes sumarlas.",
}).render(startDate);
const reportHeaders = [
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "ID de campaña",
        field: "promotion_id",
        type: "number",
    },
    {
        text: "Promoción",
        field: "promotion_name",
    },
    {
        text: "Reservado por reglas",
        field: "reserved_cents",
        type: "money",
    },
    {
        text: "Asignado",
        field: "assigned_cents",
        type: "money",
    },
    {
        text: "Activado",
        field: "activated_cents",
        type: "money",
    },
    {
        text: "Capital promocional apostado",
        field: "wagered_cents",
        type: "money",
    },
    {
        text: "Ganancias bloqueadas apostadas",
        field: "replayed_cents",
        type: "money",
    },
    {
        text: "Premios promocionales",
        field: "won_cents",
        type: "money",
    },
    {
        text: "Ganancias liberadas",
        field: "released_cents",
        type: "money",
    },
    {
        text: "Capital vencido",
        field: "capital_expired_cents",
        type: "money",
    },
    {
        text: "Ganancias vencidas",
        field: "winnings_expired_cents",
        type: "money",
    },
    { text: "Capital cancelado", field: "cancelled_cents", type: "money" },
    {
        text: "Saldos actuales",
        field: "current_balances",
    },
];
for (const header of reportHeaders) {
    new Headers(header).render(
        document.querySelector(".promotionReportByDate__headers-container"),
    );
}
const search = document.querySelector(".report__search-button");
const container = document.querySelector(".promotionReportByDate__fetch");
const status = document.querySelector("#promotionReportStatus");
const chart = new ReportChart(
    document.querySelector(".promotionReportByDate__chart-container"),
);
const exportExcel = new ExportExcel({
    id: "exportExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "Movimientos_promocionales.xlsx",
});
exportExcel.render(document.querySelector(".export__button-container"));
exportExcel.button.disabled = true;
exportExcel.button.addEventListener("click", () => {
    return exportExcel.export(
        ".promotionReportByDate__headers-container",
        ".promotionReportByDate__fetch",
    );
});

/* Sólo muestra saldos actuales; no modifica ni libera carteras. */
const openBalances = (balance, generatedAt) => {
    const content = document.createElement("div");
    const description = document.createElement("p");
    description.textContent = `Consulta realizada: ${new Date(
        generatedAt,
    ).toLocaleString("es-MX", {
        timeZone: "America/Mexico_City",
    })}. Incluye todas las asignaciones de la campaña. No es un cierre histórico.`;
    content.appendChild(description);
    const fields = [
        ["Reservas pendientes de asignar", "pending_cents"],
        ["Capital asignado pendiente de activar", "available_cents"],
        ["Capital activo pendiente de jugar", "active_cents"],
        ["Ganancias bloqueadas jugables", "locked_cents"],
        [
            "Importe retirable registrado en las asignaciones",
            "withdrawable_cents",
        ],
    ];
    for (const [label, key] of fields) {
        const paragraph = document.createElement("p");
        paragraph.textContent = `${label}: ${currency.format(balance[key] / 100)}`;
        content.appendChild(paragraph);
    }
    balancesModal.open(
        `Saldos actuales · #${balance.promotion_id} ${balance.promotion_name}`,
        content,
    );
};
const renderReport = (data) => {
    container.replaceChildren();
    const rows = [...data.rows];
    if (rows.length) {
        rows.push({
            business_date: "TOTAL",
            promotion_id: "",
            promotion_name: "",
            ...data.totals,
        });
    }
    for (const item of rows) {
        const row = document.createElement("div");
        row.className = "promotionReportByDate-row-container";
        for (const header of reportHeaders) {
            const cell = document.createElement("p");
            cell.className = "data__row";
            if (header.type === "money") {
                cell.textContent = currency.format(item[header.field] / 100);
                cell.dataset.exportValue = String(item[header.field] / 100);
            } else if (header.field === "current_balances") {
                const balance = data.currentBalances.find((entry) => {
                    return entry.promotion_id === item.promotion_id;
                });
                cell.dataset.exportValue = "";
                if (balance) {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "button-secondary";
                    button.textContent = "Ver saldos";
                    button.addEventListener("click", () => {
                        return openBalances(balance, data.generatedAt);
                    });
                    cell.appendChild(button);
                }
            } else {
                cell.textContent = item[header.field] ?? "";
            }
            row.appendChild(cell);
        }
        container.appendChild(row);
    }
    chart.render({
        title: "Actividad promocional reconocida en el periodo",
        labels: data.rows.map((row) => {
            return `${row.business_date} · #${row.promotion_id} ${row.promotion_name}`;
        }),
        series: [
            {
                name: "Activado",
                data: data.rows.map((row) => {
                    return row.activated_cents / 100;
                }),
            },
            {
                name: "Capital apostado",
                data: data.rows.map((row) => {
                    return row.wagered_cents / 100;
                }),
            },
            {
                name: "Premios",
                data: data.rows.map((row) => {
                    return row.won_cents / 100;
                }),
            },
            {
                name: "Liberado",
                data: data.rows.map((row) => {
                    return row.released_cents / 100;
                }),
            },
        ],
    });
};
search.addEventListener("click", async (event) => {
    event.preventDefault();
    const error = validateReportDates(startDate.value, endDate.value);
    if (error) {
        alert.open(error);
        return;
    }
    search.disabled = exportExcel.button.disabled = true;
    container.replaceChildren();
    chart.render({
        labels: [],
        series: [],
    });
    status.textContent = "Consultando…";
    const period = {
        startDate: startDate.value,
        endDate: endDate.value,
    };
    try {
        const response = await fetch(
            `${API_URL}/promotions/clients/reportByDate?${new URLSearchParams(period)}`,
        );
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.message);
        }
        renderReport(data);
        container.dataset.reportDates = JSON.stringify([
            period.startDate,
            period.endDate,
        ]);
        status.textContent = data.rows.length
            ? data.note
            : "No hay movimientos promocionales en el periodo consultado.";
        exportExcel.button.disabled = !data.rows.length;
    } catch (error) {
        status.textContent = error.message;
        alert.open(error.message);
    } finally {
        search.disabled = false;
    }
});
