import { dispatchIdentity } from "../src/security/dispatchIdentity.js";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
    accountingFrame,
    frameFor,
    insert,
    transactionId,
    configureSyntheticOperationsFixture,
} from "./helpers.mjs";
import { parseAftStatusCredit, parseMachineInformation } from "../src/security/sasTelemetry.js";
import { sasCrc, parseAftEvidence } from "../src/security/aftEvidence.js";
import {
    verifyRequest,
    responseSignature,
    requestHeaders,
    signedFetch,
} from "../src/security/signedTransport.js";
const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "casino-recovery-test-"),
);
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
// Estos contratos prueban la integración legacy explícitamente; el navegador se prueba aparte con cookies/CSRF.
process.env.ALLOW_LEGACY_BEARER = "1";
process.env.JWT_SECRET = "unit-test-only-secret-" + "a".repeat(40);
const { default: db } = await import("../src/database/db.js");
const { saveMachineTelemetry, captureSessionContext } =
    await import("../src/operations/telemetry.service.js");
const recovery = await import("../src/recovery/recovery.service.js");
const { default: commands } =
    await import("../src/gateway/gatewayCommands.service.js");
const { default: sessionService } =
    await import("../src/gateway/machineSessions.service.js");
const { default: app } = await import("../src/app.js");
const cards = await import("../src/security/cardSecurity.js");
const stamp = {
    created_date: "2026-10-14",
    created_time: "19:00:00",
    updated_date: "2026-10-14",
    updated_time: "19:00:00",
};
const actor = insert(db, "users", {
    username: "test-admin",
    password: bcrypt.hashSync("ValidTestPassword99!", 4),
    role: "admin",
    ...stamp,
});
configureSyntheticOperationsFixture(db,actor);
const cashier = insert(db, "users", {
    username: "test-cashier",
    password: bcrypt.hashSync("ValidCashier99!", 4),
    role: "user",
    ...stamp,
});
insert(db, "business_days", {
    business_date: "2026-10-14",
    opening_time: "09:00:00",
    status: "open",
    opened_by_user_id: actor,
    ...stamp,
});
const cases = new Map(),
    keys = {},
    urls = {};
let serial = 0;
const gateway = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const c = cases.get(req.headers["x-gateway-device"]);
    const send = (status, data) => {
        const text = JSON.stringify(data);
        res.writeHead(status, {
            "content-type": "application/json",
            "x-gateway-response-signature": responseSignature(
                c.secret,
                req.headers["x-gateway-nonce"],
                status,
                text,
            ),
        });
        res.end(text);
    };
    try {
        if (!c) throw Error("missing device");
        verifyRequest(c.secret, req.headers, req.method, req.url, body);
        const input = body ? JSON.parse(body) : {};
        if (c.offline) {
            res.destroy();
            return;
        }
        // El simulador también debe probar el protocolo LP1F actual: la
        // evidencia y su nonce proceden de la misma lectura, no de la caché.
        if (req.url === "/api/recovery/settlement-status") {
            const updatedAt = new Date().toISOString();
            const raw = Buffer.alloc(40);
            raw[0]=1; raw[1]=0x74; raw[2]=35; raw[3]=1;
            const digits = String(c.cashouts ? 0 : Math.round(c.returnAmount * 100)).padStart(10,"0");
            for (let i=0;i<5;i++) raw[12+i]=parseInt(digits.slice(2*i,2*i+2),16);
            raw.writeUInt16LE(sasCrc(raw.subarray(0,-2)),38);
            const credit = {...parseAftStatusCredit(raw.toString("hex"),1), updatedAt};
            const accounting = {...parseMachineInformation(accountingFrame(),1),updatedAt};
            const meters = {...c.meters,updatedAt};
            return send(200, {ok:true, data:{creditGuardVersion:1, protocolVersion:4, unresolved:[], pendingDispatches:[],
                sas:{online:true, accounting, meters, aftStatus:{rawResponseHex:credit.rawResponseHex, credit}},
                readProof:{source:"LP1F_METERS_AFT74_FRESH",elapsedMs:1,credit,accounting,meters}}});
        }
        if (req.url === "/api/sas/accounting/refresh") {
            const accounting = {
                ...parseMachineInformation(accountingFrame(), 1),
                rawResponseHex: accountingFrame(),
                updatedAt: new Date().toISOString(),
            };
            return send(200, {
                ok: true,
                data: {
                    accounting,
                    sas: { online: true, sasAddress: 1, accounting },
                    refreshProof: {
                        ...accounting,
                        source: "LP1F_ENGINE_RESPONSE",
                        requestId: input.requestId,
                        elapsedMs: 10,
                    },
                },
            });
        }
        if (req.url === "/api/sas/meters/refresh")
            return send(200, {
                ok: true,
                data: {
                    meters: c.meters,
                    sas: {
                        online: true,
                        sasAddress: 1,
                        meters: {
                            ...c.meters,
                            updatedAt: new Date().toISOString(),
                        },
                        accounting: {
                            rawResponseHex: accountingFrame(),
                            updatedAt: new Date().toISOString(),
                        },
                    },
                },
            });
        if (req.url === "/api/recovery/confirm") {
            if (c.wrongIdentity)
                return send(200, {
                    ok: true,
                    data: parseAftEvidence(
                        frameFor({
                            transactionId: "WRONG",
                            amountCents: c.amount * 100,
                        }),
                    ),
                });
            if (c.noEvidence)
                return send(409, {
                    ok: false,
                    message: "AFT_INTENT_NOT_FOUND_REQUIRES_REVIEW",
                });
            if (input.direction === "to_machine") {
                c.confirmQueries++;
                const proof = parseAftEvidence(
                    frameFor({
                        transactionId: c.loadTransactionId,
                        amountCents: c.amount * 100,
                    }),
                );
                return send(200, {
                    ok: true,
                    data: proof,
                });
            }
            const receipt = c.receipts.get(input.transactionId);
            if (!receipt)
                return send(409, {
                    ok: false,
                    message: "AFT_INTENT_NOT_FOUND_REQUIRES_REVIEW",
                });
            return send(200, {
                ok: true,
                data: receipt,
            });
        }
        if (req.url === "/api/sas/cashout-all") {
            assert.equal(input.context.sessionCreatedAt, c.createdAt);
            assert.equal(input.context.sessionId, c.sessionId);
            let receipt = c.receipts.get(input.transactionId);
            if (!receipt) {
                c.cashouts++;
                receipt = {
                    ...parseAftEvidence(
                        frameFor({
                            transactionId: input.transactionId,
                            direction: "from_machine",
                            amountCents: c.returnAmount * 100,
                        }),
                    ),
                    metersBefore: {
                        ...c.meters,
                    },
                    metersAfter: {
                        ...c.meters,
                    },
                };
                c.receipts.set(input.transactionId, receipt);
            }
            if (c.dropAfterCashout) {
                c.dropAfterCashout = false;
                res.destroy();
                return;
            }
            if (c.meterChanged) {
                receipt = {
                    ...receipt,
                    metersAfter: {
                        ...receipt.metersAfter,
                        coinIn: receipt.metersAfter.coinIn + 1,
                    },
                };
                c.receipts.set(input.transactionId, receipt);
            }
            return send(200, {
                ok: true,
                data: receipt,
            });
        }
        if (req.url === "/api/commands/process")
            return send(200, {
                ok: true,
                data: {},
            });
        send(404, {
            ok: false,
            message: "fake route not found",
        });
    } catch (error) {
        if (c)
            send(500, {
                ok: false,
                message: error.message,
            });
        else {
            res.writeHead(401);
            res.end();
        }
    }
});
await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;
const backend = app.listen(0, "127.0.0.1");
await new Promise((resolve) => backend.once("listening", resolve));
const backendUrl = `http://127.0.0.1:${backend.address().port}`;
const tokenFor = (id) =>
    jwt.sign(
        {
            id,
            role: "admin",
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "5m",
        },
    );
async function request(
    route,
    { method = "GET", data, token = tokenFor(actor) } = {},
) {
    const response = await fetch(backendUrl + route, {
        method,
        headers: {
            "content-type": "application/json",
            ...(route === "/sales"
                ? {
                      "idempotency-key":
                          data?.request_id || transactionId("SALE"),
                  }
                : {}),
            ...(token
                ? {
                      "x-access-token": token,
                  }
                : {}),
        },
        ...(data
            ? {
                  body: JSON.stringify(data),
              }
            : {}),
    });
    return {
        status: response.status,
        data: await response.json(),
    };
}
function fixture(options = {}) {
    serial++;
    const amount = options.amount ?? 100,
        source = options.source ?? "balance",
        createdAt = new Date().toISOString(),
        uid = serial.toString(16).padStart(8, "0").toUpperCase();
    const balances = {
        balance: 0,
        promotion_balance: 0,
        promotion_withdrawable_balance: 0,
        courtesy_balance: 0,
    };
    balances[
        {
            balance: "balance",
            promotion: "promotion_balance",
            promotion_withdrawable: "promotion_withdrawable_balance",
            courtesy: "courtesy_balance",
        }[source]
    ] = amount;
    const clientId = insert(db, "clients", {
        nombre: "TEST",
        celular: `T${serial}`,
        curp: `T${serial}`,
        nacimiento: "1990-01-01",
        genero: "M",
        registro: "2026-10-14",
        hora: "18:00:00",
        card_uid: uid,
        ...balances,
        ...stamp,
    });
    const deviceId = `test-device-${serial}`,
        secret = "test-device-secret-" + String(serial).padStart(40, "a");
    const gatewayId = insert(db, "gateways", {
        device_id: deviceId,
        name: "TEST",
        authorization_status: "authorized",
        connection_status: "online",
        ip: "127.0.0.1",
        last_ip: "127.0.0.1",
        last_seen_at: createdAt,
        ...stamp,
    });
    const machineId = insert(db, "machines", {
        gateway_id: gatewayId,
        machine_code: `TEST-${serial}`,
        denomination: 0.05,
        sas_denomination_code: 2,
        sas_address: 1,
        status: "connected",
        sas_online: 1,
        ...stamp,
    });
    const sessionId = insert(db, "machine_sessions", {
        machine_id: machineId,
        client_id: clientId,
        card_uid: uid,
        business_date: "2026-10-14",
        denomination: 0.05,
        status: options.status ?? "active",
        initial_balance: balances.balance,
        initial_courtesy_balance: balances.courtesy_balance,
        initial_promotion_balance: balances.promotion_balance,
        initial_promotion_withdrawable_balance:
            balances.promotion_withdrawable_balance,
        coin_in_start: 100000,
        coin_out_start: 50000,
        games_played_start: 100,
        started_date: "2026-10-15",
        started_time: "01:00:00",
        ...stamp,
        created_at: createdAt,
    });
    const loadTransactionId = transactionId();
    const commandId = insert(db, "gateway_commands", {
        gateway_id: gatewayId,
        command: "SAS_CREDIT_TRANSFER",
        status: "processing",
        ...stamp,
        created_at: createdAt,
    });
    const dist = {
        balance_amount: 0,
        promotion_amount: 0,
        promotion_withdrawable_amount: 0,
        courtesy_amount: 0,
    };
    dist[source + "_amount"] = amount;
    const loadId = insert(db, "machine_fund_loads", {
        machine_session_id: sessionId,
        machine_id: machineId,
        gateway_id: gatewayId,
        client_id: clientId,
        requested_amount: amount,
        ...dist,
        status: "processing",
        gateway_command_id: commandId,
        requested_date: "2026-10-14",
        requested_time: "19:00:00",
        ...stamp,
        created_at: createdAt,
    });
    const payload = {
        fundLoadId: loadId,
        machineSessionId: sessionId,
        machineId,
        clientId,
        source,
        requestedAmount: amount,
        originalRequestedAmount: amount,
        sasTransactionId: loadTransactionId,
        sessionCreatedAt: createdAt,
        backendInstanceId: db
            .prepare(
                "SELECT value FROM security_metadata WHERE key='instance_id'",
            )
            .get().value,
    };
    db.prepare("UPDATE gateway_commands SET payload=? WHERE id=?").run(
        JSON.stringify(payload),
        commandId,
    );
    const c = {
        amount,
        source,
        createdAt,
        clientId,
        gatewayId,
        machineId,
        sessionId,
        loadId,
        commandId,
        loadTransactionId,
        deviceId,
        secret,
        uid,
        meters: {
            coinIn: 100000 + (options.coinInDelta || 0),
            coinOut: 50000 + (options.coinOutDelta || 0),
            gamesPlayed: 100 + (options.games || 0),
        },
        returnAmount: options.returnAmount ?? amount,
        cashouts: 0,
        confirmQueries: 0,
        receipts: new Map(),
        ...options,
    };
    saveMachineTelemetry(machineId, {
        online: true,
        sasAddress: 1,
        meters: {
            ...c.meters,
            updatedAt: createdAt,
        },
        accounting: {
            rawResponseHex: accountingFrame(),
            updatedAt: createdAt,
        },
    });
    captureSessionContext(
        db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(sessionId),
    );
    cases.set(deviceId, c);
    keys[deviceId] = secret;
    urls[deviceId] = gatewayUrl;
    process.env.GATEWAY_KEYS_JSON = JSON.stringify(keys);
    process.env.GATEWAY_URLS_JSON = JSON.stringify(urls);
    return c;
}
const balance = (c) =>
    db.prepare("SELECT * FROM clients WHERE id=?").get(c.clientId);
const session = (c) =>
    db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(c.sessionId);
async function run(c) {
    const job = recovery.requestRecovery(
        c.sessionId,
        actor,
        "Prueba de recuperación controlada",
    );
    return recovery.executeRecovery(job.id);
}
function assertDone(c, job) {
    assert.equal(job.status, "completed", job.last_error);
    assert.equal(session(c).status, "completed");
    assert.equal(c.cashouts, 1);
    assert.equal(session(c).business_date, "2026-10-14");
}
test("01 carga incierta confirmada: débito, retiro y devolución reales una sola vez", async () => {
    const c = fixture();
    const result = await run(c);
    assertDone(c, result);
    assert.equal(balance(c).balance, 100);
    assert.equal(session(c).balance_used, 100);
    const ledger = db
        .prepare("SELECT * FROM wallet_transactions WHERE machine_session_id=?")
        .all(c.sessionId);
    assert.equal(ledger.length, 2);
    assert.equal(ledger[0].reference, `FUND_LOAD:${c.loadId}`);
    assert.equal(ledger[0].balance_after, 0);
    assert.equal(ledger[1].balance_after, 100);
    await recovery.executeRecovery(result.id);
    assert.equal(c.cashouts, 1);
    assert.equal(balance(c).balance, 100);
});
test("02 dos ejecuciones simultáneas de la misma recuperación no duplican dinero", async () => {
    const c = fixture(),
        job = recovery.requestRecovery(
            c.sessionId,
            actor,
            "Prueba simultánea de recuperación",
        );
    const results = await Promise.allSettled([
        recovery.executeRecovery(job.id),
        recovery.executeRecovery(job.id),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assertDone(c, results.find((r) => r.status === "fulfilled").value);
    assert.equal(balance(c).balance, 100);
});
test("03 error de transporte después del retiro: retoma el mismo comprobante", async () => {
    const c = fixture({
        dropAfterCashout: true,
    });
    const first = await run(c);
    assert.equal(first.status, "waiting_gateway", first.last_error);
    assert.equal(c.cashouts, 1);
    assert.equal(balance(c).balance, 0);
    const again = await recovery.executeRecovery(first.id);
    assertDone(c, again);
    assert.equal(balance(c).balance, 100);
});
test("04 fallo del ledger después de cashout: rollback financiero y reintento seguro", async () => {
    const c = fixture();
    db.exec(
        `CREATE TRIGGER test_refund_failure BEFORE INSERT ON wallet_transactions WHEN NEW.client_id=${c.clientId} AND NEW.transaction_type='return_balance_from_machine' BEGIN SELECT RAISE(ABORT,'TEST_LEDGER_FAIL'); END`,
    );
    const first = await run(c);
    assert.equal(first.status, "needs_review");
    assert.equal(c.cashouts, 1);
    assert.equal(balance(c).balance, 0);
    assert.equal(session(c).status, "active");
    assert.equal(
        db
            .prepare(
                "SELECT count(*) n FROM wallet_transactions WHERE machine_session_id=?",
            )
            .get(c.sessionId).n,
        1,
    );
    db.exec("DROP TRIGGER test_refund_failure");
    assertDone(c, await recovery.executeRecovery(first.id));
    assert.equal(balance(c).balance, 100);
});
test("05 sin evidencia no se retira, no se acredita ni se marca fallida", async () => {
    const c = fixture({
        noEvidence: true,
    });
    const job = await run(c);
    assert.equal(job.status, "needs_review");
    assert.equal(c.cashouts, 0);
    assert.equal(balance(c).balance, 100);
    assert.equal(session(c).status, "active");
    assert.equal(
        db
            .prepare("SELECT status FROM machine_fund_loads WHERE id=?")
            .get(c.loadId).status,
        "processing",
    );
});
test("06 identidad AFT diferente bloquea la recuperación", async () => {
    const c = fixture({
        wrongIdentity: true,
    });
    const job = await run(c);
    assert.equal(job.status, "needs_review");
    assert.match(job.last_error, /ID_CONFLICT/);
    assert.equal(c.cashouts, 0);
    assert.equal(balance(c).balance, 100);
});
test("07 máquina offline queda pendiente; las otras de un lote continúan", async () => {
    const a = fixture(),
        b = fixture({
            offline: true,
        }),
        c = fixture();
    const batch = recovery.createBatch(
        [a.sessionId, b.sessionId, c.sessionId],
        actor,
        "Prueba de recuperación en lote",
    );
    const result = await recovery.executeBatch(batch.id);
    assert.equal(result.total, 3);
    assert.equal(result.completed, 2);
    assert.equal(
        result.items.find((i) => i.session_id === b.sessionId).status,
        "waiting_gateway",
    );
    assert.equal(b.cashouts, 0);
    b.offline = false;
    const resumed = await recovery.executeBatch(batch.id);
    assert.equal(resumed.completed, 3);
    for (const item of [a, b, c]) assert.equal(item.cashouts, 1);
});
test("08 jugador consumió 10 y ganó 5: devuelve 95, no los 100 originales", async () => {
    const c = fixture({
        coinInDelta: 200,
        coinOutDelta: 100,
        games: 5,
        returnAmount: 95,
    });
    assertDone(c, await run(c));
    assert.equal(balance(c).balance, 95);
    assert.equal(session(c).cashout_amount, 95);
});
test("09 recuperación de cortesía permanece en cortesía, no en balance", async () => {
    const c = fixture({
        source: "courtesy",
    });
    assertDone(c, await run(c));
    assert.equal(balance(c).balance, 0);
    assert.equal(balance(c).courtesy_balance, 100);
});
test("10 discrepancia de un centavo bloquea el retiro sin acreditar fondos incorrectos", async () => {
    const c = fixture({
        returnAmount: 99.99,
    });
    const job = await run(c);
    assert.equal(job.status, "needs_review");
    assert.equal(c.cashouts, 0);
    assert.equal(balance(c).balance, 0);
    assert.equal(session(c).status, "active");
});
test("11 cambian medidores durante retiro: exige revisión, sin refund", async () => {
    const c = fixture({
        meterChanged: true,
    });
    const job = await run(c);
    assert.equal(job.status, "needs_review");
    assert.equal(balance(c).balance, 0);
    assert.equal(c.cashouts, 1);
});
test("12 sesión cancelada no se reactiva automáticamente ni se retira saldo de otra persona", async () => {
    const c = fixture({
        status: "cancelled",
    });
    const job = await run(c);
    assert.equal(job.status, "needs_review");
    assert.equal(c.cashouts, 0);
    assert.equal(session(c).status, "cancelled");
});
test("13 turno de madrugada conserva business_date y fecha de cierre real", async () => {
    const c = fixture();
    assertDone(c, await run(c));
    assert.equal(session(c).business_date, "2026-10-14");
    assert.equal(session(c).started_date, "2026-10-15");
    assert.ok(session(c).ended_date);
});
test("14 sesión bloqueada no permite cancelación ni nuevo RFID", async () => {
    const c = fixture({
        noEvidence: true,
    });
    await run(c);
    assert.throws(() => sessionService.cancelSession(c.sessionId), /RECOVERY/);
    await assert.rejects(
        () =>
            sessionService.processMachineRfid({
                machineId: c.machineId,
                cardUid: c.uid,
            }),
        /RECOVERY/,
    );
});
test("15 sin token no se puede recuperar ni registrar usuarios", async () => {
    assert.equal(
        (
            await request("/recovery/sessions", {
                token: null,
            })
        ).status,
        401,
    );
    assert.equal(
        (
            await request("/auth/signup", {
                method: "POST",
                token: null,
                data: {
                    username: "attacker",
                    password: "bad",
                    role: "admin",
                },
            })
        ).status,
        401,
    );
});
test("16 el rol se comprueba en SQLite, no en el valor admin del JWT", async () => {
    assert.equal(
        (
            await request("/recovery/sessions", {
                token: tokenFor(cashier),
            })
        ).status,
        403,
    );
});
test("17 endpoint RFID rechaza peticiones sin firma del gateway", async () => {
    const c = fixture();
    assert.equal(
        (
            await request(`/machines/${c.machineId}/rfid`, {
                method: "POST",
                data: {
                    cardUid: c.uid,
                },
                token: null,
            })
        ).status,
        401,
    );
});
test("18 RFID firmado sin PIN llega a la validación financiera y conserva una carga sin evidencia", async () => {
    const c = fixture({
        noEvidence: true,
    });
    const result = await signedFetch(
        backendUrl + `/machines/${c.machineId}/rfid`,
        {
            secret: c.secret,
            deviceId: c.deviceId,
            method: "POST",
            data: {
                cardUid: c.uid,
            },
        },
    ).catch((error) => error);
    assert.equal(result.status, 409);
    assert.match(result.message, /pendiente de confirmar/);
    assert.equal(c.cashouts, 0);
    assert.equal(balance(c).balance, 100);
});
test("19 tarjeta registrada se utiliza sin PIN, permiso previo ni enrolamiento adicional", () => {
    const c = fixture();
    const card = cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId);
    assert.equal(card.operation, "close");
    assert.equal(card.clientId, c.clientId);
    assert.equal(cards.cardStatus(c.clientId).requiresClientPin, false);
    assert.equal(
        cards.cardStatus(c.clientId).cryptographicCardAuthentication,
        false,
    );
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) AS total FROM card_authorizations WHERE client_id=?",
            )
            .get(c.clientId).total,
        0,
    );
});
test("20 la misma cuenta no puede utilizar otra máquina mientras tiene una sesión activa", () => {
    const a = fixture(),
        b = fixture();
    assert.throws(
        () => cards.validateCardForMachine(b.machineId, a.uid, b.gatewayId),
        /ANOTHER_MACHINE/,
    );
    assert.equal(
        cards.validateCardForMachine(a.machineId, a.uid, a.gatewayId).sessionId,
        a.sessionId,
    );
});
test("21 un bloqueo de PIN heredado no afecta el flujo sin PIN", () => {
    const c = fixture();
    cards.enableCard(c.clientId, actor, "Revisión de compatibilidad anterior");
    db.prepare(
        "UPDATE client_card_security SET failed_attempts=5,locked_until=? WHERE client_id=?",
    ).run(Date.now() + 600000, c.clientId);
    assert.equal(
        cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId).clientId,
        c.clientId,
    );
});
test("22 bloquear funciona aunque la tarjeta nunca haya tenido PIN", () => {
    const c = fixture();
    cards.revokeCard(c.clientId, actor, "Tarjeta extraviada durante prueba");
    assert.throws(
        () => cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId),
        /CARD_REVOKED/,
    );
    cards.enableCard(c.clientId, actor, "Se localizó la tarjeta de prueba");
    assert.equal(
        cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId).clientId,
        c.clientId,
    );
});
test("23 no permite recuperar con contraseña de administrador equivocada", async () => {
    const c = fixture();
    const result = await request(`/recovery/sessions/${c.sessionId}`, {
        method: "POST",
        data: {
            reason: "Prueba contraseña incorrecta",
            adminPassword: "wrong",
        },
    });
    assert.equal(result.status, 403);
    assert.equal(c.cashouts, 0);
});
test("24 firma autenticada de otra máquina no permite completar el comando", async () => {
    const a = fixture(),
        b = fixture();
    const result = await signedFetch(
        backendUrl + `/gateway/commands/${a.commandId}/completed`,
        {
            secret: b.secret,
            deviceId: b.deviceId,
            method: "POST",
            data: {
                gatewayId: a.gatewayId,
                result: {},
            },
        },
    ).catch((e) => e);
    // La firma es válida, pero el recurso pertenece a otro gateway.
    // El nuevo contrato distingue autorización (403) de autenticación (401).
    assert.equal(result.status, 403);
    assert.equal(result.code, "GATEWAY_IDENTITY_CONFLICT");
    assert.equal(balance(a).balance, 100);
});
test("25 nonce de firma no puede repetirse", async () => {
    const c = fixture(),
        route = `/machines/${c.machineId}/rfid`,
        body = JSON.stringify({
            cardUid: c.uid,
        });
    const headers = requestHeaders(c.secret, c.deviceId, "POST", route, body);
    const a = await fetch(backendUrl + route, {
        method: "POST",
        headers,
        body,
    });
    await a.text();
    assert.equal(
        a.status,
        200,
        "La primera firma válida concilia y cierra; sólo la repetición del nonce se rechaza",
    );
    const b = await fetch(backendUrl + route, {
        method: "POST",
        headers,
        body,
    });
    await b.text();
    assert.equal(b.status, 401);
});
test("26 índice único prohíbe asignar dos cargas al mismo comando", () => {
    const c = fixture();
    assert.throws(
        () =>
            insert(db, "machine_fund_loads", {
                machine_session_id: c.sessionId,
                machine_id: c.machineId,
                gateway_id: c.gatewayId,
                client_id: c.clientId,
                requested_amount: 100,
                gateway_command_id: c.commandId,
                requested_date: stamp.created_date,
                requested_time: stamp.created_time,
                ...stamp,
            }),
        /UNIQUE/,
    );
});
test("27 completado sin trama válida no toca el ledger", () => {
    const c = fixture();
    assert.throws(
        () =>
            commands.completeCommand(c.commandId, c.gatewayId, {
                result: {
                    success: true,
                    machineReference: c.loadTransactionId,
                    amount: 100,
                },
            }),
        /RAW_EVIDENCE/,
    );
    assert.equal(balance(c).balance, 100);
});
test("28 detalle no confunde carga solicitada con saldo físico", () => {
    const c = fixture();
    const detail = recovery.recoveryDetail(c.sessionId);
    assert.equal(detail.physical_amount, null);
    assert.equal(detail.pending_amount, 100);
    assert.ok(detail.reasons.includes("CARGAS_PENDIENTES_DE_CONFIRMAR"));
});
test("29 lote >350 rechazado sin crear tareas", () =>
    assert.throws(
        () =>
            recovery.createBatch(
                Array(351).fill(1),
                actor,
                "Prueba límite lote",
            ),
        /350/,
    ));
test("30 integridad y claves foráneas al finalizar", () => {
    assert.equal(
        db.pragma("integrity_check", {
            simple: true,
        }),
        "ok",
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
});
async function workerRecovery(jobId, crash = false) {
    const serviceUrl = new URL(
        "../src/recovery/recovery.service.js",
        import.meta.url,
    ).href;
    const databaseUrl = new URL("../src/database/db.js", import.meta.url).href;
    const code = `
        const {default:db}=await import(${JSON.stringify(databaseUrl)});
        const recovery=await import(${JSON.stringify(serviceUrl)});
        if(${crash}) db.function('test_abrupt_exit',()=>process.kill(process.pid,'SIGKILL'));
        try { const result=await recovery.executeRecovery(${JSON.stringify(jobId)}); console.log('WORKER_RESULT:'+JSON.stringify(result)); }
        catch(error){console.log('WORKER_ERROR:'+error.message);}
        db.close();`;
    return new Promise((resolve, reject) => {
        const child = spawn(
            process.execPath,
            ["--input-type=module", "-e", code],
            {
                env: process.env,
                stdio: ["ignore", "pipe", "pipe"],
            },
        );
        let output = "";
        child.stdout.on("data", (d) => (output += d));
        child.stderr.on("data", (d) => (output += d));
        child.on("error", reject);
        child.on("exit", (code, signal) =>
            resolve({
                code,
                signal,
                output,
            }),
        );
    });
}
test("31 concurrencia entre dos procesos Node sobre el mismo servicio y SQLite", async () => {
    const c = fixture(),
        job = recovery.requestRecovery(
            c.sessionId,
            actor,
            "Prueba multiproceso auténtica",
        );
    const results = await Promise.all([
        workerRecovery(job.id),
        workerRecovery(job.id),
    ]);
    assert.ok(
        results.every((result) => result.code === 0),
        JSON.stringify(results),
    );
    const saved = db
        .prepare("SELECT * FROM financial_recoveries WHERE id=?")
        .get(job.id);
    assertDone(c, saved);
    assert.equal(balance(c).balance, 100);
});
test("32 SIGKILL durante liquidación revierte SQLite; recibo permite retomar sin otro retiro", async () => {
    const c = fixture(),
        job = recovery.requestRecovery(
            c.sessionId,
            actor,
            "Prueba interrupción durante liquidación",
        );
    db.exec(
        `CREATE TRIGGER test_abrupt BEFORE INSERT ON wallet_transactions WHEN NEW.client_id=${c.clientId} AND NEW.transaction_type='return_balance_from_machine' BEGIN SELECT test_abrupt_exit(); END`,
    );
    const result = await workerRecovery(job.id, true);
    assert.ok(
        result.signal === "SIGKILL" || result.code !== 0,
        "el proceso debe terminar abruptamente",
    );
    assert.equal(c.cashouts, 1);
    assert.equal(balance(c).balance, 0);
    assert.equal(session(c).status, "active");
    db.exec("DROP TRIGGER test_abrupt");
    // Adelanta únicamente la caducidad del lease para no esperar 90 s en la prueba.
    db.prepare("UPDATE financial_recoveries SET lease_until=0 WHERE id=?").run(
        job.id,
    );
    db.prepare(
        "UPDATE session_closing_leases SET expires_at=0 WHERE session_id=?",
    ).run(c.sessionId);
    const resumed = await recovery.executeRecovery(job.id);
    assertDone(c, resumed);
    assert.equal(balance(c).balance, 100);
});
test("33 ganancia promocional y principal conservan sus carteras al recuperar", async () => {
    const c = fixture({
        source: "promotion",
        coinInDelta: 200,
        coinOutDelta: 100,
        games: 2,
        returnAmount: 95,
    });
    const campaign = insert(db, "promotions", {
        name: "TEST PROMO",
        amount: 100,
        status: "active",
        valid_from_date: "2026-01-01",
        valid_until_date: "2099-12-31",
        auto_activate: 0,
        ...stamp,
    });
    const promotion = insert(db, "client_promotions", {
        client_id: c.clientId,
        promotion_id: campaign,
        granted_amount: 100,
        remaining_amount: 100,
        status: "active",
        assignment_type: "manual",
        assigned_date: stamp.created_date,
        assigned_time: stamp.created_time,
        valid_from_date: stamp.created_date,
        valid_from_time: stamp.created_time,
        ...stamp,
    });
    db.prepare(
        "UPDATE machine_sessions SET client_promotion_id=? WHERE id=?",
    ).run(promotion, c.sessionId);
    assertDone(c, await run(c));
    assert.equal(balance(c).balance, 0);
    assert.equal(balance(c).promotion_balance, 90);
    assert.equal(balance(c).promotion_withdrawable_balance, 0);
    assert.equal(
        db
            .prepare(
                "SELECT locked_winnings_amount FROM client_promotions WHERE id=?",
            )
            .get(promotion).locked_winnings_amount,
        5,
    );
});
test("34 no se atribuye a la sesión actual dinero de una sesión cancelada anterior", async () => {
    const c = fixture();
    db.prepare("UPDATE machine_sessions SET status='cancelled' WHERE id=?").run(
        c.sessionId,
    );
    const second = insert(db, "machine_sessions", {
        machine_id: c.machineId,
        client_id: c.clientId,
        business_date: stamp.created_date,
        denomination: 0.05,
        status: "active",
        started_date: stamp.created_date,
        started_time: stamp.created_time,
        ...stamp,
    });
    const job = recovery.requestRecovery(
        second,
        actor,
        "Prueba fondos heredados de otra sesión",
    );
    const result = await recovery.executeRecovery(job.id);
    assert.equal(result.status, "needs_review");
    assert.match(result.last_error, /PREVIOUS_SESSION/);
    assert.equal(c.cashouts, 0);
});
test("35 caja: pago sin PIN conserva control de cajero y bloqueo de tarjeta", async () => {
    const c = fixture();
    assertDone(c, await run(c));
    const cashierSession = insert(db, "cashier_sessions", {
        business_day_id: 1,
        user_id: actor,
        opening_time: "09:00:00",
        status: "open",
        ...stamp,
    });
    const data = {
        client_id: c.clientId,
        user_id: actor,
        cashier_session_id: cashierSession,
        business_day_id: 1,
        business_date: "2026-10-14",
        nombre: "TEST",
        card_uid: c.uid,
        client_register_date: "2026-10-14",
        client_birth_date: "1990-01-01",
        client_gender: "M",
        usuario: "test-admin",
        fecha_real: "2026-10-15",
        hora_real: "02:00:00",
        pago: 10,
        pago_balance: 10,
        request_id: transactionId("SALE"),
    };
    const allowed = await request("/sales", {
        method: "POST",
        data,
    });
    assert.equal(allowed.status, 409, JSON.stringify(allowed));
    assert.equal(allowed.data.code, "WITHDRAWAL_MUST_BE_TOTAL");
    assert.equal(balance(c).balance, 100);
    const noHistory = await request("/sales", {
        method: "POST", data: { ...data, pago: 100, pago_balance: 100, request_id: transactionId("SALE") },
    });
    assert.equal(noHistory.data.code, "WITHDRAWAL_FISCAL_HISTORY_PENDING");
    // El control de caja se prueba con un cliente cuyo abono fiscal sí está documentado.
    const uid = (++serial).toString(16).padStart(8, "0").toUpperCase();
    const clientId = insert(db, "clients", { nombre: "TEST", celular: `T${serial}`, curp: `T${serial}`,
        nacimiento: "1990-01-01", genero: "M", registro: "2026-10-14", hora: "18:00:00", card_uid: uid, ...stamp });
    const verifiedData = { ...data, client_id: clientId, card_uid: uid, pago: 0, pago_balance: 0,
        efectivo: 100, request_id: transactionId("SALE") };
    assert.equal((await request("/sales", { method: "POST", data: verifiedData })).status, 201);
    const paid = await request("/sales", { method: "POST", data: { ...verifiedData, efectivo: 0,
        pago: 92.5, pago_balance: 92.5, request_id: transactionId("SALE") } });
    assert.equal(paid.status, 201, JSON.stringify(paid));
    assert.equal(balance({ clientId }).balance, 0);
    cards.revokeCard(
        clientId,
        actor,
        "Bloqueo de tarjeta para prueba de caja",
    );
    const denied = await request("/sales", {
        method: "POST",
        data: {
            ...verifiedData, efectivo: 0, pago: 92.5, pago_balance: 92.5,
            request_id: transactionId("SALE"),
        },
    });
    assert.equal(denied.status, 409, JSON.stringify(denied));
    assert.equal(balance({ clientId }).balance, 0);
});
test("RFID: carga pendiente no informa apertura; al confirmar permite devolver 100 sin PIN", async () => {
    const c = fixture();
    // Eliminar únicamente el fixture incompleto, nunca datos de una base operativa.
    db.prepare("DELETE FROM machine_fund_loads WHERE id=?").run(c.loadId);
    db.prepare("DELETE FROM gateway_commands WHERE id=?").run(c.commandId);
    db.prepare(
        "DELETE FROM machine_session_meter_observations WHERE session_id=?",
    ).run(c.sessionId);
    db.prepare("DELETE FROM session_operating_context WHERE session_id=?").run(
        c.sessionId,
    );
    db.prepare("DELETE FROM machine_session_events WHERE session_id=?").run(
        c.sessionId,
    );
    db.prepare("DELETE FROM machine_sessions WHERE id=?").run(c.sessionId);
    const scan = () =>
        signedFetch(backendUrl + `/machines/${c.machineId}/rfid`, {
            secret: c.secret,
            deviceId: c.deviceId,
            method: "POST",
            data: {
                cardUid: c.uid.toLowerCase(),
            },
        });
    await assert.rejects(() => scan(), /MACHINE_PREEXISTING_CREDIT|crédito previo/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM machine_sessions WHERE machine_id=?").get(c.machineId).n,0);
    c.returnAmount = 0;
    const pendingOpen = sessionService.processMachineRfid({
        machineId: c.machineId,
        cardUid: c.uid,
    });
    const firstOutcome = pendingOpen.catch((error) => error);
    await assert.rejects(
        () =>
            sessionService.processMachineRfid({
                machineId: c.machineId,
                cardUid: c.uid,
            }),
        /MACHINE_RFID_OPERATION_IN_PROGRESS/,
    );
    const openingError = await firstOutcome;
    assert.equal(openingError.message, "SESSION_INITIAL_LOAD_NOT_CONFIRMED");
    const openedSession = db
        .prepare(
            "SELECT * FROM machine_sessions WHERE machine_id=? AND status='active'",
        )
        .get(c.machineId);
    assert.ok(openedSession);
    c.sessionId = openedSession.id;
    c.createdAt = openedSession.created_at;
    const load = db
        .prepare("SELECT * FROM machine_fund_loads WHERE machine_session_id=?")
        .get(c.sessionId);
    c.commandId = load.gateway_command_id;
    c.loadId = load.id;
    const command = db
        .prepare("SELECT * FROM gateway_commands WHERE id=?")
        .get(c.commandId);
    c.loadTransactionId = JSON.parse(command.payload).sasTransactionId;
    assert.equal(balance(c).balance, 100, "No descuenta antes de la evidencia");
    commands.markCommandAsProcessing(c.commandId, c.gatewayId, {
        version: 3,
        storeId: "integration-fixture-store",
        identity: dispatchIdentity(command),
        phase: "received",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    });
    const receipt = parseAftEvidence(
        frameFor({
            transactionId: c.loadTransactionId,
            amountCents: 10000,
        }),
    );
    commands.completeCommand(c.commandId, c.gatewayId, {
        result: receipt,
    });
    assert.equal(balance(c).balance, 0);
    assert.equal(session(c).balance_used, 100);
    c.returnAmount = 100;
    const closed = await scan();
    assert.equal(closed.data.action, "closed");
    assert.equal(session(c).status, "completed");
    assert.equal(balance(c).balance, 100);
    assert.equal(c.cashouts, 1);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) total FROM card_authorizations WHERE client_id=?",
            )
            .get(c.clientId).total,
        0,
    );
});
test("RFID: cuenta con recuperación pendiente no inicia otra operación", () => {
    const c = fixture();
    recovery.requestRecovery(c.sessionId, actor, "Prueba de bloqueo de sesión");
    assert.throws(
        () => cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId),
        /RECOVERY_IN_PROGRESS/,
    );
});
test("RFID: gateway incorrecto y UID no registrado se rechazan", () => {
    const c = fixture(),
        other = fixture();
    assert.throws(
        () => cards.validateCardForMachine(c.machineId, c.uid, other.gatewayId),
        /GATEWAY_MACHINE_CONFLICT/,
    );
    assert.throws(
        () =>
            cards.validateCardForMachine(c.machineId, "FFFFFFFF", c.gatewayId),
        /CARD_NOT_REGISTERED/,
    );
    assert.throws(
        () =>
            cards.validateCardForMachine(
                c.machineId,
                "not-a-card",
                c.gatewayId,
            ),
        /CARD_UID_INVALID/,
    );
});
test("Tarjetas: la consulta no expone hashes ni solicita PIN", async () => {
    const c = fixture();
    const result = await request(`/card-security/${c.clientId}`);
    assert.equal(result.status, 200);
    assert.equal(result.data.data.security.status, "enabled");
    assert.equal(result.data.data.requiresClientPin, false);
    assert.equal(result.data.data.mode, "registered_uid");
    assert.equal(result.data.data.cryptographicCardAuthentication, false);
    assert.ok(!JSON.stringify(result.data).includes("pin_hash"));
});
test("Tarjetas: rutas antiguas no crean PIN ni autorizaciones", async () => {
    const c = fixture();
    for (const [suffix, method] of [
        ["pin", "PUT"],
        ["authorize", "POST"],
    ]) {
        const result = await request(`/card-security/${c.clientId}/${suffix}`, {
            method,
            data: {
                pin: "582719",
            },
        });
        assert.equal(result.status, 410);
        assert.equal(result.data.code, "CARD_PIN_FLOW_REMOVED");
    }
});
test("Tarjetas: bloquear requiere rol administrativo y contraseña del operador", async () => {
    const c = fixture();
    const route = `/card-security/${c.clientId}/revoke`;
    const data = {
        reason: "Prueba de permiso administrativo",
        adminPassword: "ValidTestPassword99!",
    };
    assert.equal(
        (
            await request(route, {
                method: "PUT",
                data,
                token: tokenFor(cashier),
            })
        ).status,
        403,
    );
    assert.equal(
        (
            await request(route, {
                method: "PUT",
                data: {
                    ...data,
                    adminPassword: "wrong",
                },
            })
        ).status,
        403,
    );
    assert.equal(cards.cardStatus(c.clientId).security.status, "enabled");
    assert.equal(
        (
            await request(route, {
                method: "PUT",
                data,
            })
        ).status,
        200,
    );
    assert.equal(cards.cardStatus(c.clientId).security.status, "revoked");
    const denied = await signedFetch(
        backendUrl + `/machines/${c.machineId}/rfid`,
        {
            secret: c.secret,
            deviceId: c.deviceId,
            method: "POST",
            data: {
                cardUid: c.uid,
            },
        },
    ).catch((error) => error);
    assert.equal(denied.status, 409);
    assert.equal(c.cashouts, 0);
});
test("Tarjetas: estado revocado previo se conserva al consultar", () => {
    const c = fixture();
    insert(db, "client_card_security", {
        client_id: c.clientId,
        card_uid: c.uid,
        status: "revoked",
        pin_hash: "legacy-unused",
        pin_salt: "legacy-unused",
        updated_by: actor,
        updated_at: new Date().toISOString(),
    });
    assert.equal(cards.cardStatus(c.clientId).security.status, "revoked");
    assert.throws(
        () => cards.validateCardForMachine(c.machineId, c.uid, c.gatewayId),
        /CARD_REVOKED/,
    );
});
test("RFID: un UID diferente en la misma máquina no cierra la sesión ajena", async () => {
    const a = fixture(),
        b = fixture();
    const result = await signedFetch(
        backendUrl + `/machines/${a.machineId}/rfid`,
        {
            secret: a.secret,
            deviceId: a.deviceId,
            method: "POST",
            data: {
                cardUid: b.uid,
            },
        },
    ).catch((error) => error);
    assert.equal(result.status, 409);
    assert.equal(session(a).status, "active");
    assert.equal(a.cashouts, 0);
});
after(async () => {
    await Promise.all([
        new Promise((r) => backend.close(r)),
        new Promise((r) => gateway.close(r)),
    ]);
    db.close();
    fs.rmSync(directory, {
        recursive: true,
        force: true,
    });
});
test("Permiso financiero se otorga una sola vez, sin reenvío de processing", () => {
    const c = fixture();
    db.prepare("UPDATE gateway_commands SET status='pending' WHERE id=?").run(
        c.commandId,
    );
    db.prepare("UPDATE machine_fund_loads SET status='pending' WHERE id=?").run(
        c.loadId,
    );
    assert.equal(
        commands.markCommandAsProcessing(c.commandId, c.gatewayId).status,
        "processing",
    );
    assert.throws(
        () => commands.markCommandAsProcessing(c.commandId, c.gatewayId),
        /SAS_TRANSFER_RECONCILIATION_REQUIRED/,
    );
    assert.equal(balance(c).balance, 100);
});
test("Fallo intermedio del permiso de despacho revierte comando y carga", () => {
    const c = fixture();
    db.prepare("UPDATE gateway_commands SET status='pending' WHERE id=?").run(
        c.commandId,
    );
    db.prepare("UPDATE machine_fund_loads SET status='pending' WHERE id=?").run(
        c.loadId,
    );
    db.exec(
        `CREATE TRIGGER fail_dispatch BEFORE UPDATE OF status ON gateway_commands WHEN NEW.id=${c.commandId} BEGIN SELECT RAISE(ABORT,'TEST_DISPATCH_FAILURE'); END;`,
    );
    try {
        assert.throws(
            () => commands.markCommandAsProcessing(c.commandId, c.gatewayId),
            /TEST_DISPATCH_FAILURE/,
        );
        assert.equal(
            db
                .prepare("SELECT status FROM machine_fund_loads WHERE id=?")
                .get(c.loadId).status,
            "pending",
        );
        assert.equal(
            db
                .prepare("SELECT status FROM gateway_commands WHERE id=?")
                .get(c.commandId).status,
            "pending",
        );
    } finally {
        db.exec("DROP TRIGGER fail_dispatch");
    }
});
test("Recuperación solicitada bloquea despachar una carga pendiente", () => {
    const c = fixture();
    db.prepare("UPDATE gateway_commands SET status='pending' WHERE id=?").run(
        c.commandId,
    );
    db.prepare("UPDATE machine_fund_loads SET status='pending' WHERE id=?").run(
        c.loadId,
    );
    recovery.requestRecovery(
        c.sessionId,
        actor,
        "Recuperación solicitada por corte de energía",
    );
    assert.throws(
        () => commands.markCommandAsProcessing(c.commandId, c.gatewayId),
        /SESSION_RECOVERY_IN_PROGRESS/,
    );
});
test("Error reportado tras despacho no convierte AFT incierto en carga fallida", () => {
    const c = fixture();
    const command = commands.failCommand(c.commandId, c.gatewayId, {
        errorMessage: "USB connection lost",
    });
    assert.equal(command.status, "processing");
    assert.match(command.error_message, /SAS_TRANSFER_RECONCILIATION_REQUIRED/);
    assert.equal(
        db
            .prepare("SELECT status FROM machine_fund_loads WHERE id=?")
            .get(c.loadId).status,
        "processing",
    );
    assert.equal(balance(c).balance, 100);
});

// Reconciliación al volver a presentar la tarjeta, sin realizar otra carga AFT.
test("RFID cierre: concilia carga processing con comprobante AFT y cierra una sola vez", async () => {
    const c = fixture();
    const result = await sessionService.processMachineRfid({
        machineId: c.machineId,
        cardUid: c.uid,
    });
    assert.equal(result.action, "closed");
    assert.equal(
        c.confirmQueries,
        1,
        "solo consulta la transferencia original",
    );
    assert.equal(c.cashouts, 1, "solo retira una vez el crédito probado");
    assert.equal(session(c).status, "completed");
    assert.equal(
        db
            .prepare("SELECT status FROM machine_fund_loads WHERE id=?")
            .get(c.loadId).status,
        "completed",
    );
    assert.equal(
        balance(c).balance,
        100,
        "la cartera es consistente después del cierre",
    );
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) total FROM wallet_transactions WHERE reference=?",
            )
            .get(`FUND_LOAD:${c.loadId}`).total,
        1,
    );
});
test("RFID cierre: sin prueba AFT mantiene abierta la sesión y evita dobles fondos", async () => {
    const c = fixture({
        noEvidence: true,
    });
    let thrown;
    try {
        await sessionService.processMachineRfid({
            machineId: c.machineId,
            cardUid: c.uid,
        });
    } catch (error) {
        thrown = error;
    }
    assert.equal(thrown?.message, "SESSION_HAS_PENDING_FUND_LOADS");
    assert.equal(thrown?.causeCode, "AFT_INTENT_NOT_FOUND_REQUIRES_REVIEW");
    assert.equal(
        thrown?.operatorPath,
        `operacionesSas.html?sessionId=${c.sessionId}`,
    );
    assert.equal(c.cashouts, 0);
    assert.equal(session(c).status, "active");
    assert.equal(balance(c).balance, 100);
});
