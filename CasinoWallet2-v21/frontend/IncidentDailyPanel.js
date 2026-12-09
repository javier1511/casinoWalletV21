import { apiFetch, hasPermission } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { usingAuditReportSource } from "./ReportSource.js";
const mxn = (value) => {
    if (value == null) {
        return "Pendiente";
    } else {
        return new Intl.NumberFormat("es-MX", {
            style: "currency",
            currency: "MXN",
        }).format(value);
    }
};
const make = (tag, text) => {
    const n = document.createElement(tag);
    if (text != null) {
        n.textContent = String(text);
    }
    return n;
};
export const incidentColumns = [
    ["Sesión", "sessionId"],
    ["Máquina", "machineName"],
    ["Día operativo", "businessDate"],
    ["Historial de incidencia", "incidentHistory"],
    ["Cargado", "loaded"],
    ["Apostado", "wagered"],
    ["Premios SAS", "won"],
    ["Win SAS", "win"],
    ["Calidad", "metricsState"],
    ["Retiro SAS", "sasCashout"],
    ["Devolución administrativa", "administrativeReturn"],
    ["Compensación extraordinaria", "compensation"],
    ["Residual recuperado sin nuevo abono", "residualRecovered"],
    ["Devuelto a Balance", "return_balance"],
    ["Devuelto a Promoción", "return_promotion"],
    ["Devuelto a Cortesía", "return_courtesy"],
    ["Devuelto a Promoción retirable", "return_promotion_withdrawable"],
    ["Máquina", "machineRetention"],
    ["Administrador", "approvedBy"],
    ["Aprobación", "approvedAt"],
];
const monetaryKeys = new Set([
    "loaded",
    "wagered",
    "won",
    "win",
    "sasCashout",
    "administrativeReturn",
    "compensation",
    "residualRecovered",
]);
const flat = (row) => {
    return {
        ...row,
        ...Object.fromEntries(
            Object.entries(row.returns || {}).map(([key, value]) => {
                return [`return_${key}`, value];
            }),
        ),
    };
};
export async function readIncidents(query = {}) {
    const params = new URLSearchParams(
        Object.entries(query).filter(([, value]) => {
            return value !== "" && value != null;
        }),
    );
    const response = await apiFetch(
        `${API_URL}/analytics/incidents?${params}`,
        {
            cache: "no-store",
        },
    );
    const data = await response.json();
    if (!response.ok || !data.ok) {
        throw new Error(
            data.message || "No se pudo consultar el reporte de incidencias",
        );
    }
    return data.data;
}
export function downloadIncidents(rows, name = "incidencias-sesiones.csv") {
    const cell = (value) => {
        let text = String(value ?? "");
        if (
            /^[=+@\t\r]/.test(text) ||
            (/^-/.test(text) && typeof value !== "number")
        ) {
            text = "'" + text;
        }
        return '"' + text.replaceAll('"', '""') + '"';
    };
    const lines = [
        incidentColumns
            .map(([title, field]) => {
                return cell(`${title} [${field}]`);
            })
            .join(","),
        ...rows.map((row) => {
            const data = flat(row);
            return incidentColumns
                .map(([, key]) => {
                    return cell(data[key]);
                })
                .join(",");
        }),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
        type: "text/csv;charset=utf-8",
    });
    const link = make("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => {
        return URL.revokeObjectURL(link.href);
    }, 1000);
}
export function renderIncidentReport(
    container,
    result,
    { compact = false } = {},
) {
    container.replaceChildren();
    const section = make("section");
    section.className = "daily-incidents-panel";
    section.append(
        make("h2", "Incidencias, recuperaciones y ajustes de sesiones"),
    );
    const note = make(
        "p",
        "Por día operativo de la sesión. No modifica ni duplica las entradas y salidas de efectivo de caja. Los abonos administrativos no son premios SAS.",
    );
    note.className = "resolution-note";
    section.append(note);
    const totals = make("div");
    totals.className = "resolution-totals";
    for (const [label, value] of [
        ["Sesiones con incidencia", result.summary.sessions],
        ["Pendientes", result.summary.open],
        ["Máquinas retenidas", result.summary.retained],
        ["Retiro SAS", mxn(result.summary.sasCashout)],
        ["Devolución administrativa", mxn(result.summary.administrativeReturn)],
        ["Compensación extraordinaria", mxn(result.summary.compensation)],
    ]) {
        const box = make("div");
        box.append(make("span", label), make("strong", value));
        totals.append(box);
    }
    section.append(totals);
    const wrapper = make("div");
    wrapper.className = "resolution-table-wrap";
    const table = make("table");
    const thead = make("thead");
    const tr = make("tr");
    const tbody = make("tbody");
    const columns = compact
        ? incidentColumns.filter(([, key]) => {
              return [
                  "sessionId",
                  "machineName",
                  "businessDate",
                  "incidentHistory",
                  "sasCashout",
                  "administrativeReturn",
                  "compensation",
                  "machineRetention",
              ].includes(key);
          })
        : incidentColumns;
    for (const [title, field] of columns) {
        const heading = make("th", title);
        tr.append(heading);
    }
    thead.append(tr);
    for (const row of result.rows) {
        const values = flat(row);
        const line = make("tr");
        for (const [, key] of columns) {
            const cell = make("td");
            if (key === "sessionId") {
                if (usingAuditReportSource()) {
                    cell.textContent = `#${row.sessionId}`;
                } else {
                    const link = make("a", `#${row.sessionId}`);
                    link.href = `./machineSessionById.html?sessionId=${row.sessionId}`;
                    cell.append(link);
                }
            } else {
                cell.textContent =
                    monetaryKeys.has(key) || key.startsWith("return_")
                        ? mxn(values[key])
                        : String(values[key] ?? "Sin registro");
            }
            line.append(cell);
        }
        tbody.append(line);
    }
    table.append(thead, tbody);
    wrapper.append(table);
    section.append(wrapper);
    if (!result.rows.length) {
        section.append(make("p", "No hay incidencias en este periodo."));
    }
    const exportButton = make("button", "Exportar filas visibles CSV");
    exportButton.type = "button";
    exportButton.addEventListener("click", () => {
        return downloadIncidents(result.rows);
    });
    section.append(exportButton);
    const complete = make("a", "Abrir reporte completo de incidencias");
    complete.href = "./reporteIncidenciasSesiones.html";
    section.append(complete);
    section.append(
        make(
            "p",
            `${result.rows.length} de ${result.total} sesiones. La fecha real de aprobación se conserva aparte del día operativo.`,
        ),
    );
    container.append(section);
}
export function createIncidentDailyPanel(anchor, scope = "sala") {
    const container = make("div");
    container.className = "daily-incidents-host";
    anchor.append(container);
    return async (query) => {
        const role = localStorage.getItem("role") ?? "";
        if (!usingAuditReportSource() && !hasPermission("sas_recovery", "financial_reports") && !["superadmin", "auditor"].includes(role)) {
            container.replaceChildren();
            return;
        }
        try {
            const result = await readIncidents({
                ...query,
                pageSize: 100,
            });
            renderIncidentReport(container, result, {
                compact: true,
            });
        } catch (error) {
            container.replaceChildren(
                make("p", `Incidencias de ${scope}: ${error.message}`),
            );
        }
    };
}
