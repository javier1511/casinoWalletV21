import db from "../database/db.js";
import { ROLES } from "../config/roles.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import {
    getActiveOperationalFiscalState,
    simulateFiscalScenario,
} from "../fiscal/fiscalConfig.service.js";
import { validateReceiptPresentationLayout } from "../utils/receiptPresentation.js";

/* Esta configuración nunca recibe datos financieros ni participa en el motor
   de acreditación. Sólo versiona textos complementarios de presentación. */
const TARGETS = Object.freeze({ A: "Base A", B: "Base B" });
const KINDS = Object.freeze({ deposit: "Depósito", refund: "Devolución", prize: "Premio" });
const ALIGNMENTS = Object.freeze({ left: "Izquierda", center: "Centro" });

function fail(status, code, message) {
    return Object.assign(new Error(message), { status, code });
}

function checkBody(input, keys) {
    if (!input || typeof input !== "object" || Array.isArray(input)
        || Object.keys(input).some((key) => !keys.includes(key))) {
        throw fail(400, "RECEIPT_TEMPLATE_INPUT_INVALID", "Campos de configuración de ticket no admitidos.");
    }
}

function checkTarget(target) {
    if (typeof target !== "string" || !Object.hasOwn(TARGETS, target)) {
        throw fail(400, "RECEIPT_TEMPLATE_TARGET_INVALID", "Selecciona la plantilla de Base A o Base B.");
    }
    return target;
}

function checkKind(kind) {
    if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) {
        throw fail(400, "RECEIPT_TEMPLATE_KIND_INVALID", "Selecciona depósito, devolución o premio.");
    }
    return kind;
}

function checkReason(value) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 240
        || /[\u0000-\u001f\u007f]/.test(value)) {
        throw fail(400, "RECEIPT_TEMPLATE_REASON_REQUIRED", "Indica un motivo de 1 a 240 caracteres.");
    }
    return value.trim();
}

function resolveActor(actor) {
    const id = Number(actor?.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        throw fail(401, "RECEIPT_TEMPLATE_ACTOR_REQUIRED", "Inicia sesión para configurar los tickets.");
    }
    const user = db.prepare("SELECT id, username, role FROM users WHERE id = ?").get(id);
    if (!user || ![ROLES.ADMIN, ROLES.SUPERADMIN].includes(user.role)) {
        throw fail(403, "RECEIPT_TEMPLATE_FORBIDDEN", "No tienes permiso para configurar tickets.");
    }
    return user;
}

function rowToTemplate(row) {
    if (!row) return null;
    return {
        id: row.id,
        target: row.target,
        kind: row.kind,
        version: row.version,
        status: row.status,
        layout: validateReceiptPresentationLayout(JSON.parse(row.layout_json)),
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedBy: row.updated_by,
        updatedAt: row.updated_at,
        activatedBy: row.activated_by,
        activatedAt: row.activated_at,
        archivedBy: row.archived_by,
        archivedAt: row.archived_at,
    };
}

function checkId(id) {
    const number = typeof id === "number" || typeof id === "string" && /^\d+$/.test(id) ? Number(id) : NaN;
    if (!Number.isSafeInteger(number) || number < 1) {
        throw fail(400, "RECEIPT_TEMPLATE_ID_INVALID", "Identificador de plantilla inválido.");
    }
    return number;
}

export function getReceiptTemplate(id) {
    const row = db.prepare("SELECT * FROM receipt_template_versions WHERE id = ?").get(checkId(id));
    if (!row) throw fail(404, "RECEIPT_TEMPLATE_NOT_FOUND", "No se encontró la plantilla.");
    return rowToTemplate(row);
}

export function listReceiptTemplates() {
    return {
        catalog: { targets: TARGETS, kinds: KINDS, alignments: ALIGNMENTS, maxRows: 8, maxConcept: 48, maxValue: 120 },
        templates: db.prepare(`SELECT * FROM receipt_template_versions
            ORDER BY target, kind, version DESC`).all().map(rowToTemplate),
    };
}

function appendAudit(action, before, after, actor, reason, timestamp) {
    const template = after || before;
    db.prepare(`INSERT INTO receipt_template_audit
        (template_id,target,kind,version,action,actor_id,actor_username,reason,before_json,after_json,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(template.id, template.target, template.kind, template.version,
        action, actor.id, actor.username, reason, before ? JSON.stringify(before) : null,
        after ? JSON.stringify(after) : null, timestamp);
}

export function listReceiptTemplateHistory(query = {}) {
    const clauses = [];
    const args = [];
    if (query.target != null) { clauses.push("target = ?"); args.push(checkTarget(query.target)); }
    if (query.kind != null) { clauses.push("kind = ?"); args.push(checkKind(query.kind)); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return db.prepare(`SELECT * FROM receipt_template_audit ${where} ORDER BY id DESC LIMIT 250`)
        .all(...args).map((row) => ({
            id: row.id, templateId: row.template_id, target: row.target, kind: row.kind,
            version: row.version, action: row.action, actorId: row.actor_id, actorUsername: row.actor_username,
            reason: row.reason, before: row.before_json ? JSON.parse(row.before_json) : null,
            after: row.after_json ? JSON.parse(row.after_json) : null, createdAt: row.created_at,
        }));
}

export function createReceiptTemplate(input, rawActor) {
    checkBody(input, ["target", "kind", "layout", "reason"]);
    const target = checkTarget(input.target);
    const kind = checkKind(input.kind);
    const layout = validateReceiptPresentationLayout(input.layout);
    const reason = checkReason(input.reason);
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const timestamp = getCurrentDateTime().timestamp;
        // Incluye borradores eliminados: no se reutiliza una revisión auditada.
        const version = db.prepare(`SELECT COALESCE(MAX(version),0)+1 AS next FROM (
            SELECT version FROM receipt_template_versions WHERE target = ? AND kind = ?
            UNION ALL SELECT version FROM receipt_template_audit WHERE target = ? AND kind = ?
        )`).get(target, kind, target, kind).next;
        const { lastInsertRowid } = db.prepare(`INSERT INTO receipt_template_versions
            (target, kind, version, layout_json, created_by, created_at, updated_by, updated_at)
            VALUES (?,?,?,?,?,?,?,?)`).run(target, kind, version, JSON.stringify(layout), actor.id,
            timestamp, actor.id, timestamp);
        const after = getReceiptTemplate(Number(lastInsertRowid));
        appendAudit("create", null, after, actor, reason, timestamp);
        return after;
    }).immediate();
}

function requireDraft(template) {
    if (template.status !== "draft") {
        throw fail(409, "RECEIPT_TEMPLATE_IMMUTABLE", "Sólo puedes editar o eliminar un borrador; crea una nueva versión.");
    }
}

export function updateReceiptTemplate(id, input, rawActor) {
    checkBody(input, ["layout", "reason"]);
    const layout = validateReceiptPresentationLayout(input.layout);
    const reason = checkReason(input.reason);
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getReceiptTemplate(id);
        requireDraft(before);
        const timestamp = getCurrentDateTime().timestamp;
        db.prepare(`UPDATE receipt_template_versions SET layout_json=?,updated_by=?,updated_at=? WHERE id=?`)
            .run(JSON.stringify(layout), actor.id, timestamp, before.id);
        const after = getReceiptTemplate(before.id);
        appendAudit("update", before, after, actor, reason, timestamp);
        return after;
    }).immediate();
}

function archiveActiveTemplate(before, actor, reason, timestamp) {
    if (before.status !== "active") {
        throw fail(409, "RECEIPT_TEMPLATE_NOT_ACTIVE", "Sólo puedes archivar una plantilla activa.");
    }
    db.prepare(`UPDATE receipt_template_versions SET status='archived',archived_by=?,archived_at=?,updated_by=?,updated_at=? WHERE id=?`)
        .run(actor.id, timestamp, actor.id, timestamp, before.id);
    const after = getReceiptTemplate(before.id);
    appendAudit("archive", before, after, actor, reason, timestamp);
    return after;
}

export function activateReceiptTemplate(id, input, rawActor) {
    checkBody(input, ["reason", "adminPassword"]);
    const reason = checkReason(input.reason);
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getReceiptTemplate(id);
        if (before.status === "active") return before; // Reintento de activación.
        requireDraft(before);
        const timestamp = getCurrentDateTime().timestamp;
        const previous = rowToTemplate(db.prepare(`SELECT * FROM receipt_template_versions
            WHERE target=? AND kind=? AND status='active'`).get(before.target, before.kind));
        if (previous) archiveActiveTemplate(previous, actor, reason, timestamp);
        db.prepare(`UPDATE receipt_template_versions SET status='active',activated_by=?,activated_at=?,updated_by=?,updated_at=? WHERE id=?`)
            .run(actor.id, timestamp, actor.id, timestamp, before.id);
        const after = getReceiptTemplate(before.id);
        appendAudit("activate", before, after, actor, reason, timestamp);
        return after;
    }).immediate();
}

export function archiveReceiptTemplate(id, input, rawActor) {
    checkBody(input, ["reason", "adminPassword"]);
    const reason = checkReason(input.reason);
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getReceiptTemplate(id);
        if (before.status === "archived") return before;
        return archiveActiveTemplate(before, actor, reason, getCurrentDateTime().timestamp);
    }).immediate();
}

export function deleteReceiptTemplateDraft(id, input, rawActor) {
    checkBody(input, ["reason"]);
    const reason = checkReason(input.reason);
    return db.transaction(() => {
        const actor = resolveActor(rawActor);
        const before = getReceiptTemplate(id);
        requireDraft(before);
        db.prepare("DELETE FROM receipt_template_versions WHERE id=?").run(before.id);
        appendAudit("delete", before, null, actor, reason, getCurrentDateTime().timestamp);
        return { deletedId: before.id };
    }).immediate();
}

// Se congela únicamente esta vista declarativa al emitir cada comprobante.
// Los valores financieros se obtienen del comprobante original.
export function getActiveReceiptPresentations(kind, database = db) {
    const result = { A: null, B: null };
    if (kind == null) return result;
    checkKind(kind);
    for (const row of database.prepare(`SELECT id,target,kind,version,layout_json FROM receipt_template_versions
        WHERE kind=? AND status='active'`).all(kind)) {
        // Una presentación inválida nunca debe impedir el registro financiero
        // ni sustituir sus conceptos obligatorios. Se omite sólo su adorno.
        try {
            result[row.target] = { id: row.id, target: row.target, kind: row.kind, version: row.version,
                layout: validateReceiptPresentationLayout(JSON.parse(row.layout_json)) };
        } catch {
            result[row.target] = null;
        }
    }
    return result;
}

function previewMoney(input, label, allowZero = false) {
    if (typeof input !== "number" || !Number.isFinite(input) || input > 1_000_000_000
        || (allowZero ? input < 0 : input <= 0)
        || Math.abs(Math.round(input * 100) - input * 100) > 0.00001) {
        throw fail(400, "RECEIPT_TEMPLATE_PREVIEW_AMOUNT_INVALID", `${label}: introduce un importe válido con hasta dos decimales.`);
    }
    return input;
}

export function previewReceiptTemplate(input) {
    checkBody(input, ["target", "kind", "layout", "amount", "capital"]);
    const target = checkTarget(input.target);
    const kind = checkKind(input.kind);
    const layout = validateReceiptPresentationLayout(input.layout);
    const amount = previewMoney(input.amount, "Importe de prueba");
    const capital = kind === "refund" ? amount : kind === "prize"
        ? previewMoney(input.capital ?? 0, "Capital de prueba", true) : 0;
    if (kind === "prize" && capital >= amount) {
        throw fail(400, "RECEIPT_TEMPLATE_PREVIEW_CAPITAL_INVALID", "El capital de prueba debe ser menor al importe del premio y devolución combinados.");
    }
    if (kind !== "prize" && input.capital != null && input.capital !== 0) {
        throw fail(400, "RECEIPT_TEMPLATE_PREVIEW_CAPITAL_INVALID", "Este tipo de comprobante no admite capital adicional de prueba.");
    }
    const fiscal = getActiveOperationalFiscalState();
    const scenario = simulateFiscalScenario({
        profileId: fiscal.fiscalProfile?.id ?? "reference",
        commercialPolicyId: fiscal.commercialPolicy?.id ?? "zero",
        businessDate: fiscal.businessDate,
        depositAmount: kind === "deposit" ? amount : 100,
        withdrawalKind: "full",
        withdrawalGrossAmount: kind === "deposit" ? 100 : amount,
        refundCapitalAmount: capital,
    });
    const original = kind === "deposit" ? scenario.deposit.receipt : scenario.prize.receipt;
    const receipt = { ...original, receiptSource: target, presentation: { id: null, version: null, target, kind, layout } };
    return { receipt, target, kind, profileStatus: fiscal.fiscalProfile ? "active" : "reference", businessDate: fiscal.businessDate };
}
