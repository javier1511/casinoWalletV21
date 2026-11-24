// Revisión excepcional: SOLO evidencia y auditoría. NUNCA mueve fondos ni modifica sesiones.
import { randomUUID } from "node:crypto";
import db from "../database/db.js";
const timestamp = () => {
    return new Date().toISOString();
};
const safeId = (value) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) {
        throw new Error("INVALID_ID");
    }
    return id;
};
const text = (value, max = 1000) => {
    if (
        typeof value === "string" &&
        value.trim().length >= 10 &&
        value.length <= max
    ) {
        return value.trim();
    } else {
        return null;
    }
};
const optionalRef = (value, max = 200) => {
    if (value == null || value === "") {
        return null;
    } else {
        if (
            typeof value === "string" &&
            value.length <= max &&
            /^[\w .:/#-]+$/.test(value)
        ) {
            return value.trim();
        } else {
            return null;
        }
    }
};
function findTarget(sessionId) {
    const session = db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
        )
        .get(safeId(sessionId));
    if (!session || session.status !== "active") {
        throw new Error("ACTIVE_SESSION_REQUIRED");
    }
    const loads = db
        .prepare(
            `
        SELECT
            *
        FROM
            machine_fund_loads
        WHERE
            machine_session_id = ?
            AND status IN ('pending', 'processing')
        ORDER BY
            id
        `,
        )
        .all(session.id);
    if (loads.length !== 1 || !loads[0].gateway_command_id) {
        throw new Error("SINGLE_UNCERTAIN_LOAD_REQUIRED");
    }
    const load = loads[0];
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
    if (
        !command ||
        command.gateway_id !== load.gateway_id ||
        load.machine_id !== session.machine_id ||
        load.client_id !== session.client_id
    ) {
        throw new Error("COMMAND_IDENTITY_CONFLICT");
    }
    const payload = JSON.parse(command.payload || "null");
    if (
        payload?.fundLoadId !== load.id ||
        payload?.machineSessionId !== session.id ||
        payload?.machineId !== session.machine_id ||
        payload?.clientId !== session.client_id
    ) {
        throw new Error("COMMAND_PAYLOAD_CONFLICT");
    }
    if (
        typeof payload.sasTransactionId !== "string" ||
        !/^L[0-9A-F]{18}$/.test(payload.sasTransactionId)
    ) {
        throw new Error("AFT_ID_REQUIRED");
    }
    const recovery = db
        .prepare(
            `
        SELECT
            *
        FROM
            financial_recoveries
        WHERE
            session_id = ?
        `,
        )
        .get(session.id);
    if (!recovery || recovery.status !== "needs_review") {
        throw new Error("RECOVERY_NEEDS_REVIEW_REQUIRED");
    }
    return {
        session,
        load,
        command,
        transactionId: payload.sasTransactionId,
        recovery,
    };
}
export function listExceptionalReviews(sessionId) {
    const id = safeId(sessionId);
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            exceptional_aft_reviews
        WHERE
            session_id = ?
        ORDER BY
            created_at DESC
        `,
        )
        .all(id)
        .map((r) => {
            return {
                ...r,
                evidence: JSON.parse(r.evidence_json),
                snapshot: JSON.parse(r.snapshot_json),
            };
        });
}
export function createExceptionalReview(sessionId, userId, input = {}) {
    const note = text(input.notes);
    if (!note) {
        throw new Error("EVIDENCE_NOTES_REQUIRED");
    }
    const assessment = input.assessment;
    if (
        ![
            "unknown",
            "evidence_suggests_sent",
            "evidence_suggests_not_sent",
        ].includes(assessment)
    ) {
        throw new Error("INVALID_ASSESSMENT");
    }
    const actualCredit = input.physicalCreditAmount;
    if (
        actualCredit != null &&
        (!Number.isSafeInteger(actualCredit) || actualCredit < 0)
    ) {
        throw new Error("PHYSICAL_CREDIT_CENTS_INVALID");
    }
    if (typeof input.physicalInspectionPerformed !== "boolean") {
        throw new Error("PHYSICAL_INSPECTION_STATUS_REQUIRED");
    }
    const reference = optionalRef(input.evidenceReference);
    if (input.evidenceReference && !reference) {
        throw new Error("EVIDENCE_REFERENCE_INVALID");
    }
    if (
        assessment !== "unknown" &&
        (!reference || !input.physicalInspectionPerformed)
    ) {
        throw new Error("INDEPENDENT_EVIDENCE_REQUIRED");
    }
    return db
        .transaction(() => {
            const { session, load, command, transactionId, recovery } =
                findTarget(sessionId);
            if (
                db
                    .prepare(
                        `
        SELECT
            1
        FROM
            exceptional_aft_reviews
        WHERE
            session_id = ?
            AND load_id = ?
        `,
                    )
                    .get(session.id, load.id)
            ) {
                throw new Error("EXCEPTIONAL_REVIEW_ALREADY_EXISTS");
            }
            const evidence = {
                assessment,
                notes: note,
                physicalInspectionPerformed: input.physicalInspectionPerformed,
                physicalCreditAmountCents: actualCredit ?? null,
                evidenceReference: reference,
                historicalObservedAftId: null,
                historicalAftStatus: null,
                historicalAftDirection: null,
                historicalAftAmountCents: null,
                historicalObservationIsNotCurrentLoadProof: true,
            };
            const snapshot = {
                machineSessionStatus: session.status,
                loadStatus: load.status,
                requestedAmount: load.requested_amount,
                commandStatus: command.status,
                commandId: command.id,
                recoveryStatus: recovery.status,
                lastError: recovery.last_error,
            };
            const id = randomUUID(),
                at = timestamp();
            db.prepare(
                `
        INSERT INTO
            exceptional_aft_reviews (
                id,
                session_id,
                session_created_at,
                machine_id,
                client_id,
                transaction_id,
                load_id,
                status,
                assessment,
                evidence_json,
                snapshot_json,
                created_by,
                created_at
            )
        VALUES
            (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
            ).run(
                id,
                session.id,
                session.created_at,
                session.machine_id,
                session.client_id,
                transactionId,
                load.id,
                "pending_second_review",
                assessment,
                JSON.stringify(evidence),
                JSON.stringify(snapshot),
                safeId(userId),
                at,
            );
            db.prepare(
                `
        INSERT INTO
            financial_recovery_events (recovery_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
            ).run(
                recovery.id,
                "exceptional_evidence_submitted",
                JSON.stringify({
                    reviewId: id,
                    assessment,
                    actorId: userId,
                    financialMutation: false,
                }),
                at,
            );
            return {
                id,
                status: "pending_second_review",
                transactionId,
                assessment,
                financialMutation: false,
            };
        })
        .immediate();
}
export function acknowledgeExceptionalReview(reviewId, userId, notes) {
    const reviewerNotes = text(notes);
    if (!reviewerNotes) {
        throw new Error("REVIEWER_NOTES_REQUIRED");
    }
    return db
        .transaction(() => {
            const review = db
                .prepare(
                    `
        SELECT
            *
        FROM
            exceptional_aft_reviews
        WHERE
            id = ?
        `,
                )
                .get(reviewId);
            if (!review || review.status !== "pending_second_review") {
                throw new Error("PENDING_REVIEW_NOT_FOUND");
            }
            if (review.created_by === safeId(userId)) {
                throw new Error("INDEPENDENT_REVIEWER_REQUIRED");
            }
            const { session, load, transactionId, recovery } = findTarget(
                review.session_id,
            );
            if (
                review.session_created_at !== session.created_at ||
                review.load_id !== load.id ||
                review.transaction_id !== transactionId
            ) {
                throw new Error("REVIEW_IDENTITY_CHANGED");
            }
            const changes = db
                .prepare(
                    `
        UPDATE exceptional_aft_reviews
        SET
            status = 'reviewed',
            reviewed_by = ?,
            reviewed_at = ?,
            reviewer_notes = ?
        WHERE
            id = ?
            AND status = 'pending_second_review'
        `,
                )
                .run(userId, timestamp(), reviewerNotes, reviewId).changes;
            if (changes !== 1) {
                throw new Error("REVIEW_CONCURRENT_CHANGE");
            }
            db.prepare(
                `
        INSERT INTO
            financial_recovery_events (recovery_id, event_type, detail_json, created_at)
        VALUES
            (?, ?, ?, ?)
        `,
            ).run(
                recovery.id,
                "exceptional_evidence_reviewed",
                JSON.stringify({
                    reviewId,
                    reviewerId: userId,
                    financialMutation: false,
                    stillBlocked: true,
                }),
                timestamp(),
            );
            return {
                id: reviewId,
                status: "reviewed",
                financialMutation: false,
                stillBlocked: true,
                message:
                    "Revisión documentada. NO se liberó la sesión ni se contabilizaron fondos.",
            };
        })
        .immediate();
}
