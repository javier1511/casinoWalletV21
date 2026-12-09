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
import { authorizeAdministrator } from "./AdminAuthorization.js";
import RfidKeyboard from "./RfidKeyboard.js";
import { parseCurp } from "./CurpCalculator.js";
const modal = new Modal();
const registerChangesModal = new ChangesModal({
    idInput: "changesInputModal",
    IdButton: "changesButtonModal",
    inputPlaceholder: "ESCANEA LA TARJETA NUEVA",
    inputContainerClassName: "input__container_changes-modal",
    inputClassName: "changes__modal-input",
});
const getDateTime = () => {
    const now = new Date();
    const today = now.toLocaleDateString("en-GB", {
        timeZone: "America/Mexico_City",
    });
    const registerDate = now.toLocaleDateString("sv-SE", {
        timeZone: "America/Mexico_City",
    });
    const currentTime = now.toLocaleTimeString("es-MX", {
        hour12: false,
        timeZone: "America/Mexico_City",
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
const identificacionEmailClass = new Inputs({
    type: "email",
    placeholder: "correo@ejemplo.com",
    labelTextContent: "Correo electrónico",
    id: "email",
});
identificacionEmailClass.render(identificacionInputsBirthContainer);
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
    parraf: "Identificación oficial (IdentiFlow)",
    className: "registro__OCR-title",
});
ocrTitle.render(ocrTitleContainer);
const ocrStatusContainer = document.createElement("div");
ocrStatusContainer.className = "registro__ocr-status";
ocrStatusContainer.hidden = true;
document.querySelector(".registro__OCR-container")?.appendChild(ocrStatusContainer);

/* =========================================================
   SESIONES POPUP DE CAPTURA INE (IdentiFlow :3000)
========================================================= */
const ineSessionStartButton = document.querySelector("#ineSessionStartButton");
const ineSessionLiveBar = document.querySelector("#ineSessionLiveBar");
const ineSessionLiveText = document.querySelector("#ineSessionLiveText");
const ineSessionReopenButton = document.querySelector("#ineSessionReopenButton");
const ineSessionCheckButton = document.querySelector("#ineSessionCheckButton");
const ineSessionCancelButton = document.querySelector("#ineSessionCancelButton");

const buildCenteredPopupFeatures = (preferredWidth = 560, preferredHeight = 780) => {
    const availW = window.screen?.availWidth || 1280;
    const availH = window.screen?.availHeight || 900;
    const availLeft = window.screen?.availLeft ?? 0;
    const availTop = window.screen?.availTop ?? 0;

    const width = Math.min(preferredWidth, Math.max(360, availW - 40));
    const height = Math.min(preferredHeight, Math.max(480, availH - 60));

    const parentLeft = window.screenX ?? window.screenLeft ?? availLeft;
    const parentTop = window.screenY ?? window.screenTop ?? availTop;
    const parentW = window.outerWidth || window.innerWidth || availW;
    const parentH = window.outerHeight || window.innerHeight || availH;

    const rawLeft = Math.round(parentLeft + (parentW - width) / 2);
    const rawTop = Math.round(parentTop + (parentH - height) / 2);

    const left = Math.max(
        availLeft,
        Math.min(rawLeft, availLeft + Math.max(0, availW - width)),
    );
    const top = Math.max(
        availTop,
        Math.min(rawTop, availTop + Math.max(0, availH - height)),
    );

    return {
        width,
        height,
        left,
        top,
        features: `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    };
};

const openCenteredCapturePopup = (url) => {
    const { left, top, width, height, features } = buildCenteredPopupFeatures(560, 780);
    const popup = window.open(url, "IdentiFlowSesion", features);
    try {
        if (popup && !popup.closed) {
            popup.resizeTo?.(width, height);
            popup.moveTo?.(left, top);
            popup.focus?.();
        }
    } catch {
        // Ignorar si la ventana ya navega en otro origen
    }
    return popup;
};
const STEP_LABELS = {
    PENDIENTE_FRENTE: "Esperando captura del anverso (frente) del INE…",
    PENDIENTE_REVERSO: "Anverso capturado · Esperando reverso del INE…",
    COMPLETADO: "Captura completada · Confirmando resultado oficial…",
    CANCELADO: "Captura cancelada por el usuario.",
    EXPIRADO: "La sesión de captura expiró. Inicia una nueva sesión.",
};

let activeCaptureSession = null;
let capturePopupRef = null;
let popupWatcherTimer = null;

const stopPopupWatcher = () => {
    if (popupWatcherTimer) {
        clearInterval(popupWatcherTimer);
        popupWatcherTimer = null;
    }
};

const closeCapturePopup = () => {
    try {
        if (capturePopupRef && !capturePopupRef.closed) {
            capturePopupRef.close();
        }
    } catch {
        // Ignorar errores cross-origin al cerrar
    }
    capturePopupRef = null;
};

const setSessionLiveMessage = (message, { show = true, state = "info" } = {}) => {
    if (!ineSessionLiveBar || !ineSessionLiveText) return;
    ineSessionLiveBar.hidden = !show;
    ineSessionLiveBar.dataset.state = state;
    ineSessionLiveText.textContent = message || "";
};

const clearActiveCaptureSession = ({ hideBar = true } = {}) => {
    stopPopupWatcher();
    closeCapturePopup();
    activeCaptureSession = null;
    if (hideBar) {
        setSessionLiveMessage("", { show: false });
    }
};

const formatStepLabel = (payload = {}) => {
    const estado = String(payload.estado || "").toUpperCase();
    if (STEP_LABELS[estado]) return STEP_LABELS[estado];
    const lado = payload.lado === "trasero" || payload.lado === "reverso"
        ? "reverso"
        : payload.lado === "frontal" || payload.lado === "frente"
          ? "anverso"
          : payload.lado;
    if (lado) {
        return `Paso capturado (${lado})${estado ? ` · ${estado}` : ""}.`;
    }
    return "Captura en progreso en la ventana de IdentiFlow…";
};

const confirmIdentiflowSessionResult = async (sessionId, { silentIfPending = false } = {}) => {
    if (!sessionId) return false;
    if (activeCaptureSession?.confirming) return false;
    if (activeCaptureSession) {
        activeCaptureSession.confirming = true;
    }
    if (ineSessionCheckButton) ineSessionCheckButton.disabled = true;
    setSessionLiveMessage("Confirmando resultado oficial con IdentiFlow…", { show: true, state: "info" });

    try {
        const response = await fetch(
            `${API_URL}/ocr/sessions/${encodeURIComponent(sessionId)}/result`,
            { method: "GET" },
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            if (response.status === 410 || response.status === 404) {
                clearActiveCaptureSession({ hideBar: false });
                setSessionLiveMessage(
                    data.message || "La sesión de captura expiró o no existe. Inicia una nueva captura.",
                    { show: true, state: "warn" },
                );
                return false;
            }
            throw new Error(data.message || "No se pudo confirmar la sesión de captura INE.");
        }

        if (!data.completed) {
            const estado = data.sesion?.estado || "PENDIENTE";
            if (!silentIfPending) {
                setSessionLiveMessage(
                    `Sesión aún en curso (${estado}). Completa la captura en la ventana de IdentiFlow y vuelve a consultar.`,
                    { show: true, state: "info" },
                );
            }
            return false;
        }

        renderIdentiflowOcrData(data, activeCaptureSession?.completedDatos || null);
        clearActiveCaptureSession({ hideBar: true });
        return true;
    } catch (error) {
        console.error("[IDENTIFLOW SESSION RESULT]", error);
        setSessionLiveMessage(
            error.message || "Error al consultar el resultado en IdentiFlow.",
            { show: true, state: "error" },
        );
        return false;
    } finally {
        if (activeCaptureSession) {
            activeCaptureSession.confirming = false;
        }
        if (ineSessionCheckButton) ineSessionCheckButton.disabled = false;
    }
};

const startPopupWatcher = (sessionId) => {
    stopPopupWatcher();
    popupWatcherTimer = setInterval(async () => {
        if (!activeCaptureSession || activeCaptureSession.sessionId !== sessionId) {
            stopPopupWatcher();
            return;
        }
        if (capturePopupRef && capturePopupRef.closed) {
            stopPopupWatcher();
            const completed = await confirmIdentiflowSessionResult(sessionId, {
                silentIfPending: true,
            });
            if (!completed && activeCaptureSession?.sessionId === sessionId) {
                setSessionLiveMessage(
                    "Ventana de captura cerrada antes de finalizar. Puedes reabrirla o consultar el resultado.",
                    { show: true, state: "warn" },
                );
            }
        }
    }, 1000);
};

window.addEventListener("message", async (ev) => {
    if (!activeCaptureSession) return;
    if (ev.origin !== activeCaptureSession.popupOrigin) return;
    const msg = ev.data;
    if (!msg || msg.source !== "identiflow-session") return;
    if (msg.sessionId && msg.sessionId !== activeCaptureSession.sessionId) return;

    if (msg.type === "identiflow:session.ready") {
        setSessionLiveMessage(
            "Ventana de captura lista. Toma la foto del anverso y luego el reverso del INE.",
            { show: true, state: "info" },
        );
        return;
    }

    if (msg.type === "identiflow:session.step") {
        setSessionLiveMessage(formatStepLabel(msg.payload), {
            show: true,
            state: "info",
        });
        return;
    }

    if (msg.type === "identiflow:session.completed") {
        const targetId = msg.sessionId || activeCaptureSession.sessionId;
        if (msg.payload?.datos && typeof msg.payload.datos === "object") {
            activeCaptureSession.completedDatos = msg.payload.datos;
        }
        await confirmIdentiflowSessionResult(targetId, { silentIfPending: false });
        return;
    }

    if (msg.type === "identiflow:session.cancelled") {
        clearActiveCaptureSession({ hideBar: false });
        setSessionLiveMessage("Captura cancelada por el usuario.", {
            show: true,
            state: "warn",
        });
        return;
    }

    if (msg.type === "identiflow:session.expired" || msg.type === "identiflow:session.error") {
        const detail = msg.payload?.message || msg.payload?.error;
        clearActiveCaptureSession({ hideBar: false });
        setSessionLiveMessage(
            detail || "La sesión de captura finalizó con error o expiró. Inicia una nueva captura.",
            { show: true, state: "error" },
        );
    }
});

ineSessionStartButton?.addEventListener("click", async (event) => {
    event.preventDefault();
    if (ineSessionStartButton.disabled) return;
    ineSessionStartButton.disabled = true;
    const originalText = ineSessionStartButton.textContent;
    ineSessionStartButton.textContent = "Iniciando sesión…";

    // Abre el popup centrado y sincrónicamente dentro del clic para evitar bloqueo de popups del navegador.
    const placeholderPopup = openCenteredCapturePopup("about:blank");
    try {
        if (placeholderPopup && placeholderPopup.document) {
            placeholderPopup.document.title = "Iniciando captura INE · IdentiFlow";
            placeholderPopup.document.body.style.margin = "0";
            placeholderPopup.document.body.innerHTML =
                '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;padding:24px;color:#1f3347;text-align:center;">Iniciando sesión segura de captura INE…</div>';
        }
    } catch {
        // Si ya estaba en otro origen, continuar al asignar sessionUrl
    }

    try {
        const response = await fetch(`${API_URL}/ocr/sessions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                parentOrigin: window.location.origin,
            }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.sessionUrl || !data.sessionId) {
            try {
                placeholderPopup?.close();
            } catch {
                // ignore
            }
            modal.open(
                data.message ||
                    "No se pudo iniciar la sesión de captura INE en IdentiFlow.",
            );
            return;
        }

        const popupOrigin = data.popupOrigin || new URL(data.sessionUrl).origin;
        activeCaptureSession = {
            sessionId: data.sessionId,
            sessionUrl: data.sessionUrl,
            popupOrigin,
            expiresAt: data.expiresAt || null,
            externalRef: data.externalRef || null,
            confirming: false,
        };

        if (placeholderPopup && !placeholderPopup.closed) {
            capturePopupRef = placeholderPopup;
            capturePopupRef.location.href = data.sessionUrl;
            capturePopupRef.focus?.();
        } else {
            capturePopupRef = openCenteredCapturePopup(data.sessionUrl);
        }

        if (!capturePopupRef) {
            setSessionLiveMessage(
                "El navegador bloqueó la ventana emergente. Permite popups para este sitio y pulsa «Reabrir ventana».",
                { show: true, state: "warn" },
            );
        } else {
            setSessionLiveMessage(
                STEP_LABELS[data.estado] ||
                    "Sesión iniciada. Sigue las instrucciones en la ventana de IdentiFlow.",
                { show: true, state: "info" },
            );
            startPopupWatcher(data.sessionId);
        }
    } catch (error) {
        try {
            placeholderPopup?.close();
        } catch {
            // ignore
        }
        console.error("[IDENTIFLOW SESSION CREATE]", error);
        modal.open(error.message || "Error al conectar con IdentiFlow.");
    } finally {
        ineSessionStartButton.disabled = false;
        ineSessionStartButton.textContent = originalText;
    }
});

ineSessionReopenButton?.addEventListener("click", () => {
    if (!activeCaptureSession?.sessionUrl) return;
    if (capturePopupRef && !capturePopupRef.closed) {
        capturePopupRef.focus?.();
        return;
    }
    capturePopupRef = openCenteredCapturePopup(activeCaptureSession.sessionUrl);
    if (capturePopupRef) {
        setSessionLiveMessage(
            "Ventana reabierta. Continúa la captura del INE en IdentiFlow.",
            { show: true, state: "info" },
        );
        startPopupWatcher(activeCaptureSession.sessionId);
    } else {
        setSessionLiveMessage(
            "Permite ventanas emergentes en tu navegador para abrir la captura de IdentiFlow.",
            { show: true, state: "warn" },
        );
    }
});

ineSessionCheckButton?.addEventListener("click", async () => {
    if (!activeCaptureSession?.sessionId) return;
    await confirmIdentiflowSessionResult(activeCaptureSession.sessionId, {
        silentIfPending: false,
    });
});

ineSessionCancelButton?.addEventListener("click", () => {
    clearActiveCaptureSession({ hideBar: true });
});
const ocrDataContainer = document.querySelector(".registro__inputs-container");
const curpInput = document.querySelector("#curp");
const nombreInput = document.querySelector("#nombre");
const primerApellidoInput = document.querySelector("#primerApellido");
const segundoApellidoInput = document.querySelector("#segundoApellido");
const celularInput = document.querySelector("#mobile");
const emailInput = document.querySelector("#email");
const direccion1Input = document.querySelector("#direccion1");
const direccion2Input = document.querySelector("#direccion2");
const direccion3Input = document.querySelector("#direccion3");
const generoInput = document.querySelector("#genero");
const nacimientoInput = document.querySelector("#nacimiento");
const registroInput = document.querySelector(".registro__date-input");
const horaInput = document.querySelector(".registro__time-input");
const curpHint = document.createElement("p");
curpHint.className = "registro__curp-hint";
curpHint.hidden = true;
curpInput.parentElement?.appendChild(curpHint);

const applyCurpCalculationToForm = ({ forceOverwrite = false } = {}) => {
    const parsed = parseCurp(curpInput.value);
    if (!parsed.formatoValido) {
        if (curpInput.value.trim().length >= 18) {
            curpHint.hidden = false;
            curpHint.dataset.state = "warn";
            curpHint.textContent = "CURP con formato no válido; verifica los 18 caracteres.";
        } else {
            curpHint.hidden = true;
            curpHint.textContent = "";
        }
        return parsed;
    }
    curpInput.value = parsed.clave;
    if (parsed.fechaNacimiento && (forceOverwrite || !nacimientoInput.value)) {
        nacimientoInput.value = parsed.fechaNacimiento;
        nacimientoInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (parsed.genero && (forceOverwrite || !generoInput.value)) {
        generoInput.value = parsed.genero;
        generoInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const genderLabel = parsed.genero === "M" ? "Masculino" : parsed.genero === "F" ? "Femenino" : "Sin definir";
    curpHint.hidden = false;
    curpHint.dataset.state = parsed.digitoVerificadorValido ? "ok" : "warn";
    curpHint.textContent = `CURP · Nac.: ${parsed.fechaNacimiento} · ${genderLabel} · ${parsed.entidadNombre} · Dígito RENAPO: ${parsed.digitoVerificadorValido ? "válido" : "revisar"}`;
    return parsed;
};

curpInput.addEventListener("change", () => applyCurpCalculationToForm({ forceOverwrite: false }));
curpInput.addEventListener("input", () => {
    if (curpInput.value.trim().length === 18) {
        applyCurpCalculationToForm({ forceOverwrite: false });
    } else if (!curpInput.value.trim()) {
        curpHint.hidden = true;
        curpHint.textContent = "";
    }
});

const renderIdentiflowStatus = (identiflow) => {
    ocrStatusContainer.replaceChildren();
    if (!identiflow) {
        ocrStatusContainer.hidden = true;
        return;
    }
    ocrStatusContainer.hidden = false;
    const sesion = identiflow.sesion || null;
    const title = document.createElement("strong");
    title.textContent = sesion
        ? "IdentiFlow · Sesión de captura INE completada"
        : "IdentiFlow · INE frontal y trasero procesados";
    ocrStatusContainer.appendChild(title);

    const curpInfo = identiflow.curp || {};
    const origenLabels = {
        ocr_frontal: "OCR frontal",
        ocr_trasero: "OCR trasero",
        calculado: "Calculado automáticamente",
        ausente: "No detectado",
    };
    const metaParts = [];
    if (sesion?.folio) metaParts.push(`Folio KYC: ${sesion.folio}`);
    metaParts.push(
        `CURP (${origenLabels[curpInfo.origen] || "OCR"}): ${curpInfo.clave || "—"}`,
    );
    if (identiflow.rfc) metaParts.push(`RFC: ${identiflow.rfc}`);
    if (curpInfo.entidadNombre) metaParts.push(`Entidad: ${curpInfo.entidadNombre}`);
    if (identiflow.vigencia) metaParts.push(`Vigencia: ${identiflow.vigencia}`);
    if (identiflow.cic) metaParts.push(`CIC: ${identiflow.cic}`);
    if (identiflow.ocrNumero) metaParts.push(`OCR reverso: ${identiflow.ocrNumero}`);
    if (sesion) {
        metaParts.push(
            `INE archivada en IdentiFlow: ${sesion.ineArchivada ? "Sí" : "No"}`,
        );
    }
    if (identiflow.autenticidad?.disponible) metaParts.push("Validación cruzada: verificada");

    const summary = document.createElement("p");
    summary.textContent = metaParts.join(" · ");
    ocrStatusContainer.appendChild(summary);

    const warnings = Array.isArray(identiflow.advertencias) ? identiflow.advertencias : [];
    if (warnings.length > 0) {
        const list = document.createElement("ul");
        list.className = "registro__ocr-warnings";
        for (const msg of warnings) {
            const li = document.createElement("li");
            li.textContent = msg;
            list.appendChild(li);
        }
        ocrStatusContainer.appendChild(list);
    }
};

const renderIdentiflowOcrData = (data, fallbackDatos = null) => {
    const cliente = data?.cliente || {};
    const extra = fallbackDatos && typeof fallbackDatos === "object" ? fallbackDatos : {};
    const direccion1 = cliente.direccion_1 || extra.direccionLinea1 || extra.direccion_1 || "";
    const direccion2 = cliente.direccion_2 || extra.direccionLinea2 || extra.direccion_2 || "";
    const direccion3 = cliente.direccion_3 || extra.direccionLinea3 || extra.direccion_3 || "";
    const rawCel = String(cliente.celular || extra.celular || "").replace(/\D/g, "");
    const celular = rawCel.length === 12 && rawCel.startsWith("52") ? rawCel.slice(2) : rawCel;

    nombreInput.value = cliente.nombre || "";
    primerApellidoInput.value = cliente.primer_apellido || "";
    segundoApellidoInput.value = cliente.segundo_apellido || "";
    direccion1Input.value = direccion1;
    direccion2Input.value = direccion2;
    direccion3Input.value = direccion3;
    if (celular && celularInput) {
        celularInput.value = celular;
    }
    curpInput.value = cliente.curp || "";
    if (cliente.nacimiento) {
        nacimientoInput.value = cliente.nacimiento;
        nacimientoInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (cliente.genero) {
        generoInput.value = cliente.genero;
        generoInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
    applyCurpCalculationToForm({ forceOverwrite: !cliente.nacimiento || !cliente.genero });
    renderIdentiflowStatus(data?.identiflow);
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
    const emailValue = emailInput.value.trim();
    if (!emailValue) {
        errors.push("El correo electrónico es obligatorio");
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
        errors.push("Ingresa un correo electrónico válido");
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
    emailInput.value = "";
    direccion1Input.value = "";
    direccion2Input.value = "";
    direccion3Input.value = "";
    curpInput.value = "";
    nacimientoInput.value = "";
    generoInput.selectedIndex = 0; // Regresa al primer option del select
    rfidInputValue.value = "";

    // Limpiar sesión y estado de IdentiFlow
    clearActiveCaptureSession({ hideBar: true });
    ocrStatusContainer.hidden = true;
    ocrStatusContainer.replaceChildren();
    curpHint.hidden = true;
    curpHint.textContent = "";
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
                email: emailInput.value.trim().toLowerCase(),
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
        errors.push("El id del cliente no puede ir vacio");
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
                id: clientIdToReplace,
                newRfid: changesModalInput.value.trim(),
            }),
        });
        const data = await response.json();
        if (!response.ok) {
            modal.open(data.message);
            return;
        }
        registerChangesModal.close();
        modal.open("Reemplazo exitoso");
        clearForm();
        updateDateTime();
    } catch (error) {
        console.error(error);
        modal.open(error.message);
    } finally {
        replaceRfidChangesModalButton.disabled = false;
    }
});
const rfid = new RfidKeyboard({
    input: rfidInputValue,
    onRead: ({ cardUid }) => {},
});
