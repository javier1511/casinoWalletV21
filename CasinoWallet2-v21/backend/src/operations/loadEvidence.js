import db from "../database/db.js";
import { parseAftEvidence, moneyToCents } from "../security/aftEvidence.js";
import {
    dispatchIdentity,
    sameDispatchIdentity,
} from "../security/dispatchIdentity.js";
import { evidenceInstant } from "./sourceContinuity.js";
const json = (value) => {
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
};

/* Identidad de sesión + comando + comprobante, no sólo máquina/hora. */
export function loadEvidenceForSession(session, load) {
    if (
        load.machine_session_id !== session.id ||
        load.machine_id !== session.machine_id ||
        load.client_id !== session.client_id ||
        load.status !== "completed"
    ) {
        throw new Error("LOAD_SESSION_IDENTITY_CONFLICT");
    }
    const command = db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_commands
        WHERE
            id = ?
        `,
        )
        .get(load.gateway_command_id);
    const payload = json(command?.payload);
    if (
        !command ||
        command.gateway_id !== load.gateway_id ||
        command.status !== "completed" ||
        payload?.fundLoadId !== load.id ||
        payload.machineSessionId !== session.id ||
        payload.machineId !== session.machine_id ||
        payload.clientId !== session.client_id ||
        payload.sessionCreatedAt !== session.created_at
    ) {
        throw new Error("LOAD_COMMAND_IDENTITY_CONFLICT");
    }
    const result = json(command.result);
    const raw = result?.rawResponseHex;
    const machine = db
        .prepare(
            `
        SELECT
            sas_address
        FROM
            machines
        WHERE
            id = ?
        `,
        )
        .get(session.machine_id);
    const proof = parseAftEvidence(raw, {
        transactionId: payload.sasTransactionId,
        direction: "to_machine",
        amountCents: moneyToCents(load.requested_amount),
        ...(machine?.sas_address
            ? {
                  sasAddress: machine.sas_address,
              }
            : {}),
    });
    const audit = db
        .prepare(
            `
        SELECT
            *
        FROM
            sas_fund_load_confirmation_audit
        WHERE
            command_id = ?
        `,
        )
        .get(command.id);
    const dispatch = db
        .prepare(
            `
        SELECT
            *
        FROM
            gateway_command_dispatches
        WHERE
            command_id = ?
        `,
        )
        .get(command.id);
    const receipt = json(dispatch?.receipt_json);
    let confirmedAt = null;
    let source = "ledger_received_at";
    const receiptMatches = Boolean(
        dispatch &&
        receipt?.version === 3 &&
        receipt.storeId === dispatch.store_id &&
        sameDispatchIdentity(dispatchIdentity(command), receipt.identity) &&
        receipt.identity.sessionCreatedAt === session.created_at &&
        ["authorized", "dispatching", "confirmed"].includes(receipt.phase),
    );

    /*
     * El gateway entrega /complete y /dispatch-report por canales separados.
     * /complete ya puede estar contabilizado cuando el heartbeat aún conserva
     * el recibo de autorización. No esperar a ese segundo reporte para conocer
     * una hora física que viene en el resultado AFT persistido y autenticado.
     *
     * confirmedAt procede del journal original de la Raspberry. Lo ligamos al
     * comando, sesión, importe, trama SAS validada y primer acuse del backend.
     * Ni completed_date ni la recepción tardía se usan como hora de la carga.
     * Un updatedAt posterior del recibo no desplaza esta evidencia original.
     */
    if (result?.confirmedAt != null) {
        const physical = evidenceInstant(result.confirmedAt);
        const physicalTime = Date.parse(physical);
        const receivedTime = Date.parse(evidenceInstant(audit?.first_seen_at));
        const auditMatches =
            audit?.machine_session_id === session.id &&
            audit.transaction_id === proof.transactionId &&
            String(audit.raw_response_hex || "").toUpperCase() ===
                proof.rawResponseHex.toUpperCase();
        if (
            receiptMatches &&
            auditMatches &&
            Number.isFinite(physicalTime) &&
            physicalTime >= Date.parse(evidenceInstant(session.created_at)) &&
            physicalTime >= Date.parse(evidenceInstant(receipt.createdAt)) &&
            Number.isFinite(receivedTime) &&
            physicalTime <= receivedTime + 5000
        ) {
            confirmedAt = physical;
            source = "gateway_aft_confirmation";
        }
    } else if (
        receiptMatches &&
        receipt.phase === "confirmed" &&
        Number.isFinite(Date.parse(evidenceInstant(receipt.updatedAt))) &&
        Date.parse(evidenceInstant(receipt.updatedAt)) >=
            Date.parse(evidenceInstant(session.created_at)) &&
        Date.parse(evidenceInstant(receipt.updatedAt)) >=
            Date.parse(evidenceInstant(receipt.createdAt)) &&
        Date.parse(evidenceInstant(receipt.updatedAt)) <=
            Date.parse(evidenceInstant(dispatch.updated_at)) + 5000
    ) {
        // Compatibilidad con recibos antiguos sin confirmedAt en su resultado.
        // Si el campo existe pero es inválido, conservar revisión: no ocultarlo.
        confirmedAt = evidenceInstant(receipt.updatedAt);
        source = "gateway_dispatch_receipt";
    }
    return {
        commandId: command.id,
        loadId: load.id,
        transactionId: proof.transactionId,
        proof,
        audit,
        confirmedAt,
        receipt,
        metersBefore: result?.metersBefore || null,
        metersAfter: result?.metersAfter || null,
        source,
    };
}
