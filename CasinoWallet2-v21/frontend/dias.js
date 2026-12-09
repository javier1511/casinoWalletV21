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
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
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
const diasTitleContainer = document.querySelector(".dias__title-container");
const diasTitleClass = new Title({
    text: "Días operativos",
    className: "dias__title",
});
diasTitleClass.render(diasTitleContainer);
const diasSubtitleClass = new TextContent({
    parraf: "Administra la apertura y el cierre del día operativo. Solo puede existir un día abierto.",
    className: "dias__subtitle",
});
diasSubtitleClass.render(diasTitleContainer);
const diasCardContainerOpenTime = document.querySelector(
    ".dias__cards-openTime",
);
const diasHeaderTitleContainer = document.querySelector(
    ".dias__history-header-title-container",
);
const diasHeaderTitleClass = new TextContent({
    parraf: "Historial de días operativos",
    className: "dias__header-title",
});
diasHeaderTitleClass.render(diasHeaderTitleContainer);
const diasHeaderDatesContainer = document.querySelector(
    ".dias__history-header-dates-container",
);
const fechaInicioClass = new Inputs({
    type: "date",
    id: "startDate",
    className: "dias__header-fechaInicio",
    labelTextContent: "Fecha inicio",
});
fechaInicioClass.render(diasHeaderDatesContainer);
const fechaFinalClass = new Inputs({
    type: "date",
    id: "endDate",
    className: "dias__header-fechaFinal",
    labelTextContent: "Fecha final",
});
fechaFinalClass.render(diasHeaderDatesContainer);
const diasHeaderHeadersContainer = document.querySelector(
    ".dias__history-headers-container",
);
const diasHeaderFechaOperativaClass = new Headers({
    text: "Fecha operativa",
    field: "business_date",
});
diasHeaderFechaOperativaClass.render(diasHeaderHeadersContainer);
const diasHeaderHoraOperativaClass = new Headers({
    text: "Hora de apertura",
    field: "opening_time",
});
diasHeaderHoraOperativaClass.render(diasHeaderHeadersContainer);
const diasHeaderHoraCierreOperativaClass = new Headers({
    text: "Hora de cierre",
    field: "closing_time",
});
diasHeaderHoraCierreOperativaClass.render(diasHeaderHeadersContainer);
const diasHeaderStatusOperativaClass = new Headers({
    text: "Estado",
    field: "status",
});
diasHeaderStatusOperativaClass.render(diasHeaderHeadersContainer);
const diasHeaderOpenByOperativaClass = new Headers({
    text: "Abierto por",
    field: "opened_by",
});
diasHeaderOpenByOperativaClass.render(diasHeaderHeadersContainer);
const diasHeaderCloseByOperativaClass = new Headers({
    text: "Cerrado por",
    field: "closed_by",
});
diasHeaderCloseByOperativaClass.render(diasHeaderHeadersContainer);
const diasFechaContainer = document.querySelector(".dias__date-container");
const diasTiempoContainer = document.querySelector(".dias__time-container");
const time = new Time();
time.render(diasFechaContainer, diasTiempoContainer);
const { today, currentTime } = time.getDateTime();
const fechaInicioValue = document.querySelector("#startDate");
const fechaFinalValue = document.querySelector("#endDate");
fechaInicioValue.value = "";
fechaFinalValue.value = "";
const headersFetchContainer = document.querySelector(
    ".dias__history-fetch-container",
);
const datesValidator = () => {
    const errors = [];
    if (fechaInicioValue.value === "") {
        errors.push("La fecha inicial no puede ir vacía");
    }
    if (fechaFinalValue.value === "") {
        errors.push("La fecha final no puede ir vacía");
    }
    return errors;
};
const diasAlertModal = new Modal();
const diasButton = document.querySelector(".dias__history-header-button");
diasButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = datesValidator();
    if (errors.length > 0) {
        diasAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/days?startDate=${fechaInicioValue.value}&endDate=${fechaFinalValue.value}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            diasAlertModal.open(data.message);
            return;
        }
        renderBusinessDays(data);
    } catch (error) {
        console.error(error);
        diasAlertModal.open(error.message);
    }
});
const headersDataContainer = document.querySelector(
    ".dias__history-fetch-container",
);
const renderBusinessDays = (data) => {
    headersDataContainer.innerHTML = "";
    data.forEach((item) => {
        const headersRowContainer = document.createElement("div");
        headersRowContainer.classList.add("headers__row-container");
        headersRowContainer.innerHTML = `
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("business_date", item.business_date || ""))}</p>
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("opening_time", item.opening_time || ""))}</p>
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("closing_time", item.closing_time || ""))}</p>
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("status", item.status || ""))}</p>
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("opened_by", item.opened_by || ""))}</p>
        <p class='headers__row-tex'>${escapeReportText(formatReportValue("closed_by", item.closed_by || ""))}</p>
    
        
        `;
        headersDataContainer.appendChild(headersRowContainer);
    });
};
const getCurrentBusinessDay = async ({ silentNotFound = false } = {}) => {
    try {
        const response = await fetch(`${API_URL}/days/current`, {
            method: "GET",
            headers: {},
        });
        const data = await response.json();
        if (!response.ok) {
            if (response.status === 404) {
                renderCurrentBusinessDay({
                    business_date: "Sin día abierto",
                    opening_time: "-",
                    closing_time: "-",
                    status: "Cerrado",
                    opened_by: "-",
                    closed_by: "-",
                });
                if (!silentNotFound) return;
            }
            if (!silentNotFound) {
                diasAlertModal.open(data.message);
            }
            return;
        }
        renderCurrentBusinessDay(data);
    } catch (error) {
        console.error(error);
        if (!silentNotFound) {
            diasAlertModal.open(error.message);
        }
    }
};

// Al cargar la página
getCurrentBusinessDay({ silentNotFound: true });
const cardOpenContainer = document.querySelector(".dias__cards-open");
const cardOpenTimeContainer = document.querySelector(".dias__cards-openTime");
const cardClosingTimeContainer = document.querySelector(
    ".dias__cards-closingTime",
);
const cardStatusContainer = document.querySelector(".dias__cards-status");
const cardOpenByContainer = document.querySelector(".dias__cards-openBy");
const cardCloseByContainer = document.querySelector(".dias__cards-closeBy");
const renderCurrentBusinessDay = (day) => {
    cardOpenContainer.innerHTML = `
        <h3 class="dias__card-title">Fecha operativa</h3>
        <p class="dias__card-value">${escapeReportText(day.business_date ?? "")}</p>
    `;
    cardOpenTimeContainer.innerHTML = `
        <h3 class="dias__card-title">Hora de apertura</h3>
        <p class="dias__card-value">${escapeReportText(day.opening_time ?? "")}</p>
    `;
    cardClosingTimeContainer.innerHTML = `
        <h3 class="dias__card-title">Hora de cierre</h3>
        <p class="dias__card-value">
            ${escapeReportText(day.closing_time ?? "Abierto")}
        </p>
    `;
    cardStatusContainer.innerHTML = `
        <h3 class="dias__card-title">Estado</h3>
        <p class="dias__card-value">${escapeReportText(day.status ?? "")}</p>
    `;
    cardOpenByContainer.innerHTML = `
        <h3 class="dias__card-title">Abierto por</h3>
        <p class="dias__card-value">${escapeReportText(day.opened_by || "")}</p>
    `;
    cardCloseByContainer.innerHTML = `
        <h3 class="dias__card-title">Cerrado por</h3>
        <p class="dias__card-value">
            ${escapeReportText(day.closed_by ?? "-")}
        </p>
    `;
};
const closeDayButton = document.querySelector("#closeDay");
const closeChangesModal = new ChangesModal({
    idInput: "closeChangesInputModal",
    IdButton: "closeChangesButtonModal",
    inputContainerClassName: "input__container_changes-modal",
    inputClassName: "changes__modal-input",
    inputType: "date",
});
closeDayButton.addEventListener("click", () => {
    return closeChangesModal.open("Selecciona la fecha");
});
const closeChangesButtonModal = document.querySelector(
    "#closeChangesButtonModal",
);
const closeChangesInputModal = document.querySelector(
    "#closeChangesInputModal",
);
closeChangesButtonModal.addEventListener("click", async (e) => {
    e.preventDefault();
    if (closeChangesInputModal.value === "") {
        diasAlertModal.open("La fecha no puede ir vacía");
        return;
    }
    const { currentTime } = time.getDateTime();
    try {
        if (!(await authorizeAdministrator())) return;
        const response = await fetch(`${API_URL}/days/close`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                business_date: closeChangesInputModal.value,
                closing_time: currentTime,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            diasAlertModal.open(data.message);
            return;
        }
        closeChangesModal.close();
        closeChangesInputModal.value = "";
        await getCurrentBusinessDay({ silentNotFound: true });
        document.dispatchEvent(new Event("operation-configuration-changed"));
        diasAlertModal.open(data.message || "Día cerrado exitosamente");
    } catch (error) {
        console.error(error);
        diasAlertModal.open(error.message);
    }
});
const reopenDayButton = document.querySelector("#reopenDay");
const reopenChangesModal = new ChangesModal({
    idInput: "reopenChangesInputModal",
    IdButton: "reopenChangesButtonModal",
    inputContainerClassName: "input__container_changes-modal",
    inputClassName: "changes__modal-input",
    inputType: "date",
});
reopenDayButton.addEventListener("click", () => {
    return reopenChangesModal.open("Selecciona la fecha");
});
const reopenChangesButtonModal = document.querySelector(
    "#reopenChangesButtonModal",
);
const reopenChangesInputModal = document.querySelector(
    "#reopenChangesInputModal",
);
reopenChangesButtonModal.addEventListener("click", async (e) => {
    e.preventDefault();
    if (reopenChangesInputModal.value === "") {
        diasAlertModal.open("La fecha no puede ir vacía");
        return;
    }
    const { currentTime } = time.getDateTime();
    try {
        if (!(await authorizeAdministrator())) return;
        const response = await fetch(`${API_URL}/days/reopen`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                business_date: reopenChangesInputModal.value,
                opening_time: currentTime,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            diasAlertModal.open(data.message);
            return;
        }
        reopenChangesModal.close();
        reopenChangesInputModal.value = "";
        await getCurrentBusinessDay({ silentNotFound: true });
        document.dispatchEvent(new Event("operation-configuration-changed"));
        diasAlertModal.open(data.message || "Día reabierto exitosamente");
    } catch (error) {
        console.error(error);
        diasAlertModal.open(error.message);
    }
});
const openChangesModal = new ChangesModal({
    idInput: "openChangesInputModal",
    IdButton: "openChangesButtonModal",
    inputContainerClassName: "input__container_changes-modal",
    inputClassName: "changes__modal-input",
    inputType: "date",
});
const openDayButton = document.querySelector("#openDay");
openDayButton.addEventListener("click", () => {
    return openChangesModal.open("Selecciona la fecha");
});
const openChangesButtonModal = document.querySelector(
    "#openChangesButtonModal",
);
const openChangesInputModal = document.querySelector("#openChangesInputModal");
openChangesButtonModal.addEventListener("click", async (e) => {
    e.preventDefault();
    if (openChangesInputModal.value === "") {
        diasAlertModal.open("La fecha no puede ir vacía");
        return;
    }
    const { currentTime } = time.getDateTime();
    try {
        if (!(await authorizeAdministrator())) return;
        const response = await fetch(`${API_URL}/days/open`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                business_date: openChangesInputModal.value,
                opening_time: currentTime,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            diasAlertModal.open(data.message);
            return;
        }
        openChangesModal.close();
        openChangesInputModal.value = "";
        await getCurrentBusinessDay({ silentNotFound: true });
        document.dispatchEvent(new Event("operation-configuration-changed"));
        diasAlertModal.open(data.message || "Día abierto exitosamente");
    } catch (error) {
        console.error(error);
        diasAlertModal.open(error.message);
    }
});
