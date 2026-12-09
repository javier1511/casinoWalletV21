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
import ChangesModal from "./ChangesModal.js";
import Auth from "./Auth.js";
import Select from "./SelectInputs.js";
import Popup from "./Popup.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
import RfidKeyboard from "./RfidKeyboard.js";
const auth = new Auth();
auth.protectPage();
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const updateClienteChangesModal = new ChangesModal({
    idInput: "changesUpdateInputModal",
    IdButton: "changesUpdateButtonModal",
    inputPlaceholder: "ESCANEA LA TARJETA NUEVA",
    inputClassName: "changes__modal-input",
    inputContainerClassName: "crm__modal-input-container",
});
const clientsOptionsPopup = new Popup(".clients__modal-options");
const clientsUpdatePopup = new Popup(".clients__modal-update");
const clientsAssignPopup = new Popup(".clients__modal-assign");
const updateClientModalMessage = new Modal();
const role = localStorage.getItem("role");
const userId = localStorage.getItem("userId");
const username = localStorage.getItem("username");
let clientId = null;
let selectedClient = null;
let promotionId = null;
const cashiersReportTextContainer = document.querySelector(
    ".report__text-container",
);
const cashiersReportTitleClass = new Title({
    text: "Clientes",
    className: "cashiersReport__title",
});
cashiersReportTitleClass.render(cashiersReportTextContainer);
const cashierReportSubtitleClass = new TextContent({
    parraf: "Buscar clientes registrados",
    className: "cashier__report-subtitle",
});
cashierReportSubtitleClass.render(cashiersReportTextContainer);
const clientsInputContainer = document.querySelector(
    ".clients__search-input-container",
);
/* nombre,
    primer_apellido,
    segundo_apellido,
    celular,
    curp,
    nacimiento,
    card_uid*/

const nombreInputClass = new Inputs({
    type: "text",
    placeholder: "Nombre",
    id: "nombreInput",
});
nombreInputClass.render(clientsInputContainer);
const primerApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Primer apellido",
    id: "primerApellidoInput",
});
primerApellidoInputClass.render(clientsInputContainer);
const segundoApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Segundo apellido",
    id: "segundoApellidoInput",
});
segundoApellidoInputClass.render(clientsInputContainer);
const celularInputClass = new Inputs({
    type: "text",
    placeholder: "Celular",
    id: "celularInput",
});
celularInputClass.render(clientsInputContainer);
const curpInputClass = new Inputs({
    type: "text",
    placeholder: "Curp",
    id: "curpInput",
});
curpInputClass.render(clientsInputContainer);
const rfidInputClass = new Inputs({
    type: "text",
    placeholder: "Rfid",
    id: "rfidInput",
});
rfidInputClass.render(clientsInputContainer);
const nacimientoInputClass = new Inputs({
    type: "date",
    placeholder: "DD/MM/AAAA",
    id: "nacimientoInput",
});
nacimientoInputClass.render(clientsInputContainer);
const clientsHeadersContainer = document.querySelector(
    ".clients__headers-container",
);

/*        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        primer_apellido TEXT,
        segundo_apellido TEXT,
        celular TEXT NOT NULL UNIQUE,
        direccion_1 TEXT,
        direccion_2 TEXT,
        direccion_3 TEXT,
        curp TEXT NOT NULL,
        nacimiento TEXT NOT NULL,
        genero TEXT NOT NULL,
        registro TEXT NOT NULL,
        hora TEXT NOT NULL,
        card_uid TEXT UNIQUE,
        balance REAL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP*/
const headers = [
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
        text: "Celular",
        field: "celular",
    },
    {
        text: "Correo electrónico",
        field: "email",
    },
    {
        text: "Direccion 1",
        field: "direccion_1",
    },
    {
        text: "Direccion 2",
        field: "direccion_2",
    },
    {
        text: "Direccion 3",
        field: "direccion_3",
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
        text: "Fecha real de creación",
        field: "created_date",
    },
    {
        text: "Hora de creación",
        field: "created_time",
    },
    {
        text: "Tarjeta RFID",
        field: "card_uid",
    },
    {
        text: "Saldo de balance",
        field: "balance",
    },
];
headers.forEach((text) => {
    const header = new Headers(text);
    header.render(clientsHeadersContainer);
});
const clientsSearchButton = document.querySelector(".clients__search-button");
const nameInput = document.querySelector("#nombreInput");
const apellidoInput = document.querySelector("#primerApellidoInput");
const segundoApellidoInput = document.querySelector("#segundoApellidoInput");
const mobileInput = document.querySelector("#celularInput");
const curpInput = document.querySelector("#curpInput");
const rfidInput = document.querySelector("#rfidInput");
const birthdayInput = document.querySelector("#nacimientoInput");
const rfid = new RfidKeyboard({
    input: rfidInput,
    allowManual: true,
    onRead: ({ cardUid }) => {},
});
const clientsAlertModal = new Modal();
const clientsSearchValidator = () => {
    const errors = [];
    const searchData = {
        nombre: nameInput.value.trim(),
        primer_apellido: apellidoInput.value.trim(),
        segundo_apellido: segundoApellidoInput.value.trim(),
        celular: mobileInput.value.trim(),
        curp: curpInput.value.trim(),
        nacimiento: birthdayInput.value.trim(),
        card_uid: rfidInput.value.trim(),
    };
    const hasSearchValue = Object.values(searchData).some((value) => {
        return value !== "";
    });
    if (!hasSearchValue) {
        errors.push("Debes ingresar al menos un dato para buscar");
    }
    if (searchData.celular !== "" && !/^\d{10}$/.test(searchData.celular)) {
        errors.push("El celular debe contener exactamente 10 números");
    }
    if (
        searchData.nacimiento !== "" &&
        !/^\d{4}-\d{2}-\d{2}$/.test(searchData.nacimiento)
    ) {
        errors.push("La fecha de nacimiento debe tener el formato aaaa-mm-dd");
    }
    return {
        errors,
        searchData,
    };
};
clientsSearchButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const { errors, searchData } = clientsSearchValidator();
    if (errors.length > 0) {
        clientsAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(
            `${API_URL}/searchClient?nombre=${searchData.nombre}&primer_apellido=${searchData.primer_apellido}&segundo_apellido=${searchData.segundo_apellido}&celular=${searchData.celular}&curp=${searchData.curp}&nacimiento=${searchData.nacimiento}&card_uid=${searchData.card_uid}`,
            {
                method: "GET",
                headers: {},
            },
        );
        const data = await response.json();
        if (!response.ok) {
            clientsAlertModal.open(data.message);
            return;
        }
        renderClientsData(data.clients);
    } catch (error) {
        console.error(error);
        clientsAlertModal.open(error.message);
    }
});

//gateways__modal--active//
const clientsDataMainContainer = document.querySelector(
    ".clients__data-container",
);
const clientsModalOptions = document.querySelector(".clients__modal-options");
const clientsModalOptionsTitleContainer = document.querySelector(
    ".clients__modal-options-title-container",
);
const clientsModalOptionsTitleClass = new Title({
    text: "¿Que vamos a cambiar?",
    className: "clients__modal__options__title",
});
clientsModalOptionsTitleClass.render(clientsModalOptionsTitleContainer);
const updateClientsDataButtonModal = document.querySelector(
    ".clients__modal-options-button-update",
);
const updateClientsTitleContainerModal = document.querySelector(
    ".clients__modal-update-title-container",
);
const updateClientsTitleClass = new Title({
    text: "Datos del cliente",
    className: "update__clients-title",
});
updateClientsTitleClass.render(updateClientsTitleContainerModal);
const assignClientsTitleContainerModal = document.querySelector(
    ".clients__modal-assign-title-container",
);
const assignClientsTitleClass = new Title({
    text: "Asignar promocion",
    className: "update__clients-title",
});
assignClientsTitleClass.render(assignClientsTitleContainerModal);
const updateClientsModalInputContainer = document.querySelector(
    ".clients__modal-update-inputs-container",
);
const updateClientsModalNameClass = new Inputs({
    type: "text",
    placeholder: "Nombre",
    id: "updateClientsModalName",
});
updateClientsModalNameClass.render(updateClientsModalInputContainer);
const updateClientsModalLastNameClass = new Inputs({
    type: "text",
    placeholder: "Primer apellido",
    id: "updateClientsModalLastName",
});
updateClientsModalLastNameClass.render(updateClientsModalInputContainer);
const updateClientsModalSecondLastNameClass = new Inputs({
    type: "text",
    placeholder: "Segundo apellido",
    id: "updateClientsModalSecondLastName",
});
updateClientsModalSecondLastNameClass.render(updateClientsModalInputContainer);
const updateClientsModalMobileClass = new Inputs({
    type: "text",
    placeholder: "Celular",
    id: "updateClientsModalMobile",
});
updateClientsModalMobileClass.render(updateClientsModalInputContainer);
const updateClientsModalEmailClass = new Inputs({
    type: "email",
    placeholder: "Correo electrónico",
    id: "updateClientsModalEmail",
});
updateClientsModalEmailClass.render(updateClientsModalInputContainer);
const updateClientsModalCurpClass = new Inputs({
    type: "text",
    placeholder: "Curp",
    id: "updateClientsModalCurp",
});
updateClientsModalCurpClass.render(updateClientsModalInputContainer);
const updateClientsModalBirthdayClass = new Inputs({
    type: "date",
    placeholder: "DD/MM/AAAA",
    id: "updateClientsModalBirthday",
});
updateClientsModalBirthdayClass.render(updateClientsModalInputContainer);
const generoInputClass = new Select({
    id: "genero",
    options: [
        {
            value: "M",
            text: "Masculino",
        },
        {
            value: "F",
            text: "Femenino",
        },
    ],
});
generoInputClass.render(updateClientsModalInputContainer);
const modalInputName = document.querySelector("#updateClientsModalName");
const modalInputLastName = document.querySelector(
    "#updateClientsModalLastName",
);
const modalInputSecondLastName = document.querySelector(
    "#updateClientsModalSecondLastName",
);
const modalInputMobile = document.querySelector("#updateClientsModalMobile");
const modalInputEmail = document.querySelector("#updateClientsModalEmail");
const modalInputCurp = document.querySelector("#updateClientsModalCurp");
const modalInputBirthday = document.querySelector(
    "#updateClientsModalBirthday",
);
const modalInputgenero = document.querySelector("#genero");
const clientsUpdateModalContainer = document.querySelector(
    ".clients__modal-update",
);
const replaceRfidModalButton = document.querySelector(
    "#replaceRfidUpdateButton",
);
const assignModalButton = document.querySelector("#assignPromotionButton");
const closeModalTexts = document.querySelectorAll(".close");
closeModalTexts.forEach((closeButton) => {
    closeButton.addEventListener("click", () => {
        clientsOptionsPopup.close();
        clientsUpdatePopup.close();
        clientsAssignPopup.close();
    });
});
const renderClientsData = (data) => {
    clientsDataMainContainer.innerHTML = "";
    data.forEach((item) => {
        const clientsItemContainer = document.createElement("div");
        clientsItemContainer.classList.add("clients__data-row");
        clientsItemContainer.innerHTML = `
            <p class="clients__data-text">${escapeReportText(formatReportValue("id", item.id ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("nombre", item.nombre ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("primer_apellido", item.primer_apellido ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("segundo_apellido", item.segundo_apellido ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("celular", item.celular ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("email", item.email ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("direccion_1", item.direccion_1 ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("direccion_2", item.direccion_2 ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("direccion_3", item.direccion_3 ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("curp", item.curp ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("nacimiento", formatDate(item.nacimiento)))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("genero", item.genero ?? ""))}</p>
            <p class="clients__data-text">${formatDate(item.created_date ?? item.registro ?? item.created_at)}</p>
            <p class="clients__data-text">${item.created_time ?? item.hora ?? ""}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("card_uid", item.card_uid ?? ""))}</p>
            <p class="clients__data-text">${escapeReportText(formatReportValue("balance", item.balance ?? ""))}</p>
        `;
        clientsItemContainer.addEventListener("click", () => {
            clientId = item.id;
            selectedClient = item;
            modalInputName.value = item.nombre ?? "";
            modalInputLastName.value = item.primer_apellido ?? "";
            modalInputSecondLastName.value = item.segundo_apellido ?? "";
            modalInputMobile.value = item.celular ?? "";
            modalInputEmail.value = item.email ?? "";
            modalInputCurp.value = item.curp ?? "";
            modalInputBirthday.value = item.nacimiento ?? "";
            modalInputgenero.value = item.genero ?? "";
            clientsOptionsPopup.open();
        });
        clientsDataMainContainer.appendChild(clientsItemContainer);
    });
};
updateClientsDataButtonModal.addEventListener("click", (e) => {
    e.preventDefault();
    if (!clientId) {
        clientsAlertModal.open("Selecciona un cliente");
        return;
    }
    clientsUpdatePopup.open();
    clientsOptionsPopup.close();
});
replaceRfidModalButton.addEventListener("click", () => {
    if (!selectedClient) {
        clientsAlertModal.open("Selecciona un cliente");
        return;
    }
    clientsOptionsPopup.close();
    updateClienteChangesModal.open(`Los datos pertenecen al cliente ${selectedClient.id}, 
            a nombre de ${selectedClient.nombre} ${selectedClient.primer_apellido || ""} ${selectedClient.segundo_apellido || ""}, 
            con tarjeta ${selectedClient.card_uid || ""}. 
            Si deseas reemplazar presiona ACEPTAR`);
});
const validateUpdateFormulario = () => {
    const errors = [];
    if (modalInputMobile.value === "") {
        errors.push("El celular no puede ir vacio");
    }

    // SOLO NUMEROS
    if (!/^\d+$/.test(modalInputMobile.value)) {
        errors.push("El celular solo debe contener numeros");
    }
    if (
        modalInputBirthday.value !== "" &&
        !/^\d{4}-\d{2}-\d{2}$/.test(modalInputBirthday.value)
    ) {
        errors.push("La fecha debe tener el formato aaaa-mm-dd");
    }

    // EXACTAMENTE 10 DIGITOS
    if (modalInputMobile.value.length !== 10) {
        errors.push("El celular debe tener 10 digitos");
    }
    const emailValue = modalInputEmail.value.trim();
    if (!emailValue) {
        errors.push("El correo electrónico es obligatorio");
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
        errors.push("Ingresa un correo electrónico válido");
    }

    //modalInputCurp//

    if (modalInputCurp.value.length !== 18) {
        errors.push("La CURP debe tener 18 caracteres");
    }
    if (modalInputName.value === "") {
        errors.push("El nombre no puede ir vacio");
    }
    if (modalInputgenero.value === "") {
        errors.push("El genero no puede ir vacio");
    }
    if (modalInputBirthday.value === "") {
        errors.push("La fecha de nacimiento no puede ir vacia");
    }
    return errors;
};
const clearForm = () => {
    nameInput.value = "";
    apellidoInput.value = "";
    segundoApellidoInput.value = "";
    mobileInput.value = "";
    curpInput.value = "";
    rfidInput.value = "";
    birthdayInput.value = "";
};
const updateClientModalButton = document.querySelector(
    ".clients__modal-update-button",
);
updateClientModalButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = validateUpdateFormulario();
    if (errors.length > 0) {
        clientsAlertModal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(`${API_URL}/register/update/${clientId}`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                nombre: modalInputName.value.toUpperCase(),
                primer_apellido: modalInputLastName.value.toUpperCase(),
                segundo_apellido: modalInputSecondLastName.value.toUpperCase(),
                celular: modalInputMobile.value,
                email: modalInputEmail.value.trim().toLowerCase(),
                curp: modalInputCurp.value,
                nacimiento: modalInputBirthday.value,
                genero: modalInputgenero.value,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            clientsAlertModal.open(data.message);
            return;
        }
        clientsAlertModal.open("Cambios guardados exitosamente");
        clearForm();
        clientsUpdatePopup.close();
        clientsDataMainContainer.innerHTML = "";
    } catch (error) {
        console.error(error);
        clientsAlertModal.open(error.message);
    }
});
const replaceRfidChangesModalButton = document.querySelector(
    "#changesUpdateButtonModal",
);
const changesModalInput = document.querySelector("#changesUpdateInputModal");
const validateRfidInputReplacement = () => {
    const errors = [];
    if (changesModalInput.value === "") {
        errors.push("El RFID no puede ir vacio");
    }
    if (clientId === null) {
        errors.push("El id del cliente no puede ir vacio");
    }
    return errors;
};
replaceRfidChangesModalButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = validateRfidInputReplacement();
    if (errors.length > 0) {
        updateClientModalMessage.open(errors[0]);
        return;
    }
    if (replaceRfidChangesModalButton.disabled) return;
    replaceRfidChangesModalButton.disabled = true;
    try {
        const authorized = await authorizeAdministrator();
        if (!authorized) {
            return;
        }
        const response = await fetch(`${API_URL}/rfid/replace`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                id: clientId,
                newRfid: changesModalInput.value.trim(),
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            updateClientModalMessage.open(data.message);
            return;
        }
        updateClienteChangesModal.close();
        updateClientModalMessage.open("Reemplazo exitoso");
        clearForm();
        clientsDataMainContainer.innerHTML = "";
    } catch (error) {
        console.error(error);
        updateClientModalMessage.open(error.message);
    } finally {
        replaceRfidChangesModalButton.disabled = false;
    }
});
const assignModalInputContainer = document.querySelector(
    ".clients__modal-assign-inputs-container",
);
const promotionIdModalInputClass = new Inputs({
    type: "text",
    placeholder: "Id de la promocion",
    id: "promotionIdInputModal",
    readOnly: true,
});
promotionIdModalInputClass.render(assignModalInputContainer);
const getPromotionsAvailablesModaContainer = document.querySelector(
    ".clients__modal-assign-promotion-client-container",
);
const assignDateTextModalContainer = document.querySelector(
    ".clients__modal-asign-data-client-container",
);

/* =========================================================
   RENDER ACTIVE PROMOTIONS
========================================================= */

const renderActivetPromotions = (data) => {
    data = data.filter((promotion) => {
        return promotion.delivery_mode === "operator";
    });
    getPromotionsAvailablesModaContainer.innerHTML = "";
    if (!data || data.length === 0) {
        getPromotionsAvailablesModaContainer.innerHTML = `
            <p class="data__row">
                No hay promociones disponibles
            </p>
        `;
        return;
    }
    data.forEach((item) => {
        const promotionsDataRow = document.createElement("div");
        promotionsDataRow.classList.add("promotions__data-row");
        promotionsDataRow.innerHTML = `
    <p class="data__row">
        ID de promoción: ${escapeReportText(item.id ?? "")}
    </p>

    <p class="data__row">
        Nombre: ${escapeReportText(item.name ?? "")}
    </p>

    <p class="data__row">
        Descripción: ${escapeReportText(item.description ?? "")}
    </p>

    <p class="data__row">
        Monto: $${escapeReportText(item.amount ?? 0)}
    </p>

    <p class="data__row">
        Estado: ${escapeReportText(item.status ?? "")}
    </p>

    <p class="data__row">
        Fecha de inicio: ${escapeReportText(item.valid_from_date ?? "")}
    </p>

    <p class="data__row">
        Fecha de término: ${escapeReportText(item.valid_until_date ?? "")}
    </p>

    <p class="data__row">
        Hora de inicio: ${escapeReportText(item.valid_from_time ?? "Sin restricción")}
    </p>

    <p class="data__row">
        Hora de término: ${escapeReportText(item.valid_until_time ?? "Sin restricción")}
    </p>

    <p class="data__row">Entrega: por operador</p>

    <p class="data__row">
        Activación automática: ${item.auto_activate === 1 ? "Sí" : "No"}
    </p>

    <p class="data__row">Vencimiento por vigencia de campaña, sin duración individual.</p>
`;
        promotionsDataRow.addEventListener("click", () => {
            assigPromotionModalInput.value = item.id;
            promotionId = item.id;
        });
        getPromotionsAvailablesModaContainer.appendChild(promotionsDataRow);
    });
};

/* =========================================================
   GET ACTIVE PROMOTIONS
========================================================= */

const getActivePromotions = async () => {
    try {
        const response = await fetch(`${API_URL}/promotions`, {
            method: "GET",
        });
        const data = await response.json();
        if (!response.ok) {
            clientsAlertModal.open(data.message);
            return;
        }
        renderActivetPromotions(data.data);
    } catch (error) {
        console.error(error);
        clientsAlertModal.open(error.message);
    }
};
assignModalButton.addEventListener("click", async () => {
    if (!selectedClient) {
        clientsAlertModal.open("Selecciona un cliente");
        return;
    }
    clientsOptionsPopup.close();

    /* LIMPIAR DATOS ANTERIORES */

    assignDateTextModalContainer.innerHTML = "";
    getPromotionsAvailablesModaContainer.innerHTML = "";

    /* INFORMACIÓN DEL CLIENTE */

    const clientDateTextContent = new TextContent({
        parraf: `Estas a punto de asignar promoción al cliente ${selectedClient.nombre} ${selectedClient.primer_apellido || ""} ${selectedClient.segundo_apellido || ""} con tarjeta ${selectedClient.card_uid || ""}. Si deseas asignar, selecciona la promoción disponible y ASIGNAR PROMOCIÓN`,
    });
    clientDateTextContent.render(assignDateTextModalContainer);

    /* OBTENER PROMOCIONES */

    await getActivePromotions();

    /* ABRIR MODAL */

    clientsAssignPopup.open();
});
const assignPromotionModalButton = document.querySelector(
    ".clients__modal-asiggn-button",
);
const assigPromotionModalInput = document.querySelector(
    "#promotionIdInputModal",
);
const validatePromotionInputAssigment = () => {
    const errors = [];
    if (assigPromotionModalInput.value === "") {
        errors.push("El RFID no puede ir vacio");
    }
    if (clientId === null) {
        errors.push("El id del cliente no puede ir vacio");
    }
    if (promotionId === null) {
        errors.push("El id de la promocion no puede ir vacio");
    }
    return errors;
};
let manualPromotionRequest = null;
assignPromotionModalButton.addEventListener("click", async (e) => {
    if (assignPromotionModalButton.disabled) {
        return;
    }
    e.preventDefault();
    const errors = validatePromotionInputAssigment();
    if (errors.length > 0) {
        clientsAlertModal.open(errors[0]);
        return;
    }
    const requestIdentity = `${clientId}:${promotionId}`;
    if (manualPromotionRequest?.identity !== requestIdentity) {
        manualPromotionRequest = {
            identity: requestIdentity,
            id: crypto.randomUUID(),
        };
    }
    assignPromotionModalButton.disabled = true;
    try {
        const response = await fetch(
            `${API_URL}/promotions/${promotionId}/clients/${clientId}/assign`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    requestId: manualPromotionRequest.id,
                }),
            },
        );
        const data = await response.json();
        if (!response.ok) {
            clientsAlertModal.open(data.message);
            return;
        }
        manualPromotionRequest = null;
        clientsAlertModal.open(
            data.data.activated
                ? "Promoción asignada y activada."
                : "Promoción asignada. Está disponible para su activación.",
        );
    } catch (error) {
        console.error(error);
        clientsAlertModal.open(error.message);
    } finally {
        assignPromotionModalButton.disabled = false;
    }
});
