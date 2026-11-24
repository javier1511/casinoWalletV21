// Contrato compartido por el formulario y el servidor. Sin dependencias de DOM o SQLite.
export function validatePromotion(input = {}) {
    const errors = {};
    const value = {};
    const fail = (field, message) => {
        errors[field] = message;
    };
    value.name =
        typeof input.name === "string"
            ? input.name.trim().replace(/\s+/g, " ")
            : "";
    if (value.name.length < 3 || value.name.length > 120) {
        fail("name", "Escribe entre 3 y 120 caracteres.");
    }
    value.description =
        input.description == null ? null : String(input.description).trim();
    if (value.description?.length > 2000) {
        fail("description", "La descripción admite hasta 2,000 caracteres.");
    }
    const amount = String(input.amount ?? "").trim();
    if (
        !/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(amount) ||
        Number(amount) <= 0 ||
        !Number.isSafeInteger(Math.round(Number(amount) * 100))
    ) {
        fail("amount", "Usa un importe positivo con máximo dos decimales.");
    }
    value.amount = Number(amount);
    value.status = input.status ?? "active";
    if (!["draft", "active", "inactive", "cancelled"].includes(value.status)) {
        fail("status", "Selecciona un estado válido.");
    }
    for (const field of ["valid_from_date", "valid_until_date"]) {
        value[field] = String(input[field] ?? "");
        const parsed = Date.parse(value[field]);
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(value[field]) ||
            !Number.isFinite(parsed) ||
            new Date(parsed).toISOString().slice(0, 10) !== value[field]
        ) {
            fail(field, "Selecciona una fecha real.");
        }
    }
    if (
        !errors.valid_from_date &&
        !errors.valid_until_date &&
        value.valid_until_date < value.valid_from_date
    ) {
        fail(
            "valid_until_date",
            "La fecha final no puede ser anterior a la inicial.",
        );
    }
    for (const field of ["valid_from_time", "valid_until_time"]) {
        const time = input[field] == null ? "" : String(input[field]).trim();
        value[field] = time ? (time.length === 5 ? time + ":00" : time) : null;
        if (time && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) {
            fail(field, "Usa una hora válida de 00:00 a 23:59.");
        }
    }
    if (
        value.valid_from_time &&
        value.valid_from_time === value.valid_until_time
    ) {
        fail(
            "valid_until_time",
            "Para todo el día deja ambas horas vacías. Para un intervalo usa horas distintas.",
        );
    }
    for (const field of ["auto_activate", "forfeit_winnings_on_expiration"]) {
        const flag =
            input[field] ??
            (field === "forfeit_winnings_on_expiration" ? 1 : 0);
        if (![0, 1, "0", "1", false, true].includes(flag)) {
            fail(field, "Selecciona Sí o No.");
        }
        value[field] = Number(flag);
    }
    // La nueva política es obligatoria, no depende de un selector HTML.
    value.reuse_locked_winnings = 1;
    if (
        input.reuse_locked_winnings != null &&
        ![1, "1", true].includes(input.reuse_locked_winnings)
    ) {
        fail(
            "reuse_locked_winnings",
            "Sólo está disponible la política de ganancias bloqueadas jugables.",
        );
    }
    for (const field of ["duration_days", "duration_hours"]) {
        if (input[field] != null && input[field] !== "") {
            fail(
                field,
                "La duración individual se retiró; utiliza la vigencia de campaña.",
            );
        }
    }
    value.delivery_mode = input.delivery_mode ?? "operator";
    if (
        !["operator", "rule_manual", "rule_automatic"].includes(
            value.delivery_mode,
        )
    ) {
        fail("delivery_mode", "Selecciona una modalidad de entrega válida.");
    }
    // Las condiciones de elegibilidad se configuran exclusivamente en reglas.
    for (const field of ["allowed_categories", "valid_weekdays"]) {
        if (
            input[field] != null &&
            input[field] !== "" &&
            !(Array.isArray(input[field]) && input[field].length === 0)
        ) {
            fail(field, "Configura esta condición en una regla.");
        }
    }
    if (
        Number(input.auto_assign) === 1 ||
        Number(input.new_clients_only) === 1
    ) {
        fail(
            "delivery_mode",
            "La elegibilidad y la entrega automática se configuran en reglas.",
        );
    }
    return {
        valid: Object.keys(errors).length === 0,
        errors,
        value,
        crossesMidnight: Boolean(
            value.valid_from_time &&
            value.valid_until_time &&
            value.valid_from_time > value.valid_until_time,
        ),
    };
}
