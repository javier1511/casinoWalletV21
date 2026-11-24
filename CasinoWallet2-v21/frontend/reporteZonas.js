import IndicatorCard from "./IndicatorCard.js";
import { API_URL } from "./config.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import { formatReportValue, escapeReportText } from "./ReportFields.js";
import Headers from "./Headers.js";
import DetailsModal from "./DetailsModal.js";
import ReportChart from "./ReportChart.js";
import { validateReportDates } from "./ReportFilters.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import DateTimeFormatter from "./DateTimeFormatter.js";
import ExportCsv from "./ExportCsv.js";
import { walletNames } from "./WalletNames.js";
import "./PageSession.js";
const reportCurrency = new CurrencyFormatter();
const reportNumber = new NumberFormatter();
const reportDateTime = new DateTimeFormatter();
const reportCsv = new ExportCsv();
/* =====================================================
   ELEMENTOS DE LA PÁGINA
   Se conservan los identificadores del HTML existente.
===================================================== */
/* Consulta de lectura: envía filtros al reporte y valida la respuesta. */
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
const reportUi = initializeReportPage();
const walletDetailsModal = new DetailsModal();
const reportForm = document.querySelector("#filters");
const reportStartDate = reportForm.elements.startDate;
const reportEndDate = reportForm.elements.endDate;
const reportSummaryContainer = document.querySelector("#summary");
const reportChartContainer = document.querySelector("#analytics");
const reportDataContainer = document.querySelector("#rows");
const reportNote = document.querySelector("#report-note");
const reportExportButton = document.querySelector("#export");
const reportChart = new ReportChart(reportChartContainer);
let reportData = null;

/* =====================================================
   ESTADO INICIAL
   Las fechas permanecen vacías hasta que el usuario
   seleccione el periodo que desea consultar.
===================================================== */

reportStartDate.value = "";
reportEndDate.value = "";
reportExportButton.disabled = true;
reportUi.setStatus("Selecciona las fechas operativas y presiona Consultar.");

/* =====================================================
   ENCABEZADOS DEL REPORTE
   Cada columna identifica el campo recibido del backend.
===================================================== */

const reportColumns = [
    {
        title: "Zona",
        key: "zone",
    },
    {
        title: "Máquinas actuales",
        key: "machines",
    },
    {
        title: "Máquinas conectadas",
        key: "connected",
    },
    {
        title: "Máquinas ocupadas",
        key: "occupied",
    },
    {
        title: "Máquinas sin datos recientes",
        key: "stale",
    },
    {
        title: "Clientes únicos de la zona",
        key: "clients",
    },
    {
        title: "Total de sesiones",
        key: "sessions",
    },
    {
        title: "Sesiones sin liquidar",
        key: "unsettled",
    },
    {
        title: "Importe cargado",
        key: "loaded",
        render: (item) => {
            return reportCurrency.format(item.loaded);
        },
    },
    {
        title: "Total apostado confirmado",
        key: "wagered",
        render: (item) => {
            return reportCurrency.format(item.wagered);
        },
    },
    {
        title: "Premios confirmados",
        key: "won",
        render: (item) => {
            return reportCurrency.format(item.won);
        },
    },
    {
        title: "Resultado del casino",
        key: "net",
        render: (item) => {
            return reportCurrency.format(item.net);
        },
    },
    {
        title: "Importe devuelto",
        key: "returned",
        render: (item) => {
            return reportCurrency.format(item.returned);
        },
    },
    {
        title: "Importe de cargas pendientes",
        key: "pending",
        render: (item) => {
            return reportCurrency.format(item.pending);
        },
    },
];

/* =====================================================
   VALIDACIÓN DE FECHAS
   Devuelve los errores que impiden consultar el reporte.
===================================================== */

const reportDatesValidator = () => {
    const errors = [];
    if (reportStartDate.value === "") {
        errors.push("Selecciona la fecha operativa inicial.");
    }
    if (reportEndDate.value === "") {
        errors.push("Selecciona la fecha operativa final.");
    }
    if (errors.length > 0) {
        return errors;
    }
    const dateError = validateReportDates(
        reportStartDate.value,
        reportEndDate.value,
    );
    if (dateError) {
        errors.push(dateError);
    }
    return errors;
};

/* =====================================================
   DETALLE POR CARTERA
   Muestra los importes recibidos para cada origen.
   No realiza movimientos ni modifica saldos.
===================================================== */

const renderWalletDetails = (item) => {
    const detailsContainer = document.createElement("button");
    detailsContainer.type = "button";
    detailsContainer.className = "button-secondary";
    detailsContainer.textContent = "Ver importes por cartera";
    const _reportElement = document.createElement("div");
    const detailsTableContainer = _reportElement;
    const walletData = [];
    Object.entries(walletNames).forEach(([source, name]) => {
        walletData.push({
            name,
            source,
            loaded: item[`${source}_loaded`],
            wagered: item[`${source}_wagered`],
            won: item[`${source}_won`],
            returned: item[`${source}_returned`],
        });
    });
    /* Renderiza 6 encabezados y 6 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
    const renderZoneWalletData = (container, data) => {
        container.replaceChildren();
        container.classList.add("explicit-report");
        if (data.length === 0) {
            container.textContent = "No hay registros para estos filtros.";
            return;
        }
        const headersContainer = document.createElement("div");
        headersContainer.className =
            "explicit-report__headers renderZoneWalletData";
        const headers = [
            {
                text: "Cartera",
                field: "name",
            },
            {
                text: "Origen",
                field: "source",
            },
            {
                text: "Importe cargado",
                field: "loaded",
            },
            {
                text: "Total apostado",
                field: "wagered",
            },
            {
                text: "Premios",
                field: "won",
            },
            {
                text: "Importe devuelto",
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
                "explicit-report__row renderZoneWalletData";
            rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("name", item.name))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("source", item.source))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
`;
            container.appendChild(rowContainer);
        });
    };
    renderZoneWalletData(detailsTableContainer, walletData);
    detailsContainer.addEventListener("click", () => {
        walletDetailsModal.open(
            `Carteras de la zona ${item.zone}`,
            detailsTableContainer,
        );
    });
    return detailsContainer;
};

/* =====================================================
   TABLA PRINCIPAL
   Conserva el mismo orden entre encabezados y campos.
===================================================== */

const renderReportData = (data) => {
    reportDataContainer.innerHTML = "";
    /* Renderiza 15 encabezados y 15 campos explícitos. Los textos externos se escapan antes de insertarlos en HTML. */
    const renderZoneRows = (container, data) => {
        container.replaceChildren();
        container.classList.add("explicit-report");
        if (data.length === 0) {
            container.textContent = "No hay registros para estos filtros.";
            return;
        }
        const headersContainer = document.createElement("div");
        headersContainer.className = "explicit-report__headers renderZoneRows";
        const headers = [
            {
                text: "Zona",
                field: "zone",
            },
            {
                text: "M\xE1quinas actuales",
                field: "machines",
            },
            {
                text: "M\xE1quinas conectadas",
                field: "connected",
            },
            {
                text: "M\xE1quinas ocupadas",
                field: "occupied",
            },
            {
                text: "M\xE1quinas sin datos recientes",
                field: "stale",
            },
            {
                text: "Clientes \xFAnicos de la zona",
                field: "clients",
            },
            {
                text: "Total de sesiones",
                field: "sessions",
            },
            {
                text: "Sesiones sin liquidar",
                field: "unsettled",
            },
            {
                text: "Importe cargado",
                field: "loaded",
            },
            {
                text: "Total apostado confirmado",
                field: "wagered",
            },
            {
                text: "Premios confirmados",
                field: "won",
            },
            {
                text: "Resultado del casino",
                field: "net",
            },
            {
                text: "Importe devuelto",
                field: "returned",
            },
            {
                text: "Importe de cargas pendientes",
                field: "pending",
            },
            {
                text: "Detalle por cartera",
                field: "",
            },
        ];
        headers.forEach((header) => {
            const headerClass = new Headers(header);
            headerClass.render(headersContainer);
        });
        container.appendChild(headersContainer);
        data.forEach((item) => {
            const rowContainer = document.createElement("div");
            rowContainer.className = "explicit-report__row renderZoneRows";
            rowContainer.innerHTML = `<p class="explicit-report__cell">${escapeReportText(formatReportValue("zone", item.zone))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("machines", item.machines))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("connected", item.connected))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("occupied", item.occupied))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("stale", item.stale))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("clients", item.clients))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("sessions", item.sessions))}</p>
<p class="explicit-report__cell">${escapeReportText(formatReportValue("unsettled", item.unsettled))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.loaded))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.wagered))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.won))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.net))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.returned))}</p>
<p class="explicit-report__cell">${escapeReportText(reportCurrency.format(item.pending))}</p>
<div class="explicit-report__cell" data-cell="14"></div>
`;
            const detail14 = renderWalletDetails(item);
            const detailContainer14 =
                rowContainer.querySelector('[data-cell="14"]');
            if (detail14 instanceof Node) {
                detailContainer14.appendChild(detail14);
            } else {
                detailContainer14.textContent = detail14 ?? "Sin registro";
            }
            container.appendChild(rowContainer);
        });
    };
    renderZoneRows(reportDataContainer, data);
};

/* =====================================================
   INDICADORES
   Los acumuladores corresponden a las filas recibidas.
   Un cliente puede aparecer en más de una zona.
===================================================== */

const renderReportSummary = (data) => {
    let totalMachines = 0;
    let totalClientsByZone = 0;
    let totalGames = 0;
    let totalReview = 0;
    let totalOccupied = 0;
    data.forEach((item) => {
        totalMachines = totalMachines + Number(item.machines ?? 0);
        totalClientsByZone = totalClientsByZone + Number(item.clients ?? 0);
        totalGames = totalGames + Number(item.games ?? 0);
        totalReview = totalReview + Number(item.review ?? 0);
        totalOccupied = totalOccupied + Number(item.occupied ?? 0);
    });
    reportSummaryContainer.innerHTML = "";
    reportSummaryContainer.replaceChildren();
    const zonasMostradasIndicator = new IndicatorCard({
        title: "Zonas mostradas",
        value: reportNumber.format(data.length),
        description: "Filas recibidas del reporte",
    });
    zonasMostradasIndicator.render(reportSummaryContainer);
    const maquinasActualesIndicator = new IndicatorCard({
        title: "Máquinas actuales",
        value: reportNumber.format(totalMachines),
        description: "Inventario actual de las zonas mostradas",
    });
    maquinasActualesIndicator.render(reportSummaryContainer);
    const clientesPorZonaIndicator = new IndicatorCard({
        title: "Clientes por zona",
        value: reportNumber.format(totalClientsByZone),
        description: "Un cliente puede contarse en varias zonas",
    });
    clientesPorZonaIndicator.render(reportSummaryContainer);
    const girosLiquidadosIndicator = new IndicatorCard({
        title: "Giros liquidados",
        value: reportNumber.format(totalGames),
        description: "Giros de las sesiones completadas",
    });
    girosLiquidadosIndicator.render(reportSummaryContainer);
    const enRevisionIndicator = new IndicatorCard({
        title: "En revisión",
        value: reportNumber.format(totalReview),
        description: "Recuperaciones en revisión",
    });
    enRevisionIndicator.render(reportSummaryContainer);
    const maquinasOcupadasIndicator = new IndicatorCard({
        title: "Máquinas ocupadas",
        value: reportNumber.format(totalOccupied),
        description: "Ocupación al momento de consultar",
    });
    maquinasOcupadasIndicator.render(reportSummaryContainer);
};

/* =====================================================
   GRÁFICA POR ZONA
   Separa la configuración de la gráfica del resto
   del renderizado y conserva todas las filas recibidas.
===================================================== */

const renderReportChart = (data) => {
    const zoneNames = [];
    const wageredAmounts = [];
    const wonAmounts = [];
    const netAmounts = [];
    data.forEach((item) => {
        zoneNames.push(item.zone);
        wageredAmounts.push(Number(item.wagered ?? 0));
        wonAmounts.push(Number(item.won ?? 0));
        netAmounts.push(Number(item.net ?? 0));
    });
    reportChart.render({
        title: "Apuestas, premios y resultado por zona",
        description:
            "Importes de sesiones completadas en el periodo consultado. " +
            "El inventario y la ocupación corresponden al momento de consulta.",
        labels: zoneNames,
        series: [
            {
                name: "Total apostado",
                data: wageredAmounts,
            },
            {
                name: "Premios",
                data: wonAmounts,
            },
            {
                name: "Resultado del casino",
                data: netAmounts,
                type: "line",
            },
        ],
        initialVisible: 3,
    });
};

/* =====================================================
   CONSULTA DEL REPORTE
   Envía las fechas seleccionadas al endpoint existente.
   La atribución al día operativo corresponde al backend.
===================================================== */

const loadReport = async () => {
    const errors = reportDatesValidator();
    if (errors.length > 0) {
        reportUi.setStatus(errors[0], true);
        return;
    }
    reportData = null;
    reportExportButton.disabled = true;
    reportUi.setStatus("Consultando indicadores por zona…");
    try {
        const filters = Object.fromEntries(new FormData(reportForm));

        // Se conserva la paginación del contrato original.
        filters.page = 1;
        filters.pageSize = 25;
        const response = await getReportData("zones", filters);
        if (!response || !Array.isArray(response.rows)) {
            throw new Error(
                "El servidor no devolvió una lista válida de zonas.",
            );
        }
        renderReportData(response.rows);
        renderReportSummary(response.rows);
        renderReportChart(response.rows);
        reportNote.textContent = response.note ?? "";
        reportData = response;
        reportExportButton.disabled = response.rows.length === 0;
        if (response.rows.length === 0) {
            reportUi.setStatus(
                "No se encontraron datos para el periodo seleccionado.",
            );
            return;
        }
        reportUi.setStatus(
            `Consulta ${reportDateTime.format(response.generatedAt)}. ` +
                "Los importes liquidados excluyen las sesiones pendientes.",
        );
    } catch (error) {
        reportUi.setStatus(error.message, true);
    }
};

/* =====================================================
   COLUMNAS PARA EXPORTACIÓN
   Usa los campos originales, sin formato monetario,
   e incluye el desglose de cada cartera.
===================================================== */

const getExportColumns = () => {
    const exportColumns = [];
    reportColumns.forEach((column) => {
        exportColumns.push({
            title: column.title,
            key: column.key,
        });
    });
    Object.entries(walletNames).forEach(([source, name]) => {
        exportColumns.push(
            {
                title: `${name}: cargado · ${source}_loaded`,
                key: `${source}_loaded`,
            },
            {
                title: `${name}: apostado · ${source}_wagered`,
                key: `${source}_wagered`,
            },
            {
                title: `${name}: premios · ${source}_won`,
                key: `${source}_won`,
            },
            {
                title: `${name}: devuelto · ${source}_returned`,
                key: `${source}_returned`,
            },
        );
    });
    return exportColumns;
};

/* =====================================================
   EVENTOS
   Consultar y exportar requieren una acción del usuario.
===================================================== */

reportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await loadReport();
});
reportExportButton.addEventListener("click", (event) => {
    event.preventDefault();
    if (!reportData || reportData.rows.length === 0) {
        reportUi.setStatus(
            "Primero consulta un periodo con datos para exportar.",
            true,
        );
        return;
    }
    try {
        const exportColumns = getExportColumns();
        reportCsv.export("zonas.csv", exportColumns, reportData.rows);
    } catch (error) {
        reportUi.setStatus(error.message, true);
    }
});
