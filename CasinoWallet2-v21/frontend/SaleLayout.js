import DetailsModal from "./DetailsModal.js";
// Agrupa datos secundarios sin reemplazar Inputs, el formulario ni sus referencias.
let customerSummary;
const money = (value) => {
    return Number(value || 0).toLocaleString("es-MX", {
        style: "currency",
        currency: "MXN",
    });
};
export function resetCustomerSummary() {
    if (!customerSummary) {
        return;
    }
    customerSummary.replaceChildren();
    customerSummary.textContent =
        "Busca al cliente antes de registrar la venta.";
}
export function updateCustomerSummary(client) {
    if (!customerSummary) {
        return;
    }
    customerSummary.replaceChildren();
    const name = document.createElement("strong");
    name.textContent = [
        client.nombre,
        client.primer_apellido,
        client.segundo_apellido,
    ]
        .filter(Boolean)
        .join(" ");
    const balance = document.createElement("p");
    balance.textContent = `Saldo en cartera: ${money(client.balance)}`;
    customerSummary.append(name, balance);
    if (client.balance_wagering?.enabled) {
        const pending = document.createElement("p");
        pending.textContent = `Wagering pendiente: ${money(client.balance_wagering.pendingCents / 100)}`;
        customerSummary.append(pending);
    }
}
export function initializeSaleLayout() {
    const sales = document.querySelector(".ventas");
    const amounts = document.querySelector(".ventas__amounts-container");
    const operational = document.querySelector(
        ".ventas__operational-container",
    );
    if (!sales || !amounts || !operational) {
        return;
    }
    sales.insertBefore(amounts, operational);
    const details = document.createElement("div");
    const operationalModal = new DetailsModal();
    details.className = "sales-operation-detail";
    const summary = document.createElement("button");
    summary.type = "button";
    summary.textContent = "Día operativo y datos de caja";
    operational.before(details);
    details.appendChild(summary);
    operationalModal.content.appendChild(operational);
    summary.addEventListener("click", () => {
        return operationalModal.open("Día operativo y caja", operational);
    });
    const client = document.querySelector(".ventas__client-fetch-container");
    const clientDetails = document.createElement("div");
    const clientModal = new DetailsModal();
    clientDetails.className = "sales-client-detail";
    const clientHeading = document.createElement("button");
    clientHeading.type = "button";
    clientHeading.textContent = "Ver datos completos del cliente";
    customerSummary = document.createElement("div");
    customerSummary.className = "sales-customer-summary";
    customerSummary.textContent =
        "Busca al cliente antes de registrar la venta.";
    client.before(customerSummary, clientDetails);
    clientDetails.appendChild(clientHeading);
    clientModal.content.appendChild(client);
    clientHeading.addEventListener("click", () => {
        return clientModal.open("Datos del cliente", client);
    });
    const nativeEntry = window.matchMedia(
        "(max-width: 1050px), (pointer: coarse)",
    );
    const updateEntryMode = () => {
        for (const input of amounts.querySelectorAll("input")) {
            input.inputMode = "decimal";
            input.readOnly = input.id === "promocionInput" || (input.id !== "fondoInput" && !nativeEntry.matches);
            input.autocomplete = "off";
        }
    };
    updateEntryMode();
    nativeEntry.addEventListener("change", updateEntryMode);
}
