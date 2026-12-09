import db from "../database/db.js";
import { moneyToCents, parseAftEvidence } from "../security/aftEvidence.js";
import { parseAftStatusCredit } from "../security/sasTelemetry.js";
import { sameMeters, openingMeters } from "../gateway/sessionCredit.service.js";

const fail = () => {
    throw new Error("SESSION_RECEIPT_AMOUNT_REVIEW");
};

/* Sólo se separa principal conocido cuando no hubo juego y existe una
   secuencia completa de pruebas de la misma máquina y de la misma carga. */
export function provePreviousCredit({
    session,
    load,
    incoming,
    outgoing,
    history,
    current,
    expectedCents,
}) {
    const meters = openingMeters(session);
    const live = current.credit;
    if (
        !live.verified ||
        live.totalCents !== 0 ||
        !sameMeters(meters, current.meters)
    )
        fail();
    const identity = {
        assetNumber: live.assetNumber,
        sasAddress: live.sasAddress,
    };
    const receipt = parseAftEvidence(outgoing.rawResponseHex, {
        ...identity,
        transactionId: session.cashout_transaction_id,
        direction: "from_machine",
        allowPartialCashout: true,
    });
    const funding = parseAftEvidence(incoming.rawResponseHex, {
        ...identity,
        transactionId: load.machine_reference,
        direction: "to_machine",
        amountCents: moneyToCents(load.requested_amount),
    });
    const excessCents = receipt.amountCents - funding.amountCents;
    if (
        excessCents <= 0 ||
        expectedCents !== funding.amountCents ||
        load.machine_session_id !== session.id ||
        load.machine_id !== session.machine_id ||
        load.client_id !== session.client_id ||
        load.status !== "completed" ||
        session.promotion_replay_version !== 1 ||
        ![
            incoming.metersBefore,
            incoming.metersAfter,
            outgoing.metersBefore,
            outgoing.metersAfter,
        ].every((reading) => sameMeters(meters, reading))
    )
        fail();

    const loadStart = Date.parse(incoming.metersBefore.updatedAt);
    const loadEnd = Date.parse(incoming.metersAfter.updatedAt);
    const outStart = Date.parse(outgoing.metersBefore.updatedAt);
    const outEnd = Date.parse(outgoing.metersAfter.updatedAt);
    if (!(loadStart <= loadEnd && loadEnd < outStart && outStart <= outEnd))
        fail();
    // Comparar horas de la Raspberry entre sí. Una trama repetida por el
    // heartbeat conserva su hora original y no cuenta como otra observación.
    const seen = new Set();
    for (const sample of history) {
        const at = Date.parse(sample?.credit?.updatedAt);
        if (
            !Number.isFinite(at) ||
            at < loadStart - 5000 ||
            at > outEnd + 60000
        )
            continue;
        if (!sameMeters(meters, sample.meters) || !sample.credit.verified)
            fail();
        const credit = parseAftStatusCredit(
            sample.credit.rawResponseHex,
            live.sasAddress,
        );
        if (credit.assetNumber !== live.assetNumber) fail();
        let stage;
        if (at <= loadStart) stage = "before";
        else if (at >= loadEnd && at <= outStart) stage = "funded";
        else if (at >= outEnd) stage = "empty";
        if (!stage) continue;
        for (const key of [
            "cashableCents",
            "restrictedCents",
            "nonrestrictedCents",
        ]) {
            const expected =
                stage === "empty"
                    ? 0
                    : stage === "funded"
                      ? receipt[key]
                      : receipt[key] - funding[key];
            if (credit[key] !== expected) fail();
        }
        seen.add(stage);
    }
    if (seen.size !== 3) fail();
    return {
        transactionId: receipt.transactionId,
        loadTransactionId: funding.transactionId,
        assetNumber: live.assetNumber,
        receiptCents: receipt.amountCents,
        customerCents: funding.amountCents,
        excessCents,
    };
}

export function verifiedCreditSplit(session, loads, current, expectedCents) {
    if (
        loads.length !== 1 ||
        db
            .prepare(
                `
        SELECT 1 FROM machine_sessions WHERE machine_id = ? AND id <> ?
          AND (status = 'active' OR created_at >= ?) LIMIT 1
    `,
            )
            .get(session.machine_id, session.id, session.created_at)
    )
        fail();
    const load = loads[0];
    const allLoads = db
        .prepare(
            "SELECT count(*) AS count FROM machine_fund_loads WHERE machine_session_id=?",
        )
        .get(session.id);
    if (allLoads.count !== 1) fail();
    const movements = db
        .prepare(
            `SELECT client_id, machine_id, wallet_type, transaction_type, reference, status, amount
        FROM wallet_transactions WHERE machine_session_id = ?`,
        )
        .all(session.id);
    const walletSources = [
        "balance",
        "promotion",
        "courtesy",
        "promotion_withdrawable",
    ];
    const fundedWallet = walletSources.filter(
        (source) => Number(load[source + "_amount"]) > 0,
    );
    const hasLocked = Number(load.promotion_locked_amount) > 0;
    if (fundedWallet.length === 0 && !hasLocked) fail();
    if (
        movements.length !== fundedWallet.length ||
        !fundedWallet.every((source) =>
            movements.some(
                (movement) =>
                    movement.client_id === session.client_id &&
                    movement.machine_id === session.machine_id &&
                    movement.wallet_type === source &&
                    movement.transaction_type ===
                        "load_" + source + "_to_machine" &&
                    movement.status === "completed" &&
                    movement.reference ===
                        (fundedWallet.length === 1 && !hasLocked
                            ? `FUND_LOAD:${load.id}`
                            : `FUND_LOAD:${load.id}:${source}`) &&
                    moneyToCents(movement.amount) ===
                        moneyToCents(load[source + "_amount"]) &&
                    moneyToCents(session[source + "_used"]) ===
                        moneyToCents(movement.amount),
            ),
        )
    )
        fail();
    if (hasLocked) {
        const lockedLoad = db
            .prepare(
                `SELECT l.session_id, l.client_promotion_id, l.amount_cents, l.state, cp.client_id
                 FROM promotion_locked_loads l
                 JOIN client_promotions cp ON cp.id = l.client_promotion_id
                 WHERE l.fund_load_id = ?`,
            )
            .get(load.id);
        const expectedLockedCents = moneyToCents(load.promotion_locked_amount);
        if (
            !lockedLoad ||
            lockedLoad.client_id !== session.client_id ||
            lockedLoad.session_id !== session.id ||
            lockedLoad.state !== "loaded" ||
            lockedLoad.amount_cents !== expectedLockedCents ||
            moneyToCents(session.promotion_locked_used) !== expectedLockedCents
        )
            fail();
    }
    const command = db
        .prepare(
            `
        SELECT c.result, a.raw_response_hex FROM gateway_commands c
        JOIN sas_fund_load_confirmation_audit a ON a.command_id = c.id
        WHERE c.id = ? AND c.status = 'completed' AND a.state = 'accounted'
          AND a.machine_session_id = ? AND a.transaction_id = ?
    `,
        )
        .get(load.gateway_command_id, session.id, load.machine_reference);
    const audit = db
        .prepare(
            `
        SELECT response_json, created_at FROM sas_cashout_dispatch_audit
        WHERE machine_session_id = ? AND machine_id = ? AND transaction_id = ?
          AND state = 'sas_response_received'
    `,
        )
        .get(session.id, session.machine_id, session.cashout_transaction_id);
    if (!command || !audit) fail();
    const incoming = JSON.parse(command.result);
    if (incoming.rawResponseHex !== command.raw_response_hex) fail();
    const history = db
        .prepare(
            `
        SELECT payload_json FROM machine_telemetry_history WHERE machine_id = ?
          AND received_at >= ? AND received_at <= ? ORDER BY received_at
    `,
        )
        .all(
            session.machine_id,
            new Date(Date.parse(session.created_at) - 5000).toISOString(),
            new Date(Date.parse(audit.created_at) + 120000).toISOString(),
        );
    return provePreviousCredit({
        session,
        load,
        incoming,
        expectedCents,
        current,
        outgoing: JSON.parse(audit.response_json).data,
        history: history.map((row) => JSON.parse(row.payload_json)),
    });
}
