import "./PageSession.js";
import { apiFetch as fetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Title from "./Title.js";
import TextContent from "./Text.js";
import Inputs from "./Inputs.js";
import Modal from "./AlertModal.js";
import Select from "./SelectInputs.js";
import ChangesModal from "./ChangesModal.js";
import { API_URL } from "./config.js";
import RfidKeyboard from "./RfidKeyboard.js";
const modal = new Modal();
const registerChangesModal = new ChangesModal({
    idInput: "changesInputModal",
    IdButton: "changesButtonModal",
    inputPlaceholder: "ESCANEA LA TARJETA NUEVA",
    inputContainerClassName: "input__container_changes-modal",
    inputClassName: "changes__modal-input",
});
const getDateTime = () => {
    const today = new Date().toLocaleDateString("en-GB");
    const registerDate = new Date().toLocaleDateString("en-CA");
    const currentTime = new Date().toLocaleTimeString("es-MX", {
        hour12: false,
    });
    return {
        today,
        registerDate,
        currentTime,
    };
};
const menuContainer = document.querySelector(".menu-container");
renderMenu(menuContainer);
const titleContainer = document.querySelector(".registro__title-container");
const registroTitle = new Title({
    text: "Registro del cliente",
});
registroTitle.render(titleContainer);
const subtitleContainer = document.querySelector(
    ".registro__subtitle-container",
);
const registroSubtitleText = new TextContent({
    parraf: "Ingresa la informacion del cliente para crear su perfil.",
    className: "registro__subtitle",
});
registroSubtitleText.render(subtitleContainer);
const personalInformacionInputsContainer = document.querySelector(
    ".registro__personal-information-names",
);
const personalInformacionLastNameContainer = document.querySelector(
    ".registro__personal-information-lastNames",
);
const nombreInputClass = new Inputs({
    type: "text",
    placeholder: "Ingresa el nombre",
    labelTextContent: "Nombre",
    id: "nombre",
});
nombreInputClass.render(personalInformacionInputsContainer);
const segundoApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Ingresa el segundo apellido",
    labelTextContent: "Segundo apellido",
    id: "segundoApellido",
});
segundoApellidoInputClass.render(personalInformacionInputsContainer);
const personalInformationTitleContainer = document.querySelector(
    ".registro__personal-information-title-container",
);
const personalInformationTitle = new TextContent({
    parraf: "Informacion personal",
    className: "registro__personal-information-title",
});
personalInformationTitle.render(personalInformationTitleContainer);
const primerApellidoInputClass = new Inputs({
    type: "text",
    placeholder: "Ingresa el primer apellido",
    labelTextContent: "Primer apellido",
    id: "primerApellido",
});
primerApellidoInputClass.render(personalInformacionLastNameContainer);
const generoInputClass = new Select({
    id: "genero",
    labelTextContent: "Género",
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
generoInputClass.render(personalInformacionLastNameContainer);
const identificacionTitleContainer = document.querySelector(
    ".registro__identificacion-title-container",
);
const identificacionTitle = new TextContent({
    parraf: "Identificacion",
    className: "identificacion__title",
});
identificacionTitle.render(identificacionTitleContainer);
const identificacionInputsContainer = document.querySelector(
    ".registro__identificacion-curp",
);
const identificacionCurpClass = new Inputs({
    type: "text",
    placeholder: "Ingresa la CURP",
    labelTextContent: "CURP",
    id: "curp",
});
identificacionCurpClass.render(identificacionInputsContainer);
const identificacionCelularClass = new Inputs({
    type: "text",
    placeholder: "Celular",
    labelTextContent: "Celular",
    id: "mobile",
});
identificacionCelularClass.render(identificacionInputsContainer);
const identificacionInputsBirthContainer = document.querySelector(
    ".registro__identificacion-birth",
);
const identificacionBirthClass = new Inputs({
    type: "date",
    placeholder: "DD/MM/AAAA",
    labelTextContent: "Fecha de nacimiento",
    id: "nacimiento",
});
identificacionBirthClass.render(identificacionInputsBirthContainer);
const personalInformacionDomicilioTitleContainer = document.querySelector(
    ".registro__domicilio-title-container",
);
const personalInformacionDomicilioTitle = new TextContent({
    parraf: "Domicilio",
    className: "registro__domicilio-title",
});
personalInformacionDomicilioTitle.render(
    personalInformacionDomicilioTitleContainer,
);
const domicilioInputsContainer = document.querySelector(".registro__domicilio");
const direccion1Class = new Inputs({
    type: "text",
    placeholder: "Ingresa la direccion linea 1",
    labelTextContent: "Direccion linea 1",
    id: "direccion1",
});
direccion1Class.render(domicilioInputsContainer);
const direccion2Class = new Inputs({
    type: "text",
    placeholder: "Ingresa la direccion linea 2",
    labelTextContent: "Direccion linea 2",
    id: "direccion2",
});
direccion2Class.render(domicilioInputsContainer);
const direccion3Class = new Inputs({
    type: "text",
    placeholder: "Ingresa la direccion linea 3",
    labelTextContent: "Direccion linea 3",
    id: "direccion3",
});
direccion3Class.render(domicilioInputsContainer);
const rfidMenuTitleContainer = document.querySelector(
    ".registro__rfid-title-container",
);
const rfidMenuTitle = new TextContent({
    parraf: "Tarjeta RFID",
    className: "registro__rfid-title",
});
rfidMenuTitle.render(rfidMenuTitleContainer);
const rfidInputContainer = document.querySelector(
    ".registro__rfid-input-container",
);
const rfidScanInputClass = new Inputs({
    type: "text",
    placeholder: "Escanea la tarjeta",
    id: "rfidInput",
    className: "registro__rfid-input",
});
rfidScanInputClass.render(rfidInputContainer);
const dateContainer = document.querySelector(".registro__date-input-container");
const registerDateClass = new TextContent({
    parraf: "Fecha de registro",
    className: "registro__date-input",
});
registerDateClass.render(dateContainer);
const timeContainer = document.querySelector(
    ".registro__date-input-time-container",
);
const registerTimeClass = new TextContent({
    parraf: "Hora de registro",
    className: "registro__time-input",
});
registerTimeClass.render(timeContainer);
const fechaValue = document.createElement("p");
fechaValue.className = "registro__date-value";
dateContainer.appendChild(fechaValue);
const horaValue = document.createElement("p");
horaValue.className = "registro__time-value";
timeContainer.appendChild(horaValue);
const updateDateTime = () => {
    const { today, currentTime } = getDateTime();
    fechaValue.textContent = today;
    horaValue.textContent = currentTime;
};

// Mostrar fecha/hora al cargar la página
updateDateTime();
const rfidAvailabilityButton = document.querySelector(
    ".registro__rfid-input-button",
);
const rfidInputValue = document.querySelector("#rfidInput");
const ocrTitleContainer = document.querySelector(
    ".registro__OCR-title-container",
);
const ocrTitle = new TextContent({
    parraf: "Adjuntar informacion",
    className: "registro__OCR-title",
});
ocrTitle.render(ocrTitleContainer);
const ocrInputsContainer = document.querySelector(
    ".registro__OCR-inputs-container",
);
const ineFrontClass = new Inputs({
    type: "file",
    placeholder: "INE FRONTAL",
    id: "ineFrontal",
    labelTextContent: "INE Frontal",
});
ineFrontClass.render(ocrInputsContainer);
const ineBackClass = new Inputs({
    type: "file",
    placeholder: "INE TRASERO",
    id: "ineBack",
    labelTextContent: "INE Traseso",
});
ineBackClass.render(ocrInputsContainer);
const ocrButton = document.querySelector(".registro__OCR-button");
const frontFileInput = document.querySelector("#ineFrontal");
const backFileInput = document.querySelector("#ineBack");
const loading = document.querySelector(".loading");
ocrButton.addEventListener("click", async (e) => {
    e.preventDefault();
    try {
        const frontFile = frontFileInput.files[0];
        const backFile = backFileInput.files[0];
        if (!frontFile) {
            modal.open("Selecciona la imagen frontal del INE");
            return;
        }
        if (!backFile) {
            modal.open("Selecciona la imagen trasera del INE");
            return;
        }
        const formData = new FormData();
        formData.append("FrontFile", frontFile);
        formData.append("BackFile", backFile);
        loading.classList.add("loading--active");
        const response = await fetch(`${API_URL}/ocr`, {
            method: "POST",
            body: formData,
        });
        const data = await response.json();
        if (!response.ok) {
            modal.open(data.message);
            return;
        }
        renderOcrData(data);
    } catch (error) {
        console.error(error);
        modal.open(error.message);
    } finally {
        loading.classList.remove("loading--active");
    }
});
const ocrDataContainer = document.querySelector(".registro__inputs-container");
const curpInput = document.querySelector("#curp");
const nombreInput = document.querySelector("#nombre");
const primerApellidoInput = document.querySelector("#primerApellido");
const segundoApellidoInput = document.querySelector("#segundoApellido");
const celularInput = document.querySelector("#mobile");
const direccion1Input = document.querySelector("#direccion1");
const direccion2Input = document.querySelector("#direccion2");
const direccion3Input = document.querySelector("#direccion3");
const generoInput = document.querySelector("#genero");
const nacimientoInput = document.querySelector("#nacimiento");
const registroInput = document.querySelector(".registro__date-input");
const horaInput = document.querySelector(".registro__time-input");
const formatDate = (date) => {
    if (!date) {
        return "";
    }
    const [day, month, year] = date.split("/");
    return `${year}-${month}-${day}`;
};
const renderOcrData = (data) => {
    nombreInput.value = data.name || "";
    primerApellidoInput.value = data.firstLastName || "";
    segundoApellidoInput.value = data.secondLastName || "";
    direccion1Input.value = data.addressLine1 || "";
    direccion2Input.value = data.addressLine2 || "";
    direccion3Input.value = data.addressLine3 || "";
    curpInput.value = data.curp || "";
    generoInput.value = data.sex || "";
    nacimientoInput.value = formatDate(data.dateOfBirth);
};
const validateRegistroFormulario = () => {
    const errors = [];
    if (celularInput.value === "") {
        errors.push("El celular no puede ir vacio");
    }

    // SOLO NUMEROS
    if (!/^\d+$/.test(celularInput.value)) {
        errors.push("El celular solo debe contener numeros");
    }
    if (
        nacimientoInput.value !== "" &&
        !/^\d{4}-\d{2}-\d{2}$/.test(nacimientoInput.value)
    ) {
        errors.push("La fecha debe tener el formato aaaa-mm-dd");
    }

    // EXACTAMENTE 10 DIGITOS
    if (celularInput.value.length !== 10) {
        errors.push("El celular debe tener 10 digitos");
    }
    if (nombreInput.value.trim() === "") {
        errors.push("El nombre es obligatorio");
    }
    /* La API también exige CURP; nunca enviar registros incompletos. */
    if (curpInput.value.trim() === "") {
        errors.push("La CURP es obligatoria");
    } else if (!/^[A-Z0-9]{18}$/i.test(curpInput.value.trim())) {
        errors.push("La CURP debe contener 18 caracteres alfanuméricos");
    }
    if (generoInput.value === "") {
        errors.push("El genero no puede ir vacio");
    }
    if (nacimientoInput.value === "") {
        errors.push("La fecha de nacimiento no puede ir vacia");
    }
    if (rfidInputValue.value === "") {
        errors.push("El RFID no puede ir vacio");
    }
    return errors;
};
const registerButton = document.querySelector(".registro__button");
const clearForm = () => {
    nombreInput.value = "";
    primerApellidoInput.value = "";
    segundoApellidoInput.value = "";
    celularInput.value = "";
    direccion1Input.value = "";
    direccion2Input.value = "";
    direccion3Input.value = "";
    curpInput.value = "";
    nacimientoInput.value = "";
    generoInput.selectedIndex = 0; // Regresa al primer option del select
    rfidInputValue.value = "";

    // Limpiar archivos del OCR
    frontFileInput.value = "";
    backFileInput.value = "";
};
let clientIdToReplace = null;
registerButton.addEventListener("click", async (e) => {
    e.preventDefault();
    if (registerButton.disabled) {
        return;
    }
    const errors = validateRegistroFormulario();
    if (errors.length > 0) {
        modal.open(errors[0]);
        return;
    }
    const { today, registerDate, currentTime } = getDateTime();
    registerButton.disabled = true;
    const registeredName = nombreInput.value.trim();
    try {
        const response = await fetch(`${API_URL}/register`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                nombre: nombreInput.value.trim().toUpperCase(),
                primer_apellido: primerApellidoInput.value.trim().toUpperCase(),
                segundo_apellido: segundoApellidoInput.value
                    .trim()
                    .toUpperCase(),
                celular: celularInput.value.trim(),
                direccion_1: direccion1Input.value.trim().toUpperCase(),
                direccion_2: direccion2Input.value.trim().toUpperCase(),
                direccion_3: direccion3Input.value.trim().toUpperCase(),
                curp: curpInput.value.trim().toUpperCase(),
                nacimiento: nacimientoInput.value,
                genero: generoInput.value.trim().toUpperCase(),
                registro: registerDate,
                hora: currentTime,
                card_uid: rfidInputValue.value.trim().toUpperCase(),
                /*
                 * NUEVOS SALDOS
                 */

                balance: 0,
                promotion_balance: 0,
                promotion_withdrawable_balance: 0,
                courtesy_balance: 0,
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            if (data.client) {
                clientIdToReplace = data.client.id;
                registerChangesModal.open(
                    `${data.message}, los datos pertenecen a numero de cliente ${data.client.id}, a nombre de ${data.client.nombre_completo} con tarjeta ${data.client.card_uid} si deseas reemplazar presiona ACEPTAR`,
                );
                return;
            }
            modal.open(data.message || "Error al registrar el cliente");
            return;
        }
        modal.open(
            `Cliente ${registeredName} registrado correctamente. ${data.message || ""}`,
        );
        clearForm();
        updateDateTime();
    } catch (error) {
        console.error(error);
        modal.open(error.message);
    } finally {
        registerButton.disabled = false;
    }
});
const replaceRfidChangesModalButton = document.querySelector(
    "#changesButtonModal",
);
const changesModalInput = document.querySelector("#changesInputModal");
const validateRfidInputReplacement = () => {
    const errors = [];
    if (changesModalInput.value === "") {
        errors.push("El RFID no puede ir vacio");
    }
    if (clientIdToReplace === null) {
        errors.push("El RFID no puede ir vacio");
    }
    return errors;
};
replaceRfidChangesModalButton.addEventListener("click", async (e) => {
    e.preventDefault();
    const errors = validateRfidInputReplacement();
    if (errors.length > 0) {
        modal.open(errors[0]);
        return;
    }
    try {
        const response = await fetch(`${API_URL}/rfid/replace`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                id: clientIdToReplace,
                newRfid: changesModalInput.value.trim(),
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            modal.open(data.message);
            return;
        }
        modal.open("Reemplazo exitoso");
        clearForm();
        updateDateTime();
    } catch (error) {
        console.error(error);
        modal.open(error.message);
    }
});
const rfid = new RfidKeyboard({
    input: rfidInputValue,
    onRead: ({ cardUid }) => {},
});
