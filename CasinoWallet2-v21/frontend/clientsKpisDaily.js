import { escapeReportText, formatReportValue } from "./ReportFields.js";
import { formatDate } from "./DateFormat.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Modal from "./AlertModal.js";
import ExportExcel from "./ExportExcel.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import ReportChart from "./ReportChart.js";
import RfidKeyboard from "./RfidKeyboard.js";
const currency = new CurrencyFormatter();
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const cashiersReportTextContainer = document.querySelector(
    ".report__text-container",
);
const cashiersReportTitleClass = new Title({
    text: "Reporte de ventas de clientes",
    className: "cashiersReport__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);
const cashierReportSubtitleClass = new TextContent({
    parraf: "Buscar reporte de ventas de clientes por dia",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const kpisDailySearchInputsContainer = document.querySelector(
    ".kpisDaily__search-input-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    placeholder: "Fecha de inicio",
    id: "startDate",
    labelTextContent: "Fecha de inicio",
});
fechaInicioClass.render(kpisDailySearchInputsContainer);
const fechaFinalClass = new Inputs({
    type: "date",
    placeholder: "Fecha final",
    id: "endDate",
    labelTextContent: "Fecha final",
});
fechaFinalClass.render(kpisDailySearchInputsContainer);
const rfidClass = new Inputs({
    type: "text",
    placeholder: "Rfid",
    id: "rfid",
    labelTextContent: "Rfid",
});
rfidClass.render(kpisDailySearchInputsContainer);
const kpisHeadersContainer = document.querySelector(
    ".kpisDaily__headers-container",
);
const kpisHeader = [
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "ID",
        field: "id",
    },
    {
        text: "Nombre",
        field: "nombre",
    },
    {
        text: "Primer apellido",
        field: "primer_apellido",
    },
    {
        text: "Segundo apellido",
        field: "segundo_apellido",
    },
    {
        text: "CURP",
        field: "curp",
    },
    {
        text: "Fecha de nacimiento",
        field: "nacimiento",
    },
    {
        text: "Género",
        field: "genero",
    },
    {
        text: "Fecha operativa de registro",
        field: "registro",
    },
    {
        text: "Hora de creación",
        field: "hora",
    },
    {
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "Saldo de balance",
        field: "balance",
    },
    {
        text: "Fondo de caja",
        field: "fondo",
    },
    {
        text: "Ventas en efectivo",
        field: "efectivo",
    },
    {
        text: "Ventas con tarjeta",
        field: "tarjeta",
    },
    {
        text: "Ventas en dólares",
        field: "dolares",
    },
    {
        text: "Reposición de tarjeta",
        field: "reposicion_tarjeta",
    },
    {
        text: "Pagos totales",
        field: "pago",
    },
    {
        text: "Pago de balance",
        field: "pago_balance",
    },
    {
        text: "Pago de promoción retirable",
        field: "pago_promotion_withdrawable",
    },
    {
        text: "Pago de cortesía",
        field: "pago_courtesy",
    },
    {
        text: "Jackpot pagado",
        field: "jackpot",
    },
    {
        text: "Resultado neto de caja",
        field: "netwin",
    },
];
kpisHeader.push(
    {
        text: "Capital promocional disponible",
        field: "promotion_balance",
    },
    {
        text: "Saldo promocional retirable",
        field: "promotion_withdrawable_balance",
    },
    {
        text: "Saldo de cortesía",
        field: "courtesy_balance",
    },
    {
        text: "Promoción otorgada",
        field: "promocion",
    },
);
kpisHeader.forEach((header) => {
    const headers = new Headers(header);
    headers.render(kpisHeadersContainer);
});
const startDateInput = document.querySelector("#startDate");
const endDateInput = document.querySelector("#endDate");
const rfidInput = document.querySelector("#rfid");
const kpisSearchValidator = () => {
    const errors = [];
    if (startDateInput.value === "") {
        errors.push("La fecha inicial no puede ir vacia");
    }
    if (endDateInput.value === "") {
        errors.push("La fecha final no puede ir vacia");
    }
    return errors;
};
const kpisDailySearchButton = document.querySelector(
    ".kpisDaily__search-button",
);
const kpisDailyAlertModal = new Modal();
kpisDailySearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = kpisSearchValidator();
    if (errors.length > 0) {
        kpisDailyAlertModal.open(errors[0]);
        return;
    }
    try {
        const filters = new URLSearchParams({
            startDate: startDateInput.value,
            endDate: endDateInput.value,
            card_uid: rfidInput.value.trim(),
        });
        const response = await fetch(
            `${API_URL}/kpis/daily?${filters}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            kpisDailyAlertModal.open(data.message);
            return;
        }
        renderKpisData(data);
        renderKpisChart(data);
    } catch (error) {
        console.error(error);
        kpisDailyAlertModal.open(error.message);
    }
});
const kpisDailyMainDataContainer = document.querySelector(
    ".kpisDaily__data-container",
);
const renderKpisData = (data) => {
    kpisDailyMainDataContainer.innerHTML = "";
    kpisDailyMainDataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const kpisDailyDataRowContainer = document.createElement("div");
        kpisDailyDataRowContainer.classList.add(
            "kpisDaily__data-row-container",
        );
        kpisDailyDataRowContainer.innerHTML = `
        <p class="text__data">${escapeReportText(formatReportValue("business_date", formatDate(item.business_date)))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("id", item.id ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("nombre", item.nombre ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("primer_apellido", item.primer_apellido ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("segundo_apellido", item.segundo_apellido ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("curp", item.curp ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("nacimiento", formatDate(item.nacimiento)))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("genero", item.genero ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("registro", formatDate(item.registro)))}</p>
        <p class='text__data'>${escapeReportText(item.hora ?? "")}</p>
        <p class= 'text__data'>${escapeReportText(formatReportValue("card_uid", item.card_uid ?? ""))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.balance))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.fondo))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.efectivo))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.tarjeta))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.dolares))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.reposicion_tarjeta ?? 0))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.pago))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.pago_balance))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.pago_promotion_withdrawable))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.pago_courtesy))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.jackpot))}</p>
        <p class= 'text__data'>${escapeReportText(currency.format(item.netwin))}</p>
        `;
        for (const field of [
            "promotion_balance",
            "promotion_withdrawable_balance",
            "courtesy_balance",
            "promocion",
        ]) {
            const cell = document.createElement("p");
            cell.className = "text__data";
            cell.textContent = formatReportValue(field, item[field]);
            kpisDailyDataRowContainer.appendChild(cell);
        }
        kpisDailyMainDataContainer.appendChild(kpisDailyDataRowContainer);
    });
};
const kpisChart = new ReportChart(
    document.querySelector(".kpisDaily__chart-container"),
);
/* Las filas son individuales por cliente y día. La gráfica suma
   únicamente los movimientos del periodo, sin duplicar TOTAL. */
const renderKpisChart = (data) => {
    const daily = new Map();
    data.filter((item) => {
        return item.business_date !== "TOTAL";
    }).forEach((item) => {
        if (!daily.has(item.business_date)) {
            daily.set(item.business_date, {
                efectivo: 0,
                pago: 0,
                jackpot: 0,
                netwin: 0,
            });
        }
        const day = daily.get(item.business_date);
        day.efectivo += Number(item.efectivo || 0);
        day.pago += Number(item.pago || 0);
        day.jackpot += Number(item.jackpot || 0);
        day.netwin += Number(item.netwin || 0);
    });
    const dates = [...daily.keys()].sort();
    kpisChart.render({
        title: "Ventas de clientes por fecha operativa",
        labels: dates,
        series: [
            {
                name: "Efectivo",
                data: dates.map((date) => {
                    return daily.get(date).efectivo;
                }),
            },
            {
                name: "Pagos",
                data: dates.map((date) => {
                    return daily.get(date).pago;
                }),
            },
            {
                name: "Jackpot",
                data: dates.map((date) => {
                    return daily.get(date).jackpot;
                }),
            },
            {
                name: "Resultado neto",
                data: dates.map((date) => {
                    return daily.get(date).netwin;
                }),
            },
        ],
    });
};
const cashierReportExcelButtonContainer = document.querySelector(
    ".export__button-container",
);
const exportExcel = new ExportExcel({
    id: "exportExcel",
    text: "Exportar Excel",
    className: "export__button",
    fileName: "datos.xlsx",
});
exportExcel.render(cashierReportExcelButtonContainer);
const exportButton = document.querySelector("#exportExcel");
exportButton.addEventListener("click", () => {
    exportExcel.export(
        ".kpisDaily__headers-container",
        ".kpisDaily__data-container",
    );
});
const rfid = new RfidKeyboard({
    input: rfidInput,
    onRead: ({ cardUid }) => {},
});
