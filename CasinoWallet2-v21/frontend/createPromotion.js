import "./PageSession.js";
import renderMenu from "./menuItems.js";
import Modal from "./AlertModal.js";
import InputHelp from "./InputHelp.js";
import CurrencyFormatter from "./CurrencyFormatter.js";
import { apiFetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { validatePromotion } from "./PromotionInput.js";

/* ELEMENTOS Y COMPONENTES DE LA PÁGINA */
renderMenu(document.querySelector(".menu-container"));
const promotionForm = document.querySelector("#promotion-form");
const promotionStatus = document.querySelector("#page-status");
const promotionPreview = document.querySelector("#preview");
const submitButton = document.querySelector("#submit");
const promotionAlert = new Modal();
const currency = new CurrencyFormatter();
let saving = false;

/* Las ayudas explican decisiones de negocio; los campos de fecha empiezan vacíos. */
const promotionHelp = {
    name: {
        title: "Nombre",
        description:
            "Nombre con el que caja y el cliente reconocerán el beneficio.",
        example: "Ejemplo: Bono de bienvenida de $100.",
    },
    amount: {
        title: "Importe",
        description:
            "Capital promocional de cada entrega. Crear la campaña no acredita dinero.",
        example: "100.00 entrega $100 de promoción cuando se active.",
    },
    valid_from_date: {
        title: "Inicio",
        description:
            "Primer día operativo en el que se permite otorgar el beneficio. La madrugada pertenece al día operativo que siga abierto.",
    },
    valid_until_date: {
        title: "Fin",
        description:
            "Último día operativo de la campaña. Sin hora final, vence cuando se cierre esa jornada. Cada entrega conserva este mismo vencimiento.",
    },
    valid_from_time: {
        title: "Hora inicial",
        description:
            "Hora local a partir de la cual inicia la campaña en su primera jornada. Los horarios repetidos de entrega se configuran en Reglas.",
    },
    valid_until_time: {
        title: "Hora final",
        description:
            "Hora local de vencimiento en la última jornada. Si cae después de medianoche respecto a su apertura, corresponde a esa madrugada.",
    },
    delivery_mode: {
        title: "Entrega",
        description:
            "Por operador: el empleado otorga. Por regla con confirmación: la regla reserva el beneficio y el empleado confirma. Automática por regla: se otorga al cumplir las condiciones.",
        example:
            "Una regla puede entregar este beneficio después de cada depósito válido de $100.",
    },
    auto_activate: {
        title: "Asignar y activar",
        description:
            "Asignar registra el beneficio. Activar acredita su saldo una sola vez. La activación espera si existe otra promoción activa o una sesión en máquina.",
    },
    forfeit_winnings_on_expiration: {
        title: "Ganancias al vencer",
        description:
            "Define el tratamiento de las ganancias que sigan bloqueadas al terminar la campaña. Conservarlas no las convierte automáticamente en saldo cobrable; quedan identificadas para resolución.",
    },
    status: {
        title: "Estado",
        description:
            "Borrador e inactiva no permiten nuevas entregas. Activa habilita la campaña dentro de su vigencia; por regla también necesita una regla activa.",
    },
    description: {
        title: "Descripción",
        description:
            "Explicación opcional para reconocer el beneficio. Categorías, clientes nuevos, días, horarios y límites se configuran en la regla.",
    },
};
Object.entries(promotionHelp).forEach(([field, content]) => {
    const help = new InputHelp(content);
    help.render(promotionForm.elements[field]);
});

/* Lee cada campo explícitamente; no mezcla datos de controles auxiliares. */
/* =========================================================
   LEER LA CAMPAÑA DEL FORMULARIO
   Devuelve un objeto con los campos explícitos de la campaña. Convierte las
   banderas del select a números y conserva las fechas que escribió el operador.
   Categorías, días y límites no se añaden aquí: pertenecen a las reglas.
========================================================= */
const getPromotionData = () => {
    const fields = promotionForm.elements;
    return {
        name: fields.name.value,
        amount: fields.amount.value,
        description: fields.description.value,
        valid_from_date: fields.valid_from_date.value,
        valid_until_date: fields.valid_until_date.value,
        valid_from_time: fields.valid_from_time.value,
        valid_until_time: fields.valid_until_time.value,
        delivery_mode: fields.delivery_mode.value,
        auto_activate: Number(fields.auto_activate.value),
        forfeit_winnings_on_expiration: Number(
            fields.forfeit_winnings_on_expiration.value,
        ),
        status: fields.status.value,
    };
};
/* =========================================================
   MOSTRAR VALIDACIONES JUNTO A SUS CAMPOS
   Recibe los errores del validador. Limpia mensajes anteriores y coloca el mensaje
   en el contenedor data-error correspondiente; no modifica los valores escritos.
========================================================= */
const renderErrors = (errors) => {
    promotionForm.querySelectorAll("[data-error]").forEach((element) => {
        const field = element.dataset.error;
        element.textContent = errors[field] || "";
        promotionForm.elements[field].setAttribute(
            "aria-invalid",
            Boolean(errors[field]),
        );
    });
};
/* =========================================================
   ACTUALIZAR EL RESUMEN DE LA CAMPAÑA
   Lee nombre e importe del formulario y muestra una descripción previa. Es una
   ayuda visual: no crea la promoción ni acredita saldo al cliente.
========================================================= */
const renderPromotionPreview = () => {
    const data = getPromotionData();
    promotionPreview.textContent = `${data.name || "Nombre pendiente"} · ${currency.format(data.amount)} por entrega. Vigencia: ${data.valid_from_date || "inicio pendiente"} a ${data.valid_until_date || "fin pendiente"}.`;
};
promotionForm.addEventListener("input", renderPromotionPreview);
promotionForm.addEventListener("change", renderPromotionPreview);
promotionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) {
        return;
    }
    const validation = validatePromotion(getPromotionData());
    renderErrors(validation.errors);
    if (!validation.valid) {
        promotionAlert.open(Object.values(validation.errors)[0]);
        return;
    }
    saving = true;
    submitButton.disabled = true;
    try {
        const response = await apiFetch(`${API_URL}/promotions`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(validation.value),
        });
        const result = await response.json();
        if (!response.ok) {
            renderErrors(result.fields || {});
            throw new Error(result.message || "No se pudo crear la promoción.");
        }
        promotionStatus.textContent = `Promoción ${result.data.promotion.name} creada correctamente.`;
        promotionAlert.open(
            `${promotionStatus.textContent} ${validation.value.delivery_mode === "operator" ? "Disponible para entrega por operador dentro de su vigencia." : "Configura su entrega en Reglas."}`,
        );
        promotionForm.reset();
        renderPromotionPreview();
    } catch (error) {
        promotionStatus.textContent = error.message;
        promotionAlert.open(error.message);
    } finally {
        saving = false;
        submitButton.disabled = false;
    }
});
renderPromotionPreview();
