import db from "../database/db.js";
import { hasActiveCashierOperation } from "./securityCoordination.service.js";

// El UID identifica una cuenta; no prueba que el chip sea original.
// La operación normal no requiere PIN ni autorización previa del cajero.
export const normalizeUid = (value) => {
    return String(value ?? "")
        .trim()
        .toUpperCase();
};
const UID_PATTERN = /^(?:[A-F0-9]{8}|[A-F0-9]{14}|[A-F0-9]{20})$/;
export const isValidCardUid = (uid) => UID_PATTERN.test(uid);
function positiveId(value, errorCode) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new Error(errorCode);
    }
    return id;
}
function securityEvent(type, actorId, clientId, machineId, detail = {}) {
    db.prepare(
        `
        INSERT INTO
            security_events (actor_id, event_type, client_id, machine_id, detail_json, created_at)
        VALUES
            (?, ?, ?, ?, ?, ?)
        `,
    ).run(
        actorId ?? null,
        type,
        clientId ?? null,
        machineId ?? null,
        JSON.stringify(detail),
        new Date().toISOString(),
    );
}
function clientWithCard(value) {
    const id = positiveId(value, "CLIENT_ID_INVALID");
    const client = db
        .prepare(
            `
        SELECT
            id,
            card_uid
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(id);
    if (!client || !UID_PATTERN.test(normalizeUid(client.card_uid))) {
        throw new Error("CLIENT_CARD_INVALID");
    }
    const cardUid = normalizeUid(client.card_uid);
    const matches = db
        .prepare(
            `
        SELECT
            COUNT(*) AS total
        FROM
            clients
        WHERE
            UPPER(TRIM(card_uid)) = ?
        `,
        )
        .get(cardUid);
    if (matches.total !== 1) {
        throw new Error("CARD_UID_DUPLICATED_REQUIRES_REVIEW");
    }
    return {
        ...client,
        card_uid: cardUid,
    };
}
function storedCard(clientId) {
    return db
        .prepare(
            `
        SELECT
            client_id,
            card_uid,
            status,
            updated_at
        FROM
            client_card_security
        WHERE
            client_id = ?
        `,
        )
        .get(clientId);
}
function effectiveStatus(client, card) {
    // Una tarjeta ya registrada en clients funciona sin enrolamiento adicional.
    if (!card) {
        return "enabled";
    }
    if (normalizeUid(card.card_uid) !== client.card_uid) {
        return "needs_review";
    }
    return card.status;
}
export function cardStatus(id) {
    const client = clientWithCard(id);
    const card = storedCard(client.id);
    return {
        clientId: client.id,
        cardUid: client.card_uid,
        security: {
            status: effectiveStatus(client, card),
            updatedAt: card?.updated_at ?? null,
        },
        mode: "registered_uid",
        requiresClientPin: false,
        cryptographicCardAuthentication: false,
    };
}
export function assertClientCardEnabled(id, presentedUid) {
    const client = clientWithCard(id);
    if (
        presentedUid !== undefined &&
        normalizeUid(presentedUid) !== client.card_uid
    ) {
        throw new Error("INVALID_CARD_UID");
    }
    const status = effectiveStatus(client, storedCard(client.id));
    if (status === "needs_review") {
        throw new Error("CARD_STATE_CHANGED");
    }
    if (status !== "enabled") {
        throw new Error("CARD_REVOKED");
    }
    return client;
}
function setCardStatus(id, status, actorId, reason) {
    const actor = positiveId(actorId, "ACTOR_ID_INVALID");
    const explanation = typeof reason === "string" ? reason.trim() : "";
    if (explanation.length < 8 || explanation.length > 500) {
        throw new Error("CARD_REASON_REQUIRED");
    }
    return db
        .transaction(() => {
            const client = clientWithCard(id);

            // Las columnas PIN se conservan por compatibilidad con la entrega anterior.
            // Se vacían y NUNCA participan en la autorización de una operación.
            db.prepare(
                `
        INSERT INTO
            client_card_security (
                client_id,
                card_uid,
                status,
                pin_hash,
                pin_salt,
                updated_by,
                updated_at
            )
        VALUES
            (?, ?, ?, '', '', ?, ?)
        ON CONFLICT (client_id) DO UPDATE
        SET
            card_uid = excluded.card_uid,
            status = excluded.status,
            pin_hash = '',
            pin_salt = '',
            failed_attempts = 0,
            locked_until = NULL,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at
        `,
            ).run(
                client.id,
                client.card_uid,
                status,
                actor,
                new Date().toISOString(),
            );

            // Los permisos temporales anteriores ya no se usan. No quedan reutilizables.
            db.prepare(
                `
        DELETE FROM card_authorizations
        WHERE
            client_id = ?
        `,
            ).run(client.id);
            securityEvent(
                status === "enabled" ? "card_enabled" : "card_revoked",
                actor,
                client.id,
                null,
                {
                    reason: explanation,
                },
            );
            return cardStatus(client.id);
        })
        .immediate();
}
export const enableCard = (id, actorId, reason) => {
    return setCardStatus(id, "enabled", actorId, reason);
};
export const revokeCard = (id, actorId, reason) => {
    return setCardStatus(id, "revoked", actorId, reason);
};

// Usado dentro de la transacción del reemplazo de tarjeta autorizado.
export function recordCardReplacement(id, actorId) {
    return enableCard(
        id,
        actorId,
        "Reemplazo de tarjeta realizado por operador autorizado",
    );
}
export function validateCardForMachine(
    machineValue,
    presentedUid,
    gatewayValue,
) {
    const machineId = positiveId(machineValue, "MACHINE_ID_INVALID");
    const gatewayId = positiveId(gatewayValue, "GATEWAY_ID_INVALID");
    const cardUid =
        typeof presentedUid === "string" ? normalizeUid(presentedUid) : "";
    if (!UID_PATTERN.test(cardUid)) {
        throw new Error("CARD_UID_INVALID");
    }
    const matches = db
        .prepare(
            `
        SELECT
            id
        FROM
            clients
        WHERE
            UPPER(TRIM(card_uid)) = ?
        `,
        )
        .all(cardUid);
    if (matches.length === 0) {
        throw new Error("CARD_NOT_REGISTERED");
    }
    if (matches.length !== 1) {
        throw new Error("CARD_UID_DUPLICATED_REQUIRES_REVIEW");
    }
    const client = assertClientCardEnabled(matches[0].id, cardUid);
    if (hasActiveCashierOperation(client.id)) {
        const error = new Error("CLIENT_CASHIER_OPERATION_IN_PROGRESS");
        error.clientId = client.id;
        error.cardEnding = cardUid.slice(-4);
        throw error;
    }
    const machine = db
        .prepare(
            `
        SELECT
            id,
            gateway_id
        FROM
            machines
        WHERE
            id = ?
        `,
        )
        .get(machineId);
    if (!machine || machine.gateway_id !== gatewayId) {
        const error = new Error("GATEWAY_MACHINE_CONFLICT");
        error.clientId = client.id;
        throw error;
    }
    const session = db
        .prepare(
            `
        SELECT
            id,
            machine_id
        FROM
            machine_sessions
        WHERE
            client_id = ?
            AND status = 'active'
        `,
        )
        .get(client.id);
    if (session && session.machine_id !== machineId) {
        const error = new Error("CARD_ALREADY_IN_ANOTHER_MACHINE");
        error.clientId = client.id;
        error.cardEnding = cardUid.slice(-4);
        error.details = {
            activeSessionId: session.id,
            activeMachineId: session.machine_id,
        };
        throw error;
    }
    const recovery = db
        .prepare(
            `
        SELECT
            id,
            session_id,
            status,
            last_error
        FROM
            financial_recoveries
        WHERE
            client_id = ?
            AND status <> 'completed'
        LIMIT
            1
        `,
        )
        .get(client.id);
    if (recovery) {
        const error = new Error("CLIENT_RECOVERY_IN_PROGRESS");
        error.clientId = client.id;
        error.cardEnding = cardUid.slice(-4);
        error.details = {
            recoveryId: recovery.id,
            sessionId: recovery.session_id,
            recoveryStatus: recovery.status,
            cause: recovery.last_error,
            operatorPath: `operacionesSas.html?sessionId=${recovery.session_id}`,
        };
        throw error;
    }
    return {
        clientId: client.id,
        machineId,
        sessionId: session?.id ?? null,
        operation: session ? "close" : "open",
    };
}
const cardMessages = {
    CARD_NOT_REGISTERED: "Tarjeta RFID no registrada",
    CARD_UID_INVALID: "La lectura de la tarjeta no contiene un UID válido",
    CARD_REVOKED: "Esta tarjeta está bloqueada; solicita una revisión en caja",
    CARD_STATE_CHANGED: "La tarjeta cambió y su estado requiere revisión",
    CARD_UID_DUPLICATED_REQUIRES_REVIEW:
        "El UID está asociado a varios clientes; requiere revisión",
    CARD_ALREADY_IN_ANOTHER_MACHINE:
        "El cliente ya tiene una sesión activa en otra máquina",
    CLIENT_RECOVERY_IN_PROGRESS:
        "El cliente tiene una recuperación de fondos pendiente",
    CLIENT_CASHIER_OPERATION_IN_PROGRESS:
        "El cliente tiene una operación monetaria en caja en curso; intenta nuevamente al terminar",
    RFID_SIMULTANEOUS_PRESENTATION:
        "Se detectó presentación simultánea de la misma tarjeta en otro punto; acceso bloqueado y registrado",
};
export function requireRegisteredCard(req, res, next) {
    try {
        // verifyGateway debe ejecutarse ANTES de esta validación.
        req.card = validateCardForMachine(
            req.params.machineId,
            req.body?.cardUid,
            req.gateway?.id,
        );
        return next();
    } catch (error) {
        securityEvent(
            "rfid_card_rejected",
            null,
            error.clientId ?? null,
            Number(req.params.machineId) || null,
            {
                code: error.message,
                gatewayId: req.gateway?.id ?? null,
                cardEnding: error.cardEnding ?? null,
                ...(error.details ? { details: error.details } : {}),
            },
        );
        return res.status(409).json({
            ok: false,
            code: error.message,
            message: cardMessages[error.message] ?? error.message,
            details: error.details ?? null,
        });
    }
}
