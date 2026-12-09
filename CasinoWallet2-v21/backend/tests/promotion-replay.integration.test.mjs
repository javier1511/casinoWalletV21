/* =========================================================
   INTEGRACIÓN REAL SQLITE + SIMULADOR AFT FIRMADO

   Los servicios y la base son reales. Únicamente se sustituye
   la IGT por respuestas SAS sintéticas con CRC y firma.
   Ninguna prueba se conecta a una Raspberry ni a una BD del usuario.
========================================================= */
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { frameFor, insert, configureSyntheticOperationsFixture } from "./helpers.mjs";
import { parseAftEvidence, sasCrc } from "../src/security/aftEvidence.js";
import {
    parseMachineInformation,
    parseAftStatusCredit,
} from "../src/security/sasTelemetry.js";
import { responseSignature } from "../src/security/signedTransport.js";
import { dispatchIdentity } from "../src/security/dispatchIdentity.js";

const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "cw-replay-integration-"),
);
process.env.CASINO_DB_PATH = path.join(directory, "replay.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
const secret = "TEST-ONLY-" + "r".repeat(56);
process.env.GATEWAY_KEYS_JSON = JSON.stringify({
    "test-resolution-device": secret,
});
process.env.GATEWAY_URLS_JSON = JSON.stringify({
    "test-resolution-device": "http://replay-simulator:3001",
});
const { default: db } = await import("../src/database/db.js");
const replay =
    await import("../src/promotions/replay/promotionReplay.service.js");
const resolution = await import("../src/recovery/sessionResolution.service.js");
const { default: loads } =
    await import("../src/gateway/machineFundLoads.repository.js");
const { default: commands } =
    await import("../src/gateway/gatewayCommands.repository.js");
const { default: commandService } =
    await import("../src/gateway/gatewayCommands.service.js");
const { default: sessions } =
    await import("../src/gateway/machineSessions.service.js");
const { default: promotions } =
    await import("../src/promotions/clientPromotions.repository.js");
const { sessionDossier, sessionTimeline } =
    await import("../src/operations/sessions.service.js");
const { registerPromotionWagerProgress } =
    await import("../src/promotions/promotionWagerProgress.service.js");
const { buildMeterSourceAttribution } =
    await import("../src/operations/sourceAttribution.js");
const { initializeDatabase: ensurePromotionReplaySchema } =
    await import("../src/database/initializeDatabase.js");
const fixture = JSON.parse(
    fs.readFileSync(
        new URL("./fixtures/session9-sanitized.json", import.meta.url),
        "utf8",
    ),
);
const accountingHex = "011F41324C303001FF002000444D53445043393439370962";
const zeroHex =
    "01742301000000FF1303F6460000000000000000000000000000000010000000000000000000F347";
let machine;
const session = () =>
    db.prepare("SELECT * FROM machine_sessions WHERE id=9").get();
const promo = () => promotions.findById(1);
const wallet = () =>
    db
        .prepare(
            "SELECT balance,promotion_balance,courtesy_balance,promotion_withdrawable_balance FROM clients WHERE id=1",
        )
        .get();
const iso = (time) => new Date(time).toISOString();
function creditFrame(value) {
    const frame = Buffer.from(zeroHex, "hex");
    const digits = String(value).padStart(10, "0");
    for (let i = 0; i < 5; i++)
        frame[12 + i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
    frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), 38);
    return frame.toString("hex").toUpperCase();
}
function sas() {
    const now = iso(Date.now());
    const raw = creditFrame(machine.credit);
    return {
        online: true,
        sasAddress: 1,
        doorOpen: false,
        gameInProgress: false,
        lastSeenAt: now,
        accounting: {
            ...parseMachineInformation(accountingHex, 1),
            updatedAt: now,
        },
        denomination: { code: 3, value: 0.1, updatedAt: now },
        meters: {
            coinIn: machine.coinIn,
            coinOut: machine.coinOut,
            gamesPlayed: machine.games,
            updatedAt: now,
        },
        aftStatus: {
            rawResponseHex: raw,
            updatedAt: now,
            credit: { ...parseAftStatusCredit(raw, 1), updatedAt: now },
        },
    };
}
function snapshot() {
    const current = sas();
    return {
        protocolVersion: 4, creditGuardVersion: 1,
        storage: { storeId: "test-store" },
        sas: current,
        unresolved: [],
        pendingDispatches: [],
        operationalHold: machine.hold,
        readProof: {
            source: "LP1F_METERS_AFT74_FRESH",
            elapsedMs: 10,
            accounting: current.accounting,
            credit: current.aftStatus.credit,
            meters: current.meters,
        },
    };
}
const realFetch = global.fetch;
global.fetch = async (url, options) => {
    if (new URL(url).hostname !== "replay-simulator")
        throw Error("UNEXPECTED_NETWORK");
    const route = new URL(url).pathname,
        input = options.body ? JSON.parse(options.body) : {};
    let data;
    if (route === "/api/recovery/settlement-status") data = snapshot();
    else if (route === "/api/recovery/retain") {
        machine.hold = input;
        data = { retained: true, ...input, storeId: "test-store" };
    } else if (route === "/api/recovery/release") {
        if (machine.credit !== 0) throw Error("NONZERO_CREDIT");
        data = {
            released: true,
            ...input,
            storeId: "test-store",
            snapshot: snapshot(),
        };
        machine.hold = null;
    } else if (route === "/api/sas/meters/refresh") {
        const current = sas();
        data = { sas: current, meters: current.meters };
    } else if (route === "/api/sas/accounting/refresh") {
        const current = sas();
        data = {
            sas: current,
            accounting: current.accounting,
            refreshProof: {
                ...current.accounting,
                source: "LP1F_ENGINE_RESPONSE",
                requestId: input.requestId,
                elapsedMs: 10,
            },
        };
    } else if (route === "/api/sas/cashout-all") {
        machine.cashouts++;
        data = {
            ...parseAftEvidence(
                frameFor({
                    transactionId: input.transactionId,
                    direction: "from_machine",
                    amountCents: machine.credit,
                    status: 1,
                }),
                {
                    transactionId: input.transactionId,
                    direction: "from_machine",
                    allowPartialCashout: true,
                },
            ),
            metersBefore: sas().meters,
            metersAfter: sas().meters,
        };
        machine.receipts.set(input.transactionId, data);
        machine.credit = 0;
        if (machine.dropAfter) {
            machine.dropAfter = false;
            throw Error("fetch failed");
        }
    } else if (route === "/api/recovery/confirm") {
        data = machine.receipts.get(input.transactionId);
        if (!data) throw Error("NO_RECEIPT");
    } else throw Error("UNEXPECTED_ROUTE " + route);
    const text = JSON.stringify({ ok: true, data });
    return new Response(text, {
        status: 200,
        headers: {
            "x-gateway-response-signature": responseSignature(
                secret,
                options.headers["X-Gateway-Nonce"],
                200,
                text,
            ),
        },
    });
};

/* Prepara una asignación con política nueva; los fondos se cargan
   mediante completeCommand real para probar el débito atómico. */
function prepare({
    locked = 10000,
    principal = 0,
    balance = 0,
    courtesy = 0,
    released = 0,
    remaining = 5000,
    funding = [{ source: "promotion_locked", amount: 4000 }],
    intervals = [{ bet: 2000, prize: 500 }],
    status = "active",
} = {}) {
    const time = Date.now() - 120000;
    db.transaction(() => {
        db.pragma("defer_foreign_keys = ON");
        for (const { name } of db
            .prepare(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
            )
            .all())
            if (!["security_metadata", "fiscal_profiles", "fiscal_tax_concepts", "commercial_deposit_policies", "balance_wagering_rules"].includes(name)) db.exec(`DELETE FROM "${name}"`);
        for (const key of [
            "users",
            "business_days",
            "clients",
            "promotions",
            "client_promotions",
            "gateways",
            "machines",
        ])
            for (const item of fixture[key]) insert(db, key, item);
        db.prepare(
            "UPDATE security_metadata SET value='test-backend-instance' WHERE key='instance_id'",
        ).run();
        db.prepare(
            "UPDATE clients SET balance=?,promotion_balance=?,courtesy_balance=?,promotion_withdrawable_balance=? WHERE id=1",
        ).run(balance / 100, principal / 100, courtesy / 100, released / 100);
        db.prepare(
            `UPDATE client_promotions SET status=?,reuse_locked_winnings=1,replay_policy_version=1,
            wagered_amount=?,remaining_amount=?,locked_winnings_amount=?,gross_winnings_amount=?,
            withdrawable_amount=0,released_winnings_amount=0,replayed_winnings_amount=0,valid_until_date=NULL WHERE id=1`,
        ).run(
            status,
            (10000 - remaining) / 100,
            remaining / 100,
            locked / 100,
            locked / 100,
        );
        const old = fixture.machine_sessions[0];
        const row = {
            ...old,
            id: 9,
            created_at: iso(time),
            updated_at: iso(time),
            status: "active",
            balance_used: 0,
            promotion_used: 0,
            courtesy_used: 0,
            promotion_withdrawable_used: 0,
            initial_balance: balance / 100,
            initial_promotion_balance: principal / 100,
            initial_courtesy_balance: courtesy / 100,
            initial_promotion_withdrawable_balance: released / 100,
            coin_in_start: 10000,
            coin_out_start: 20000,
            games_played_start: 100,
        };
        for (const field of Object.keys(row))
            if (
                field.endsWith("_coin_in_amount") ||
                field.endsWith("_machine_win") ||
                field.endsWith("_winnings")
            )
                row[field] = 0;
        insert(db, "machine_sessions", row);
        const accounting = {
            ...parseMachineInformation(accountingHex, 1),
            updatedAt: iso(time - 100),
        };
        insert(db, "session_operating_context", {
            session_id: 9,
            session_created_at: iso(time),
            zone: "Prueba",
            accounting_json: JSON.stringify(accounting),
            captured_at: iso(time),
        });
        replay.captureReplaySession(session());
    }).immediate();
    if (!db.prepare("SELECT 1 FROM fiscal_profiles WHERE status='active'").get()) configureSyntheticOperationsFixture(db, 3);
    let loadIndex = 0;
    for (const { source, amount, breakdown } of funding) {
        const created = loads.create({
            machine_session_id: 9,
            machine_id: 1,
            gateway_id: 1,
            client_id: 1,
            requested_amount: amount / 100,
            ...(breakdown || { [`${source}_amount`]: amount / 100 }),
        });
        const loadId = Number(created.lastInsertRowid);
        if (source === "promotion_locked" || breakdown?.promotion_locked_amount)
            db.transaction(() =>
                replay.reserveLockedLoad({
                    session: session(),
                    loadId,
                    amount: breakdown?.promotion_locked_amount || amount / 100,
                }),
            ).immediate();
        const result = commands.createCommand({
            gateway_id: 1,
            command: "SAS_CREDIT_TRANSFER",
            payload: {
                fundLoadId: loadId,
                machineSessionId: 9,
                machineId: 1,
                clientId: 1,
                clientPromotionId:
                    ["promotion", "promotion_locked"].includes(source) ||
                    breakdown?.promotion_amount ||
                    breakdown?.promotion_locked_amount
                        ? 1
                        : null,
                source,
                fundingBreakdown: breakdown,
                requestedAmount: amount / 100,
            },
        });
        const commandId = Number(result.lastInsertRowid);
        loads.assignGatewayCommand({
            id: loadId,
            gateway_command_id: commandId,
        });
        const command = commands.findById(commandId),
            payload = JSON.parse(command.payload),
            identity = dispatchIdentity(command);
        const stamp = iso(time + 1000 + loadIndex * 1000),
            confirmed = iso(time + 1500 + loadIndex * 1000);
        const receipt = {
            version: 3,
            storeId: "test-store",
            identity,
            phase: "confirmed",
            createdAt: stamp,
            updatedAt: confirmed,
        };
        insert(db, "gateway_command_dispatches", {
            command_id: commandId,
            gateway_id: 1,
            store_id: "test-store",
            identity_json: JSON.stringify(identity),
            phase: "confirmed",
            receipt_json: JSON.stringify(receipt),
            created_at: stamp,
            updated_at: confirmed,
        });
        const proof = parseAftEvidence(
            frameFor({
                transactionId: payload.sasTransactionId,
                amountCents: amount,
            }),
            {
                transactionId: payload.sasTransactionId,
                direction: "to_machine",
                amountCents: amount,
            },
        );
        commandService.completeCommand(commandId, 1, { result: proof });
        // Un segundo ACK no vuelve a descontar el subsaldo ni wagering.
        commandService.completeCommand(commandId, 1, { result: proof });
        loadIndex++;
    }
    let ci = 10000,
        co = 20000,
        games = 100;
    const addMeters = (stamp) =>
        insert(db, "machine_meters", {
            machine_id: 1,
            coin_in: ci,
            coin_out: co,
            games_played: games,
            recorded_date: "2026-10-26",
            recorded_time: "18:00:00",
            created_date: "2026-10-26",
            created_time: "18:00:00",
            updated_date: "2026-10-26",
            updated_time: "18:00:00",
            created_at: stamp,
            updated_at: stamp,
        });
    addMeters(iso(time + 10000));
    for (const [index, { bet, prize }] of intervals.entries()) {
        const gameTime = time + 15000 + index * 10000;
        insert(db, "sas_events", {
            ...Object.fromEntries(
                Object.entries(fixture.sas_events[0]).filter(
                    ([key]) => key !== "id",
                ),
            ),
            machine_id: 1,
            gateway_id: 1,
            event_code: "7E",
            event_name: "GAME_START",
            created_at: iso(gameTime),
        });
        ci += bet;
        co += prize;
        games++;
        addMeters(iso(gameTime + 2000));
    }
    machine = {
        credit:
            funding.reduce((sum, item) => sum + item.amount, 0) +
            intervals.reduce((sum, item) => sum + item.prize - item.bet, 0),
        coinIn: ci,
        coinOut: co,
        games,
        cashouts: 0,
        receipts: new Map(),
        hold: null,
    };
    return { time };
}
beforeEach(() => {
    try {
        prepare();
    } catch (error) {
        console.error(error.message, error.stack);
        throw error;
    }
});
const preview = (options) =>
    resolution.previewSessionResolution(9, 3, options || {});
const approve = (plan) =>
    resolution.approveSessionResolution(plan.id, 3, {
        snapshotHash: plan.snapshotHash,
        acceptRetainedMachine: true,
    });
const assertSettled = (result) =>
    assert.equal(result.status, "settled", result.lastError);

test("la apertura v17 es repetible y no altera saldos ni progreso", () => {
    const before = JSON.stringify({ p: promo(), w: wallet(), s: session() });
    ensurePromotionReplaySchema(db);
    ensurePromotionReplaySchema(db);
    assert.equal(
        JSON.stringify({ p: promo(), w: wallet(), s: session() }),
        before,
    );
});
test("una carga bloqueada debita una vez y no suma wagering", () => {
    assert.equal(promo().locked_winnings_amount, 60);
    assert.equal(promo().wagered_amount, 50);
    assert.equal(session().promotion_locked_used, 40);
    assert.equal(session().promotion_withdrawable_used, 0);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM promotion_replay_events WHERE event_type='load_confirmed'",
            )
            .get().n,
        1,
    );
});
test("retorno25 +60 fuera de máquina =85 bloqueados; wagering aumenta20", async () => {
    const plan = await preview();
    assert.equal(plan.plan.wallets.after.promotion_locked, 8500);
    assertSettled(await approve(plan));
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(promo().wagered_amount, 70);
    assert.equal(wallet().balance, 0);
    assert.equal(wallet().promotion_withdrawable_balance, 0);
    assert.equal(session().promotion_locked_coin_in_amount, 20);
    assert.equal(session().promotion_locked_winnings, 5);
    assert.equal(session().coin_in_amount, 20);
    assert.equal(session().coin_out_amount, 5);
    assert.equal(session().machine_win, 15);
    assert.equal(machine.cashouts, 1);
    assert.equal(
        sessionDossier(9).promotionReplay.sessions[0].returned_cents,
        2500,
    );
    assert.ok(sessionTimeline(9).items || sessionTimeline(9).rows);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
});
test("saldo100 menos20 más60: quedan140 bloqueados, no premio cobrado", async () => {
    prepare({
        funding: [{ source: "promotion_locked", amount: 10000 }],
        intervals: [{ bet: 2000, prize: 6000 }],
    });
    assertSettled(await approve(await preview()));
    assert.equal(promo().locked_winnings_amount, 140);
    assert.equal(promo().wagered_amount, 70);
    assert.equal(session().machine_win, -40);
});
test("80 menos12 más2 libera70; requisito restante5 se aplica sólo una vez", async () => {
    prepare({
        locked: 8000,
        remaining: 500,
        funding: [{ source: "promotion_locked", amount: 8000 }],
        intervals: [{ bet: 1200, prize: 200 }],
    });
    const plan = await preview();
    assert.equal(plan.plan.wallets.released, 7000);
    assertSettled(await approve(plan));
    assert.equal(promo().wagered_amount, 100);
    assert.equal(promo().remaining_amount, 0);
    assert.equal(promo().locked_winnings_amount, 0);
    assert.equal(wallet().promotion_withdrawable_balance, 70);
    assert.equal(session().promotion_withdrawable_used, 0);
    const progress = db
        .prepare(
            "SELECT * FROM promotion_wager_session_progress WHERE session_id=9",
        )
        .get();
    assert.equal(progress.attributed_cents, 1200);
    assert.equal(progress.applied_cents, 500);
    assert.equal(progress.locked_attributed_cents, 1200);
    await approve(plan);
    assert.equal(wallet().promotion_withdrawable_balance, 70);
    assert.equal(machine.cashouts, 1);
});
test("cumplir wagering no libera mientras quede principal promocional", async () => {
    prepare({
        locked: 8000,
        principal: 1000,
        remaining: 500,
        funding: [{ source: "promotion_locked", amount: 8000 }],
        intervals: [{ bet: 1200, prize: 200 }],
    });
    assertSettled(await approve(await preview()));
    assert.equal(promo().remaining_amount, 0);
    assert.equal(promo().locked_winnings_amount, 70);
    assert.equal(wallet().promotion_balance, 10);
    assert.equal(wallet().promotion_withdrawable_balance, 0);
});
test("mezcla de cuatro orígenes: total40, elegible25; cortesía y balance excluidos", async () => {
    prepare({
        locked: 1000,
        principal: 1500,
        balance: 1000,
        courtesy: 500,
        remaining: 5000,
        funding: [
            { source: "balance", amount: 1000 },
            { source: "promotion", amount: 1500 },
            { source: "promotion_locked", amount: 1000 },
            { source: "courtesy", amount: 500 },
        ],
        intervals: [
            { bet: 1000, prize: 0 },
            { bet: 1500, prize: 0 },
            { bet: 1000, prize: 0 },
            { bet: 500, prize: 0 },
        ],
    });
    assertSettled(await approve(await preview()));
    assert.equal(promo().wagered_amount, 75);
    assert.equal(session().coin_in_amount, 40);
    assert.equal(session().promotion_coin_in_amount, 15);
    assert.equal(session().promotion_locked_coin_in_amount, 10);
    assert.equal(session().courtesy_coin_in_amount, 5);
});
test("premios de principal reapostados se conservan sin doble abono", async () => {
    prepare({
        locked: 0,
        principal: 1000,
        remaining: 10000,
        funding: [{ source: "promotion", amount: 1000 }],
        intervals: [
            { bet: 1000, prize: 2000 },
            { bet: 500, prize: 0 },
        ],
    });
    assertSettled(await approve(await preview()));
    assert.equal(promo().locked_winnings_amount, 15);
    assert.equal(promo().gross_winnings_amount, 20);
    assert.equal(promo().replayed_winnings_amount, 5);
    assert.equal(promo().wagered_amount, 15);
});
test("fallo después del retiro: reanudar usa mismo recibo, un solo AFT", async () => {
    const plan = await preview();
    machine.dropAfter = true;
    const failure = await approve(plan);
    assert.equal(failure.status, "needs_review");
    assert.equal(promo().locked_winnings_amount, 60);
    assertSettled(await resolution.executeSessionResolution(plan.id, 3));
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(machine.cashouts, 1);
});
test("fallo SQLite al liquidar conserva recibo y no suma wagering a medias", async () => {
    const plan = await preview();
    db.exec(`CREATE TRIGGER fail_replay_settle BEFORE UPDATE OF status ON promotion_replay_session_activity
        WHEN NEW.status='settled' BEGIN SELECT RAISE(ABORT,'TEST_COMMIT_FAILED'); END;`);
    const failure = await approve(plan);
    assert.equal(failure.status, "needs_review");
    assert.equal(machine.cashouts, 1);
    assert.equal(promo().locked_winnings_amount, 60);
    assert.equal(promo().wagered_amount, 50);
    assert.equal(
        db
            .prepare(
                "SELECT state FROM sas_cashout_dispatch_audit WHERE machine_session_id=9",
            )
            .get().state,
        "sas_response_received",
    );
    db.exec("DROP TRIGGER fail_replay_settle");
    assertSettled(await resolution.executeSessionResolution(plan.id, 3));
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(machine.cashouts, 1);
});
test("avance incremental confirmado no vuelve a sumarse al cierre", async () => {
    registerPromotionWagerProgress({
        sessionId: 9,
        promotionId: 1,
        attributedAmount: 20,
        principalAmount: 0,
        lockedAmount: 20,
        coinInEnd: machine.coinIn,
        accountingValue: 0.01,
        evidenceSource: "VERIFIED_METER_ATTRIBUTION",
    });
    assert.equal(promo().wagered_amount, 70);
    assertSettled(await approve(await preview()));
    assert.equal(promo().wagered_amount, 70);
});
test("abono administrativo retiene máquina; residual no vuelve a abonar", async () => {
    const plan = await preview({
        mode: "administrative_credit",
        reason: "Prueba de devolución administrativa de origen bloqueado",
    });
    const result = await approve(plan);
    assert.equal(result.status, "settled_retained", result.lastError);
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(machine.cashouts, 0);
    assert.equal(session().cashout_amount, null);
});
test("no se cambia política durante sesión ni se mezcla otra asignación", () => {
    assert.throws(
        () =>
            replay.setReplayPolicy({
                clientId: 1,
                promotionId: 1,
                enabled: 1,
                actorId: 3,
            }),
        /CLOSED_SESSION/,
    );
    assert.throws(
        () =>
            replay.setReplayPolicy({
                clientId: 2,
                promotionId: 1,
                enabled: 1,
                actorId: 3,
            }),
        /CLIENT_MISMATCH/,
    );
});
test("habilitar una asignación histórica conserva acumulado, principal y premios", () => {
    db.prepare(
        "UPDATE machine_sessions SET status='completed' WHERE id=9",
    ).run();
    db.prepare("UPDATE promotion_locked_loads SET state='settled'").run();
    db.prepare(
        "UPDATE client_promotions SET reuse_locked_winnings=0,replay_policy_version=0 WHERE id=1",
    ).run();
    const before = promo();
    replay.setReplayPolicy({
        clientId: 1,
        promotionId: 1,
        enabled: 1,
        actorId: 3,
    });
    assert.equal(promo().wagered_amount, before.wagered_amount);
    assert.equal(promo().locked_winnings_amount, before.locked_winnings_amount);
    assert.equal(promo().remaining_amount, before.remaining_amount);
    assert.equal(
        db
            .prepare("SELECT COUNT(*) n FROM promotion_wager_session_progress")
            .get().n,
        0,
    );
});
test("caducidad sin confiscación conserva el saldo, pero ya no permite cargarlo", () => {
    db.prepare(
        "UPDATE machine_sessions SET status='completed' WHERE id=9",
    ).run();
    db.prepare("UPDATE promotion_locked_loads SET state='settled'").run();
    db.prepare(
        "UPDATE promotions SET forfeit_winnings_on_expiration=0 WHERE id=1",
    ).run();
    const before = promo().locked_winnings_amount;
    db.transaction(() => promotions.markExpired({ id: 1 })).immediate();
    assert.equal(promo().locked_winnings_amount, before);
    assert.equal(replay.getReplayBalance(1).eligible, false);
});
test("caducidad con confiscación audita el saldo y no lo libera", () => {
    db.prepare(
        "UPDATE machine_sessions SET status='completed' WHERE id=9",
    ).run();
    db.prepare("UPDATE promotion_locked_loads SET state='settled'").run();
    db.prepare(
        "UPDATE promotions SET forfeit_winnings_on_expiration=1 WHERE id=1",
    ).run();
    const before = promo().locked_winnings_amount;
    db.transaction(() => promotions.markExpired({ id: 1 })).immediate();
    assert.equal(promo().locked_winnings_amount, 0);
    assert.equal(promo().forfeited_winnings_amount, before);
    assert.equal(wallet().promotion_withdrawable_balance, 0);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM promotion_replay_events WHERE event_type='expiration'",
            )
            .get().n,
        1,
    );
});

/* Pruebas adicionales de API/repositorio y reportes: ninguna usa datos vivos. */
test("campaña nueva conserva política al asignar y no concede premios", async () => {
    const { default: campaigns } =
        await import("../src/promotions/promotions.repository.js");
    const campaign = campaigns.create({
        name: "REPLAY_TEST",
        amount: 100,
        status: "active",
        new_clients_only: 0,
        valid_from_date: "2026-10-01",
        valid_until_date: "2027-01-01",
        valid_from_time: "00:00:00",
        valid_until_time: "23:59:59",
        valid_weekdays: "[1,2,3,4,5,6,7]",
        allowed_categories: "[1]",
        auto_assign: 0,
        auto_activate: 0,
        reuse_locked_winnings: 1,
    });
    assert.equal(campaign.reuse_locked_winnings, 1);
    const assigned = promotions.create({
        client_id: 1,
        promotion_id: campaign.id,
        granted_amount: 100,
        status: "available",
        assignment_type: "manual",
        assigned_by_user_id: 3,
        valid_from_date: "2026-10-01",
        valid_from_time: "00:00:00",
        valid_until_date: "2027-01-01",
        valid_until_time: "23:59:59",
    });
    assert.equal(assigned.reuse_locked_winnings, 1);
    assert.equal(assigned.wagered_amount, 0);
    assert.equal(assigned.locked_winnings_amount, 0);
});
test("no acepta cambio de política sin administrador", () => {
    assert.throws(
        () =>
            replay.setReplayPolicy({
                clientId: 1,
                promotionId: 1,
                enabled: 1,
                actorId: 999,
            }),
        /ADMIN_REQUIRED/,
    );
});
test("reserva no enviada se libera sin abonar y no impide liquidar otras cargas", async () => {
    const created = loads.create({
        machine_session_id: 9,
        machine_id: 1,
        gateway_id: 1,
        client_id: 1,
        requested_amount: 10,
        promotion_locked_amount: 10,
    });
    const id = Number(created.lastInsertRowid);
    db.transaction(() =>
        replay.reserveLockedLoad({
            session: session(),
            loadId: id,
            amount: 10,
        }),
    ).immediate();
    assert.equal(replay.getReplayBalance(1).availableCents, 5000);
    db.transaction(() => {
        replay.cancelUndispatchedLockedLoad(id);
        replay.cancelUndispatchedLockedLoad(id);
        db.prepare(
            "UPDATE machine_fund_loads SET status='failed' WHERE id=?",
        ).run(id);
    }).immediate();
    assert.equal(promo().locked_winnings_amount, 60);
    assert.equal(replay.getReplayBalance(1).availableCents, 6000);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM promotion_replay_events WHERE operation_key=?",
            )
            .get(`NOT-SENT:${id}`).n,
        1,
    );
    // La resolución normal no incluye las cargas not_sent canceladas.
    const attribution = buildMeterSourceAttribution({
        session: session(),
        fundLoads: db
            .prepare(
                "SELECT * FROM machine_fund_loads WHERE machine_session_id=9 AND status='completed'",
            )
            .all(),
        coinInEnd: machine.coinIn,
        coinOutEnd: machine.coinOut,
        denomination: 0.01,
    });
    assert.equal(attribution.coinInComplete, true);
    assertSettled(await approve(await preview()));
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(machine.cashouts, 1);
});
test("vigencia cambiada después de aprobar impide aplicar saldos obsoletos", async () => {
    const plan = await preview();
    db.prepare(
        "UPDATE promotions SET valid_until_date='2020-01-01' WHERE id=1",
    ).run();
    await assert.rejects(() => approve(plan), /SNAPSHOT_CHANGED/);
    assert.equal(machine.cashouts, 0);
    assert.equal(promo().locked_winnings_amount, 60);
});
test("reportes no pierden el suborigen ni duplican los totales", async () => {
    assertSettled(await approve(await preview()));
    const { zoneReport, clientMachineReport } =
        await import("../src/operations/reports.service.js");
    const query = {
        startDate: session().business_date,
        endDate: session().business_date,
    };
    for (const result of [zoneReport(query), clientMachineReport(query)]) {
        const row = result.rows.find((row) => row.sessions > 0);
        assert.equal(row.loaded, 40);
        assert.equal(row.promotion_locked_loaded, 40);
        assert.equal(row.promotion_locked_returned, 25);
        assert.equal(row.promotion_locked_wagered, 20);
        assert.equal(row.wagered, 20);
    }
    const { machineSessionsReportByDate } =
        await import("../src/gateway/machine.dailyReportByDate.js");
    let daily;
    machineSessionsReportByDate(
        { query },
        {
            status(code) {
                assert.equal(code, 200);
                return this;
            },
            json(value) {
                daily = value;
                return this;
            },
        },
    );
    assert.equal(daily.find((row) => row.id === 9)?.promotion_locked_used, 40);
});
test("avance anterior se conserva entre sesiones; repetir la nueva no duplica", () => {
    registerPromotionWagerProgress({
        sessionId: 9,
        promotionId: 1,
        attributedAmount: 15,
        principalAmount: 0,
        lockedAmount: 15,
        coinInEnd: 11500,
        accountingValue: 0.01,
        evidenceSource: "VERIFIED_METER_ATTRIBUTION",
    });
    db.prepare(
        "UPDATE machine_sessions SET status='completed' WHERE id=9",
    ).run();
    const next = {
        ...session(),
        id: 10,
        status: "active",
        created_at: iso(Date.now()),
        cashout_transaction_id: null,
    };
    insert(db, "machine_sessions", next);
    const record = () =>
        registerPromotionWagerProgress({
            sessionId: 10,
            promotionId: 1,
            attributedAmount: 20,
            principalAmount: 0,
            lockedAmount: 20,
            coinInEnd: 13500,
            accountingValue: 0.01,
            evidenceSource: "VERIFIED_METER_ATTRIBUTION",
        });
    record();
    record();
    assert.equal(promo().wagered_amount, 85);
    assert.equal(
        db
            .prepare(
                "SELECT SUM(applied_cents) n FROM promotion_wager_session_progress",
            )
            .get().n,
        3500,
    );
});
test("cierre normal también liquida el suborigen sin resolución administrativa", async () => {
    const result = await sessions.closeSession(9);
    assert.equal(session().status, "completed");
    assert.equal(promo().locked_winnings_amount, 85);
    assert.equal(promo().wagered_amount, 70);
    assert.equal(machine.cashouts, 1);
});
test("solicitud de carga reserva ganancias disponibles, sin mezclarlas con retirable", async () => {
    const { default: funds } =
        await import("../src/gateway/machineFunds.service.js");
    const before = promo().locked_winnings_amount;
    await funds.requestLoadFunds({ machineSessionId: 9, amount: 10 });
    const pending = db
        .prepare(
            "SELECT * FROM machine_fund_loads WHERE machine_session_id=9 AND status='pending'",
        )
        .get();
    assert.equal(pending.promotion_locked_amount, 10);
    assert.equal(pending.promotion_withdrawable_amount, 0);
    assert.equal(promo().locked_winnings_amount, before);
    assert.equal(replay.getReplayBalance(1).reservedCents, 1000);
    await assert.rejects(
        () => funds.requestLoadFunds({ machineSessionId: 9, amount: 60 }),
        /PENDING_FUND_LOAD/,
    );
});
after(() => {
    global.fetch = realFetch;
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

/* Se conserva la confirmación AFT y se liquida con el día de la sesión,
   aunque el último día de campaña ya esté cerrado. No se abre otro día. */
test("retiro confirmado después del cierre liquida y expira sin BUSINESS_DAY_NOT_OPEN", async () => {
    db.prepare(
        "UPDATE promotions SET valid_until_date=(SELECT business_date FROM business_days ORDER BY id DESC LIMIT 1),forfeit_winnings_on_expiration=1 WHERE id=1",
    ).run();
    db.prepare("UPDATE business_days SET status='closed'").run();
    const result = await sessions.closeSession(9);
    assert.equal(session().status, "completed");
    assert.equal(machine.cashouts, 1);
    assert.equal(promo().status, "expired");
    assert.equal(promo().locked_winnings_amount, 0);
    assert.equal(promo().forfeited_winnings_amount, 85);
    assert.equal(wallet().promotion_withdrawable_balance, 0);
    assert.equal(
        db
            .prepare("SELECT COUNT(*) n FROM business_days WHERE status='open'")
            .get().n,
        0,
    );
    assert.ok(result);
});

/* Cierre completo con el mismo total observado en el reporte del usuario.
 * Se eliminan las lecturas intermedias del heartbeat: sólo las tramas de
 * fin de giro permiten atribuir y liquidar automáticamente, una sola vez. */
test("once giros con saldo/promoción cierran automáticamente desde tramas LP19", async () => {
    prepare({
        locked: 0,
        principal: 10000,
        balance: 10000,
        remaining: 10000,
        funding: [
            { source: "balance", amount: 10000 },
            { source: "promotion", amount: 10000 },
        ],
        intervals: Array.from({ length: 11 }, () => ({
            bet: 1500,
            prize: 1500,
        })),
    });
    const { saveMeterFrames } =
        await import("../src/operations/meterFrames.js");
    const rows = db
        .prepare(
            "SELECT * FROM machine_meters WHERE machine_id=1 ORDER BY created_at",
        )
        .all();
    const frames = rows.slice(1).map((row, index) => {
        const raw = Buffer.alloc(24);
        raw[0] = 1;
        raw[1] = 0x19;
        [row.coin_in, row.coin_out, 0, 0, row.games_played].forEach(
            (value, block) => {
                const digits = String(value).padStart(8, "0");
                for (let n = 0; n < 4; n++)
                    raw[2 + block * 4 + n] = parseInt(
                        digits.slice(n * 2, n * 2 + 2),
                        16,
                    );
            },
        );
        raw.writeUInt16LE(sasCrc(raw.subarray(0, 22)), 22);
        return {
            storeId: "57a11d32-872b-4ed2-9ec7-7410460893c1",
            id: index + 1,
            observedAt: row.created_at,
            rawResponseHex: raw.toString("hex"),
        };
    });
    db.prepare("DELETE FROM machine_meters WHERE id<>? AND id<>?").run(
        rows[0].id,
        rows.at(-1).id,
    );
    saveMeterFrames({ id: 1, sas_address: 1 }, frames.toReversed());
    saveMeterFrames({ id: 1, sas_address: 1 }, frames);
    await sessions.closeSession(9);
    assert.equal(session().status, "completed");
    assert.equal(machine.cashouts, 1);
    assert.equal(wallet().balance, 90);
    assert.equal(wallet().promotion_balance, 35);
    assert.equal(promo().locked_winnings_amount, 75);
    assert.equal(promo().wagered_amount, 65);
    const before = JSON.stringify({ wallet: wallet(), promotion: promo() });
    await sessions
        .closeSession(9)
        .catch((error) =>
            assert.match(error.message, /cerrada|activa|SESSION|complet/i),
        );
    assert.equal(
        JSON.stringify({ wallet: wallet(), promotion: promo() }),
        before,
    );
    assert.equal(machine.cashouts, 1);
    assert.equal(machine.credit, 0);
});

test("el detalle de promoción expone wagering confirmado de sesión abierta sin mover fondos", () => {
    registerPromotionWagerProgress({
        sessionId: 9,
        promotionId: 1,
        attributedAmount: 20,
        principalAmount: 0,
        lockedAmount: 20,
        coinInEnd: machine.coinIn,
        accountingValue: 0.01,
        evidenceSource: "VERIFIED_METER_ATTRIBUTION",
    });
    const before = JSON.stringify({
        promotion: promo(),
        wallet: wallet(),
        session: session(),
    });
    const detail = replay.replayHistory(1);
    const progress = detail.progress.find((item) => item.session_id === 9);
    assert.equal(progress.principal_attributed_cents, 0);
    assert.equal(progress.locked_attributed_cents, 2000);
    assert.equal(progress.attributed_cents, 2000);
    assert.equal(progress.applied_cents, 2000);
    assert.ok(progress.confirmed_at);
    assert.equal(
        JSON.stringify({
            promotion: promo(),
            wallet: wallet(),
            session: session(),
        }),
        before,
    );
    assert.deepEqual(replay.replayHistory(999999).progress, []);
});

// Todas las combinaciones no vacías de las cinco carteras, con centavos.
for (let mask = 1; mask < 32; mask++) {
    test(`carga física única: combinación de carteras ${mask}, débito e idempotencia`, async () => {
        const sources = [
            "balance",
            "promotion",
            "promotion_locked",
            "courtesy",
            "promotion_withdrawable",
        ];
        const cents = [155, 92550, 250, 10000, 375];
        const breakdown = Object.fromEntries(
            sources.map((source, index) => [
                `${source}_amount`,
                mask & (1 << index) ? cents[index] / 100 : 0,
            ]),
        );
        const amount = sources.reduce(
            (sum, source) =>
                sum + Math.round(breakdown[`${source}_amount`] * 100),
            0,
        );
        prepare({
            balance: 155,
            principal: 92550,
            locked: 250,
            courtesy: 10000,
            released: 375,
            funding: [
                {
                    source:
                        sources.filter(
                            (source) => breakdown[`${source}_amount`] > 0,
                        ).length === 1
                            ? sources.find(
                                  (source) => breakdown[`${source}_amount`] > 0,
                              )
                            : "mixed",
                    amount,
                    breakdown,
                },
            ],
            intervals: [],
        });
        assert.equal(
            db.prepare("SELECT COUNT(*) n FROM machine_fund_loads").get().n,
            1,
        );
        assert.equal(
            db.prepare("SELECT COUNT(*) n FROM gateway_commands").get().n,
            1,
        );
        const current = wallet();
        const columns = [
            "balance",
            "promotion_balance",
            null,
            "courtesy_balance",
            "promotion_withdrawable_balance",
        ];
        sources.forEach((source, index) => {
            const actual =
                source === "promotion_locked"
                    ? promo().locked_winnings_amount
                    : current[columns[index]];
            assert.equal(
                Math.round(actual * 100),
                mask & (1 << index) ? 0 : cents[index],
            );
        });
        // El comprobante ya se confirmó dos veces en prepare: sólo un débito.
        assert.equal(promo().wagered_amount, 50);
        machine.credit = amount;
        const result = await sessions.closeSession(9);
        assert.equal(result.session.status, "completed");
        assert.equal(Math.round(result.session.cashout_amount * 100), amount);
        assert.equal(machine.cashouts, 1);
    });
}

test("una carga mixta conserva consumo y wagering por origen durante el juego", async () => {
    const breakdown = {
        balance_amount: 10,
        promotion_amount: 15,
        promotion_locked_amount: 10,
        courtesy_amount: 5,
        promotion_withdrawable_amount: 3.75,
    };
    prepare({
        balance: 1000,
        principal: 1500,
        locked: 1000,
        courtesy: 500,
        released: 375,
        funding: [{ source: "mixed", amount: 4375, breakdown }],
        intervals: [
            { bet: 1000, prize: 0 },
            { bet: 1500, prize: 0 },
            { bet: 1000, prize: 0 },
            { bet: 500, prize: 0 },
            { bet: 375, prize: 0 },
        ],
    });
    assertSettled(await approve(await preview()));
    assert.equal(session().coin_in_amount, 43.75);
    assert.equal(session().balance_coin_in_amount, 10);
    assert.equal(session().promotion_coin_in_amount, 15);
    assert.equal(session().promotion_locked_coin_in_amount, 10);
    assert.equal(session().courtesy_coin_in_amount, 5);
    assert.equal(session().promotion_withdrawable_coin_in_amount, 3.75);
    assert.equal(promo().wagered_amount, 75);
});

test("reserva inicial conjunta crea un comando y retiene las cinco carteras sin debitarlas", async () => {
    const { default: funds } =
        await import("../src/gateway/machineFunds.service.js");
    prepare({
        balance: 155,
        principal: 92550,
        locked: 250,
        courtesy: 10000,
        released: 375,
        funding: [],
        intervals: [],
    });
    db.prepare(
        "UPDATE machine_sessions SET denomination=0.05 WHERE id=9",
    ).run();
    const result = await funds.requestLoadFunds({
        machineSessionId: 9,
        amount: 1033.3,
        combineWallets: true,
    });
    assert.equal(result.source, "mixed");
    assert.equal(result.fundLoad.requested_amount, 1033.3);
    assert.equal(result.fundLoad.promotion_locked_amount, 2.5);
    assert.equal(result.fundLoad.courtesy_amount, 100);
    assert.equal(
        db.prepare("SELECT COUNT(*) n FROM gateway_commands").get().n,
        1,
    );
    assert.equal(wallet().promotion_balance, 925.5);
    assert.equal(promo().locked_winnings_amount, 2.5);
    await assert.rejects(
        () =>
            funds.requestLoadFunds({
                machineSessionId: 9,
                amount: 1033.3,
                combineWallets: true,
            }),
        /PENDING_FUND_LOAD/,
    );
});

test("la carga de $92.53 en una máquina de cinco centavos conserva $0.03 en Balance", async () => {
    const { default: funds } = await import("../src/gateway/machineFunds.service.js");
    const parameters = { balance: 9253, principal: 0, locked: 0, courtesy: 0, released: 0, intervals: [] };
    prepare({ ...parameters, funding: [] });
    db.prepare("UPDATE machine_sessions SET denomination=0.05 WHERE id=9").run();
    const result = await funds.requestLoadFunds({ machineSessionId: 9, amount: 92.53, combineWallets: true });
    assert.equal(result.loadedAmount, 92.5);
    assert.equal(result.command.payload.requestedAmount, 92.5);
    assert.equal(result.availableAfterRequest.balance, 0.03);
    assert.equal(wallet().balance, 92.53);

    // La confirmación AFT del simulador se registra dos veces: sólo se debita una vez.
    prepare({ ...parameters, funding: [{ source: "balance", amount: 9250 }] });
    assert.equal(wallet().balance, 0.03);
    assert.equal(session().balance_used, 92.5);
});
