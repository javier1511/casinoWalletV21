import { validateReportDates } from "./ReportFilters.js";
import "./PageSession.js";
import { apiFetch } from "./ApiFetch.js";
import renderMenu from "./menuItems.js";
import Auth from "./Auth.js";
import { API_URL } from "./config.js";
new Auth().protectPage();
renderMenu(document.querySelector(".menu-container"));
const status = document.getElementById("report-status");
const money = (cents) => {
    return new Intl.NumberFormat("es-MX", {
        style: "currency",
        currency: "MXN",
    }).format(cents / 100);
};
const filterIds = ["from", "to", "sessionId", "machineId", "clientId"];
const params = () => {
    const search = new URLSearchParams();
    for (const id of filterIds) {
        const value = document.getElementById(id).value.trim();
        if (value) {
            search.set(id, value);
        }
    }
    return search;
};
const cell = (value) => {
    const td = document.createElement("td");
    td.textContent = String(value ?? "");
    return td;
};
async function loadReportData() {
    const dateError = validateReportDates(
        document.getElementById("from").value,
        document.getElementById("to").value,
    );
    if (dateError) {
        status.textContent = dateError;
        return;
    }
    status.textContent = "Consultando compensaciones...";
    try {
        const response = await apiFetch(
            `${API_URL}/recovery/compensations?${params()}`,
        );
        const data = await response.json();
        if (!response.ok || !data.ok) {
            throw new Error(data.message || "No se pudo obtener el reporte");
        }
        const report = data.data;
        document.getElementById("report-count").textContent = String(
            report.count,
        );
        document.getElementById("report-total").textContent = money(
            report.totalAmountCents,
        );
        const tbody = document.getElementById("report-rows");
        tbody.replaceChildren();
        for (const row of report.rows) {
            const tr = document.createElement("tr");
            const columns = [
                row.businessDate,
                row.sessionId,
                row.machineId,
                row.clientId,
                money(row.amountCents),
                row.concept,
                money(row.balanceBeforeCents),
                money(row.balanceAfterCents),
                `${row.proposedBy || row.createdBy} / ${row.approvedByName || row.approvedBy}`,
                row.resolutionId,
                row.originalTransactionId,
                new Date(row.createdAt).toLocaleString("es-MX"),
            ];
            for (const value of columns) {
                tr.appendChild(cell(value));
            }
            tbody.appendChild(tr);
        }
        status.textContent = report.truncated
            ? `Se muestran ${report.shown} de ${report.count} registros. Filtra por día operativo para un CSV completo.`
            : `${report.count} compensaciones registradas. Resultado SAS original: no demostrado.`;
    } catch (error) {
        status.textContent = error.message;
    }
}
document.getElementById("report-filters").addEventListener("submit", (e) => {
    e.preventDefault();
    loadReportData();
});
document.getElementById("export-csv").addEventListener("click", () => {
    const dateError = validateReportDates(
        document.getElementById("from").value,
        document.getElementById("to").value,
    );
    if (dateError) {
        status.textContent = dateError;
        return;
    }
    window.location.href = `${API_URL}/recovery/compensations.csv?${params()}`;
});
status.textContent = "Selecciona las fechas operativas y presiona Consultar.";
