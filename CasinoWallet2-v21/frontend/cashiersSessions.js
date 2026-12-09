import { escapeReportText, formatReportValue } from "./ReportFields.js";
import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import TextContent from "./Text.js";
import Title from "./Title.js";
import ChangesModal from "./ChangesModal.js";
import Time from "./Time.js";
import Modal from "./AlertModal.js";
import Inputs from "./Inputs.js";
import Headers from "./Headers.js";
import { API_URL } from "./config.js";
const cajerosMenuContainer = document.querySelector(
    ".cajeros-container__menu-container",
);
renderMenu(cajerosMenuContainer);
const role = localStorage.getItem("role");
const userId = localStorage.getItem("userId");
const cajerosSesionDataContainer = document.querySelector(
    ".cajeros__sesion-data-container",
);
const cajerosSesionDataClass = new TextContent({
    parraf: "",
    id: "cajerosSesionData",
});
cajerosSesionDataClass.render(cajerosSesionDataContainer);
const cajerosSesionDataTextContent =
    document.querySelector("#cajerosSesionData");
cajerosSesionDataTextContent.textContent = role;
const cajerosTitleContainer = document.querySelector(
    ".cajeros__title-container",
);
const cajerosTitleClass = new Title({
    text: "Sesiones de cajeros",
    className: "cajeros__title",
});
cajerosTitleClass.render(cajerosTitleContainer);
const cajerosSubtitleClass = new TextContent({
    parraf: "Administra las sesiones",
});
cajerosSubtitleClass.render(cajerosTitleContainer);
const cardClosedSessionsContainer = document.querySelector(
    ".cajeros__cards-sessions-close",
);
const newSessionButton = document.querySelector(".cajeros__button");
const sessionChangesModalClass = new ChangesModal({
    idInput: "sessionChangesModalInput",
    IdButton: "sessionChangesModalButton",
    inputPlaceholder: "Estatus",
    inputType: "text",
});
const sessionChangesModalInputValue = document.querySelector(
    "#sessionChangesModalInput",
);
sessionChangesModalInputValue.value = "open";
sessionChangesModalClass.inputContainer.hidden = true;
const cashierSessionsAlertModal = new Modal();
let activeBusinessDay = null;
const fetchFechaOperativa = async () => {
    try {
        const response = await fetch(`${API_URL}/days/operationDate`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        renderDataFromBusinessDay(data);
    } catch (error) {
        console.error(error);
        cashierSessionsAlertModal.open(error.message);
    }
};
const cashierSessionTime = new Time();
const renderDataFromBusinessDay = (data) => {
    activeBusinessDay = data;
    openSessions();
    closedSessions();
    cashierBalance();
};
/* =========================================================
   ABRIR CONFIRMACIÓN DE SESIÓN DE CAJERO

   Comprueba que exista un día operativo abierto.

   Si no existe:
   - Muestra una alerta informativa.
   - Impide abrir el modal de confirmación.
   - No envía solicitudes para crear sesiones.

   Si existe:
   - Obtiene la hora actual.
   - Muestra la confirmación correspondiente al día
     operativo vigente.
========================================================= */

newSessionButton.addEventListener("click", () => {
    if (!activeBusinessDay || !activeBusinessDay.business_date) {
        cashierSessionsAlertModal.open(
            "No existe un día operativo abierto. Abre el día operativo antes de iniciar una sesión de cajero.",
        );
        return;
    }
    const { currentTime } = cashierSessionTime.getDateTime();
    sessionChangesModalClass.open(
        `Estás a punto de iniciar sesión con el día operativo ${activeBusinessDay.business_date} a las ${currentTime}`,
    );
});
fetchFechaOperativa();
const changesModalButton = document.querySelector("#sessionChangesModalButton");
changesModalButton.addEventListener("click", async (e) => {
    e.preventDefault();
    try {
        const { currentTime } = cashierSessionTime.getDateTime();
        const response = await fetch(`${API_URL}/cashier/open`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                business_day_id: activeBusinessDay.id,
                opening_time: currentTime,
                status: sessionChangesModalInputValue.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        sessionChangesModalClass.close();
        cashierSessionsAlertModal.open("Sesión abierta exitosamente");
        await openSessions();
        await closedSessions();
        await cashierBalance();
    } catch (error) {
        cashierSessionsAlertModal.open(error.message);
    }
});
const cajeroHistoryTitleContainer = document.querySelector(
    ".cajero__history-header-title-container",
);
const cajeroHistoryTitleClass = new TextContent({
    parraf: "Listado de sesiones",
    className: "cajero__history-title",
});
cajeroHistoryTitleClass.render(cajeroHistoryTitleContainer);
const cajeroHistoryDatesContainer = document.querySelector(
    ".cajero__history-header-dates-container",
);
const cajeroHistoryStarDateClass = new Inputs({
    type: "date",
    id: "starDate",
    className: "cajero__history-starDate",
    labelTextContent: "Fecha",
});
cajeroHistoryStarDateClass.render(cajeroHistoryDatesContainer);
const closeSessionButton = document.querySelector("#closeSessionButton");
closeSessionButton.addEventListener("click", async (e) => {
    e.preventDefault();
    try {
        const { currentTime } = cashierSessionTime.getDateTime();
        const response = await fetch(`${API_URL}/cashier/close`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                closing_time: currentTime,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        cashierSessionsAlertModal.open("Sesión cerrada exitosamente");
        await openSessions();
        await closedSessions();
        await cashierBalance();
    } catch (error) {
        cashierSessionsAlertModal.open(error.message);
    }
});
const cashierSessionsHeaderContainer = document.querySelector(
    ".cajero__history-headers-container",
);
const sessionIdHeaderClass = new Headers({
    text: "ID de sesión",
    field: "session_id",
});
sessionIdHeaderClass.render(cashierSessionsHeaderContainer);
const diaOperativoIdHeaderClass = new Headers({
    text: "ID de día operativo",
    field: "business_day_id",
});
diaOperativoIdHeaderClass.render(cashierSessionsHeaderContainer);
const userIdHeaderClass = new Headers({
    text: "ID de usuario",
    field: "user_id",
});
userIdHeaderClass.render(cashierSessionsHeaderContainer);
const openingTimeHeaderClass = new Headers({
    text: "Hora de apertura",
    field: "opening_time",
});
openingTimeHeaderClass.render(cashierSessionsHeaderContainer);
const closeTimeHeaderClass = new Headers({
    text: "Hora de cierre",
    field: "closing_time",
});
closeTimeHeaderClass.render(cashierSessionsHeaderContainer);
const statusHeaderClass = new Headers({
    text: "Estado",
    field: "status",
});
statusHeaderClass.render(cashierSessionsHeaderContainer);
const businessDateHeaderClass = new Headers({
    text: "Fecha operativa",
    field: "business_date",
});
businessDateHeaderClass.render(cashierSessionsHeaderContainer);
const usernameHeaderClass = new Headers({
    text: "Usuario",
    field: "username",
});
usernameHeaderClass.render(cashierSessionsHeaderContainer);
const cashierSessionDataContainer = document.querySelector(
    ".cajero__history-fetch-container",
);
const searchSessionButton = document.querySelector(
    ".dias__history-header-button",
);
const sessionSearchInput = document.querySelector("#starDate");
const searchSessionsValidator = () => {
    const errors = [];
    if (sessionSearchInput.value === "") {
        errors.push("La fecha no puede ir vacía");
    }
    return errors;
};
searchSessionButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = searchSessionsValidator();
    if (errors.length > 0) {
        cashierSessionsAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/cashier/allSessionsPerDay?date=${sessionSearchInput.value}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        allSessionsPerDay(data);
    } catch (error) {
        console.error(error);
        cashierSessionsAlertModal.open(error.message);
    }
});
const allSessionsPerDay = (data) => {
    cashierSessionDataContainer.innerHTML = "";
    data.forEach((item) => {
        const cashierSessionDataRow = document.createElement("div");
        cashierSessionDataRow.classList.add("cashier__sessions-data-row");
        cashierSessionDataRow.innerHTML = `
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("session_id", item.session_id || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("business_day_id", item.business_day_id || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("user_id", item.user_id || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("opening_time", item.opening_time || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("closing_time", item.closing_time || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("status", item.status || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("business_date", item.business_date || ""))}</p>
        <p class='cashier__session-data'>${escapeReportText(formatReportValue("username", item.username || ""))}</p>
        
        `;
        cashierSessionDataContainer.appendChild(cashierSessionDataRow);
    });
};
const openSessions = async () => {
    try {
        const response = await fetch(
            `${API_URL}/cashier/countOpenSessions?date=${activeBusinessDay.business_date}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        renderOpenSessions(data);
    } catch (error) {
        console.error(error);
        cashierSessionsAlertModal.open(error.message);
        return;
    }
};
const openSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-open",
);
const renderOpenSessions = (data) => {
    openSessionCardContainer.innerHTML = `
          <h3 class="dias__card-title">Sesiones abiertas</h3>
        <p class="dias__card-value">${escapeReportText(data.openSessions ?? "")}</p>
    `;
};
const closedSessions = async () => {
    try {
        const response = await fetch(
            `${API_URL}/cashier/countClosedSessions?date=${activeBusinessDay.business_date}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        renderClosedSessions(data);
    } catch (error) {
        console.error(error);
        cashierSessionsAlertModal.open(error.message);
    }
};
const closedSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-close",
);
const renderClosedSessions = (data) => {
    closedSessionCardContainer.innerHTML = `
      <h3 class="dias__card-title">Sesiones cerradas</h3>
        <p class="dias__card-value">${escapeReportText(data.closedSessions ?? "")}</p>
    `;
};
const cashierBalance = async () => {
    try {
        const response = await fetch(
            `${API_URL}/cashier/cashBalance?date=${activeBusinessDay.business_date}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            cashierSessionsAlertModal.open(data.message);
            return;
        }
        renderCashBalance(data);
    } catch (error) {
        console.error(error);
        cashierSessionsAlertModal.open(error.message);
    }
};
const enCajaSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-enCaja",
);
const fondoSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-fondo",
);
const netwinSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-netwin",
);
const tarjetaSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-tarjeta",
);
const efectivoSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-efectivo",
);
const dolaresSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-dolares",
);
const reposicionSessionCardContainer = document.querySelector(
    ".cajeros__cards-sessions-reposicion",
);
const renderCashBalance = (data) => {
    enCajaSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">En caja</h3>
        <p class="dias__card-value">${escapeReportText(data.enCaja ?? "")}</p>
    `;
    fondoSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Fondo</h3>
        <p class="dias__card-value">${escapeReportText(data.fondo ?? "")}</p>
    `;
    tarjetaSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Tarjetas</h3>
        <p class="dias__card-value">${escapeReportText(data.tarjeta ?? "")}</p>
    `;
    dolaresSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Dólares</h3>
        <p class="dias__card-value">${escapeReportText(data.dolares ?? "")}</p>
    `;
    reposicionSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Reposición de tarjeta</h3>
        <p class="dias__card-value">${escapeReportText(formatReportValue("reposicion_tarjeta", data.reposicion_tarjeta ?? 0))}</p>
    `;
    efectivoSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Efectivo</h3>
        <p class="dias__card-value">${escapeReportText(data.efectivo ?? "")}</p>
    `;
    netwinSessionCardContainer.innerHTML = `
       <h3 class="dias__card-title">Netwin</h3>
        <p class="dias__card-value">${escapeReportText(data.netwin ?? "")}</p>
    `;
};
