import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { getActiveFiscalProfileForDate, getActiveCommercialDepositPolicyForDate } from "../fiscal/fiscalConfig.service.js";

export const OPERATION_CONFIGURATION_REQUIRED = "OPERATION_CONFIGURATION_REQUIRED";

// No bastan los defaults de wagering: la política de Wagering de Balance debe
// guardarse explícitamente antes de iniciar nuevas operaciones (activa o desactivada).
export function getOperationReadiness(businessDate = null, database = db) {
    const target = businessDate || database.prepare(`SELECT business_date FROM business_days
        WHERE status='open' ORDER BY id DESC LIMIT 1`).pluck().get() || getCurrentDateTime().date;
    let fiscalConfigured = false;
    let fiscalReason = "missing";
    try {
        const profile = getActiveFiscalProfileForDate(target, { database });
        fiscalConfigured = Boolean(profile?.fiscal_validated && String(profile.validation_reference || "").trim() && profile.concepts?.length);
        // Estado fiscal informativo para trazabilidad; no bloquea el inicio de operaciones.
        if (fiscalConfigured) {
            getActiveCommercialDepositPolicyForDate(target, database);
            fiscalReason = "ready";
        } else {
            const hasExpiredActive = Boolean(database.prepare(
                "SELECT 1 FROM fiscal_profiles WHERE status='active' AND valid_until_date IS NOT NULL AND valid_until_date < ? LIMIT 1",
            ).get(target));
            const hasFutureActive = Boolean(database.prepare(
                "SELECT 1 FROM fiscal_profiles WHERE status='active' AND valid_from_date > ? LIMIT 1",
            ).get(target));
            const draft = database.prepare(
                "SELECT fiscal_validated, validation_reference FROM fiscal_profiles WHERE status='draft' ORDER BY id DESC LIMIT 1",
            ).get();
            if (hasExpiredActive) fiscalReason = "expired";
            else if (hasFutureActive) fiscalReason = "not_yet_valid";
            else if (draft) fiscalReason = draft.fiscal_validated && String(draft.validation_reference || "").trim() ? "draft_validated" : "draft_unvalidated";
        }
    } catch (error) {
        if (!["FISCAL_MULTIPLE_ACTIVE_PROFILES", "COMMERCIAL_POLICY_OVERLAP_ACTIVE"].includes(error.code)) throw error;
        fiscalConfigured = false;
        fiscalReason = "overlap";
    }
    const wageringConfigured = Boolean(database.prepare("SELECT id FROM balance_wagering_rules ORDER BY id DESC LIMIT 1").get());
    const missing = [];
    if (!wageringConfigured) missing.push("wagering");
    const ready = missing.length === 0;
    const labels = { wagering: "Wagering de Balance (guardar la política)" };
    return {
        ready,
        businessDate: target,
        missing,
        fiscalConfigured,
        fiscalReason,
        wageringConfigured,
        message: ready ? "Configuración de operación completa." : `No se pueden iniciar nuevas operaciones. Completa: ${missing.map(key => labels[key]).join(" y ")}.`,
    };
}

export function assertOperationReady(businessDate = null, database = db) {
    const readiness = getOperationReadiness(businessDate, database);
    if (!readiness.ready) throw Object.assign(new Error(OPERATION_CONFIGURATION_REQUIRED), {
        status: 409, code: OPERATION_CONFIGURATION_REQUIRED, readiness, userMessage: readiness.message,
    });
    return readiness;
}

export function sendOperationConfigurationError(error, res) {
    if (error?.code !== OPERATION_CONFIGURATION_REQUIRED) return false;
    res.status(409).json({ ok: false, code: error.code, message: error.userMessage, data: error.readiness });
    return true;
}
