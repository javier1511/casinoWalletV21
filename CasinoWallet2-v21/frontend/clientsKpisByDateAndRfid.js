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
    parraf: "Buscar reporte de ventas de clientes por mes acumulado",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const kpisSearchInputsContainer = document.querySelector(
    ".kpis__search-input-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    placeholder: "Fecha de inicio",
    id: "startDate",
    labelTextContent: "Fecha de inicio",
});
fechaInicioClass.render(kpisSearchInputsContainer);
const fechaFinalClass = new Inputs({
    type: "date",
    placeholder: "Fecha final",
    id: "endDate",
    labelTextContent: "Fecha final",
});
fechaFinalClass.render(kpisSearchInputsContainer);
const rfidClass = new Inputs({
    type: "text",
    placeholder: "Rfid",
    id: "rfid",
    labelTextContent: "Rfid",
});
rfidClass.render(kpisSearchInputsContainer);
const kpisHeadersContainer = document.querySelector(".kpis__headers-container");
const kpisHeader = [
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
        text: "Hora de registro",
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
        text: "Promoción otorgada",
        field: "promocion",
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
const kpisSearchButton = document.querySelector(".kpis__search-button");
const kpisAlertModal = new Modal();
kpisSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = kpisSearchValidator();
    if (errors.length > 0) {
        kpisAlertModal.open(errors[0]);
        return;
    }
    try {
        const filters = new URLSearchParams({
            startDate: startDateInput.value,
            endDate: endDateInput.value,
            card_uid: rfidInput.value.trim(),
        });
        const response = await fetch(
            `${API_URL}/kpis?${filters}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            kpisAlertModal.open(data.message);
            return;
        }
        renderKpisData(data);
        renderKpisChart(data);
    } catch (error) {
        console.error(error);
        kpisAlertModal.open(error.message);
    }
});
const kpisMainDataContainer = document.querySelector(".kpis__data-container");
const renderKpisData = (data) => {
    kpisMainDataContainer.innerHTML = "";
    kpisMainDataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const kpisDataRowContainer = document.createElement("div");
        kpisDataRowContainer.classList.add("kpis__data-row-container");
        const fields = [
            item.id,
            item.nombre,
            item.primer_apellido,
            item.segundo_apellido,
            item.curp,
            formatDate(item.nacimiento),
            item.genero,
            formatDate(item.registro),
            item.hora,
            item.card_uid,
            currency.format(item.balance),
            currency.format(item.promotion_balance),
            currency.format(item.promotion_withdrawable_balance),
            currency.format(item.courtesy_balance),
            currency.format(item.fondo),
            currency.format(item.efectivo),
            currency.format(item.tarjeta),
            currency.format(item.dolares),
            currency.format(item.reposicion_tarjeta ?? 0),
            currency.format(item.promocion),
            currency.format(item.pago),
            currency.format(item.pago_balance),
            currency.format(item.pago_promotion_withdrawable),
            currency.format(item.pago_courtesy),
            currency.format(item.jackpot),
            currency.format(item.netwin),
        ];
        fields.forEach((value) => {
            const cell = document.createElement("p");
            cell.className = "kpis__data";
            cell.textContent = value ?? "";
            kpisDataRowContainer.appendChild(cell);
        });
        kpisMainDataContainer.appendChild(kpisDataRowContainer);
    });
};
const kpisChart = new ReportChart(
    document.querySelector(".kpis__chart-container"),
);
/* Compara todos los clientes consultados; el zoom navega la lista completa. */
const renderKpisChart = (data) => {
    const rows = data
        .filter((row) => {
            return row.id && row.nombre;
        })
        .sort((a, b) => {
            return (
                Number(b.totalVentas ?? b.efectivo ?? 0) -
                Number(a.totalVentas ?? a.efectivo ?? 0)
            );
        });
    kpisChart.render({
        labels: rows.map((item) => {
            return `${item.nombre ?? ""} ${item.primer_apellido ?? ""}`.trim();
        }),
        series: [
            {
                name: "Efectivo",
                data: rows.map((item) => {
                    return item.efectivo ?? 0;
                }),
            },
            {
                name: "Pago",
                data: rows.map((item) => {
                    return item.pago ?? 0;
                }),
            },
            {
                name: "Jackpot",
                data: rows.map((item) => {
                    return item.jackpot ?? 0;
                }),
            },
            {
                name: "Netwin",
                data: rows.map((item) => {
                    return item.netwin ?? 0;
                }),
            },
        ],
        horizontal: true,
        initialVisible: 2,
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
    exportExcel.export(".kpis__headers-container", ".kpis__data-container");
});
