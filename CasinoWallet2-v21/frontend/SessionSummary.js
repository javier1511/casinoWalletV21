import { fieldLabel, formatReportValue } from "./ReportFields.js";
/* =========================================================
   RESUMEN DE MACHINE_SESSIONS

   Se muestran TODAS las columnas originales de la sesión.
   Los importes sin liquidar conservan su valor SQLite,
   pero no se presentan como una cifra financiera final.
========================================================= */

const sections = [
    [
        "Incidencia y resolución",
        [
            "had_incident",
            "reconciliation_status",
            "resolution_kind",
            "incident_started_at",
            "incident_resolved_at",
            "last_incident_code",
            "source_issue",
            "automatic_closure_status",
            "meter_delivery_status",
            "administrative_return_amount",
            "administrative_resolution_id",
        ],
    ],
    [
        "Identidad y estado",
        [
            "id",
            "machine_id",
            "client_id",
            "client_promotion_id",
            "card_uid",
            "business_date",
            "status",
        ],
    ],
    [
        "Fondos cargados (cartera → máquina)",
        [
            "balance_used",
            "promotion_used",
            "promotion_withdrawable_used",
            "courtesy_used",
        ],
    ],
    [
        "Balance: apuestas, principal consumido y premios",
        ["balance_coin_in_amount", "balance_machine_win", "balance_winnings"],
    ],
    [
        "Promoción: apuestas, principal consumido y premios",
        [
            "promotion_coin_in_amount",
            "promotion_machine_win",
            "promotion_winnings",
        ],
    ],
    [
        "Promoción retirable: apuestas, principal consumido y premios",
        [
            "promotion_withdrawable_coin_in_amount",
            "promotion_withdrawable_machine_win",
            "promotion_withdrawable_winnings",
        ],
    ],
    [
        "Cortesía: apuestas, principal consumido y premios",
        [
            "courtesy_coin_in_amount",
            "courtesy_machine_win",
            "courtesy_winnings",
        ],
    ],
    [
        "Ganancias promocionales jugables (suborigen no cobrable)",
        [
            "promotion_replay_version",
            "promotion_locked_used",
            "promotion_locked_coin_in_amount",
            "promotion_locked_machine_win",
            "promotion_locked_winnings",
            "initial_promotion_locked_balance",
            "final_promotion_locked_balance",
        ],
    ],
    ["Totales de juego", ["coin_in_amount", "coin_out_amount", "machine_win"]],
    [
        "Indicadores SAS observados (no liquidados)",
        [
            "observed_coin_in_amount",
            "observed_coin_out_amount",
            "observed_machine_win",
            "observed_games_played_delta",
            "observed_accounting_value",
            "observed_metrics_status",
            "observed_at",
        ],
    ],
    [
        "Contadores físicos observados",
        [
            "observed_coin_in_end",
            "observed_coin_out_end",
            "observed_games_played_end",
            "observed_coin_in_delta",
            "observed_coin_out_delta",
        ],
    ],
    [
        "Saldos iniciales",
        [
            "initial_balance",
            "initial_promotion_balance",
            "initial_promotion_withdrawable_balance",
            "initial_courtesy_balance",
        ],
    ],
    [
        "Saldos finales",
        [
            "final_balance",
            "final_promotion_balance",
            "final_promotion_withdrawable_balance",
            "final_courtesy_balance",
        ],
    ],
    ["Retiro de máquina", ["cashout_amount", "cashout_transaction_id"]],
    [
        "Denominación de juego (no unidad contable)",
        ["denomination", "sas_denomination_code"],
    ],
    [
        "Medidores al iniciar",
        ["coin_in_start", "coin_out_start", "games_played_start"],
    ],
    [
        "Medidores al finalizar",
        ["coin_in_end", "coin_out_end", "games_played_end"],
    ],
    [
        "Diferencias de medidores",
        ["coin_in_delta", "coin_out_delta", "games_played_delta"],
    ],
    [
        "Inicio y fin",
        ["started_date", "started_time", "ended_date", "ended_time"],
    ],
    [
        "Auditoría de fechas",
        [
            "created_date",
            "created_time",
            "updated_date",
            "updated_time",
            "created_at",
            "updated_at",
        ],
    ],
];
export const machineSessionSections = sections.map(([title, fields]) => {
    return {
        title,
        fields,
    };
});
export const machineSessionFields = sections.flatMap(([, fields]) => {
    return fields;
});
const monetary =
    /^(?:initial_|final_|balance_|promotion_|promotion_withdrawable_|courtesy_|coin_in_amount$|coin_out_amount$|machine_win$|cashout_amount$)/;
const isAmount = (key) => {
    return (
        (monetary.test(key) ||
            [
                "observed_coin_in_amount",
                "observed_coin_out_amount",
                "observed_machine_win",
                "administrative_return_amount",
            ].includes(key)) &&
        !key.endsWith("_start") &&
        !key.endsWith("_delta") &&
        !key.endsWith("_end") &&
        key !== "sas_denomination_code" &&
        key !== "promotion_replay_version"
    );
};
const requiresSettlement = (key) => {
    return /^(?:(?:balance|promotion|promotion_locked|promotion_withdrawable|courtesy)_(?:coin_in_amount|machine_win|winnings)|coin_in_amount|coin_out_amount|machine_win|final_\w+|cashout_amount|coin_in_end|coin_out_end|games_played_end|coin_in_delta|coin_out_delta|games_played_delta|ended_date|ended_time)$/.test(
        key,
    );
};
const mxn = (value) => {
    return new Intl.NumberFormat("es-MX", {
        style: "currency",
        currency: "MXN",
    }).format(value);
};
export function sessionFieldValue(session, key) {
    const raw = session[key];
    if (raw === null || raw === undefined || raw === "") {
        return "Sin registrar / pendiente";
    }
    const value =
        typeof raw === "number" && isAmount(key)
            ? mxn(raw)
            : typeof raw === "object"
              ? JSON.stringify(raw, null, 2)
              : formatReportValue(key, raw);
    if (session.status !== "completed" && requiresSettlement(key)) {
        return `${value} · No liquidado`;
    }
    return value;
}
export function renderMachineSessionSummary(container, session) {
    container.replaceChildren();
    const visited = new Set();
    const create = (tag, value, className) => {
        const node = document.createElement(tag);
        if (value != null) {
            node.textContent = value;
        }
        if (className) {
            node.className = className;
        }
        return node;
    };
    const renderSection = (title, fields) => {
        const section = create(
            "details",
            null,
            "ops-details ops-session-section",
        );
        section.open = [
            "Identidad y estado",
            "Fondos cargados (cartera → máquina)",
            "Totales de juego",
            "Retiro de máquina",
        ].includes(title);
        section.append(create("summary", title));
        const rows = create("dl", null, "ops-session-fields");
        for (const key of fields) {
            visited.add(key);
            const item = create("div", null, "ops-session-field");
            const label = create("dt", fieldLabel(key));
            item.append(label, create("dd", sessionFieldValue(session, key)));
            rows.append(item);
        }
        section.append(rows);
        container.append(section);
    };
    for (const group of machineSessionSections) {
        renderSection(group.title, group.fields);
    }
    const additional = Object.keys(session).filter((key) => {
        return !visited.has(key);
    });
    if (additional.length) {
        renderSection("Datos complementarios del expediente", additional);
    }
}
