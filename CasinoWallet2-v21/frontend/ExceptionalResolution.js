import { apiFetch as fetch } from "./ApiFetch.js";
import { API_URL } from "./config.js";
import { authorizeAdministrator } from "./AdminAuthorization.js";
async function request(path, method = "GET", body) {
    const response = await fetch(`${API_URL}${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
        },
        ...(body
            ? {
                  body: JSON.stringify(body),
              }
            : {}),
    });
    const data = await response.json();
    if (!response.ok) {
        throw new Error(data.message || data.code);
    }
    return data.data;
}
const messages = {
    COMPENSATION_POLICY_DISABLED:
        "La compensación administrativa está deshabilitada en el backend. Se activa con EXCEPTIONAL_COMPENSATION_ENABLED=1 en el entorno de pruebas.",
    COMPENSATION_ALREADY_REGISTERED:
        "Esta sesión ya tiene una compensación registrada. No se puede duplicar.",
    COMPENSATION_BALANCE_ONLY:
        "Esta opción solo acepta cargas pendientes compuestas exclusivamente por saldo normal.",
    COMPENSATION_AMOUNT_EXCEEDS_LIMIT:
        "El importe supera el límite configurado de compensaciones.",
    EXCEPTIONAL_POLICY_DISABLED:
        "La política de cierre excepcional está deshabilitada. Debe habilitarla el responsable de la instalación después de actualizar también el gateway.",
    INDEPENDENT_ADMIN_REQUIRED:
        "Debe aprobar otro administrador, distinto de quien propuso la resolución.",
    RESOLUTION_SNAPSHOT_CHANGED:
        "El saldo o la operación cambiaron. No se aplicó la resolución; se requiere volver a revisar el expediente.",
    OTHER_MACHINE_SESSION_REQUIRES_REVIEW:
        "Existe otra sesión irregular de esta máquina. No se permite atribuirle sus fondos a esta sesión.",
    QUARANTINE_HAS_AFT_INTENT:
        "La Raspberry conserva una intención AFT. Debe conciliarse antes de una resolución excepcional.",
    PHYSICAL_ATTESTATIONS_REQUIRED:
        "Confirma únicamente las verificaciones que realmente efectuaste.",
    SESSION_HAS_LEDGER_ACTIVITY:
        "La sesión tiene movimientos contables. Utiliza conciliación o recuperación con evidencia.",
};
export async function openExceptionalResolution(
    sessionId,
    onUpdated,
    { compensateClient = false } = {},
) {
    const options = await request(
        `/recovery/sessions/${sessionId}/resolution-options`,
    );
    const pending = options.existing.find((item) => {
        return item.status !== "resolved";
    });
    const compensationCase = "ADMINISTRATIVE_COMPENSATION_UNPROVEN_LOAD";
    const chosenCase = compensateClient
        ? compensationCase
        : "LEGACY_UNCERTAIN_ZERO_CREDIT";
    const refreshProposal =
        pending?.snapshotChanged === true ||
        (!!pending && pending.case_code !== chosenCase);
    const resolved = options.existing.find((item) => {
        return item.status === "resolved";
    });
    const dialog = document.createElement("dialog");
    dialog.className = "exceptional-dialog";
    dialog.innerHTML = `<form><h2 class="resolution-title">Resolución excepcional</h2><p class="resolution-summary"></p><p class="resolution-explanation"></p><p class="status-error" role="alert"></p><div class="resolution-checks"><label class="check-line"><input name="zero" type="checkbox" required>Verifiqué físicamente que la máquina tiene crédito cero.</label><label class="check-line"><input name="unused" type="checkbox" required>Verifiqué que no hubo juego ni retiros intermedios en el intervalo investigado.</label><label class="check-line"><input name="risk" type="checkbox" required>Acepto documentar el resultado como incierto. No estoy afirmando que exista confirmación SAS.</label></div><p class="resolution-admin-note"></p><div class="quick-authorization__actions"><button type="button" data-cancel>Cerrar</button><button type="submit"></button></div></form>`;
    const form = dialog.querySelector("form");
    const submit = form.querySelector("[type=submit]");
    const status = form.querySelector("[role=alert]");
    const p = options.preview;
    form.querySelector(".resolution-title").textContent = compensateClient
        ? "Compensar al cliente y liberar máquina"
        : "Resolver excepción sin mover dinero";
    form.querySelector(".resolution-summary").textContent = p
        ? `Sesión ${p.sessionId} · Máquina ${p.machineId} · Cliente ${p.clientId} · $${Number(p.amount).toFixed(2)} · ${p.transactionId}`
        : `Sesión ${sessionId}`;
    form.querySelector(".resolution-explanation").textContent = compensateClient
        ? `${options.compensation?.explanation || ""} Concepto: ${options.compensation?.concept || "Compensación extraordinaria"}. Es un nuevo crédito del casino, no una recuperación del dinero físico. Saldo actual: $${Number(options.compensation?.balanceBefore || 0).toFixed(2)}; saldo después si ambos administradores aprueban: $${Number(options.compensation?.balanceAfter || 0).toFixed(2)}.`
        : options.explanation;
    form.querySelector(".resolution-admin-note").textContent = pending
        ? `Propuesta por usuario ${pending.created_by}. Solo otro administrador puede aprobar y ejecutar.`
        : "El sistema genera el expediente y solicita aprobación de otro administrador. No hay notas obligatorias ni frases para copiar.";
    submit.textContent = refreshProposal
        ? "Cambiar propuesta (reinicia aprobaciones)"
        : pending
          ? compensateClient
              ? "Segundo administrador: aprobar compensación"
              : "Aprobar y ejecutar sin mover dinero"
          : compensateClient
            ? "Proponer compensación extraordinaria"
            : "Proponer cierre sin mover dinero";
    const modeAllowed = compensateClient
        ? options.compensation?.allowed === true
        : options.allowed === true;
    submit.disabled = !modeAllowed || !!resolved;
    if (resolved) {
        status.textContent =
            "Esta excepción ya está resuelta. No se ejecutará nuevamente.";
        form.querySelector(".resolution-checks").hidden = true;
    } else if (!modeAllowed) {
        const reason = compensateClient
            ? options.compensation?.blockedBy
            : options.blockedBy;
        status.textContent =
            messages[reason] || reason || "No disponible para este caso";
    }
    form.querySelector("[data-cancel]").addEventListener("click", () => {
        return dialog.close();
    });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
            if (!(await authorizeAdministrator())) {
                submit.disabled = false;
                return;
            }
            const body = {
                creditZeroVerified: form.elements.zero.checked,
                noInterveningPlayOrWithdrawal: form.elements.unused.checked,
                acceptUncertainOutcome: form.elements.risk.checked,
                compensateClient,
            };
            const result = await request(
                pending && !refreshProposal
                    ? `/recovery/resolutions/${pending.id}/approve`
                    : `/recovery/sessions/${sessionId}/resolutions`,
                "POST",
                body,
            );
            status.classList.remove("status-error");
            status.textContent =
                result.message ||
                "Propuesta registrada. Otro administrador debe iniciar sesión y aprobarla.";
            form.querySelector(".resolution-checks").hidden = true;
            submit.hidden = true;
            await onUpdated?.();
        } catch (error) {
            status.textContent = messages[error.message] || error.message;
            submit.disabled = false;
        }
    });
    dialog.onclose = () => {
        return dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
}
