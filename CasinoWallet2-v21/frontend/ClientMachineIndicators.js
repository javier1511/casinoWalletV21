import CurrencyFormatter from "./CurrencyFormatter.js";
import NumberFormatter from "./NumberFormatter.js";
import { duration } from "./ReportFilters.js";

const currency = new CurrencyFormatter();
const number = new NumberFormatter();
const verifiedNumber = value =>
    value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

function average(total, count) {
    return verifiedNumber(total) && verifiedNumber(count) && Number(count) > 0
        ? Number(total) / Number(count)
        : null;
}

function measuredDescription(measured, completed) {
    if (!verifiedNumber(measured) || !verifiedNumber(completed)) {
        return "Cobertura de lectura sin verificar";
    }
    if (Number(completed) === 0) return "Sin sesiones completadas";
    return `${number.format(measured)} de ${number.format(completed)} sesiones completadas con medición`;
}

/* El resumen se calcula con los totales de TODO el filtro, nunca con las
   filas de la página ni con el ranking. No estima giros o tiempo ausentes. */
export function clientMachineKpiGroups(report = {}) {
    const totals = report.summary ?? {};
    const durationCoverage = measuredDescription(totals.duration_measured_sessions, totals.completed);
    return [
        {
            title: "Actividad y estado de sesiones",
            cards: [
                ["Pares cliente/máquina", number.format(report.total), "Combinaciones distintas en todo el filtro"],
                ["Clientes únicos", number.format(totals.clients), "Sin duplicar clientes entre máquinas"],
                ["Máquinas con sesiones", number.format(totals.historical_machines), "En todo el filtro"],
                ["Días operativos del filtro", number.format(totals.days), "Días distintos con sesiones registradas"],
                ["Sesiones", number.format(totals.sessions), "En todo el filtro"],
                ["Sesiones activas del filtro", number.format(totals.active), "Con estado activo; no confirma presencia en sala"],
                ["Sesiones completadas", number.format(totals.completed), "Con cierre completado"],
                ["Sin liquidar", number.format(totals.unsettled), "Sin cierre completado; incluye activas y canceladas"],
                ["Sesiones en revisión", number.format(totals.review), "Con expediente financiero pendiente de revisión"],
            ],
        },
        {
            title: "Importes registrados",
            cards: [
                ["Cargado en máquinas", currency.format(totals.loaded), "Carga de todas las carteras; no equivale a depósitos de caja"],
                ["Apostado confirmado", currency.format(totals.wagered), "Coin in de sesiones completadas"],
                ["Premios confirmados", currency.format(totals.won), "Coin out de sesiones completadas"],
                ["Resultado del casino", currency.format(totals.net), "Resultado confirmado de sesiones completadas"],
                ["Devuelto desde máquinas", currency.format(totals.returned), "Importe recuperado al cerrar; no equivale a un pago en caja"],
                ["Carga pendiente", currency.format(totals.pending), "Importes pendientes de confirmación"],
                ["Apostado promedio por cierre", currency.format(average(totals.wagered, totals.completed)), "Total confirmado dividido entre sesiones completadas"],
            ],
        },
        {
            title: "Mediciones y cobertura de datos",
            cards: [
                ["Giros registrados", number.format(totals.games), measuredDescription(totals.games_measured_sessions, totals.completed)],
                ["Tiempo de sesiones cerradas", duration(totals.play_time_seconds), durationCoverage],
                ["Duración promedio verificable", duration(average(totals.play_time_seconds, totals.duration_measured_sessions)), durationCoverage],
            ],
        },
    ];
}
