import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import Time from "./Time.js";
import Modal from "./AlertModal.js";
import ChangesModal from "./ChangesModal.js";
import ExportExcel from "./ExportExcel.js";
import { API_URL } from "./config.js";
import { todayMexicoIso } from "./DateFormat.js";
import { usingAuditReportSource } from "./ReportSource.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const role = localStorage.getItem("role");
const userId = localStorage.getItem("userId");
const username = localStorage.getItem("username");
let transaccionId = null;
const cajerosSesionDataContainer = document.querySelector(
    ".sesion-data-container",
);
const cajerosSesionDataClass = new TextContent({
    parraf: "",
    id: "sesionData",
});
cajerosSesionDataClass.render(cajerosSesionDataContainer);
const cajerosSesionDataTextContent = document.querySelector("#sesionData");
cajerosSesionDataTextContent.textContent = username;
const cashiersReportTextContainer = document.querySelector(".text-container");
const cashiersReportTitleClass = new Title({
    text: "Ventas por fecha",
    className: "report__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);
const cashierReportSubtitleClass = new TextContent({
    parraf: "Consulta las ventas realizadas en un día específico",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const startAndEndDatesContainer = document.querySelector(
    ".transacciones__startAndEndDates-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    id: "startDate",
    className: "dias__header-fechaInicio",
    labelTextContent: "Fecha",
});
fechaInicioClass.render(startAndEndDatesContainer);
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
        ".transacciones__headers-container",
        ".transacciones__data-container",
    );
});
const transaccionesHeaderContainer = document.querySelector(
    ".transacciones__headers-container",
);
const headers = [
    {
        text: "ID",
        field: "id",
    },
    {
        text: "ID de día operativo",
        field: "business_day_id",
    },
    {
        text: "ID de sesión de caja",
        field: "cashier_session_id",
    },
    {
        text: "ID de usuario",
        field: "user_id",
    },
    {
        text: "ID de cliente",
        field: "client_id",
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
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "Fecha operativa",
        field: "business_date",
    },
    {
        text: "Registro",
        field: "client_register_date",
    },
    {
        text: "Nacimiento",
        field: "client_birth_date",
    },
    {
        text: "Género",
        field: "client_gender",
    },
    {
        text: "Usuario",
        field: "usuario",
    },
    {
        text: "Fecha real de registro",
        field: "fecha_real",
    },
    {
        text: "Hora real de registro",
        field: "hora_real",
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
        text: "Cortesía otorgada",
        field: "cortesia",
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
];
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(transaccionesHeaderContainer);
});
const transaccionesDataContainer = document.querySelector(
    ".transacciones__data-container",
);
const startDate = document.querySelector("#startDate");
const searchTransaccionesValidator = () => {
    const errors = [];
    if (startDate.value === "") {
        errors.push("La fecha no puede ir vacía");
    }
    return errors;
};
const transaccionesAlertModal = new Modal();
const transaccionesSeachButton = document.querySelector(
    ".transacciones__search-button",
);
const loadTransactionsByDate = async () => {
    if (!startDate.value) return;
    const response = await fetch(
        `${API_URL}/transacciones?business_date=${startDate.value}`,
        {
            method: "GET",
            headers: {},
        },
    );
    const data = await response.json();
    if (!response.ok) {
        transaccionesAlertModal.open(data.message);
        return;
    }
    renderTransaccionesData(data);
};
transaccionesSeachButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = searchTransaccionesValidator();
    if (errors.length > 0) {
        transaccionesAlertModal.open(errors[0]);
        return;
    }
    try {
        await loadTransactionsByDate();
    } catch (error) {
        console.error(error);
        transaccionesAlertModal.open(error.message || String(error));
    }
});
const transaccionesChangesModal = usingAuditReportSource() || !["admin", "user"].includes(role) ? null : new ChangesModal({
    idInput: "transaccionesChangesInputModal",
    IdButton: "transaccionesChangesButtonModal",
    inputPlaceholder: "Razón de la cancelación",
    inputContainerClassName: "transacciones__input-container_changes-modal",
    inputClassName: "transacciones__changes-modal-input",
    inputType: "text",
});
const renderTransaccionesData = (data) => {
    transaccionesDataContainer.innerHTML = "";
    transaccionesDataContainer.dataset.reportDates = JSON.stringify(
        [...document.querySelectorAll('input[type="date"]')]
            .map((input) => {
                return input.value;
            })
            .filter(Boolean),
    );
    data.forEach((item) => {
        const transaccionesDataRowContainer = document.createElement("div");
        transaccionesDataRowContainer.classList.add(
            "transacciones__data-row-container",
        );
        transaccionesDataRowContainer.innerHTML = `
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("id", item.id ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("business_day_id", item.business_day_id ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("cashier_session_id", item.cashier_session_id ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("user_id", item.user_id ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_id", item.client_id ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("nombre", item.nombre ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("primer_apellido", item.primer_apellido ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("segundo_apellido", item.segundo_apellido ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("card_uid", item.card_uid ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("business_date", item.business_date ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_register_date", item.client_register_date ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_birth_date", item.client_birth_date ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("client_gender", item.client_gender ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("usuario", item.usuario ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("fecha_real", item.fecha_real ?? ""))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("hora_real", item.hora_real ?? ""))}</p>

    <p class="transacciones__data-row">${escapeReportText(formatReportValue("fondo", item.fondo ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("efectivo", item.efectivo ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("tarjeta", item.tarjeta ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("dolares", item.dolares ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("reposicion_tarjeta", item.reposicion_tarjeta ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("promocion", item.promocion ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("cortesia", item.cortesia ?? 0))}</p>

    <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago", item.pago ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_balance", item.pago_balance ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_promotion_withdrawable", item.pago_promotion_withdrawable ?? 0))}</p>
    <p class="transacciones__data-row">${escapeReportText(formatReportValue("pago_courtesy", item.pago_courtesy ?? 0))}</p>

    <p class="transacciones__data-row">${escapeReportText(formatReportValue("jackpot", item.jackpot ?? 0))}</p>
`;
        if (item.id === "TOTAL") {
            transaccionesDataRowContainer.classList.add(
                "transacciones__total-row",
            );
        } else if (transaccionesChangesModal) {
            transaccionesDataRowContainer.addEventListener("click", () => {
                transaccionId = item.id;
                transaccionesChangesInputModal.value = "";
                const customerName = [item.nombre, item.primer_apellido, item.segundo_apellido].filter(Boolean).join(" ");
                transaccionesChangesModal.open(`¿Estás seguro que deseas cancelar esta transacción?

                    Id: ${item.id}

                    Cliente:
                    ${customerName}

                    Fecha:
                    ${item.business_date}

                    Hora:
                    ${item.hora_real}

                    Fondo:
                    ${item.fondo || 0}

                    Efectivo:
                    ${item.efectivo || 0}

                    Tarjeta:
                    ${item.tarjeta || 0}

                    Dólares:
                    ${item.dolares || 0}

                    Reposición de tarjeta:
                    ${formatReportValue("reposicion_tarjeta", item.reposicion_tarjeta ?? 0)}

                    Pago:
                    ${item.pago || 0}
                    
                     Jackpot:
                    ${item.jackpot || 0}
                    `);
            });
        }
        transaccionesDataContainer.appendChild(transaccionesDataRowContainer);
    });
};
const transaccionesChangesButtonModal = document.querySelector(
    "#transaccionesChangesButtonModal",
);
const transaccionesChangesInputModal = document.querySelector(
    "#transaccionesChangesInputModal",
);
const transacionesChangesModalInputValidator = () => {
    const errors = [];
    if (!transaccionId) {
        errors.push("Selecciona una transacción");
    }
    if (transaccionesChangesInputModal.value.trim() === "") {
        errors.push("La razón no puede ir vacía");
    }
    return errors;
};
const transaccionesTime = new Time();
transaccionesChangesButtonModal?.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = transacionesChangesModalInputValidator();
    if (errors.length > 0) {
        transaccionesAlertModal.open(errors[0]);
        return;
    }
    const { currentTime } = transaccionesTime.getDateTime();
    const cancelledDate = todayMexicoIso();
    try {
        if (!(await authorizeAdministrator())) return;
        const response = await fetch(`${API_URL}/sales/${transaccionId}`, {
            method: "PUT",
            headers: {
                "Content-type": "application/json",
            },
            body: JSON.stringify({
                cancelled_date: cancelledDate,
                cancelled_time: currentTime,
                cancellation_reason: transaccionesChangesInputModal.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            transaccionesAlertModal.open(data.message);
            return;
        }
        transaccionesChangesModal.close();
        transaccionesChangesInputModal.value = "";
        transaccionId = null;
        await loadTransactionsByDate().catch(() => {});
        transaccionesAlertModal.open(data.message);
    } catch (error) {
        console.error(error);
        transaccionesAlertModal.open(error.message || String(error));
    }
});
