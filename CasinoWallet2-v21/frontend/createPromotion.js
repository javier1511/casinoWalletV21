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
const operatingDay = document.querySelector("#promotion-operational-day");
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
        template_only: true,
        valid_from_date: "9999-12-31",
        valid_until_date: "9999-12-31",
        status: "draft",
        delivery_mode: "rule_manual",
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
    promotionPreview.textContent = `${data.name || "Nombre pendiente"} · ${currency.format(data.amount)} por entrega. Configura su vigencia y entrega desde Campañas.`;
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
            body: JSON.stringify({...validation.value,template_only:true}),
        });
        const result = await response.json();
        if (!response.ok) {
            renderErrors(result.fields || {});
            throw new Error(result.message || "No se pudo crear la promoción.");
        }
        promotionStatus.textContent = `Promoción ${result.data.promotion.name} creada correctamente como plantilla en borrador.`;
        promotionAlert.open(
            `${promotionStatus.textContent} Vincúlala y guarda en Campañas para asignarle vigencia, modalidad y estado.`,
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

async function loadOperationalDay() {
    try {
        const response = await apiFetch(`${API_URL}/days/operationDate`);
        const day = await response.json();
        operatingDay.textContent = response.ok && day.business_date
            ? `Día operativo abierto: ${day.business_date}. Esta plantilla adquirirá su vigencia y estado al guardarse en Campañas.`
            : "No hay un día operativo abierto. Esta plantilla adquirirá su vigencia y estado al guardarse en Campañas.";
    } catch {
        operatingDay.textContent = "No fue posible consultar el día operativo.";
    }
}
loadOperationalDay();
