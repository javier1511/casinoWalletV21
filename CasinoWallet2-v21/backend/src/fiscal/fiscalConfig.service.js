import db from "../database/db.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import {
    COMMERCIAL_POLICY_TEMPLATES,
    FISCAL_CAUSATION_MOMENTS,
    FISCAL_DEDUCTION_APPLIES_TO,
    FISCAL_DEDUCTION_KINDS,
    FISCAL_EVENT_TYPES,
    FISCAL_JURISDICTIONS,
    FISCAL_SETTLEMENT_MODES,
    FISCAL_TAXABLE_BASE_TYPES,
    FISCAL_TAXPAYER_ROLES,
    FISCAL_VALIDATION_CHECKLIST,
    FISCAL_WITHDRAWAL_RULE_MODES,
    TAMAULIPAS_2026_REFERENCE_PROFILE,
    effectiveCommercialReserveBps,
    formatRatePercent,
} from "./fiscalCatalog.js";
import {
    calculateFullDepositBreakdown,
    calculateOperatorPeriodObligations,
    calculateWithdrawalFiscal,
    depositPreviewFingerprint,
} from "./fiscalCalculation.engine.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_RE = /^[A-Za-z0-9_-]{2,64}$/;
const CONCEPT_CODE_RE = /^[a-z0-9_]{2,64}$/;

export function fiscalError(status, code, message) {
    return Object.assign(new Error(message), { status, code });
}

/* El perfil de una plaza debe usar la modalidad de retiro aplicable. La
   Ley de Hacienda de Tamaulipas, art. 24 Ter, fr. II, requiere retiro total.
   No se modifican versiones históricas; se exige la regla al configurar,
   validar o activar una versión nueva. */
function validateWithdrawalRuleMode(mode, entityCode, status = 400) {
    const value = String(mode ?? "").trim();
    if (!Object.hasOwn(FISCAL_WITHDRAWAL_RULE_MODES, value)) {
        throw fiscalError(status, "FISCAL_WITHDRAWAL_RULE_INVALID", "Modalidad de retiro inválida.");
    }
    if (String(entityCode).toUpperCase() === "MX-TAM" && value !== "full_only") {
        throw fiscalError(status, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL", "La modalidad de retiro del perfil Tamaulipas debe ser retiro total sin remanente (art. 24 Ter, fracción II). Revisa la versión antes de validarla o activarla.");
    }
    return value;
}

function validDate(value, label, { optional = false } = {}) {
    if (value == null || value === "") {
        if (optional) return null;
        throw fiscalError(400, "FISCAL_DATE_REQUIRED", `${label} es requerida (YYYY-MM-DD).`);
    }
    const text = String(value).trim();
    if (!DATE_RE.test(text)) {
        throw fiscalError(400, "FISCAL_DATE_INVALID", `${label} debe usar el formato YYYY-MM-DD.`);
    }
    const parsed = new Date(`${text}T12:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
        throw fiscalError(400, "FISCAL_DATE_INVALID", `${label} no corresponde a una fecha válida.`);
    }
    return text;
}

function requireText(value, label, { max = 250, code = "FISCAL_FIELD_REQUIRED" } = {}) {
    const text = String(value ?? "").trim();
    if (!text) throw fiscalError(400, code, `${label} es requerido.`);
    if (text.length > max) throw fiscalError(400, code, `${label} excede ${max} caracteres.`);
    return text;
}

function optionalText(value, { max = 1000 } = {}) {
    if (value == null) return "";
    const text = String(value).trim();
    if (text.length > max) throw fiscalError(400, "FISCAL_TEXT_TOO_LONG", `El texto excede ${max} caracteres.`);
    return text;
}

function parseRateBps(input, label = "Tasa") {
    if (input?.rate_bps !== undefined && input?.rate_bps !== null && input?.rate_bps !== "") {
        const bps = Number(input.rate_bps);
        if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
            throw fiscalError(400, "FISCAL_RATE_INVALID", `${label} debe estar entre 0% y 100% (0 a 10000 puntos base).`);
        }
        return bps;
    }
    const percentValue = input?.rate_percent ?? input?.ratePercent;
    if (percentValue === undefined || percentValue === null || percentValue === "") {
        throw fiscalError(400, "FISCAL_RATE_INVALID", `${label} es requerida.`);
    }
    const numeric = Number(percentValue);
    if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
        throw fiscalError(400, "FISCAL_RATE_INVALID", `${label} debe estar entre 0% y 100%.`);
    }
    const bps = Math.round(numeric * 100);
    if (Math.abs(numeric * 100 - bps) > 1e-6) {
        throw fiscalError(400, "FISCAL_RATE_INVALID", `${label} admite máximo dos decimales porcentuales.`);
    }
    return bps;
}

function parsePercentBpsValue(bpsValue, percentValue, label) {
    if (bpsValue !== undefined && bpsValue !== null && bpsValue !== "") {
        const bps = Number(bpsValue);
        if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) {
            throw fiscalError(400, "COMMERCIAL_POLICY_RATE_INVALID", `${label} debe estar entre 0% y 100%.`);
        }
        return bps;
    }
    if (percentValue !== undefined && percentValue !== null && percentValue !== "") {
        const numeric = Number(percentValue);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
            throw fiscalError(400, "COMMERCIAL_POLICY_RATE_INVALID", `${label} debe estar entre 0% y 100%.`);
        }
        const bps = Math.round(numeric * 100);
        if (Math.abs(numeric * 100 - bps) > 1e-6) {
            throw fiscalError(400, "COMMERCIAL_POLICY_RATE_INVALID", `${label} admite máximo dos decimales porcentuales.`);
        }
        return bps;
    }
    throw fiscalError(400, "COMMERCIAL_POLICY_RATE_INVALID", `${label} es requerido.`);
}

function parseMoneyCents(value, label, { allowZero = false } = {}) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0 || (!allowZero && numeric === 0)) {
        throw fiscalError(400, "FISCAL_AMOUNT_INVALID", `${label} debe ser un importe válido.`);
    }
    const cents = Math.round(numeric * 100);
    if (!Number.isSafeInteger(cents) || Math.abs(numeric * 100 - cents) > 1e-4) {
        throw fiscalError(400, "FISCAL_AMOUNT_INVALID", `${label} admite máximo dos decimales.`);
    }
    return cents;
}

function resolveActor(actor, database = db) {
    const id = Number(actor?.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw fiscalError(401, "FISCAL_ACTOR_REQUIRED", "Actor autenticado requerido.");
    }
    const row = database.prepare("SELECT id, username, role FROM users WHERE id = ?").get(id);
    if (!row) {
        throw fiscalError(401, "FISCAL_ACTOR_NOT_FOUND", "El usuario autenticado no existe.");
    }
    return row;
}

function appendAudit({
    entityType,
    entityId,
    action,
    actor,
    reason,
    validFromDate = null,
    validUntilDate = null,
    previousStatus = null,
    newStatus = null,
    before = null,
    after = null,
    database = db,
}) {
    const { timestamp } = getCurrentDateTime();
    database.prepare(`
        INSERT INTO fiscal_configuration_audit (
            entity_type, entity_id, action, actor_id, actor_name, reason,
            valid_from_date, valid_until_date, previous_status, new_status,
            before_json, after_json, created_at
        ) VALUES (
            @entityType, @entityId, @action, @actorId, @actorName, @reason,
            @validFromDate, @validUntilDate, @previousStatus, @newStatus,
            @beforeJson, @afterJson, @createdAt
        )
    `).run({
        entityType,
        entityId,
        action,
        actorId: actor.id,
        actorName: actor.username,
        reason: requireText(reason, "Motivo del cambio", { max: 500, code: "FISCAL_REASON_REQUIRED" }),
        validFromDate,
        validUntilDate,
        previousStatus,
        newStatus,
        beforeJson: before == null ? null : JSON.stringify(before),
        afterJson: after == null ? null : JSON.stringify(after),
        createdAt: timestamp,
    });
}

function validateConcepts(rawConcepts) {
    if (!Array.isArray(rawConcepts) || rawConcepts.length === 0) {
        throw fiscalError(400, "FISCAL_CONCEPTS_REQUIRED", "Define al menos un concepto fiscal en el perfil.");
    }
    if (rawConcepts.length > 40) {
        throw fiscalError(400, "FISCAL_CONCEPTS_LIMIT", "El perfil excede el máximo de 40 conceptos fiscales.");
    }
    const seen = new Set();
    let depositWithheldBps = 0;
    let prizeWithheldBps = 0;
    const normalized = rawConcepts.map((raw, index) => {
        const code = String(raw?.code ?? "").trim().toLowerCase();
        if (!CONCEPT_CODE_RE.test(code)) {
            throw fiscalError(400, "FISCAL_CONCEPT_CODE_INVALID", `Código de concepto inválido: "${raw?.code ?? ""}". Usa letras minúsculas, números y guión bajo.`);
        }
        if (seen.has(code)) {
            throw fiscalError(400, "FISCAL_CONCEPT_DUPLICATE", `El concepto "${code}" está duplicado en el perfil.`);
        }
        seen.add(code);
        const name = requireText(raw?.name, `Nombre del concepto (${code})`, { max: 160 });
        const jurisdiction = String(raw?.jurisdiction ?? "").trim();
        if (!Object.hasOwn(FISCAL_JURISDICTIONS, jurisdiction)) {
            throw fiscalError(400, "FISCAL_JURISDICTION_INVALID", `Jurisdicción inválida para ${name}.`);
        }
        const taxpayer_role = String(raw?.taxpayer_role ?? "").trim();
        if (!Object.hasOwn(FISCAL_TAXPAYER_ROLES, taxpayer_role)) {
            throw fiscalError(400, "FISCAL_ROLE_INVALID", `Sujeto obligado inválido para ${name}.`);
        }
        const event_type = String(raw?.event_type ?? "").trim();
        if (!Object.hasOwn(FISCAL_EVENT_TYPES, event_type)) {
            throw fiscalError(400, "FISCAL_EVENT_INVALID", `Tipo de evento fiscal inválido para ${name}.`);
        }
        const taxable_base_type = String(raw?.taxable_base_type ?? "").trim();
        if (!Object.hasOwn(FISCAL_TAXABLE_BASE_TYPES, taxable_base_type)) {
            throw fiscalError(400, "FISCAL_BASE_TYPE_INVALID", `Base gravable inválida para ${name}.`);
        }
        const settlement_mode = String(raw?.settlement_mode ?? "").trim();
        if (!Object.hasOwn(FISCAL_SETTLEMENT_MODES, settlement_mode)) {
            throw fiscalError(400, "FISCAL_SETTLEMENT_INVALID", `Responsable/mecánica de pago inválida para ${name}.`);
        }
        const causation_moment = String(raw?.causation_moment ?? "").trim();
        if (!Object.hasOwn(FISCAL_CAUSATION_MOMENTS, causation_moment)) {
            throw fiscalError(400, "FISCAL_CAUSATION_INVALID", `Momento de causación inválido para ${name}.`);
        }

        // Separación estricta entre impuestos del participante y del operador.
        if (taxpayer_role === "operator") {
            if (event_type !== "period_operator" || settlement_mode !== "operator_obligation" || causation_moment !== "period_close") {
                throw fiscalError(
                    400,
                    "FISCAL_OPERATOR_CONCEPT_MISCONFIGURED",
                    `${name}: los impuestos propios del operador deben ser obligación de periodo del operador y nunca retenciones al cliente.`,
                );
            }
            if (!["operator_gross_deposits", "operator_net_gaming_revenue", "operator_coin_in", "operator_machine_win", "operator_prizes_paid"].includes(taxable_base_type)) {
                throw fiscalError(400, "FISCAL_BASE_TYPE_INVALID", `${name}: selecciona una base gravable válida para el operador.`);
            }
        } else {
            if (!["deposit", "prize"].includes(event_type) || !["withheld_from_client", "assumed_by_operator"].includes(settlement_mode)) {
                throw fiscalError(
                    400,
                    "FISCAL_PARTICIPANT_CONCEPT_MISCONFIGURED",
                    `${name}: los impuestos del participante sólo aplican a recarga/depósito o pago de premio y deben ser retenidos al cliente o asumidos por el operador.`,
                );
            }
            if (event_type === "deposit" && (taxable_base_type !== "gross_deposit" || causation_moment !== "deposit_receipt")) {
                throw fiscalError(400, "FISCAL_DEPOSIT_CONCEPT_INVALID", `${name}: un impuesto de recarga debe causar al recibir el depósito sobre el importe bruto recibido.`);
            }
            if (event_type === "prize" && (taxable_base_type !== "prize_amount" || causation_moment !== "prize_payment")) {
                throw fiscalError(400, "FISCAL_PRIZE_CONCEPT_INVALID", `${name}: un impuesto de premio debe causar al pagar el premio sobre el premio gravable.`);
            }
        }

        const rate_bps = parseRateBps(raw, `Tasa de ${name}`);
        const enabled = raw?.enabled === false || Number(raw?.enabled) === 0 ? 0 : 1;
        if (enabled === 1 && settlement_mode === "withheld_from_client") {
            if (event_type === "deposit") depositWithheldBps += rate_bps;
            if (event_type === "prize") prizeWithheldBps += rate_bps;
        }
        return {
            code,
            name,
            jurisdiction,
            taxpayer_role,
            event_type,
            taxable_base_type,
            rate_bps,
            settlement_mode,
            causation_moment,
            enabled,
            display_order: Number.isSafeInteger(Number(raw?.display_order)) ? Number(raw.display_order) : (index + 1) * 10,
            legal_reference: optionalText(raw?.legal_reference, { max: 300 }),
            validation_note: optionalText(raw?.validation_note, { max: 500 }),
        };
    });

    if (depositWithheldBps > 10000) {
        throw fiscalError(400, "FISCAL_WITHHOLDING_RATE_EXCEEDS_100", "La suma de retenciones al cliente en depósitos no puede exceder el 100%.");
    }
    if (prizeWithheldBps > 10000) {
        throw fiscalError(400, "FISCAL_WITHHOLDING_RATE_EXCEEDS_100", "La suma de retenciones al cliente sobre premios no puede exceder el 100%.");
    }
    return normalized;
}

function hydrateProfile(row, database = db) {
    if (!row) return null;
    const concepts = database.prepare(`
        SELECT * FROM fiscal_tax_concepts
        WHERE fiscal_profile_id = ?
        ORDER BY display_order ASC, id ASC
    `).all(row.id).map((concept) => ({
        ...concept,
        enabled: Boolean(concept.enabled),
        rate_percent: concept.rate_bps / 100,
        rate_label: formatRatePercent(concept.rate_bps),
    }));
    const usageCount = database.prepare(`
        SELECT (
            (SELECT COUNT(*) FROM sale_fiscal_assessments WHERE fiscal_profile_id = ?) +
            (SELECT COUNT(*) FROM sale_deposit_breakdown WHERE fiscal_profile_id = ?) +
            (SELECT COUNT(*) FROM sale_withdrawal_breakdown WHERE fiscal_profile_id = ?) +
            (SELECT COUNT(*) FROM fiscal_deductions WHERE fiscal_profile_id = ?)
        ) AS total
    `).pluck().get(row.id, row.id, row.id, row.id);
    return {
        ...row,
        fiscal_validated: Boolean(row.fiscal_validated),
        usage_count: usageCount,
        can_delete: row.status === "draft" && usageCount === 0,
        can_edit: row.status === "draft",
        concepts,
    };
}

function hydrateCommercialPolicy(row, database = db) {
    if (!row) return null;
    const usageCount = database.prepare(`
        SELECT COUNT(*) FROM sale_deposit_breakdown WHERE commercial_policy_id = ?
    `).pluck().get(row.id);
    const effectiveBps = effectiveCommercialReserveBps(row.base_percent_bps, row.reserve_percent_bps);
    return {
        ...row,
        base_percent: row.base_percent_bps / 100,
        reserve_percent: row.reserve_percent_bps / 100,
        effective_reserve_bps: effectiveBps,
        effective_reserve_percent: effectiveBps / 100,
        effective_reserve_label: formatRatePercent(effectiveBps),
        usage_count: usageCount,
        can_delete: row.status === "draft" && usageCount === 0,
        can_edit: row.status === "draft",
    };
}

export function getFiscalCatalog() {
    return {
        jurisdictions: FISCAL_JURISDICTIONS,
        taxpayerRoles: FISCAL_TAXPAYER_ROLES,
        eventTypes: FISCAL_EVENT_TYPES,
        taxableBaseTypes: FISCAL_TAXABLE_BASE_TYPES,
        settlementModes: FISCAL_SETTLEMENT_MODES,
        causationMoments: FISCAL_CAUSATION_MOMENTS,
        deductionKinds: FISCAL_DEDUCTION_KINDS,
        deductionAppliesTo: FISCAL_DEDUCTION_APPLIES_TO,
        withdrawalRuleModes: FISCAL_WITHDRAWAL_RULE_MODES,
        validationChecklist: FISCAL_VALIDATION_CHECKLIST,
        referenceProfileTemplate: TAMAULIPAS_2026_REFERENCE_PROFILE,
        commercialPolicyTemplates: COMMERCIAL_POLICY_TEMPLATES,
    };
}

export function listFiscalProfiles(database = db) {
    const rows = database.prepare(`
        SELECT p.*,
            cu.username AS created_by_name,
            uu.username AS updated_by_name,
            au.username AS approved_by_name,
            aru.username AS archived_by_name
        FROM fiscal_profiles p
        LEFT JOIN users cu ON cu.id = p.created_by
        LEFT JOIN users uu ON uu.id = p.updated_by
        LEFT JOIN users au ON au.id = p.approved_by
        LEFT JOIN users aru ON aru.id = p.archived_by
        ORDER BY p.entity_code ASC, p.version DESC, p.id DESC
    `).all();
    return rows.map((row) => hydrateProfile(row, database));
}

export function getFiscalProfileById(id, database = db) {
    const profileId = Number(id);
    if (!Number.isSafeInteger(profileId) || profileId <= 0) {
        throw fiscalError(400, "FISCAL_PROFILE_ID_INVALID", "Identificador de perfil fiscal inválido.");
    }
    const row = database.prepare(`
        SELECT p.*,
            cu.username AS created_by_name,
            uu.username AS updated_by_name,
            au.username AS approved_by_name,
            aru.username AS archived_by_name
        FROM fiscal_profiles p
        LEFT JOIN users cu ON cu.id = p.created_by
        LEFT JOIN users uu ON uu.id = p.updated_by
        LEFT JOIN users au ON au.id = p.approved_by
        LEFT JOIN users aru ON aru.id = p.archived_by
        WHERE p.id = ?
    `).get(profileId);
    if (!row) {
        throw fiscalError(404, "FISCAL_PROFILE_NOT_FOUND", "Perfil fiscal no encontrado.");
    }
    return hydrateProfile(row, database);
}

/**
 * Resuelve el único perfil fiscal activo para una fecha operativa.
 * Si existen dos perfiles activos superpuestos, detiene la operación en lugar
 * de asumir impuesto cero o elegir arbitrariamente.
 */
export function getActiveFiscalProfileForDate(businessDate, { database = db, entityCode = null } = {}) {
    if (!businessDate) return null;
    const rows = entityCode
        ? database.prepare(`
            SELECT * FROM fiscal_profiles
            WHERE status = 'active'
              AND entity_code = ?
              AND valid_from_date <= ?
              AND (valid_until_date IS NULL OR valid_until_date >= ?)
            ORDER BY version DESC, id DESC
        `).all(entityCode, businessDate, businessDate)
        : database.prepare(`
            SELECT * FROM fiscal_profiles
            WHERE status = 'active'
              AND valid_from_date <= ?
              AND (valid_until_date IS NULL OR valid_until_date >= ?)
            ORDER BY version DESC, id DESC
        `).all(businessDate, businessDate);
    if (rows.length === 0) return null;
    if (rows.length > 1) {
        throw fiscalError(
            409,
            "FISCAL_MULTIPLE_ACTIVE_PROFILES",
            "Existen múltiples perfiles fiscales activos para la misma fecha operativa. Requiere conciliación administrativa antes de operar.",
        );
    }
    return hydrateProfile(rows[0], database);
}

function assertNoProfileOverlap({ entityCode, validFromDate, validUntilDate, excludeId = null, database = db }) {
    const overlap = database.prepare(`
        SELECT id, name, entity_code, version, valid_from_date, valid_until_date
        FROM fiscal_profiles
        WHERE status = 'active'
          AND (? IS NULL OR id <> ?)
          AND (? IS NULL OR valid_from_date <= ?)
          AND (valid_until_date IS NULL OR ? <= valid_until_date)
        LIMIT 1
    `).get(excludeId, excludeId, validUntilDate, validUntilDate, validFromDate);
    if (overlap) {
        const sameEntity = overlap.entity_code === entityCode;
        throw fiscalError(
            409,
            "FISCAL_PROFILE_OVERLAP_ACTIVE",
            sameEntity
                ? `Ya existe un perfil fiscal activo (${overlap.name} v${overlap.version}) con vigencia superpuesta (${overlap.valid_from_date} a ${overlap.valid_until_date || "abierta"}). Cierra su vigencia o archívalo antes de activar esta versión.`
                : `Ya existe otro perfil fiscal activo en la sala (${overlap.name} · ${overlap.entity_code} v${overlap.version}) con vigencia superpuesta. Sólo puede haber un perfil activo por fecha operativa.`,
        );
    }
}

export function createFiscalProfile(input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const { timestamp } = getCurrentDateTime();

        let baseData = input || {};
        if (input?.cloneFromProfileId != null) {
            const source = getFiscalProfileById(input.cloneFromProfileId);
            baseData = {
                code: input.code || source.code,
                name: input.name || `${source.name} (nueva versión)`,
                entity_code: input.entity_code || source.entity_code,
                entity_name: input.entity_name || source.entity_name,
                valid_from_date: input.valid_from_date || source.valid_from_date,
                valid_until_date: input.valid_until_date !== undefined ? input.valid_until_date : null,
                withdrawal_rule_mode: input.withdrawal_rule_mode || source.withdrawal_rule_mode,
                validation_notes: input.validation_notes ?? source.validation_notes,
                concepts: input.concepts || source.concepts,
                reason: input.reason || `Nueva versión basada en perfil #${source.id} v${source.version}`,
            };
        }

        const code = String(baseData.code ?? "").trim().toUpperCase();
        if (!CODE_RE.test(code)) {
            throw fiscalError(400, "FISCAL_CODE_INVALID", "El código del perfil debe tener entre 2 y 64 caracteres alfanuméricos, guión o guión bajo.");
        }
        const name = requireText(baseData.name, "Nombre del perfil fiscal", { max: 160 });
        const entityCode = String(baseData.entity_code ?? "").trim().toUpperCase();
        if (!CODE_RE.test(entityCode)) {
            throw fiscalError(400, "FISCAL_ENTITY_INVALID", "Código de entidad/plaza inválido (ej. MX-TAM).");
        }
        const entityName = requireText(baseData.entity_name, "Nombre de la entidad / plaza", { max: 120 });
        const validFromDate = validDate(baseData.valid_from_date, "Fecha de inicio de vigencia");
        const validUntilDate = validDate(baseData.valid_until_date, "Fecha de fin de vigencia", { optional: true });
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de fin de vigencia no puede ser anterior a la fecha de inicio.");
        }
        const withdrawalRuleMode = validateWithdrawalRuleMode(baseData.withdrawal_rule_mode || (entityCode === "MX-TAM" ? "full_only" : "full_or_prize_only"), entityCode);
        const concepts = validateConcepts(baseData.concepts);
        const validationNotes = optionalText(baseData.validation_notes, { max: 1000 });
        const reason = requireText(baseData.reason || "Alta de borrador de perfil fiscal", "Motivo", { max: 500 });

        const nextVersion = db.prepare(`
            SELECT COALESCE(MAX(version), 0) + 1 FROM fiscal_profiles WHERE entity_code = ?
        `).pluck().get(entityCode);

        const info = db.prepare(`
            INSERT INTO fiscal_profiles (
                code, name, entity_code, entity_name, version, status,
                valid_from_date, valid_until_date, currency, rounding_mode, withdrawal_rule_mode,
                fiscal_validated, validation_reference, validation_notes,
                created_by, created_at, updated_by, updated_at
            ) VALUES (
                @code, @name, @entityCode, @entityName, @version, 'draft',
                @validFromDate, @validUntilDate, 'MXN', 'half_up_per_line', @withdrawalRuleMode,
                0, NULL, @validationNotes,
                @actorId, @timestamp, @actorId, @timestamp
            )
        `).run({
            code,
            name,
            entityCode,
            entityName,
            version: nextVersion,
            validFromDate,
            validUntilDate,
            withdrawalRuleMode,
            validationNotes,
            actorId: actor.id,
            timestamp,
        });

        const profileId = Number(info.lastInsertRowid);
        const insertConcept = db.prepare(`
            INSERT INTO fiscal_tax_concepts (
                fiscal_profile_id, code, name, jurisdiction, taxpayer_role, event_type,
                taxable_base_type, rate_bps, settlement_mode, causation_moment,
                enabled, display_order, legal_reference, validation_note
            ) VALUES (
                @profileId, @code, @name, @jurisdiction, @taxpayer_role, @event_type,
                @taxable_base_type, @rate_bps, @settlement_mode, @causation_moment,
                @enabled, @display_order, @legal_reference, @validation_note
            )
        `);
        for (const concept of concepts) {
            insertConcept.run({ profileId, ...concept });
        }

        const created = getFiscalProfileById(profileId);
        appendAudit({
            entityType: "profile",
            entityId: profileId,
            action: "created",
            actor,
            reason,
            validFromDate,
            validUntilDate,
            previousStatus: null,
            newStatus: "draft",
            before: null,
            after: created,
        });
        return created;
    }).immediate();
}

export function createReferenceDraftProfile(rawActor, overrides = {}) {
    return createFiscalProfile({
        ...TAMAULIPAS_2026_REFERENCE_PROFILE,
        ...overrides,
        concepts: overrides.concepts || TAMAULIPAS_2026_REFERENCE_PROFILE.concepts,
        reason: overrides.reason || "Creación de borrador inicial de referencia Tamaulipas 2026 (sujeto a validación fiscal antes de activar)",
    }, rawActor);
}

export function updateFiscalProfile(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (before.status !== "draft") {
            throw fiscalError(
                409,
                "FISCAL_PROFILE_IMMUTABLE_STATUS",
                "Sólo los perfiles en borrador pueden modificarse. Para cambiar tasas o vigencias crea una nueva versión.",
            );
        }
        const reason = requireText(input?.reason, "Motivo de modificación", { max: 500, code: "FISCAL_REASON_REQUIRED" });
        const name = input?.name !== undefined ? requireText(input.name, "Nombre del perfil", { max: 160 }) : before.name;
        const code = input?.code !== undefined ? String(input.code).trim().toUpperCase() : before.code;
        if (!CODE_RE.test(code)) throw fiscalError(400, "FISCAL_CODE_INVALID", "Código de perfil inválido.");
        const entityName = input?.entity_name !== undefined ? requireText(input.entity_name, "Entidad / plaza", { max: 120 }) : before.entity_name;
        const validFromDate = input?.valid_from_date !== undefined
            ? validDate(input.valid_from_date, "Fecha de inicio de vigencia")
            : before.valid_from_date;
        const validUntilDate = input?.valid_until_date !== undefined
            ? validDate(input.valid_until_date, "Fecha de fin de vigencia", { optional: true })
            : before.valid_until_date;
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha final de vigencia no puede ser anterior a la fecha inicial.");
        }
        const withdrawalRuleMode = validateWithdrawalRuleMode(input?.withdrawal_rule_mode !== undefined
            ? input.withdrawal_rule_mode : before.withdrawal_rule_mode, before.entity_code);
        const validationNotes = input?.validation_notes !== undefined
            ? optionalText(input.validation_notes, { max: 1000 })
            : (before.validation_notes || "");
        const concepts = input?.concepts !== undefined ? validateConcepts(input.concepts) : null;
        const { timestamp } = getCurrentDateTime();

        // Al cambiar conceptos o fechas en borrador se reinicia la marca de validación fiscal.
        db.prepare(`
            UPDATE fiscal_profiles
            SET code = @code,
                name = @name,
                entity_name = @entityName,
                valid_from_date = @validFromDate,
                valid_until_date = @validUntilDate,
                withdrawal_rule_mode = @withdrawalRuleMode,
                fiscal_validated = 0,
                validation_reference = NULL,
                validation_notes = @validationNotes,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'draft'
        `).run({
            id: before.id,
            code,
            name,
            entityName,
            validFromDate,
            validUntilDate,
            withdrawalRuleMode,
            validationNotes,
            actorId: actor.id,
            timestamp,
        });

        if (concepts) {
            db.prepare("DELETE FROM fiscal_tax_concepts WHERE fiscal_profile_id = ?").run(before.id);
            const insertConcept = db.prepare(`
                INSERT INTO fiscal_tax_concepts (
                    fiscal_profile_id, code, name, jurisdiction, taxpayer_role, event_type,
                    taxable_base_type, rate_bps, settlement_mode, causation_moment,
                    enabled, display_order, legal_reference, validation_note
                ) VALUES (
                    @profileId, @code, @name, @jurisdiction, @taxpayer_role, @event_type,
                    @taxable_base_type, @rate_bps, @settlement_mode, @causation_moment,
                    @enabled, @display_order, @legal_reference, @validation_note
                )
            `);
            for (const concept of concepts) {
                insertConcept.run({ profileId: before.id, ...concept });
            }
        }

        const after = getFiscalProfileById(before.id);
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "updated",
            actor,
            reason,
            validFromDate,
            validUntilDate,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function validateFiscalProfile(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (before.status !== "draft") {
            throw fiscalError(409, "FISCAL_PROFILE_NOT_DRAFT", "Sólo se pueden validar perfiles en estado borrador.");
        }
        validateWithdrawalRuleMode(before.withdrawal_rule_mode, before.entity_code, 409);
        const validationReference = requireText(
            input?.validationReference ?? input?.validation_reference,
            "Referencia o dictamen del responsable fiscal",
            { max: 240, code: "FISCAL_VALIDATION_REFERENCE_REQUIRED" },
        );
        const validationNotes = optionalText(input?.validationNotes ?? input?.validation_notes, { max: 1000 });
        const reason = requireText(
            input?.reason || `Validación fiscal documentada (${validationReference})`,
            "Motivo de validación",
            { max: 500 },
        );
        const { timestamp } = getCurrentDateTime();

        db.prepare(`
            UPDATE fiscal_profiles
            SET fiscal_validated = 1,
                validation_reference = @validationReference,
                validation_notes = @validationNotes,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'draft'
        `).run({
            id: before.id,
            validationReference,
            validationNotes: validationNotes || before.validation_notes || "",
            actorId: actor.id,
            timestamp,
        });

        const after = getFiscalProfileById(before.id);
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "validated",
            actor,
            reason,
            validFromDate: after.valid_from_date,
            validUntilDate: after.valid_until_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function activateFiscalProfile(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (before.status !== "draft") {
            throw fiscalError(409, "FISCAL_PROFILE_NOT_DRAFT", "Sólo se puede activar un perfil en estado borrador.");
        }
        validateWithdrawalRuleMode(before.withdrawal_rule_mode, before.entity_code, 409);
        const approvalReason = requireText(
            input?.approvalReason ?? input?.approval_reason ?? input?.reason,
            "Motivo de aprobación y activación",
            { max: 500, code: "FISCAL_APPROVAL_REASON_REQUIRED" },
        );
        const validationReference = input?.validationReference ?? input?.validation_reference ?? before.validation_reference;
        const confirmedValidation = Boolean(before.fiscal_validated || (input?.confirmFiscalValidation && validationReference));
        if (!confirmedValidation || !String(validationReference || "").trim()) {
            throw fiscalError(
                409,
                "FISCAL_VALIDATION_REQUIRED",
                "Debes registrar la validación con el responsable fiscal (referencia/dictamen) antes de activar este perfil.",
            );
        }
        const validFromDate = input?.validFromDate ?? input?.valid_from_date
            ? validDate(input.validFromDate ?? input.valid_from_date, "Fecha efectiva de inicio")
            : before.valid_from_date;
        const validUntilDate = input?.validUntilDate !== undefined || input?.valid_until_date !== undefined
            ? validDate(input.validUntilDate ?? input.valid_until_date, "Fecha efectiva de fin", { optional: true })
            : before.valid_until_date;
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de fin de vigencia no puede ser anterior a la fecha de inicio.");
        }

        assertNoProfileOverlap({
            entityCode: before.entity_code,
            validFromDate,
            validUntilDate,
            excludeId: before.id,
        });

        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE fiscal_profiles
            SET status = 'active',
                valid_from_date = @validFromDate,
                valid_until_date = @validUntilDate,
                fiscal_validated = 1,
                validation_reference = @validationReference,
                validation_notes = @validationNotes,
                approved_by = @actorId,
                approved_at = @timestamp,
                approval_reason = @approvalReason,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'draft'
        `).run({
            id: before.id,
            validFromDate,
            validUntilDate,
            validationReference: String(validationReference).trim(),
            validationNotes: optionalText(input?.validationNotes ?? input?.validation_notes) || before.validation_notes || "",
            actorId: actor.id,
            timestamp,
            approvalReason,
        });

        const after = getFiscalProfileById(before.id);
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "activated",
            actor,
            reason: approvalReason,
            validFromDate,
            validUntilDate,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function closeFiscalProfileValidity(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (before.status !== "active") {
            throw fiscalError(409, "FISCAL_PROFILE_NOT_ACTIVE", "Sólo se puede ajustar la fecha de cierre de un perfil activo.");
        }
        const validUntilDate = validDate(input?.validUntilDate ?? input?.valid_until_date, "Fecha de fin de vigencia");
        if (validUntilDate < before.valid_from_date) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de cierre no puede ser anterior al inicio de vigencia.");
        }
        const lastAssessedDate = db.prepare(`
            SELECT MAX(business_date) FROM sale_fiscal_assessments WHERE fiscal_profile_id = ?
        `).pluck().get(before.id);
        if (lastAssessedDate && validUntilDate < lastAssessedDate) {
            throw fiscalError(
                409,
                "FISCAL_VALIDITY_BEFORE_USED_DATE",
                `No se puede cerrar la vigencia antes de ${lastAssessedDate}, porque ya existen operaciones fiscales registradas en esa fecha.`,
            );
        }
        const reason = requireText(input?.reason, "Motivo del cierre de vigencia", { max: 500, code: "FISCAL_REASON_REQUIRED" });
        assertNoProfileOverlap({
            entityCode: before.entity_code,
            validFromDate: before.valid_from_date,
            validUntilDate,
            excludeId: before.id,
        });
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE fiscal_profiles
            SET valid_until_date = @validUntilDate,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'active'
        `).run({ id: before.id, validUntilDate, actorId: actor.id, timestamp });

        const after = getFiscalProfileById(before.id);
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "validity_closed",
            actor,
            reason,
            validFromDate: after.valid_from_date,
            validUntilDate: after.valid_until_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function archiveFiscalProfile(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (before.status !== "active") {
            throw fiscalError(409, "FISCAL_PROFILE_NOT_ACTIVE", "Sólo los perfiles activos pueden archivarse.");
        }
        const archiveReason = requireText(
            input?.archiveReason ?? input?.archive_reason ?? input?.reason,
            "Motivo de archivo",
            { max: 500, code: "FISCAL_REASON_REQUIRED" },
        );
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE fiscal_profiles
            SET status = 'archived',
                archived_by = @actorId,
                archived_at = @timestamp,
                archive_reason = @archiveReason,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'active'
        `).run({ id: before.id, actorId: actor.id, timestamp, archiveReason });

        const after = getFiscalProfileById(before.id);
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "archived",
            actor,
            reason: archiveReason,
            validFromDate: after.valid_from_date,
            validUntilDate: after.valid_until_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function deleteFiscalProfileDraft(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalProfileById(id);
        if (!before.can_delete) {
            throw fiscalError(
                409,
                "FISCAL_PROFILE_NOT_DELETABLE",
                "Sólo se pueden eliminar borradores nunca utilizados. Una versión activa o aplicada a operaciones sólo puede archivarse y conservarse para reimpresión y fiscalización.",
            );
        }
        const reason = requireText(input?.reason || "Eliminación de borrador no utilizado", "Motivo", { max: 500 });
        appendAudit({
            entityType: "profile",
            entityId: before.id,
            action: "deleted_draft",
            actor,
            reason,
            validFromDate: before.valid_from_date,
            validUntilDate: before.valid_until_date,
            previousStatus: before.status,
            newStatus: "deleted",
            before,
            after: null,
        });
        db.prepare("DELETE FROM fiscal_profiles WHERE id = ? AND status = 'draft'").run(before.id);
        return { deletedId: before.id };
    }).immediate();
}

/* =========================================================
   POLÍTICA COMERCIAL DE ACREDITACIÓN DE RECARGAS (SEPARADA)
========================================================= */

export function listCommercialDepositPolicies(database = db) {
    const rows = database.prepare(`
        SELECT p.*,
            cu.username AS created_by_name,
            uu.username AS updated_by_name,
            au.username AS approved_by_name,
            aru.username AS archived_by_name
        FROM commercial_deposit_policies p
        LEFT JOIN users cu ON cu.id = p.created_by
        LEFT JOIN users uu ON uu.id = p.updated_by
        LEFT JOIN users au ON au.id = p.approved_by
        LEFT JOIN users aru ON aru.id = p.archived_by
        ORDER BY p.version DESC, p.id DESC
    `).all();
    return rows.map((row) => hydrateCommercialPolicy(row, database));
}

export function getCommercialDepositPolicyById(id, database = db) {
    const policyId = Number(id);
    if (!Number.isSafeInteger(policyId) || policyId <= 0) {
        throw fiscalError(400, "COMMERCIAL_POLICY_ID_INVALID", "Identificador de política comercial inválido.");
    }
    const row = database.prepare(`
        SELECT p.*,
            cu.username AS created_by_name,
            uu.username AS updated_by_name,
            au.username AS approved_by_name,
            aru.username AS archived_by_name
        FROM commercial_deposit_policies p
        LEFT JOIN users cu ON cu.id = p.created_by
        LEFT JOIN users uu ON uu.id = p.updated_by
        LEFT JOIN users au ON au.id = p.approved_by
        LEFT JOIN users aru ON aru.id = p.archived_by
        WHERE p.id = ?
    `).get(policyId);
    if (!row) {
        throw fiscalError(404, "COMMERCIAL_POLICY_NOT_FOUND", "Política comercial de acreditación no encontrada.");
    }
    return hydrateCommercialPolicy(row, database);
}

export function getActiveCommercialDepositPolicyForDate(businessDate, database = db) {
    if (!businessDate) return null;
    const rows = database.prepare(`
        SELECT * FROM commercial_deposit_policies
        WHERE status = 'active'
          AND valid_from_date <= ?
          AND (valid_until_date IS NULL OR valid_until_date >= ?)
        ORDER BY version DESC, id DESC
    `).all(businessDate, businessDate);
    if (rows.length === 0) return null;
    if (rows.length > 1) {
        throw fiscalError(
            409,
            "COMMERCIAL_POLICY_OVERLAP_ACTIVE",
            "Existen múltiples políticas comerciales activas para la misma fecha operativa.",
        );
    }
    return hydrateCommercialPolicy(rows[0], database);
}

function assertNoCommercialPolicyOverlap({ validFromDate, validUntilDate, excludeId = null, database = db }) {
    const overlap = database.prepare(`
        SELECT id, name, version, valid_from_date, valid_until_date
        FROM commercial_deposit_policies
        WHERE status = 'active'
          AND (? IS NULL OR id <> ?)
          AND (? IS NULL OR valid_from_date <= ?)
          AND (valid_until_date IS NULL OR ? <= valid_until_date)
        LIMIT 1
    `).get(excludeId, excludeId, validUntilDate, validUntilDate, validFromDate);
    if (overlap) {
        throw fiscalError(
            409,
            "COMMERCIAL_POLICY_OVERLAP_ACTIVE",
            `Ya existe una política comercial activa (${overlap.name} v${overlap.version}) con vigencia superpuesta (${overlap.valid_from_date} a ${overlap.valid_until_date || "abierta"}). Cierra su vigencia o archívala antes de activar otra.`,
        );
    }
}

export function createCommercialDepositPolicy(input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const { timestamp } = getCurrentDateTime();
        const templateKey = input?.template;
        const template = templateKey && Object.hasOwn(COMMERCIAL_POLICY_TEMPLATES, templateKey)
            ? COMMERCIAL_POLICY_TEMPLATES[templateKey]
            : null;
        const merged = { ...(template || {}), ...(input || {}) };

        const code = String(merged.code || "COM-RES").trim().toUpperCase();
        if (!CODE_RE.test(code)) {
            throw fiscalError(400, "COMMERCIAL_POLICY_CODE_INVALID", "Código de política comercial inválido.");
        }
        const name = requireText(merged.name, "Nombre de la política comercial", { max: 160 });
        const validFromDate = validDate(merged.valid_from_date ?? merged.validFromDate, "Fecha de inicio de vigencia");
        const validUntilDate = validDate(merged.valid_until_date ?? merged.validUntilDate, "Fecha de fin de vigencia", { optional: true });
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de fin de vigencia no puede ser anterior a la fecha de inicio.");
        }
        const basePercentBps = parsePercentBpsValue(
            merged.base_percent_bps ?? merged.basePercentBps,
            merged.base_percent ?? merged.basePercent ?? (merged.reserve_percent_bps === 0 || merged.reserve_percent === 0 ? 100 : undefined),
            "Base interna comercial (%)",
        );
        const reservePercentBps = parsePercentBpsValue(
            merged.reserve_percent_bps ?? merged.reservePercentBps,
            merged.reserve_percent ?? merged.reservePercent,
            "Reserva comercial (%)",
        );
        const notes = optionalText(merged.notes, { max: 1000 });
        const reason = requireText(merged.reason || "Alta de borrador de política comercial de acreditación", "Motivo", { max: 500 });
        const nextVersion = db.prepare("SELECT COALESCE(MAX(version), 0) + 1 FROM commercial_deposit_policies").pluck().get();

        const info = db.prepare(`
            INSERT INTO commercial_deposit_policies (
                code, name, version, status, valid_from_date, valid_until_date,
                base_percent_bps, reserve_percent_bps, notes,
                created_by, created_at, updated_by, updated_at
            ) VALUES (
                @code, @name, @version, 'draft', @validFromDate, @validUntilDate,
                @basePercentBps, @reservePercentBps, @notes,
                @actorId, @timestamp, @actorId, @timestamp
            )
        `).run({
            code,
            name,
            version: nextVersion,
            validFromDate,
            validUntilDate,
            basePercentBps,
            reservePercentBps,
            notes,
            actorId: actor.id,
            timestamp,
        });

        const created = getCommercialDepositPolicyById(Number(info.lastInsertRowid));
        appendAudit({
            entityType: "commercial_policy",
            entityId: created.id,
            action: "commercial_policy_created",
            actor,
            reason,
            validFromDate,
            validUntilDate,
            previousStatus: null,
            newStatus: "draft",
            before: null,
            after: created,
        });
        return created;
    }).immediate();
}

export function updateCommercialDepositPolicy(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getCommercialDepositPolicyById(id);
        if (before.status !== "draft") {
            throw fiscalError(
                409,
                "COMMERCIAL_POLICY_IMMUTABLE_STATUS",
                "Sólo se pueden editar políticas comerciales en borrador. Para cambiar el porcentaje de reserva crea una nueva versión.",
            );
        }
        const reason = requireText(input?.reason, "Motivo de modificación", { max: 500, code: "FISCAL_REASON_REQUIRED" });
        const code = input?.code !== undefined ? String(input.code).trim().toUpperCase() : before.code;
        if (!CODE_RE.test(code)) throw fiscalError(400, "COMMERCIAL_POLICY_CODE_INVALID", "Código de política inválido.");
        const name = input?.name !== undefined ? requireText(input.name, "Nombre de la política", { max: 160 }) : before.name;
        const validFromDate = input?.valid_from_date !== undefined || input?.validFromDate !== undefined
            ? validDate(input.valid_from_date ?? input.validFromDate, "Fecha de inicio de vigencia")
            : before.valid_from_date;
        const validUntilDate = input?.valid_until_date !== undefined || input?.validUntilDate !== undefined
            ? validDate(input.valid_until_date ?? input.validUntilDate, "Fecha de fin de vigencia", { optional: true })
            : before.valid_until_date;
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de fin no puede ser anterior al inicio.");
        }
        const basePercentBps = (input?.base_percent_bps !== undefined || input?.basePercentBps !== undefined || input?.base_percent !== undefined || input?.basePercent !== undefined)
            ? parsePercentBpsValue(input.base_percent_bps ?? input.basePercentBps, input.base_percent ?? input.basePercent, "Base interna comercial (%)")
            : before.base_percent_bps;
        const reservePercentBps = (input?.reserve_percent_bps !== undefined || input?.reservePercentBps !== undefined || input?.reserve_percent !== undefined || input?.reservePercent !== undefined)
            ? parsePercentBpsValue(input.reserve_percent_bps ?? input.reservePercentBps, input.reserve_percent ?? input.reservePercent, "Reserva comercial (%)")
            : before.reserve_percent_bps;
        const notes = input?.notes !== undefined ? optionalText(input.notes, { max: 1000 }) : before.notes;
        const { timestamp } = getCurrentDateTime();

        db.prepare(`
            UPDATE commercial_deposit_policies
            SET code = @code,
                name = @name,
                valid_from_date = @validFromDate,
                valid_until_date = @validUntilDate,
                base_percent_bps = @basePercentBps,
                reserve_percent_bps = @reservePercentBps,
                notes = @notes,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'draft'
        `).run({
            id: before.id,
            code,
            name,
            validFromDate,
            validUntilDate,
            basePercentBps,
            reservePercentBps,
            notes,
            actorId: actor.id,
            timestamp,
        });

        const after = getCommercialDepositPolicyById(before.id);
        appendAudit({
            entityType: "commercial_policy",
            entityId: before.id,
            action: "commercial_policy_updated",
            actor,
            reason,
            validFromDate,
            validUntilDate,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function activateCommercialDepositPolicy(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getCommercialDepositPolicyById(id);
        if (before.status !== "draft") {
            throw fiscalError(409, "COMMERCIAL_POLICY_NOT_DRAFT", "Sólo se puede activar una política comercial en borrador.");
        }
        const approvalReason = requireText(
            input?.approvalReason ?? input?.approval_reason ?? input?.reason,
            "Motivo de aprobación y activación",
            { max: 500, code: "FISCAL_APPROVAL_REASON_REQUIRED" },
        );
        const validFromDate = input?.validFromDate ?? input?.valid_from_date
            ? validDate(input.validFromDate ?? input.valid_from_date, "Fecha efectiva de inicio")
            : before.valid_from_date;
        const validUntilDate = input?.validUntilDate !== undefined || input?.valid_until_date !== undefined
            ? validDate(input.validUntilDate ?? input.valid_until_date, "Fecha efectiva de fin", { optional: true })
            : before.valid_until_date;
        if (validUntilDate && validUntilDate < validFromDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de fin no puede ser anterior al inicio.");
        }

        assertNoCommercialPolicyOverlap({ validFromDate, validUntilDate, excludeId: before.id });
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE commercial_deposit_policies
            SET status = 'active',
                valid_from_date = @validFromDate,
                valid_until_date = @validUntilDate,
                approved_by = @actorId,
                approved_at = @timestamp,
                approval_reason = @approvalReason,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'draft'
        `).run({
            id: before.id,
            validFromDate,
            validUntilDate,
            actorId: actor.id,
            timestamp,
            approvalReason,
        });

        const after = getCommercialDepositPolicyById(before.id);
        appendAudit({
            entityType: "commercial_policy",
            entityId: before.id,
            action: "commercial_policy_activated",
            actor,
            reason: approvalReason,
            validFromDate,
            validUntilDate,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function closeCommercialDepositPolicyValidity(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getCommercialDepositPolicyById(id);
        if (before.status !== "active") {
            throw fiscalError(409, "COMMERCIAL_POLICY_NOT_ACTIVE", "Sólo se puede cerrar la vigencia de una política comercial activa.");
        }
        const validUntilDate = validDate(input?.validUntilDate ?? input?.valid_until_date, "Fecha de cierre de vigencia");
        if (validUntilDate < before.valid_from_date) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha de cierre no puede ser anterior al inicio.");
        }
        const lastUsedDate = db.prepare(`
            SELECT MAX(s.business_date)
            FROM sale_deposit_breakdown d
            JOIN sales s ON s.id = d.sale_id
            WHERE d.commercial_policy_id = ?
        `).pluck().get(before.id);
        if (lastUsedDate && validUntilDate < lastUsedDate) {
            throw fiscalError(
                409,
                "COMMERCIAL_POLICY_VALIDITY_BEFORE_USED_DATE",
                `No se puede cerrar la vigencia antes de ${lastUsedDate}, porque ya existen depósitos registrados con esta política.`,
            );
        }
        const reason = requireText(input?.reason, "Motivo del cierre de vigencia", { max: 500, code: "FISCAL_REASON_REQUIRED" });
        assertNoCommercialPolicyOverlap({ validFromDate: before.valid_from_date, validUntilDate, excludeId: before.id });
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE commercial_deposit_policies
            SET valid_until_date = @validUntilDate, updated_by = @actorId, updated_at = @timestamp
            WHERE id = @id AND status = 'active'
        `).run({ id: before.id, validUntilDate, actorId: actor.id, timestamp });

        const after = getCommercialDepositPolicyById(before.id);
        appendAudit({
            entityType: "commercial_policy",
            entityId: before.id,
            action: "commercial_policy_validity_closed",
            actor,
            reason,
            validFromDate: after.valid_from_date,
            validUntilDate: after.valid_until_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function archiveCommercialDepositPolicy(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getCommercialDepositPolicyById(id);
        if (before.status !== "active") {
            throw fiscalError(409, "COMMERCIAL_POLICY_NOT_ACTIVE", "Sólo se pueden archivar políticas comerciales activas.");
        }
        const archiveReason = requireText(
            input?.archiveReason ?? input?.archive_reason ?? input?.reason,
            "Motivo de archivo",
            { max: 500, code: "FISCAL_REASON_REQUIRED" },
        );
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE commercial_deposit_policies
            SET status = 'archived',
                archived_by = @actorId,
                archived_at = @timestamp,
                archive_reason = @archiveReason,
                updated_by = @actorId,
                updated_at = @timestamp
            WHERE id = @id AND status = 'active'
        `).run({ id: before.id, actorId: actor.id, timestamp, archiveReason });

        const after = getCommercialDepositPolicyById(before.id);
        appendAudit({
            entityType: "commercial_policy",
            entityId: before.id,
            action: "commercial_policy_archived",
            actor,
            reason: archiveReason,
            validFromDate: after.valid_from_date,
            validUntilDate: after.valid_until_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function deleteCommercialDepositPolicyDraft(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getCommercialDepositPolicyById(id);
        if (!before.can_delete) {
            throw fiscalError(
                409,
                "COMMERCIAL_POLICY_NOT_DELETABLE",
                "Sólo se pueden eliminar borradores nunca utilizados. Las versiones aplicadas se conservan archivadas para auditoría y reimpresión.",
            );
        }
        const reason = requireText(input?.reason || "Eliminación de borrador de política comercial", "Motivo", { max: 500 });
        appendAudit({
            entityType: "commercial_policy",
            entityId: before.id,
            action: "commercial_policy_deleted_draft",
            actor,
            reason,
            validFromDate: before.valid_from_date,
            validUntilDate: before.valid_until_date,
            previousStatus: before.status,
            newStatus: "deleted",
            before,
            after: null,
        });
        db.prepare("DELETE FROM commercial_deposit_policies WHERE id = ? AND status = 'draft'").run(before.id);
        return { deletedId: before.id };
    }).immediate();
}

/* =========================================================
   DISMINUCIONES FISCALES DOCUMENTADAS Y APROBADAS
========================================================= */

export function listFiscalDeductions(filters = {}, database = db) {
    const conditions = ["1 = 1"];
    const params = [];
    if (filters.fiscalProfileId) {
        conditions.push("d.fiscal_profile_id = ?");
        params.push(Number(filters.fiscalProfileId));
    }
    if (filters.status && ["draft", "approved", "revoked"].includes(filters.status)) {
        conditions.push("d.status = ?");
        params.push(filters.status);
    }
    if (filters.startDate) {
        conditions.push("d.period_end_date >= ?");
        params.push(filters.startDate);
    }
    if (filters.endDate) {
        conditions.push("d.period_start_date <= ?");
        params.push(filters.endDate);
    }
    return database.prepare(`
        SELECT d.*,
            p.name AS profile_name,
            p.version AS profile_version,
            p.entity_code,
            cu.username AS created_by_name,
            au.username AS approved_by_name,
            ru.username AS revoked_by_name
        FROM fiscal_deductions d
        JOIN fiscal_profiles p ON p.id = d.fiscal_profile_id
        LEFT JOIN users cu ON cu.id = d.created_by
        LEFT JOIN users au ON au.id = d.approved_by
        LEFT JOIN users ru ON ru.id = d.revoked_by
        WHERE ${conditions.join(" AND ")}
        ORDER BY d.period_start_date DESC, d.id DESC
    `).all(...params).map((row) => ({
        ...row,
        amount: row.amount_cents / 100,
    }));
}

export function getFiscalDeductionById(id, database = db) {
    const deductionId = Number(id);
    if (!Number.isSafeInteger(deductionId) || deductionId <= 0) {
        throw fiscalError(400, "FISCAL_DEDUCTION_ID_INVALID", "Identificador de disminución fiscal inválido.");
    }
    const row = database.prepare(`
        SELECT d.*,
            p.name AS profile_name,
            p.version AS profile_version,
            p.entity_code,
            cu.username AS created_by_name,
            au.username AS approved_by_name,
            ru.username AS revoked_by_name
        FROM fiscal_deductions d
        JOIN fiscal_profiles p ON p.id = d.fiscal_profile_id
        LEFT JOIN users cu ON cu.id = d.created_by
        LEFT JOIN users au ON au.id = d.approved_by
        LEFT JOIN users ru ON ru.id = d.revoked_by
        WHERE d.id = ?
    `).get(deductionId);
    if (!row) throw fiscalError(404, "FISCAL_DEDUCTION_NOT_FOUND", "Disminución fiscal no encontrada.");
    return { ...row, amount: row.amount_cents / 100 };
}

export function createFiscalDeduction(input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const profile = getFiscalProfileById(input?.fiscal_profile_id ?? input?.fiscalProfileId);
        const conceptCode = String(input?.concept_code ?? input?.conceptCode ?? "").trim().toLowerCase();
        const concept = profile.concepts.find((item) => item.code === conceptCode && item.taxpayer_role === "operator");
        if (!concept) {
            throw fiscalError(
                400,
                "FISCAL_DEDUCTION_CONCEPT_INVALID",
                "La disminución fiscal debe vincularse a un concepto de obligación del operador perteneciente al perfil seleccionado.",
            );
        }
        const kind = String(input?.kind ?? "").trim();
        if (!Object.hasOwn(FISCAL_DEDUCTION_KINDS, kind)) {
            throw fiscalError(400, "FISCAL_DEDUCTION_KIND_INVALID", "Tipo de disminución fiscal inválido.");
        }
        const appliesTo = String(input?.applies_to ?? input?.appliesTo ?? "tax_due").trim();
        if (!Object.hasOwn(FISCAL_DEDUCTION_APPLIES_TO, appliesTo)) {
            throw fiscalError(400, "FISCAL_DEDUCTION_SCOPE_INVALID", "Aplicación de disminución inválida.");
        }
        const periodStartDate = validDate(input?.period_start_date ?? input?.periodStartDate, "Fecha inicial del periodo");
        const periodEndDate = validDate(input?.period_end_date ?? input?.periodEndDate, "Fecha final del periodo");
        if (periodEndDate < periodStartDate) {
            throw fiscalError(400, "FISCAL_DATE_RANGE_INVALID", "La fecha final del periodo no puede ser anterior a la inicial.");
        }
        const businessDate = validDate(input?.business_date ?? input?.businessDate ?? periodStartDate, "Fecha operativa de registro");
        const amountCents = input?.amount_cents != null
            ? (() => {
                const c = Number(input.amount_cents);
                if (!Number.isSafeInteger(c) || c <= 0) throw fiscalError(400, "FISCAL_AMOUNT_INVALID", "El importe debe ser positivo.");
                return c;
            })()
            : parseMoneyCents(input?.amount, "Importe de la disminución");
        const legalBasis = requireText(input?.legal_basis ?? input?.legalBasis, "Fundamento legal", { max: 300 });
        const documentReference = requireText(input?.document_reference ?? input?.documentReference, "Referencia documental / folio", { max: 200 });
        const description = requireText(input?.description, "Descripción", { max: 500 });
        const { timestamp } = getCurrentDateTime();

        const info = db.prepare(`
            INSERT INTO fiscal_deductions (
                fiscal_profile_id, concept_code, kind, business_date,
                period_start_date, period_end_date, amount_cents, applies_to,
                legal_basis, document_reference, description, status,
                created_by, created_at
            ) VALUES (
                @profileId, @conceptCode, @kind, @businessDate,
                @periodStartDate, @periodEndDate, @amountCents, @appliesTo,
                @legalBasis, @documentReference, @description, 'draft',
                @actorId, @timestamp
            )
        `).run({
            profileId: profile.id,
            conceptCode,
            kind,
            businessDate,
            periodStartDate,
            periodEndDate,
            amountCents,
            appliesTo,
            legalBasis,
            documentReference,
            description,
            actorId: actor.id,
            timestamp,
        });

        const created = getFiscalDeductionById(Number(info.lastInsertRowid));
        appendAudit({
            entityType: "deduction",
            entityId: created.id,
            action: "deduction_created",
            actor,
            reason: input?.reason || `Registro en borrador de ${FISCAL_DEDUCTION_KINDS[kind]} (${documentReference})`,
            validFromDate: periodStartDate,
            validUntilDate: periodEndDate,
            previousStatus: null,
            newStatus: "draft",
            before: null,
            after: created,
        });
        return created;
    }).immediate();
}

export function approveFiscalDeduction(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalDeductionById(id);
        if (before.status !== "draft") {
            throw fiscalError(409, "FISCAL_DEDUCTION_NOT_DRAFT", "Sólo se pueden aprobar disminuciones en estado borrador.");
        }
        const approvalReason = requireText(
            input?.approvalReason ?? input?.approval_reason ?? input?.reason,
            "Motivo de aprobación documental",
            { max: 500, code: "FISCAL_APPROVAL_REASON_REQUIRED" },
        );
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE fiscal_deductions
            SET status = 'approved',
                approved_by = @actorId,
                approved_at = @timestamp,
                approval_reason = @approvalReason
            WHERE id = @id AND status = 'draft'
        `).run({ id: before.id, actorId: actor.id, timestamp, approvalReason });

        const after = getFiscalDeductionById(before.id);
        appendAudit({
            entityType: "deduction",
            entityId: before.id,
            action: "deduction_approved",
            actor,
            reason: approvalReason,
            validFromDate: after.period_start_date,
            validUntilDate: after.period_end_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function revokeFiscalDeduction(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalDeductionById(id);
        if (before.status !== "approved") {
            throw fiscalError(409, "FISCAL_DEDUCTION_NOT_APPROVED", "Sólo se pueden revocar disminuciones aprobadas.");
        }
        const revocationReason = requireText(
            input?.revocationReason ?? input?.revocation_reason ?? input?.reason,
            "Motivo de revocación",
            { max: 500, code: "FISCAL_REASON_REQUIRED" },
        );
        const { timestamp } = getCurrentDateTime();
        db.prepare(`
            UPDATE fiscal_deductions
            SET status = 'revoked',
                revoked_by = @actorId,
                revoked_at = @timestamp,
                revocation_reason = @revocationReason
            WHERE id = @id AND status = 'approved'
        `).run({ id: before.id, actorId: actor.id, timestamp, revocationReason });

        const after = getFiscalDeductionById(before.id);
        appendAudit({
            entityType: "deduction",
            entityId: before.id,
            action: "deduction_revoked",
            actor,
            reason: revocationReason,
            validFromDate: after.period_start_date,
            validUntilDate: after.period_end_date,
            previousStatus: before.status,
            newStatus: after.status,
            before,
            after,
        });
        return after;
    }).immediate();
}

export function deleteFiscalDeductionDraft(id, input, rawActor) {
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getFiscalDeductionById(id);
        if (before.status !== "draft") {
            throw fiscalError(409, "FISCAL_DEDUCTION_NOT_DELETABLE", "Las disminuciones aprobadas o revocadas se conservan para trazabilidad.");
        }
        const reason = requireText(input?.reason || "Eliminación de borrador de disminución fiscal", "Motivo", { max: 500 });
        appendAudit({
            entityType: "deduction",
            entityId: before.id,
            action: "deduction_deleted_draft",
            actor,
            reason,
            validFromDate: before.period_start_date,
            validUntilDate: before.period_end_date,
            previousStatus: before.status,
            newStatus: "deleted",
            before,
            after: null,
        });
        db.prepare("DELETE FROM fiscal_deductions WHERE id = ? AND status = 'draft'").run(before.id);
        return { deletedId: before.id };
    }).immediate();
}

export function listFiscalConfigurationAudit(filters = {}, database = db) {
    const conditions = ["1 = 1"];
    const params = [];
    if (filters.entityType && ["profile", "deduction", "commercial_policy"].includes(filters.entityType)) {
        conditions.push("entity_type = ?");
        params.push(filters.entityType);
    }
    if (filters.entityId) {
        conditions.push("entity_id = ?");
        params.push(Number(filters.entityId));
    }
    const limit = Math.min(500, Math.max(1, Number(filters.limit) || 100));
    return database.prepare(`
        SELECT * FROM fiscal_configuration_audit
        WHERE ${conditions.join(" AND ")}
        ORDER BY id DESC
        LIMIT ?
    `).all(...params, limit).map((row) => ({
        ...row,
        before: row.before_json ? JSON.parse(row.before_json) : null,
        after: row.after_json ? JSON.parse(row.after_json) : null,
    }));
}

/* =========================================================
   RESOLUCIÓN ACTIVA Y SIMULADOR SIN ESCRITURAS EN A NI B
========================================================= */

export function getActiveOperationalFiscalState(businessDate, database = db) {
    const targetDate = businessDate
        || database.prepare("SELECT business_date FROM business_days WHERE status = 'open' ORDER BY id DESC LIMIT 1").pluck().get()
        || getCurrentDateTime().date;
    const fiscalProfile = getActiveFiscalProfileForDate(targetDate, { database });
    const commercialPolicy = getActiveCommercialDepositPolicyForDate(targetDate, database);
    return {
        businessDate: targetDate,
        fiscalProfile,
        commercialPolicy,
    };
}

export function previewAuthorizedDeposit({ cash = 0, card = 0, dollars = 0, businessDate = null, database = db }) {
    const state = getActiveOperationalFiscalState(businessDate, database);
    const breakdown = calculateFullDepositBreakdown({
        cash,
        card,
        dollars,
        commercialPolicy: state.commercialPolicy,
        fiscalProfile: state.fiscalProfile,
    });
    const fingerprint = depositPreviewFingerprint(breakdown, state.businessDate);
    return {
        businessDate: state.businessDate,
        fingerprint,
        commercialPolicy: breakdown.commercialPolicy,
        fiscalProfile: state.fiscalProfile
            ? {
                id: state.fiscalProfile.id,
                version: state.fiscalProfile.version,
                name: state.fiscalProfile.name,
                entityCode: state.fiscalProfile.entity_code,
                entityName: state.fiscalProfile.entity_name,
                withdrawalRuleMode: state.fiscalProfile.withdrawal_rule_mode,
            }
            : null,
        deposit: {
            gross: breakdown.grossCents / 100,
            base: breakdown.baseCents / 100,
            component: breakdown.componentCents / 100,
            reserve: breakdown.reserveCents / 100,
            custody: breakdown.custodyCents / 100,
            fiscalWithheld: breakdown.fiscalWithheldCents / 100,
            fiscalAssumed: breakdown.fiscalAssumedCents / 100,
            credited: breakdown.creditedCents / 100,
            withdrawable: breakdown.creditedCents / 100,
            playOnly: 0,
            structured: breakdown.structured,
            isLegacyDefault: breakdown.isLegacyDefault,
        },
        fiscalLines: (breakdown.fiscal?.lines || []).map((line) => ({
            ...line,
            taxableBase: line.taxableBaseCents / 100,
            caused: line.causedCents / 100,
            withheld: line.withheldCents / 100,
            assumedByOperator: line.assumedByOperatorCents / 100,
        })),
    };
}

function resolveSimulatedProfile(input = {}) {
    if (input.profileId != null && input.profileId !== "" && input.profileId !== "reference") {
        return getFiscalProfileById(input.profileId);
    }
    if (input.profile && Array.isArray(input.profile.concepts)) {
        const concepts = validateConcepts(input.profile.concepts);
        const entityCode = String(input.profile.entity_code || "MX-TAM").trim().toUpperCase();
        return {
            id: null,
            code: String(input.profile.code || "SIM-PERFIL"),
            name: String(input.profile.name || "Perfil simulado"),
            entity_code: entityCode,
            entity_name: String(input.profile.entity_name || "Tamaulipas"),
            version: Number(input.profile.version) || 1,
            status: "draft",
            valid_from_date: input.profile.valid_from_date || "2026-01-01",
            valid_until_date: input.profile.valid_until_date || null,
            withdrawal_rule_mode: validateWithdrawalRuleMode(input.profile.withdrawal_rule_mode || (entityCode === "MX-TAM" ? "full_only" : "full_or_prize_only"), entityCode),
            concepts,
        };
    }
    if (input.profileId === "reference" || !input.useActiveProfile) {
        return {
            id: null,
            ...TAMAULIPAS_2026_REFERENCE_PROFILE,
            version: 1,
            status: "draft",
            concepts: TAMAULIPAS_2026_REFERENCE_PROFILE.concepts.map((c, idx) => ({ ...c, id: idx + 1 })),
        };
    }
    const active = getActiveFiscalProfileForDate(input.businessDate || getCurrentDateTime().date);
    return active || {
        id: null,
        ...TAMAULIPAS_2026_REFERENCE_PROFILE,
        version: 1,
        status: "draft",
        concepts: TAMAULIPAS_2026_REFERENCE_PROFILE.concepts.map((c, idx) => ({ ...c, id: idx + 1 })),
    };
}

function resolveSimulatedCommercialPolicy(input = {}) {
    if (input.commercialPolicyId != null && input.commercialPolicyId !== "" && input.commercialPolicyId !== "zero" && input.commercialPolicyId !== "legacy") {
        return getCommercialDepositPolicyById(input.commercialPolicyId);
    }
    if (input.commercialPolicy && typeof input.commercialPolicy === "object") {
        const basePercentBps = parsePercentBpsValue(
            input.commercialPolicy.base_percent_bps ?? input.commercialPolicy.basePercentBps,
            input.commercialPolicy.base_percent ?? input.commercialPolicy.basePercent ?? 100,
            "Base interna comercial simulada",
        );
        const reservePercentBps = parsePercentBpsValue(
            input.commercialPolicy.reserve_percent_bps ?? input.commercialPolicy.reservePercentBps,
            input.commercialPolicy.reserve_percent ?? input.commercialPolicy.reservePercent ?? 0,
            "Reserva comercial simulada",
        );
        return {
            id: null,
            version: Number(input.commercialPolicy.version) || 1,
            code: String(input.commercialPolicy.code || "SIM-COM"),
            name: String(input.commercialPolicy.name || `Reserva comercial (${formatRatePercent(effectiveCommercialReserveBps(basePercentBps, reservePercentBps))})`),
            base_percent_bps: basePercentBps,
            reserve_percent_bps: reservePercentBps,
        };
    }
    if (input.commercialPolicyId === "legacy") {
        return { id: null, version: 1, ...COMMERCIAL_POLICY_TEMPLATES.legacy_standard };
    }
    return { id: null, version: 1, ...COMMERCIAL_POLICY_TEMPLATES.zero_reserve };
}

/**
 * Simulador fiscal y de acreditación comercial 100% de sólo lectura.
 * No crea ventas, no registra impuestos causados y no escribe en A ni en B.
 */
export function simulateFiscalScenario(input = {}) {
    const profile = resolveSimulatedProfile(input);
    const commercialPolicy = resolveSimulatedCommercialPolicy(input);
    const businessDate = validDate(input.businessDate || getCurrentDateTime().date, "Fecha de simulación");

    // 1. Demo específica de acreditación comercial sin impuestos (ej. $100 recibido, reserva 0% = $100 acreditado).
    const demoDepositAmount = input.commercialDemoAmount != null ? Number(input.commercialDemoAmount) : 100;
    const demoDepositCents = parseMoneyCents(demoDepositAmount, "Importe demo comercial", { allowZero: false });
    const commercialDemoBreakdown = calculateFullDepositBreakdown({
        cash: demoDepositCents / 100,
        commercialPolicy,
        fiscalProfile: null,
    });
    const commercialDemoReceipt = {
        simulation: true,
        simulationKind: "commercial_accreditation_only",
        simulationBanner: "SIMULACIÓN — SIN VALIDEZ FISCAL",
        simulationSubbanner: "SIMULACIÓN — SIN VALIDEZ FISCAL; impuestos no calculados",
        simulationFooter: "NO REPRESENTA UNA OPERACIÓN REAL",
        folio: "SIM-COM-00001",
        saleId: "SIM-COM-00001",
        businessDate,
        transactionDate: businessDate,
        transactionTime: "12:00:00",
        customer: "CLIENTE SIMULADO (DEMO)",
        cashier: "SIMULADOR",
        currency: "MXN",
        status: "active",
        amounts: { efectivo: commercialDemoBreakdown.grossCents / 100 },
        deposit: {
            gross: commercialDemoBreakdown.grossCents / 100,
            base: commercialDemoBreakdown.baseCents / 100,
            reserve: commercialDemoBreakdown.reserveCents / 100,
            custody: commercialDemoBreakdown.custodyCents / 100,
            credited: commercialDemoBreakdown.creditedCents / 100,
            fiscalWithheld: 0,
            structured: true,
            taxesNotCalculated: true,
            commercialPolicy: commercialDemoBreakdown.commercialPolicy,
        },
        notice: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE. Impuestos: no calculados en esta simulación.",
    };

    // 2. Simulación fiscal de recarga / depósito (ej. $1,000 -> Participación estatal 10% = $100 -> Neto $900).
    const depositGross = input.depositAmount != null ? Number(input.depositAmount) : 1000;
    const depositGrossCents = parseMoneyCents(depositGross, "Importe bruto de depósito simulado", { allowZero: false });
    const depositPaymentMethod = ["efectivo", "tarjeta", "dolares"].includes(input.depositPaymentMethod)
        ? input.depositPaymentMethod
        : null;
    // El importe de prueba no implica que exista un medio de pago real.
    // El motor recibe el bruto en un canal neutro para calcularlo, pero el
    // comprobante simulado no inventa una forma de pago si no se indicó una.
    const depositChannels = {
        cash: depositPaymentMethod === null || depositPaymentMethod === "efectivo" ? depositGrossCents / 100 : 0,
        card: depositPaymentMethod === "tarjeta" ? depositGrossCents / 100 : 0,
        dollars: depositPaymentMethod === "dolares" ? depositGrossCents / 100 : 0,
    };
    const depositCalc = calculateFullDepositBreakdown({
        ...depositChannels,
        commercialPolicy,
        fiscalProfile: profile,
    });
    const depositSimulatedReceipt = {
        simulation: true,
        simulationKind: "fiscal_deposit",
        simulationBanner: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
        simulationSubbanner: "SIMULACIÓN — SIN VALIDEZ FISCAL",
        simulationFooter: "NO REPRESENTA UNA OPERACIÓN REAL",
        folio: "SIM-00001",
        saleId: "SIM-00001",
        businessDate,
        transactionDate: businessDate,
        transactionTime: "12:00:00",
        customer: "CLIENTE SIMULADO",
        cashier: "SIMULADOR",
        currency: "MXN",
        status: "active",
        amounts: depositPaymentMethod ? { [depositPaymentMethod]: depositCalc.grossCents / 100 } : {},
        deposit: {
            gross: depositCalc.grossCents / 100,
            base: depositCalc.baseCents / 100,
            reserve: depositCalc.reserveCents / 100,
            custody: depositCalc.custodyCents / 100,
            credited: depositCalc.creditedCents / 100,
            fiscalWithheld: depositCalc.fiscalWithheldCents / 100,
            structured: true,
            commercialPolicy: depositCalc.commercialPolicy,
            fiscalProfile: {
                id: profile.id,
                version: profile.version,
                name: profile.name,
                entityCode: profile.entity_code,
                entityName: profile.entity_name,
            },
        },
        fiscal: depositCalc.fiscal ? {
            profileId: profile.id,
            profileVersion: profile.version,
            profileName: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            deposit: {
                ...depositCalc.fiscal,
                gross: depositCalc.fiscal.grossCents / 100,
                taxableBase: depositCalc.fiscal.taxableBaseCents / 100,
                causedTax: depositCalc.fiscal.causedTaxCents / 100,
                withheldTax: depositCalc.fiscal.withheldTaxCents / 100,
                assumedByOperator: depositCalc.fiscal.assumedByOperatorCents / 100,
                clientNet: depositCalc.fiscal.clientNetCents / 100,
                lines: depositCalc.fiscal.lines.map((line) => ({
                    ...line,
                    taxableBase: line.taxableBaseCents / 100,
                    caused: line.causedCents / 100,
                    withheld: line.withheldCents / 100,
                    assumedByOperator: line.assumedByOperatorCents / 100,
                })),
            },
        } : null,
        notice: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE. No crea ventas ni impuestos en A/B ni sustituye un CFDI.",
    };

    // 3. Simulación fiscal de pago de premio / retiro (ej. $5,000 premio gravable -> ISR 1% $50 + Estatal 6% $300 -> Neto $4,650).
    const withdrawalKind = input.withdrawalKind ?? (profile.withdrawal_rule_mode === "full_only" ? "full" : "prize_only");
    if (!["full", "prize_only"].includes(withdrawalKind)) {
        throw fiscalError(400, "FISCAL_WITHDRAWAL_RULE_INVALID", "Modalidad de retiro simulada inválida.");
    }
    if (profile.withdrawal_rule_mode === "full_only" && withdrawalKind === "prize_only") {
        throw fiscalError(400, "FISCAL_WITHDRAWAL_MODE_DISABLED", "Este perfil requiere retiro total, también en la vista previa.");
    }
    const prizeRefundCents = input.refundCapitalAmount != null
        ? parseMoneyCents(input.refundCapitalAmount, "Capital redimible simulado", { allowZero: true })
        : 0;
    const prizeGrossCents = input.withdrawalGrossAmount != null
        ? parseMoneyCents(input.withdrawalGrossAmount, "Importe bruto de retiro simulado", { allowZero: false })
        : (input.prizeAmount != null
            ? parseMoneyCents(input.prizeAmount, "Premio gravable simulado", { allowZero: false }) + prizeRefundCents
            : 500000);
    const effectiveRefundCents = withdrawalKind === "prize_only" ? 0 : Math.min(prizeGrossCents, prizeRefundCents);
    const effectivePrizeCents = prizeGrossCents - effectiveRefundCents;
    const withdrawalCalc = calculateWithdrawalFiscal({
        grossCents: prizeGrossCents,
        refundCents: effectiveRefundCents,
        prizeCents: effectivePrizeCents,
        verified: true,
        profile,
    });
    const prizeSimulatedReceipt = {
        simulation: true,
        simulationKind: "fiscal_prize",
        simulationBanner: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE",
        simulationSubbanner: "SIMULACIÓN — SIN VALIDEZ FISCAL",
        simulationFooter: "NO REPRESENTA UNA OPERACIÓN REAL",
        folio: "SIM-00002",
        saleId: "SIM-00002",
        businessDate,
        transactionDate: businessDate,
        transactionTime: "12:05:00",
        customer: "CLIENTE SIMULADO",
        cashier: "SIMULADOR",
        currency: "MXN",
        status: "active",
        amounts: { pago: withdrawalCalc.grossCents / 100, pago_balance: withdrawalCalc.grossCents / 100 },
        withdrawal: {
            kind: withdrawalKind,
            gross: withdrawalCalc.grossCents / 100,
            refund: withdrawalCalc.refundCents / 100,
            prize: withdrawalCalc.prizeCents / 100,
            federal: withdrawalCalc.federalCents / 100,
            state: withdrawalCalc.stateCents / 100,
            otherTax: withdrawalCalc.otherTaxCents / 100,
            assumedTax: withdrawalCalc.assumedTaxCents / 100,
            unclassified: 0,
            net: withdrawalCalc.netCents / 100,
            balanceAfter: 0,
            fiscalProfile: {
                id: profile.id,
                version: profile.version,
                name: profile.name,
                entityCode: profile.entity_code,
                entityName: profile.entity_name,
            },
            fiscal: withdrawalCalc.fiscal ? {
                ...withdrawalCalc.fiscal,
                gross: withdrawalCalc.fiscal.grossCents / 100,
                taxableBase: withdrawalCalc.fiscal.taxableBaseCents / 100,
                causedTax: withdrawalCalc.fiscal.causedTaxCents / 100,
                withheldTax: withdrawalCalc.fiscal.withheldTaxCents / 100,
                assumedByOperator: withdrawalCalc.fiscal.assumedByOperatorCents / 100,
                clientNet: withdrawalCalc.fiscal.clientNetCents / 100,
                lines: withdrawalCalc.fiscal.lines.map((line) => ({
                    ...line,
                    taxableBase: line.taxableBaseCents / 100,
                    caused: line.causedCents / 100,
                    withheld: line.withheldCents / 100,
                    assumedByOperator: line.assumedByOperatorCents / 100,
                })),
            } : null,
        },
        fiscal: withdrawalCalc.fiscal ? {
            profileId: profile.id,
            profileVersion: profile.version,
            profileName: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            withdrawal: {
                ...withdrawalCalc.fiscal,
                gross: withdrawalCalc.fiscal.grossCents / 100,
                taxableBase: withdrawalCalc.fiscal.taxableBaseCents / 100,
                causedTax: withdrawalCalc.fiscal.causedTaxCents / 100,
                withheldTax: withdrawalCalc.fiscal.withheldTaxCents / 100,
                assumedByOperator: withdrawalCalc.fiscal.assumedByOperatorCents / 100,
                clientNet: withdrawalCalc.fiscal.clientNetCents / 100,
                lines: withdrawalCalc.fiscal.lines.map((line) => ({
                    ...line,
                    taxableBase: line.taxableBaseCents / 100,
                    caused: line.causedCents / 100,
                    withheld: line.withheldCents / 100,
                    assumedByOperator: line.assumedByOperatorCents / 100,
                })),
            },
        } : null,
        notice: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE. No crea pagos ni impuestos en A/B ni sustituye un CFDI.",
    };

    // 4. Obligaciones propias del operador (separadas del saldo y ticket del participante).
    const operatorMetrics = {
        grossDepositsCents: parseMoneyCents(input.operatorGrossDeposits ?? 100000, "Recargas brutas del periodo", { allowZero: true }),
        withdrawalsGrossCents: parseMoneyCents(input.operatorWithdrawalsGross ?? 60000, "Pagos y devoluciones del periodo", { allowZero: true }),
        prizesPaidCents: parseMoneyCents(input.operatorPrizesPaid ?? 35000, "Premios pagados del periodo", { allowZero: true }),
        coinInCents: parseMoneyCents(input.operatorCoinIn ?? 250000, "Coin In del periodo", { allowZero: true }),
        machineWinCents: parseMoneyCents(input.operatorMachineWin ?? 40000, "Resultado neto de máquina", { allowZero: true }),
    };
    const simulatedDeductions = Array.isArray(input.simulatedDeductions)
        ? input.simulatedDeductions.map((item, idx) => ({
            id: idx + 1,
            concept_code: String(item.concept_code || ""),
            kind: String(item.kind || "acreditamiento"),
            applies_to: item.applies_to === "tax_base" ? "tax_base" : "tax_due",
            amount_cents: parseMoneyCents(item.amount ?? 0, "Disminución simulada", { allowZero: true }),
            legal_basis: String(item.legal_basis || "Simulación ilustrativa"),
            document_reference: String(item.document_reference || `SIM-DOC-${idx + 1}`),
            description: String(item.description || "Disminución hipotética"),
            status: "approved",
            approved_at: null,
        })).filter((item) => item.amount_cents > 0)
        : [];
    const operatorObligations = calculateOperatorPeriodObligations({
        metrics: operatorMetrics,
        profile,
        approvedDeductions: simulatedDeductions,
    });

    return {
        simulation: true,
        disclaimer: "SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE. Ningún movimiento fue registrado en Base A ni proyectado en Base B.",
        businessDate,
        profile: {
            id: profile.id,
            code: profile.code,
            name: profile.name,
            entityCode: profile.entity_code,
            entityName: profile.entity_name,
            version: profile.version,
            status: profile.status,
            validFromDate: profile.valid_from_date,
            validUntilDate: profile.valid_until_date,
        },
        commercialPolicy: commercialDemoBreakdown.commercialPolicy,
        commercialDemo: {
            gross: commercialDemoBreakdown.grossCents / 100,
            base: commercialDemoBreakdown.baseCents / 100,
            reserve: commercialDemoBreakdown.reserveCents / 100,
            credited: commercialDemoBreakdown.creditedCents / 100,
            taxesCalculated: false,
            receipt: commercialDemoReceipt,
        },
        deposit: {
            gross: depositCalc.grossCents / 100,
            commercialBase: depositCalc.baseCents / 100,
            commercialReserve: depositCalc.reserveCents / 100,
            fiscalWithheld: depositCalc.fiscalWithheldCents / 100,
            fiscalAssumed: depositCalc.fiscalAssumedCents / 100,
            credited: depositCalc.creditedCents / 100,
            paymentMethod: depositPaymentMethod,
            lines: depositSimulatedReceipt.fiscal?.deposit?.lines || [],
            receipt: depositSimulatedReceipt,
        },
        prize: {
            kind: withdrawalKind,
            gross: withdrawalCalc.grossCents / 100,
            refund: withdrawalCalc.refundCents / 100,
            prize: withdrawalCalc.prizeCents / 100,
            federal: withdrawalCalc.federalCents / 100,
            state: withdrawalCalc.stateCents / 100,
            otherTax: withdrawalCalc.otherTaxCents / 100,
            totalWithheld: (withdrawalCalc.federalCents + withdrawalCalc.stateCents + withdrawalCalc.otherTaxCents) / 100,
            assumedByOperator: withdrawalCalc.assumedTaxCents / 100,
            net: withdrawalCalc.netCents / 100,
            lines: prizeSimulatedReceipt.fiscal?.withdrawal?.lines || [],
            receipt: prizeSimulatedReceipt,
        },
        operatorObligations: {
            notice: "Obligaciones propias del operador calculadas sobre actividad de periodo. Nunca se descuentan del saldo del cliente ni se imprimen en su comprobante.",
            metrics: {
                grossDeposits: operatorMetrics.grossDepositsCents / 100,
                withdrawalsGross: operatorMetrics.withdrawalsGrossCents / 100,
                prizesPaid: operatorMetrics.prizesPaidCents / 100,
                coinIn: operatorMetrics.coinInCents / 100,
                machineWin: operatorMetrics.machineWinCents / 100,
                netGamingRevenue: Math.max(0, operatorMetrics.grossDepositsCents - operatorMetrics.withdrawalsGrossCents) / 100,
            },
            items: operatorObligations.items.map((item) => ({
                ...item,
                grossBase: item.grossBaseCents / 100,
                appliedBaseDeductions: item.appliedBaseDeductionsCents / 100,
                adjustedBase: item.adjustedBaseCents / 100,
                grossTax: item.grossTaxCents / 100,
                appliedTaxCredits: item.appliedTaxCreditsCents / 100,
                netTaxDue: item.netTaxDueCents / 100,
            })),
            totals: {
                grossTax: operatorObligations.totals.grossTaxCents / 100,
                appliedBaseDeductions: operatorObligations.totals.appliedBaseDeductionsCents / 100,
                appliedTaxCredits: operatorObligations.totals.appliedTaxCreditsCents / 100,
                netTaxDue: operatorObligations.totals.netTaxDueCents / 100,
            },
        },
    };
}
