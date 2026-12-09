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
import { frameFor, insert } from "./helpers.mjs";
import { parseAftEvidence, sasCrc } from "../src/security/aftEvidence.js";
import {
    parseMachineInformation,
    parseAftStatusCredit,
    parseMeterSnapshot,
} from "../src/security/sasTelemetry.js";
import { responseSignature } from "../src/security/signedTransport.js";
import { dispatchIdentity } from "../src/security/dispatchIdentity.js";

const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "cw-cashout-continuity-"),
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
const { readSessionCredit } = await import("../src/gateway/sessionCredit.service.js");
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
    db.prepare("SELECT * FROM machine_sessions WHERE id=2").get();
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
    if (route === "/api/recovery/settlement-status") {
        const fault = machine.creditReadFault;
        if (fault?.connectTimeout) {
            throw new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
        }
        if (fault?.code) {
            const text = JSON.stringify({ ok: false, code: fault.code, message: "detalle privado de prueba" });
            return new Response(text, {
                status: 409,
                headers: fault.unsigned ? {} : {
                    "x-gateway-response-signature": responseSignature(secret, options.headers["X-Gateway-Nonce"], 409, text),
                },
            });
        }
        data = snapshot();
        if (fault?.old) delete data.creditGuardVersion;
        if (fault?.old || fault?.noProof) delete data.readProof;
    }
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
        if (machine.failPreflight) {
            machine.failPreflight = false;
            machine.notSent = input.transactionId;
            const text = JSON.stringify({
                ok: false,
                code: "SAS_METERS_TIMEOUT",
                message: "SAS_METERS_TIMEOUT",
            });
            return new Response(text, {
                status: 503,
                headers: {
                    "x-gateway-response-signature": responseSignature(
                        secret,
                        options.headers["X-Gateway-Nonce"],
                        503,
                        text,
                    ),
                },
            });
        }
        if (machine.notSent) {
            assert.equal(input.transactionId, machine.notSent);
            assert.equal(input.retryPreflightOnly, true);
            for (const key of ["coinIn", "coinOut", "gamesPlayed"])
                assert.equal(input.expectedMeters[key], sas().meters[key]);
            machine.notSent = null;
        }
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
        if (machine.notSent === input.transactionId) {
            const text = JSON.stringify({
                ok: false,
                code: "CASHOUT_PROVEN_NOT_SENT",
                message: "CASHOUT_PROVEN_NOT_SENT",
            });
            return new Response(text, {
                status: 409,
                headers: {
                    "x-gateway-response-signature": responseSignature(
                        secret,
                        options.headers["X-Gateway-Nonce"],
                        409,
                        text,
                    ),
                },
            });
        }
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
            if (name !== "security_metadata") db.exec(`DELETE FROM "${name}"`);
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
            id: 2,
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
            session_id: 2,
            session_created_at: iso(time),
            zone: "Prueba",
            accounting_json: JSON.stringify(accounting),
            captured_at: iso(time),
        });
        replay.captureReplaySession(session());
    }).immediate();
    let loadIndex = 0;
    for (const { source, amount, breakdown } of funding) {
        const created = loads.create({
            machine_session_id: 2,
            machine_id: 1,
            gateway_id: 1,
            client_id: 1,
            requested_amount: amount / 100,
            ...(breakdown || { [`${source}_amount`]: amount / 100 }),
        });
        const loadId = Number(created.lastInsertRowid);
        if (source === "promotion_locked")
            db.transaction(() =>
                replay.reserveLockedLoad({
                    session: session(),
                    loadId,
                    amount: amount / 100,
                }),
            ).immediate();
        const result = commands.createCommand({
            gateway_id: 1,
            command: "SAS_CREDIT_TRANSFER",
            payload: {
                fundLoadId: loadId,
                machineSessionId: 2,
                machineId: 1,
                clientId: 1,
                fundingBreakdown: breakdown,
                clientPromotionId: ["promotion", "promotion_locked", "mixed"].includes(
                    source,
                )
                    ? 1
                    : null,
                source,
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
        if (breakdown) {
            const meters = { coinIn: 10000, coinOut: 20000, gamesPlayed: 100 };
            proof.metersBefore = { ...meters, updatedAt: iso(time + 3000) };
            proof.metersAfter = { ...meters, updatedAt: iso(time + 4000) };
        }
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
    for (const [
        index,
        { bet, prize, games: gameCount = 1 },
    ] of intervals.entries()) {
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
        games += gameCount;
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

/* =========================================================
   CASOS DE INTEGRACIÓN DEL RETIRO YA CONFIRMADO

   La sesión 2 y el importe 253.25 son datos sintéticos de prueba;
   NO constituyen el expediente de la instalación del usuario.
========================================================= */
const isoMeter = (at, wager, prize, games) => ({
    coinIn: 10000 + wager,
    coinOut: 20000 + prize,
    gamesPlayed: 100 + games,
    updatedAt: new Date(at).toISOString(),
});
function observe(at, wager, prize, games) {
    const value = isoMeter(at, wager, prize, games);
    insert(db, "machine_session_meter_observations", {
        session_id: 2,
        machine_id: 1,
        observed_at: value.updatedAt,
        received_at: value.updatedAt,
        meters_json: JSON.stringify(value),
        accounting_json: null,
        credit_json: null,
    });
    return value;
}
function prepareSparse({
    promotion = false,
    replayPolicy = false,
    reverseLoads = false,
} = {}) {
    const funds = promotion
        ? [
              { source: "promotion", amount: 10000 },
              { source: "courtesy", amount: 20000 },
          ]
        : [
              { source: "balance", amount: 20000 },
              { source: "courtesy", amount: 10000 },
          ];
    if (reverseLoads) funds.reverse();
    const { time } = prepare({
        balance: promotion ? 0 : 20000,
        principal: promotion ? 10000 : 0,
        courtesy: promotion ? 20000 : 10000,
        locked: 0,
        remaining: 10000,
        funding: funds,
        intervals: [{ bet: 5000, prize: 325 }],
    });
    if (!replayPolicy) {
        db.prepare(
            "UPDATE machine_sessions SET promotion_replay_version=0 WHERE id=2",
        ).run();
        db.prepare(
            "DELETE FROM promotion_replay_session_activity WHERE session_id=2",
        ).run();
        db.prepare(
            "UPDATE client_promotions SET reuse_locked_winnings=0 WHERE id=1",
        ).run();
    }
    db.prepare("DELETE FROM machine_meters").run();
    db.prepare("DELETE FROM machine_session_meter_observations").run();
    observe(time + 10000, 0, 0, 0);
    observe(time + 18000, 5000, 0, 1);
    observe(time + 21000, 5000, 325, 1);
    return { time };
}
const fundsState = () => ({
    wallet: wallet(),
    promotion: promo(),
    ledger: db.prepare("SELECT * FROM wallet_transactions ORDER BY id").all(),
    progress: db
        .prepare(
            "SELECT * FROM promotion_wager_session_progress ORDER BY session_id",
        )
        .all(),
});

test("la lectura de crédito SAS distingue el origen sin confiar en un rechazo sin firma", async () => {
    prepare();
    assert.equal((await readSessionCredit(1)).credit.totalCents, machine.credit);
    for (const [fault, expected] of [
        [{ connectTimeout: true }, "SESSION_GATEWAY_READ_TIMEOUT"],
        [{ code: "SAS_AFT_STATUS_TIMEOUT" }, "SAS_AFT_STATUS_TIMEOUT"],
        [{ code: "SAS_AFT_STATUS_TIMEOUT", unsigned: true }, "GATEWAY_RESPONSE_SIGNATURE_INVALID"],
        [{ code: "CODIGO_EXTERNO_DESCONOCIDO" }, "SESSION_GATEWAY_READ_REJECTED"],
        [{ noProof: true }, "SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED"],
    ]) {
        machine.creditReadFault = fault;
        await assert.rejects(() => readSessionCredit(1), {
            message: "SESSION_CREDIT_READ_REQUIRED", causeCode: expected, machineId: 1,
        });
    }
    machine.creditReadFault = { old: true };
    await assert.rejects(() => readSessionCredit(1), /SESSION_GATEWAY_UPDATE_REQUIRED/);
    assert.equal(machine.cashouts, 0);
});

test("cierre legado completo devuelve 253.25 con premios tardíos y dos carteras", async () => {
    prepareSparse();
    await sessions.closeSession(2);
    assert.equal(session().status, "completed");
    assert.equal(session().cashout_amount, 253.25);
    assert.equal(session().coin_in_amount, 50);
    assert.equal(session().coin_out_amount, 3.25);
    assert.equal(session().machine_win, 46.75);
    assert.equal(wallet().balance, 153.25);
    assert.equal(wallet().courtesy_balance, 100);
    assert.equal(machine.cashouts, 1);
    assert.equal(machine.credit, 0);
    assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("un retiro confirmado de 253.25 reanuda sin emitir una segunda salida", async () => {
    const { time } = prepareSparse({ reverseLoads: true });
    db.prepare("DELETE FROM machine_session_meter_observations").run();
    db.prepare("DELETE FROM sas_events").run();
    const before = fundsState();
    await assert.rejects(
        () => sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    assert.deepEqual(fundsState(), before);
    assert.equal(machine.cashouts, 1);
    assert.equal(machine.credit, 0);
    const transaction = session().cashout_transaction_id;
    assert.equal(
        db
            .prepare(
                "SELECT state FROM sas_cashout_dispatch_audit WHERE transaction_id=?",
            )
            .get(transaction).state,
        "sas_response_received",
    );
    // En esta prueba se restituye la evidencia que se había retirado.
    // La corrección real consulta evidencia ya guardada, no la inventa.
    observe(time + 10000, 0, 0, 0);
    observe(time + 18000, 5000, 0, 1);
    observe(time + 21000, 5000, 325, 1);
    await sessions.closeSession(2);
    assert.equal(session().cashout_transaction_id, transaction);
    assert.equal(session().status, "completed");
    assert.equal(machine.cashouts, 1);
    assert.equal(wallet().balance, 153.25);
    assert.equal(wallet().courtesy_balance, 100);
    const settled = fundsState();
    await assert.rejects(
        () => sessions.closeSession(2),
        /La sesión ya está cerrada/,
    );
    assert.deepEqual(fundsState(), settled);
    assert.equal(machine.cashouts, 1);
});

for (const replayPolicy of [false, true]) {
    test(`premios tardíos de promoción conservan wagering y restricción; política ${replayPolicy}`, async () => {
        prepareSparse({ promotion: true, replayPolicy });
        await sessions.closeSession(2);
        assert.equal(session().status, "completed");
        assert.equal(wallet().promotion_balance, 50);
        assert.equal(wallet().courtesy_balance, 200);
        assert.equal(wallet().promotion_withdrawable_balance, 0);
        assert.equal(promo().locked_winnings_amount, 3.25);
        assert.equal(promo().wagered_amount, 50);
        assert.equal(promo().remaining_amount, 50);
        assert.equal(machine.cashouts, 1);
        const settled = fundsState();
        await assert.rejects(
            () => sessions.closeSession(2),
            /La sesión ya está cerrada/,
        );
        assert.deepEqual(fundsState(), settled);
    });
}

test("fallo SQLite tras retirar revierte abonos y reanuda con el mismo recibo", async () => {
    prepareSparse({ promotion: true });
    const before = fundsState();
    db.exec(`CREATE TRIGGER fail_settlement BEFORE UPDATE OF status ON machine_sessions
        WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'TEST_SETTLEMENT_FAILURE'); END;`);
    try {
        await assert.rejects(
            () => sessions.closeSession(2),
            /TEST_SETTLEMENT_FAILURE/,
        );
        assert.equal(machine.cashouts, 1);
        // La evidencia de apuestas puede confirmar wagering ANTES del
        // asiento de devolución. No se pierde ese avance por el rollback.
        assert.deepEqual(wallet(), before.wallet);
        assert.deepEqual(fundsState().ledger, before.ledger);
        assert.equal(promo().wagered_amount, 50);
        assert.equal(promo().remaining_amount, 50);
        assert.equal(promo().locked_winnings_amount, 0);
    } finally {
        db.exec("DROP TRIGGER fail_settlement");
    }
    await sessions.closeSession(2);
    assert.equal(session().status, "completed");
    assert.equal(machine.cashouts, 1);
    assert.equal(wallet().promotion_balance, 50);
    assert.equal(promo().wagered_amount, 50);
});

/* Regresión del expediente 13. Importes reales; identidad, reloj y AFT
   sintéticos. Sólo utiliza SQLite temporal y el gateway simulado. */
function prepareSession13() {
    return prepare({
        principal: 375,
        locked: 3900,
        courtesy: 10000,
        remaining: 375,
        funding: [
            { source: "promotion", amount: 375 },
            { source: "promotion_locked", amount: 3900 },
            { source: "courtesy", amount: 10000 },
        ],
        intervals: [
            { bet: 6000, prize: 0, games: 2 },
            { bet: 13500, prize: 5300, games: 9 },
        ],
    });
}

test("expediente 13: el cierre atribuye 53 de premios a Cortesía y devuelve 0.75", async () => {
    prepareSession13();
    registerPromotionWagerProgress({
        sessionId: 2,
        promotionId: 1,
        attributedAmount: 42.75,
        principalAmount: 3.75,
        lockedAmount: 39,
        coinInEnd: 16000,
        accountingValue: 0.01,
        evidenceSource: "VERIFIED_METER_ATTRIBUTION",
    });
    await sessions.closeSession(2);
    assert.equal(session().status, "completed");
    assert.equal(session().cashout_amount, 0.75);
    assert.equal(session().courtesy_coin_in_amount, 152.25);
    assert.equal(session().courtesy_winnings, 53);
    assert.equal(wallet().courtesy_balance, 0.75);
    assert.equal(wallet().promotion_balance, 0);
    assert.equal(wallet().promotion_withdrawable_balance, 0);
    assert.equal(promo().locked_winnings_amount, 0);
    const progress = db
        .prepare(
            "SELECT * FROM promotion_wager_session_progress WHERE session_id=2",
        )
        .get();
    assert.equal(progress.attributed_cents, 4275);
    assert.equal(progress.applied_cents, 375);
    assert.equal(machine.cashouts, 1);
    assert.equal(machine.credit, 0);
});

test("expediente 13: reanuda el retiro confirmado sin volver a retirar ni abonar", async () => {
    prepareSession13();
    // Retirar temporalmente la lectura intermedia reproduce la falta de
    // atribución. El recibo queda guardado por el cierre real, no por SQL.
    const middle = db
        .prepare("SELECT * FROM machine_meters WHERE coin_in=16000")
        .get();
    db.prepare("DELETE FROM machine_meters WHERE id=?").run(middle.id);
    const before = wallet();
    await assert.rejects(
        () => sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    assert.deepEqual(wallet(), before);
    assert.equal(machine.cashouts, 1);
    const transaction = session().cashout_transaction_id;
    // Restaurar sólo la lectura que el expediente original sí conserva.
    insert(db, "machine_meters", middle);
    await sessions.closeSession(2);
    assert.equal(session().cashout_transaction_id, transaction);
    assert.equal(session().status, "completed");
    assert.equal(wallet().courtesy_balance, 0.75);
    assert.equal(machine.cashouts, 1);
    const after = fundsState();
    await assert.rejects(
        () => sessions.closeSession(2),
        /La sesión ya está cerrada/,
    );
    assert.deepEqual(fundsState(), after);
    assert.equal(machine.cashouts, 1);
});

test("expediente 13: la resolución del panel propone Cortesía y reutiliza el retiro", async () => {
    prepareSession13();
    const middle = db
        .prepare("SELECT * FROM machine_meters WHERE coin_in=16000")
        .get();
    db.prepare("DELETE FROM machine_meters WHERE id=?").run(middle.id);
    await assert.rejects(
        () => sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    insert(db, "machine_meters", middle);
    const transaction = session().cashout_transaction_id;
    const plan = await resolution.previewSessionResolution(2, 3, {
        mode: "sas",
    });
    assert.equal(plan.plan.allocation.method, "verified_timeline");
    assert.equal(plan.plan.wallets.after.courtesy, 75);
    assert.equal(plan.plan.money.returned, 75);
    assert.equal(plan.plan.existingCashout, transaction);
    const result = await resolution.approveSessionResolution(plan.id, 3, {
        snapshotHash: plan.snapshotHash,
    });
    assert.equal(result.status, "settled");
    assert.equal(session().cashout_transaction_id, transaction);
    assert.equal(wallet().courtesy_balance, 0.75);
    assert.equal(machine.cashouts, 1);
    assert.equal(machine.credit, 0);
});

/* Recuperación automática: probar evidencia tardía, exclusión y reintentos
   sobre el mismo cierre real, no mediante un saldo calculado en el test. */
const { default: ruleRepository } =
    await import("../src/repositories/rules.repository.js");
const { resumePendingClosures } =
    await import("../src/recovery/automaticClosure.service.js");
const { withSessionClosing, assertSessionClosing } =
    await import("../src/recovery/closureLock.service.js");
async function pendingSession13() {
    prepareSession13();
    const middle = db
        .prepare("SELECT * FROM machine_meters WHERE coin_in=16000")
        .get();
    db.prepare("DELETE FROM machine_meters WHERE id=?").run(middle.id);
    await assert.rejects(
        () => sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    return middle;
}
function allowRetry() {
    db.prepare("UPDATE automatic_session_closures SET retry_at=0").run();
}
test("automático: evidencia insuficiente no acredita; llegada tardía liquida una sola vez", async () => {
    const middle = await pendingSession13();
    ruleRepository.create({
        name: "Regla tras cierre automático",
        rule_type: "category",
        event: "machine_session_completed",
        priority: 100,
        period_days: null,
        conditions: [{ parameter: "coin_in", operator: ">=", value: 195 }],
        actions: [{ action_type: "set_category", action_value: 20 }],
    });
    const before = fundsState();
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.deepEqual(fundsState(), before);
    assert.equal(machine.cashouts, 1);
    insert(db, "machine_meters", middle);
    allowRetry();
    const runs = await Promise.all([
        resumePendingClosures(),
        resumePendingClosures(),
    ]);
    assert.equal(runs[0].completed + runs[1].completed, 1);
    assert.equal(wallet().courtesy_balance, 0.75);
    assert.equal(session().reconciliation_status, "resolved");
    assert.equal(session().resolution_kind, "evidence_recovery");
    assert.equal(
        Number(
            db.prepare("SELECT category FROM clients WHERE id=1").get()
                .category,
        ),
        20,
        JSON.stringify({ events: db.prepare("SELECT * FROM rule_event_outbox").all(), session: db.prepare("SELECT id,business_date,status,coin_in_amount,updated_at,created_at FROM machine_sessions WHERE id=2").get() }),
    );
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) AS n FROM rule_event_outbox WHERE event_name='machine_session_completed' AND client_id=1",
            )
            .get().n,
        1,
    );
    assert.equal(machine.cashouts, 1);
    const settled = fundsState();
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.deepEqual(fundsState(), settled);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) AS n FROM machine_session_events WHERE event_type='automatic_source_settlement'",
            )
            .get().n,
        1,
    );
});
test("automático: una carga sin hora probada espera el acuse original y conserva 164 exactos", async () => {
    prepare({
        principal: 500,
        locked: 16500,
        remaining: 500,
        funding: [
            { source: "promotion", amount: 500 },
            { source: "promotion_locked", amount: 16500 },
        ],
        intervals: [{ bet: 600, prize: 0, games: 1 }],
    });
    const receipts = db
        .prepare("SELECT * FROM gateway_command_dispatches")
        .all();
    for (const row of receipts) {
        const receipt = JSON.parse(row.receipt_json);
        receipt.phase = "authorized";
        db.prepare(
            "UPDATE gateway_command_dispatches SET phase='authorized', receipt_json=? WHERE command_id=?",
        ).run(JSON.stringify(receipt), row.command_id);
    }
    await assert.rejects(
        () => sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    assert.equal((await resumePendingClosures()).completed, 0);
    for (const row of receipts) {
        db.prepare(
            "UPDATE gateway_command_dispatches SET phase=?,receipt_json=? WHERE command_id=?",
        ).run(row.phase, row.receipt_json, row.command_id);
    }
    allowRetry();
    assert.equal((await resumePendingClosures()).completed, 1);
    assert.equal(session().cashout_amount, 164);
    assert.equal(wallet().promotion_withdrawable_balance, 164);
    assert.equal(machine.cashouts, 1);
});

test("automático: una propuesta del operador impide intervenir", async () => {
    const middle = await pendingSession13();
    insert(db, "machine_meters", middle);
    await resolution.previewSessionResolution(2, 3, { mode: "sas" });
    const before = fundsState();
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.deepEqual(fundsState(), before);
    assert.equal(session().status, "active");
});
test("automático: otra carga pendiente conserva la prioridad de conciliación", async () => {
    const middle = await pendingSession13();
    insert(db, "machine_meters", middle);
    db.prepare(
        "UPDATE machine_fund_loads SET status='processing' WHERE machine_session_id=2",
    ).run();
    const before = fundsState();
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.deepEqual(fundsState(), before);
    assert.equal(machine.cashouts, 1);
    assert.equal(session().status, "active");
});

test("automático: un ACK HTTP sin prueba SAS no habilita la liquidación", async () => {
    const middle = await pendingSession13();
    insert(db, "machine_meters", middle);
    db.prepare(
        "UPDATE sas_cashout_dispatch_audit SET state='http_ack_received'",
    ).run();
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.equal(session().status, "active");
    assert.equal(wallet().courtesy_balance, 0);
});
test("automático: un fallo SQLite revierte saldos y el evento; el reintento recupera", async () => {
    const middle = await pendingSession13();
    insert(db, "machine_meters", middle);
    const before = fundsState();
    db.exec(`CREATE TRIGGER fail_automatic BEFORE UPDATE OF status ON machine_sessions
      WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'TEST_AUTOMATIC_FAILURE'); END;`);
    try {
        assert.equal((await resumePendingClosures()).completed, 0);
        assert.deepEqual(wallet(), before.wallet);
        assert.equal(session().reconciliation_status, "incident");
        assert.equal(
            db
                .prepare(
                    "SELECT COUNT(*) AS n FROM machine_session_events WHERE event_type='automatic_source_settlement'",
                )
                .get().n,
            0,
        );
    } finally {
        db.exec("DROP TRIGGER fail_automatic");
    }
    allowRetry();
    assert.equal((await resumePendingClosures()).completed, 1);
    assert.equal(machine.cashouts, 1);
    assert.equal(wallet().courtesy_balance, 0.75);
});
for (const change of ["meters", "credit"]) {
    test(`automático: cambio físico posterior al retiro (${change}) conserva la incidencia`, async () => {
        const middle = await pendingSession13();
        insert(db, "machine_meters", middle);
        if (change === "meters") machine.coinIn += 100;
        else machine.credit = 100;
        const before = fundsState();
        assert.equal((await resumePendingClosures()).completed, 0);
        assert.deepEqual(fundsState(), before);
        assert.equal(session().status, "active");
        assert.equal(machine.cashouts, 1);
        const attempt = db
            .prepare(
                "SELECT cause_code FROM automatic_session_closures WHERE session_id=2",
            )
            .get();
        assert.equal(
            attempt.cause_code,
            change === "meters"
                ? "AUTOMATIC_CLOSURE_METERS_CHANGED"
                : "AUTOMATIC_CLOSURE_ZERO_CREDIT_REQUIRED",
        );
    });
}

test("cierre concurrente: sólo un solicitante obtiene el turno", async () => {
    prepareSession13();
    const results = await Promise.allSettled([
        sessions.closeSession(2),
        sessions.closeSession(2),
    ]);
    assert.equal(
        results.filter((item) => item.status === "fulfilled").length,
        1,
    );
    assert.match(
        results.find((item) => item.status === "rejected").reason.message,
        /CLOSING_IN_PROGRESS/,
    );
    assert.equal(machine.cashouts, 1);
    assert.equal(wallet().courtesy_balance, 0.75);
});
test("bloqueo vencido: un proceso antiguo pierde permiso y no borra el turno nuevo", async () => {
    prepareSession13();
    await withSessionClosing(2, async () => {
        assertSessionClosing(2);
        db.prepare(
            "UPDATE session_closing_leases SET expires_at=0 WHERE session_id=2",
        ).run();
        assert.throws(() => assertSessionClosing(2), /LEASE_LOST/);
        await withSessionClosing(2, async () => assertSessionClosing(2));
        assert.throws(() => assertSessionClosing(2), /LEASE_LOST/);
    });
    assert.equal(
        db.prepare("SELECT COUNT(*) AS n FROM session_closing_leases").get().n,
        0,
    );
});

/* Caso 14: el fixture conserva las tramas originales. Para el simulador
   se trasladan únicamente el reloj y las bases acumuladas; los deltas,
   repeticiones y premios tardíos son exactamente los observados. */
const session14Frames = JSON.parse(
    fs.readFileSync(
        new URL("./fixtures/session14-meter-frames.json", import.meta.url),
        "utf8",
    ),
);
function prepareSession14() {
    return prepare({
        locked: 0,
        principal: 10000,
        balance: 10000,
        courtesy: 10075,
        remaining: 10000,
        funding: [
            { source: "balance", amount: 10000 },
            { source: "promotion", amount: 10000 },
            { source: "courtesy", amount: 10075 },
        ],
        intervals: [
            { bet: 27500, prize: 1000, games: 11 },
            { bet: 5000, prize: 1750, games: 2 },
            { bet: 0, prize: 43250, games: 0 },
        ],
    });
}
function insertSession14Frames(time, frames = session14Frames.frames) {
    for (const item of frames) {
        const meters = parseMeterSnapshot(item.rawResponseHex, 1);
        const frame = Buffer.from(item.rawResponseHex, "hex");
        const counters = [
            meters.coinIn - session14Frames.start.coinIn + 10000,
            meters.coinOut - session14Frames.start.coinOut + 20000,
            meters.extended19[2],
            meters.extended19[3],
            meters.gamesPlayed - session14Frames.start.gamesPlayed + 100,
        ];
        counters.forEach((value, index) => {
            Buffer.from(String(value).padStart(8, "0"), "hex").copy(
                frame,
                2 + index * 4,
            );
        });
        frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), 22);
        const at = iso(
            time +
                Date.parse(item.observedAt) -
                Date.parse(session14Frames.startedAt),
        );
        insert(db, "machine_meter_frames", {
            machine_id: 1,
            store_id: "00000000-0000-4000-8000-000000000014",
            sequence_id: item.sequenceId,
            observed_at: at,
            received_at: at,
            raw_hex: frame.toString("hex").toUpperCase(),
        });
    }
}
test("sesión 14: las 13 tramas liquidan 435.75 a Cortesía con premios tardíos", async () => {
    const { time } = prepareSession14();
    insertSession14Frames(time);
    await sessions.closeSession(2);
    assert.equal(session().status, "completed");
    assert.equal(wallet().courtesy_balance, 435.75);
    assert.equal(wallet().balance, 0);
    assert.equal(session().balance_coin_in_amount, 100);
    assert.equal(session().promotion_coin_in_amount, 100);
    assert.equal(session().courtesy_coin_in_amount, 125);
    assert.equal(session().courtesy_winnings, 460);
    assert.equal(machine.cashouts, 1);
    assert.equal(sessionDossier(2).meterFrames.length, 13);
    const count = db
        .prepare(
            "SELECT COUNT(*) n FROM wallet_transactions WHERE machine_session_id=2",
        )
        .get().n;
    await assert.rejects(sessions.closeSession(2), /La sesión ya está cerrada/);
    assert.equal(wallet().courtesy_balance, 435.75);
    assert.equal(machine.cashouts, 1);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM wallet_transactions WHERE machine_session_id=2",
            )
            .get().n,
        count,
    );
});
test("sesión 14 pendiente: la recuperación usa las tramas sin repetir retiro ni abono", async () => {
    const { time } = prepareSession14();
    insertSession14Frames(time, session14Frames.frames.slice(-1));
    await assert.rejects(
        sessions.closeSession(2),
        /SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING/,
    );
    const transactionId = session().cashout_transaction_id;
    assert.equal(wallet().courtesy_balance, 0);
    insertSession14Frames(time, session14Frames.frames.slice(0, -1));
    assert.equal((await resumePendingClosures()).completed, 1);
    assert.equal(session().cashout_transaction_id, transactionId);
    assert.equal(session().resolution_kind, "evidence_recovery");
    assert.equal(wallet().courtesy_balance, 435.75);
    assert.equal(machine.cashouts, 1);
    assert.equal((await resumePendingClosures()).completed, 0);
    assert.equal(wallet().courtesy_balance, 435.75);
    assert.equal(machine.cashouts, 1);
});

after(() => {
    global.fetch = realFetch;
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

test("retiro con preflight no enviado: conserva ID, exige prueba y completa una sola vez", async () => {
    prepare({
        locked: 10000,
        funding: [{ source: "promotion_locked", amount: 4000 }],
        intervals: [],
    });
    machine.failPreflight = true;
    await assert.rejects(() => sessions.closeSession(2), /SAS_METERS_TIMEOUT/);
    const reserved = session().cashout_transaction_id;
    assert.ok(reserved);
    assert.equal(machine.cashouts, 0);
    const closed = await sessions.closeSession(2);
    assert.equal(closed.session.status, "completed");
    assert.equal(closed.session.cashout_transaction_id, reserved);
    assert.equal(machine.cashouts, 1);
    assert.equal(promo().locked_winnings_amount, 100);
});

function existingMixedReceipt() {
    const { time } = prepare({ balance:10000, principal:10000, courtesy:10000, locked:0,
        intervals:[], funding:[{source:"mixed",amount:30000,
            breakdown:{balance_amount:100, promotion_amount:100, courtesy_amount:100,
                promotion_withdrawable_amount:0, promotion_locked_amount:0}}] });
    const tx = "RPREVIOUS1";
    const meters = {coinIn:10000, coinOut:20000, gamesPlayed:100};
    const outgoing = parseAftEvidence(frameFor({transactionId:tx, amountCents:417250, direction:"from_machine", status:1}),
        {allowPartialCashout:true});
    outgoing.metersBefore = {...meters, updatedAt:iso(time + 20000)};
    outgoing.metersAfter = {...meters, updatedAt:iso(time + 25000)};
    db.prepare("UPDATE machine_sessions SET cashout_transaction_id=? WHERE id=2").run(tx);
    insert(db, "session_cashout_snapshots", {session_id:2,session_created_at:session().created_at,meters_json:JSON.stringify(meters),created_at:iso(time+20000)});
    insert(db, "sas_cashout_dispatch_audit", {transaction_id:tx, machine_session_id:2,machine_id:1,
        state:"sas_response_received",created_at:iso(time+20000),updated_at:iso(time+25000),response_json:JSON.stringify({ok:true,data:outgoing})});
    for (const [delta, value] of [[1000,387250],[6000,417250],[30000,0]]) {
        const at=iso(time+delta);
        const credit={...parseAftStatusCredit(creditFrame(value),1),updatedAt:at};
        insert(db,"machine_telemetry_history",{machine_id:1,observed_at:at,received_at:at,payload_json:JSON.stringify({meters,credit})});
    }
    machine.credit=0;
}

test("saldo anterior con tres carteras: un asiento, un recibo y cero retiros nuevos",async()=>{
    existingMixedReceipt();
    const { resumePendingClosures } = await import("../src/recovery/automaticClosure.service.js");
    const result=await resumePendingClosures();
    assert.equal(result.completed,1,JSON.stringify(db.prepare("SELECT * FROM automatic_session_closures").all()));
    assert.equal(session().cashout_amount,300);
    assert.deepEqual(wallet(),{balance:100,promotion_balance:100,courtesy_balance:100,promotion_withdrawable_balance:0});
    const row=db.prepare("SELECT detail_json FROM machine_session_events WHERE event_type='previous_credit_held'").get();
    const split=JSON.parse(row.detail_json);
    assert.deepEqual([split.customerCents,split.excessCents,split.receiptCents],[30000,387250,417250]);
    assert.equal(session().last_incident_code,"PREVIOUS_MACHINE_CREDIT_HELD");
    assert.equal((await resumePendingClosures()).completed,0);
    assert.equal(machine.cashouts,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM machine_session_events WHERE event_type='previous_credit_held'").get().n,1);
});

for (const fault of ["missing_history","changed_meters","residual_credit","missing_debit","missing_load_receipt"]) {
    test("retiro previo sin evidencia suficiente: "+fault,async()=>{
        existingMixedReceipt();
        if(fault==="missing_history") db.prepare("DELETE FROM machine_telemetry_history").run();
        if(fault==="changed_meters") machine.games++;
        if(fault==="residual_credit") machine.credit=1;
        if(fault==="missing_debit") db.prepare("DELETE FROM wallet_transactions WHERE wallet_type='courtesy'").run();
        if(fault==="missing_load_receipt") db.prepare("DELETE FROM sas_fund_load_confirmation_audit").run();
        await assert.rejects(()=>sessions.closeSession(2),/SESSION_RECEIPT_AMOUNT_REVIEW/);
        assert.equal(machine.cashouts,0);
        assert.equal(session().status,"active");
        assert.equal(wallet().balance,0);
        assert.equal(session().last_incident_code,"SESSION_RECEIPT_AMOUNT_REVIEW");
    });
}
for (const adjustment of [-1,1,387250]) {
    test("diferencia antes del primer retiro en centavos "+adjustment,async()=>{
        prepare();
        machine.credit+=adjustment;
        await assert.rejects(()=>sessions.closeSession(2),/SESSION_PHYSICAL_CREDIT_MISMATCH/);
        assert.equal(machine.cashouts,0);
        assert.equal(session().cashout_transaction_id,null);
    });
}
