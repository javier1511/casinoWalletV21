// Regresión del incidente: permiso central en processing sin intención AFT.
// HTTP/HMAC, SQLite y servicios reales; únicamente el motor SAS es simulado.
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
    accountingFrame,
    configureSyntheticOperationsFixture,
    frameFor,
    insert,
    transactionId,
} from "./helpers.mjs";
import { dispatchIdentity } from "../src/security/dispatchIdentity.js";
import { gatewayFixtureUrl } from "./dispatch-fixture-path.mjs";
// Interfaz de red simulada del gateway en este laboratorio.
os.networkInterfaces = () => ({
    test: [{ family: "IPv4", address: "127.0.0.1", internal: false }],
});
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw2-dispatch-test-"));
process.env.CASINO_DB_PATH = path.join(directory, "backend.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.ALLOW_LEGACY_BEARER = "1";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "local-tests-only-" + "x".repeat(40);
process.env.AFT_DATA_DIR = path.join(directory, "aft");
process.env.MACHINE_ID = "1";
process.env.DEVICE_ID = "dispatch-test-device";
process.env.GATEWAY_SHARED_SECRET = "local-test-gateway-" + "g".repeat(40);
process.env.GATEWAY_KEYS_JSON = JSON.stringify({
    [process.env.DEVICE_ID]: process.env.GATEWAY_SHARED_SECRET,
});
process.env.SAS_ENGINE_PATH = fileURLToPath(
    gatewayFixtureUrl("tests/mock-engine.cjs"),
);
process.env.MOCK_MACHINE_STATE = path.join(directory, "machine.json");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const machineState = () =>
    JSON.parse(fs.readFileSync(process.env.MOCK_MACHINE_STATE, "utf8"));
const writeMachine = (value) =>
    fs.writeFileSync(process.env.MOCK_MACHINE_STATE, JSON.stringify(value));
writeMachine({
    credit: 0,
    sends: 0,
    meters: {
        coinIn: 100000,
        coinOut: 50000,
        gamesPlayed: 100,
    },
});
const { default: db } = await import("../src/database/db.js");
const { default: backendApp } = await import("../src/app.js");
let dropReports = 0;
let dropProcessingReply = false;
const backend = http.createServer((req, res) => {
    if (req.url.endsWith("/dispatch-report") && dropReports > 0) {
        dropReports--;
        res.destroy();
        return;
    }
    if (req.url.endsWith("/processing") && dropProcessingReply) {
        dropProcessingReply = false;
        res.end = () => {
            res.destroy();
            return res;
        };
    }
    backendApp(req, res);
});
await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
const backendUrl = `http://127.0.0.1:${backend.address().port}`;
process.env.API_URL = backendUrl + "/gateway";
const { app: gatewayApp } =
    await import(gatewayFixtureUrl("gateway/server/server.service.js"));
const gatewayServer = gatewayApp.listen(0, "127.0.0.1");
await new Promise((resolve) => gatewayServer.once("listening", resolve));
process.env.GATEWAY_URLS_JSON = JSON.stringify({
    [process.env.DEVICE_ID]: `http://127.0.0.1:${gatewayServer.address().port}`,
});
const sas = await import(gatewayFixtureUrl("gateway/sas/sas.service.js"));
const journal =
    await import(gatewayFixtureUrl("gateway/sas/transfer-journal.js"));
const gatewayCommands =
    await import(gatewayFixtureUrl("gateway/commands/commands.service.js"));
const diagnostics = await import("../src/recovery/diagnostics.service.js");
const recovery = await import("../src/recovery/recovery.service.js");
const dispatch = await import("../src/recovery/dispatch.service.js");
const { default: commands } =
    await import("../src/gateway/gatewayCommands.service.js");
const gatewayRecovery =
    await import(gatewayFixtureUrl("gateway/sas/recovery.service.js"));
const { parseAftEvidence } = await import("../src/security/aftEvidence.js");
const { signedFetch } = await import("../src/security/signedTransport.js");
const stamp = {
    created_date: "2026-10-15",
    created_time: "19:00:00",
    updated_date: "2026-10-15",
    updated_time: "19:00:00",
};
const actor = insert(db, "users", {
    username: "test-admin",
    password: bcrypt.hashSync("OnlyTestPassword123!", 4),
    role: "admin",
    ...stamp,
});
configureSyntheticOperationsFixture(db, actor);
insert(db, "gateways", {
    id: 1,
    device_id: process.env.DEVICE_ID,
    name: "Fixture",
    ip: "127.0.0.1",
    last_ip: "127.0.0.1",
    authorization_status: "authorized",
    connection_status: "online",
    last_seen_at: new Date().toISOString(),
    ...stamp,
});
insert(db, "machines", {
    id: 1,
    gateway_id: 1,
    machine_code: "IGT-TEST",
    status: "connected",
    sas_online: 1,
    denomination: 0.05,
    sas_address: 1,
    ...stamp,
});
const { saveMachineTelemetry, captureSessionContext } =
    await import("../src/operations/telemetry.service.js");
const instance = db
    .prepare("SELECT value FROM security_metadata WHERE key='instance_id'")
    .get().value;
const store = new Database(journal.journalFilename);
let serial = 0;
async function readyEngine() {
    if (sas.getSasStatus().online) return;
    await sas.startSas();
    for (let i = 0; i < 50 && !sas.getSasStatus().online; i++) await pause(20);
    sas.sendSasEngineCommand({
        type: "enabled_features",
    });
    sas.sendSasEngineCommand({
        type: "aft_status",
    });
    for (let i = 0; i < 60 && !sas.getSasStatus().aftStatus?.success; i++)
        await pause(20);
    assert.equal(sas.getSasStatus().aftStatus?.success, true);
}
await readyEngine();
beforeEach(async () => {
    dropReports = 0;
    dropProcessingReply = false;
    // Solo fixtures en TEMP. No se ejecuta contra el archivo seleccionado por el usuario.
    for (const table of [
        "loyalty_player_access",
        "loyalty_events",
        "rule_event_outbox",
        "exceptional_compensations",
        "exceptional_resolution_events",
        "exceptional_resolutions",
        "exceptional_aft_reviews",
        "automatic_session_closures",
        "session_closing_leases",
        "session_resolution_events",
        "machine_resolution_holds",
        "session_resolutions",
        "promotion_wager_session_progress",
        "promotion_replay_session_activity",
        "promotion_locked_loads",
        "machine_session_meter_observations",
        "sas_fund_load_confirmation_audit",
        "sas_cashout_dispatch_audit",
        "financial_recovery_batch_items",
        "financial_recovery_events",
        "financial_recovery_batches",
        "financial_recoveries",
        "financial_session_diagnostics",
        "gateway_command_dispatches",
        "session_cashout_snapshots",
        "wallet_transactions",
        "session_fund_activity",
        "machine_fund_loads",
        "gateway_commands",
        "session_operating_context",
        "machine_session_events",
        "machine_sessions",
        "client_card_security",
        "card_authorizations",
        "clients",
    ]) {
        try {
            db.exec(`DELETE FROM ${table}`);
        } catch (error) {
            throw new Error(`No se pudo restablecer la tabla temporal ${table}`, { cause: error });
        }
    }
    store.exec(
        "DELETE FROM operational_hold; DELETE FROM command_receipts; DELETE FROM recovered_credit_evidence; DELETE FROM operations;",
    );
    writeMachine({
        credit: 0,
        sends: 0,
        meters: {
            coinIn: 100000,
            coinOut: 50000,
            gamesPlayed: 100,
        },
    });
    await readyEngine();
    sas.sendSasEngineCommand({
        type: "test_door",
        open: false,
    });
    await pause(20);
});
function fixture({ legacy = false, amount = 100 } = {}) {
    const clientId = insert(db, "clients", {
        nombre: "TEST",
        celular: `T${++serial}`,
        curp: `T${serial}`,
        nacimiento: "1990-01-01",
        genero: "M",
        registro: "2026-10-15",
        hora: "19:00:00",
        card_uid: "092333C2",
        balance: amount,
        ...stamp,
    });
    const createdAt = new Date().toISOString();
    const sessionId = insert(db, "machine_sessions", {
        machine_id: 1,
        client_id: clientId,
        card_uid: "092333C2",
        business_date: "2026-10-15",
        denomination: 0.05,
        coin_in_start: 100000,
        coin_out_start: 50000,
        games_played_start: 100,
        initial_balance: amount,
        started_date: "2026-10-15",
        started_time: "19:00:00",
        created_at: createdAt,
        ...stamp,
    });
    saveMachineTelemetry(1, {
        online: true,
        sasAddress: 1,
        meters: {
            ...machineState().meters,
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
    const id = transactionId("L");
    const commandId = insert(db, "gateway_commands", {
        gateway_id: 1,
        command: "SAS_CREDIT_TRANSFER",
        status: "pending",
        ...stamp,
        created_at: createdAt,
    });
    const loadId = insert(db, "machine_fund_loads", {
        machine_session_id: sessionId,
        machine_id: 1,
        gateway_id: 1,
        client_id: clientId,
        requested_amount: amount,
        balance_amount: amount,
        status: "pending",
        gateway_command_id: commandId,
        requested_date: "2026-10-15",
        requested_time: "19:00:00",
        created_at: createdAt,
        ...stamp,
    });
    const payload = {
        creditGuard: { loadedCents: 0, unit: 0.05, openingMeters: machineState().meters },
        fundLoadId: loadId,
        machineSessionId: sessionId,
        machineId: 1,
        clientId,
        clientPromotionId: null,
        source: "balance",
        requestedAmount: amount,
        originalRequestedAmount: amount,
        denomination: 0.05,
        sasTransactionId: id,
        sessionCreatedAt: createdAt,
        backendInstanceId: instance,
        ...(legacy
            ? {}
            : {
                  dispatchProtocol: 3,
              }),
    };
    db.prepare("UPDATE gateway_commands SET payload=? WHERE id=?").run(
        JSON.stringify(payload),
        commandId,
    );
    const command = {
        id: commandId,
        gateway_id: 1,
        command: "SAS_CREDIT_TRANSFER",
        payload,
        status: "pending",
    };
    return {
        clientId,
        sessionId,
        loadId,
        commandId,
        id,
        command,
        amount,
        createdAt,
    };
}
const commandState = (c) =>
    db
        .prepare("SELECT status FROM gateway_commands WHERE id=?")
        .get(c.commandId).status;
const sessionState = (c) =>
    db.prepare("SELECT * FROM machine_sessions WHERE id=?").get(c.sessionId);
const balance = (c) =>
    db.prepare("SELECT balance FROM clients WHERE id=?").get(c.clientId)
        .balance;
const doProcess = (c) =>
    gatewayCommands.processCommand({
        gatewayId: 1,
        command: c.command,
        backendInstanceId: instance,
    });
const identity = (c) => dispatchIdentity(c.command);
const context = (c) => ({
    commandId: c.commandId,
    machineId: 1,
    sessionId: c.sessionId,
    clientId: c.clientId,
    sessionCreatedAt: c.createdAt,
    backendInstanceId: instance,
});
const confirmInput = (c) => ({
    transactionId: c.id,
    direction: "to_machine",
    amountCents: Math.round(c.amount * 100),
    context: context(c),
    allowEvidenceRecovery: true,
});
function grant(c) {
    const { receipt } = journal.receiveCreditCommand(c.command);
    commands.markCommandAsProcessing(c.commandId, 1, receipt);
    journal.authorizeCreditCommand(c.id);
    return receipt;
}
async function simulateDoor(open) {
    sas.sendSasEngineCommand({
        type: "test_door",
        open,
    });
    await pause(30);
}

// Verificamos dinero y/o número de envíos, no solamente un nombre de estado.
test("D01 nueva carga no recibe permiso sin recibo durable", () => {
    const c = fixture();
    assert.throws(
        () => commands.markCommandAsProcessing(c.commandId, 1),
        /DISPATCH_RECEIPT_REQUIRED/,
    );
    assert.equal(commandState(c), "pending");
    assert.equal(machineState().sends, 0);
});
test("D02 carga real del dispatcher: HMAC, intención, recibo y débito exacto", async () => {
    const c = fixture();
    await doProcess(c);
    assert.equal(commandState(c), "completed");
    assert.equal(balance(c), 0);
    assert.equal(machineState().sends, 1);
    assert.equal(journal.getDispatchReceipt(c.id).phase, "confirmed");
    assert.equal(sessionState(c).balance_used, 100);
});
test("D03 repetición de la carga no genera segundo envío ni débito", async () => {
    const c = fixture();
    await doProcess(c);
    await doProcess(c);
    assert.equal(machineState().sends, 1);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?",
            )
            .get(`FUND_LOAD:${c.loadId}`).n,
        1,
    );
});
test("D04 preflight falla DESPUÉS de processing: cierra sin envío ni abono", async () => {
    const c = fixture();
    await simulateDoor(true);
    await doProcess(c);
    assert.equal(commandState(c), "failed");
    assert.equal(journal.getDispatchReceipt(c.id).phase, "not_sent");
    assert.equal(journal.getAftIntent(c.id), null);
    assert.equal(machineState().sends, 0);
    assert.equal(balance(c), 100);
    assert.equal(sessionState(c).status, "cancelled");
    assert.equal(
        db.prepare("SELECT COUNT(*) n FROM wallet_transactions").get().n,
        0,
    );
});
test("D05 recibo no enviado impide que un comando tardío vuelva a crear intención", async () => {
    const c = fixture();
    await simulateDoor(true);
    await doProcess(c);
    await simulateDoor(false);
    await doProcess(c);
    assert.throws(
        () => journal.prepareAftIntent(c.id, "to_machine", 10000, context(c)),
        /CLOSED_OR_STARTED/,
    );
    assert.equal(machineState().sends, 0);
});
test("D06 respuesta al permiso HTTP perdida: no envía y libera con recibo negativo", async () => {
    const c = fixture();
    dropProcessingReply = true;
    await doProcess(c);
    assert.equal(commandState(c), "failed");
    assert.equal(machineState().sends, 0);
    assert.equal(balance(c), 100);
});
test("D07 reporte negativo perdido: outbox persistente lo reintenta sin repetir SAS", async () => {
    const c = fixture();
    await simulateDoor(true);
    dropReports = 1;
    await doProcess(c);
    assert.equal(commandState(c), "processing");
    assert.equal(journal.getDispatchReceipt(c.id).phase, "not_sent");
    // Simular el vencimiento del backoff HTTP, sin esperar ni reenviar SAS.
    store
        .prepare(
            "UPDATE backend_report_delivery SET next_retry_at=0 WHERE transaction_id=? AND status='retry'",
        )
        .run(c.id);
    await gatewayCommands.retryDispatchReports(1, instance);
    assert.equal(commandState(c), "failed");
    assert.equal(balance(c), 100);
    assert.equal(machineState().sends, 0);
});
test("D08 monitor detecta y aplica no envío sin necesitar volver a pasar tarjeta", async () => {
    const c = fixture();
    await simulateDoor(true);
    dropReports = 1;
    await doProcess(c);
    await diagnostics.scanStalledSessions();
    assert.equal(diagnostics.savedDiagnosis(c.sessionId).code, "NOT_SENT");
    assert.equal(commandState(c), "failed");
    assert.equal(balance(c), 100);
});
test("D09 falta intención de operación anterior: diagnóstico explícito, no inventa devolución", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    const report = await diagnostics.diagnoseSession(c.sessionId);
    assert.equal(report.code, "INTENT_MISSING");
    assert.equal(report.loads[0].transactionId, c.id);
    assert.equal(report.physicalCreditAmount, null);
    assert.equal(commandState(c), "processing");
    assert.equal(balance(c), 100);
    assert.equal(machineState().sends, 0);
});
test("D10 no se acepta prueba negativa para processing legado sin almacén vinculado", () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    const { receipt } = journal.receiveCreditCommand(c.command);
    const negative = journal.recordDispatchError(c.id, "PRECHECK");
    assert.throws(
        () => dispatch.acceptDispatchReport(c.commandId, 1, negative),
        /LEGACY_DISPATCH_WITHOUT_EVIDENCE/,
    );
    assert.equal(commandState(c), "processing");
});
test("D11 cambio de almacén se detecta sin cancelar carga", async () => {
    const c = fixture();
    const receipt = grant(c);
    assert.throws(
        () =>
            dispatch.acceptDispatchReport(c.commandId, 1, {
                ...receipt,
                phase: "not_sent",
                storeId: "OTHER",
            }),
        /STORAGE_OR_IDENTITY_CHANGED/,
    );
    assert.equal(commandState(c), "processing");
    const persisted = db
        .prepare("SELECT * FROM gateway_command_dispatches WHERE command_id=?")
        .get(c.commandId);
    db.prepare(
        "UPDATE gateway_command_dispatches SET store_id=? WHERE command_id=?",
    ).run("OTHER", c.commandId);
    const report = await diagnostics.diagnoseSession(c.sessionId);
    assert.equal(report.code, "STORAGE_CHANGED");
});
test("D12 no enviado incompatible con asiento existente queda bloqueado", () => {
    const c = fixture();
    grant(c);
    const negative = journal.recordDispatchError(c.id, "PREFLIGHT");
    db.prepare(
        "UPDATE machine_fund_loads SET status='completed' WHERE id=?",
    ).run(c.loadId);
    assert.throws(
        () => dispatch.acceptDispatchReport(c.commandId, 1, negative),
        /DISPATCH_LOAD_CONFLICT/,
    );
    assert.equal(balance(c), 100);
});
test("D13 mismo ID con cliente distinto se rechaza", () => {
    const c = fixture();
    journal.receiveCreditCommand(c.command);
    assert.throws(
        () =>
            journal.receiveCreditCommand({
                ...c.command,
                payload: {
                    ...c.command.payload,
                    clientId: c.clientId + 1,
                },
            }),
        /IDENTITY_CONFLICT/,
    );
});
test("D14 importe subcentavo se rechaza antes del permiso", () => {
    const c = fixture();
    assert.throws(
        () =>
            journal.receiveCreditCommand({
                ...c.command,
                payload: {
                    ...c.command.payload,
                    requestedAmount: 100.001,
                },
            }),
        /AMOUNT_INVALID/,
    );
    assert.equal(commandState(c), "pending");
});
test("D15 interrupción ANTES de intención se sella como no enviado al reiniciar", async () => {
    const c = fixture();
    grant(c);
    sas.stopSas();
    await pause(200);
    await readyEngine();
    assert.equal(journal.getDispatchReceipt(c.id).phase, "not_sent");
    // Simular el vencimiento del backoff HTTP, sin esperar ni reenviar SAS.
    store
        .prepare(
            "UPDATE backend_report_delivery SET next_retry_at=0 WHERE transaction_id=? AND status='retry'",
        )
        .run(c.id);
    await gatewayCommands.retryDispatchReports(1, instance);
    assert.equal(commandState(c), "failed");
    assert.equal(machineState().sends, 0);
});
test("D16 marca durable ANTES de stdin es incierta aunque el saldo físico sea cero", async () => {
    const c = fixture();
    grant(c);
    journal.prepareAftIntent(c.id, "to_machine", 10000, context(c));
    sas.stopSas();
    await pause(200);
    await readyEngine();
    assert.equal(journal.getDispatchReceipt(c.id).phase, "dispatching");
    assert.equal(
        (await diagnostics.diagnoseSession(c.sessionId)).code,
        "AFT_RESULT_UNKNOWN",
    );
    assert.equal(commandState(c), "processing");
    assert.equal(machineState().credit, 0);
});
test("D17 efecto físico simulado seguido de caída: recupera sin cargar otros 100", async () => {
    const c = fixture();
    writeMachine({
        ...machineState(),
        dropNext: true,
    });
    await doProcess(c);
    await pause(100);
    assert.equal(commandState(c), "processing");
    assert.equal(machineState().credit, 10000);
    await readyEngine();
    const job = recovery.requestRecovery(
        c.sessionId,
        actor,
        "Retiro autorizado para prueba de interrupción",
    );
    const result = await recovery.executeRecovery(job.id);
    assert.equal(result.status, "completed", result.last_error);
    assert.equal(
        machineState().sends,
        2,
        "Una carga y un retiro, no dos cargas",
    );
    assert.equal(machineState().credit, 0);
    assert.equal(balance(c), 100);
    assert.equal(sessionState(c).business_date, "2026-10-15");
});
test("D18 recibo de SAS reconstruye evidencia de ID aleatorio sin inventar intención previa", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    writeMachine({
        ...machineState(),
        credit: 10000,
        last: {
            success: true,
            rawResponseHex: frameFor({
                transactionId: c.id,
                amountCents: 10000,
            }),
        },
    });
    const result = await gatewayRecovery.confirmExisting(confirmInput(c));
    assert.equal(result.amountCents, 10000);
    assert.equal(
        journal.getAftIntent(c.id).context.evidenceOrigin,
        "recovered_from_sas",
    );
    assert.equal(machineState().sends, 0);
});
test("D19 evidencia de otra operación no repara la actual", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    writeMachine({
        ...machineState(),
        last: {
            success: true,
            rawResponseHex: frameFor({
                transactionId: "GW1",
                amountCents: 10000,
            }),
        },
    });
    await assert.rejects(
        () => gatewayRecovery.confirmExisting(confirmInput(c)),
        (error) =>
            /TRANSACTION_ID_CONFLICT/.test(error.causeCode || error.message),
    );
    assert.equal(journal.getAftIntent(c.id), null);
    assert.equal(balance(c), 100);
});
test("D20 CRC dañado no reconstruye una confirmación", async () => {
    const c = fixture();
    const raw = Buffer.from(
        frameFor({
            transactionId: c.id,
        }),
        "hex",
    );
    raw[7] ^= 1;
    writeMachine({
        ...machineState(),
        last: {
            success: true,
            rawResponseHex: raw.toString("hex"),
        },
    });
    await assert.rejects(
        () => gatewayRecovery.confirmExisting(confirmInput(c)),
        (error) => /CRC/.test(error.causeCode || error.message),
    );
    assert.equal(journal.getAftIntent(c.id), null);
});
test("D21 identificador GW reutilizable requiere su intención histórica", async () => {
    const c = fixture();
    await assert.rejects(
        () =>
            gatewayRecovery.confirmExisting({
                ...confirmInput(c),
                transactionId: "GW1",
            }),
        /INTENT_NOT_FOUND/,
    );
    assert.equal(machineState().sends, 0);
});
test("D22 recuperación creada antes de despacho termina sin retiro ni devolución duplicada", async () => {
    const c = fixture();
    const job = recovery.requestRecovery(
        c.sessionId,
        actor,
        "Prueba de carrera con despacho",
    );
    await doProcess(c);
    const current = db
        .prepare("SELECT * FROM financial_recoveries WHERE id=?")
        .get(job.id);
    assert.equal(current.status, "completed");
    assert.equal(JSON.parse(current.result_json).outcome, "not_sent");
    assert.equal(balance(c), 100);
    assert.equal(machineState().sends, 0);
});
test("D23 error RFID incluye sesión, recuperación y enlace; no pide PIN", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    const job = recovery.requestRecovery(
        c.sessionId,
        actor,
        "Prueba de detalle de tarjeta bloqueada",
    );
    const response = await fetch(backendUrl + `/machines/1/rfid`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
        },
        body: JSON.stringify({
            cardUid: "092333C2",
        }),
    });
    assert.equal(response.status, 401, "Sin firma no accede a detalles");
    const { gatewayFetch } =
        await import(gatewayFixtureUrl("security/gatewayHttp.js"));
    const signed = await gatewayFetch(backendUrl + "/machines/1/rfid", {
        method: "POST",
        body: JSON.stringify({
            cardUid: "092333C2",
        }),
    });
    const data = await signed.json();
    assert.equal(data.code, "CLIENT_RECOVERY_IN_PROGRESS");
    assert.equal(data.details.recoveryId, job.id);
    assert.equal(data.details.sessionId, c.sessionId);
    assert.match(data.details.operatorPath, /operacionesSas/);
});
test("D24 diagnóstico HTTP protegido entrega clasificación y estado por transferencia", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    const token = jwt.sign(
        {
            id: actor,
            role: "admin",
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "5m",
        },
    );
    const response = await fetch(
        backendUrl + `/recovery/sessions/${c.sessionId}/diagnose`,
        {
            method: "POST",
            headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
            },
            body: "{}",
        },
    );
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.data.code, "INTENT_MISSING");
    assert.equal(result.data.loads[0].gateway.receipt, null);
});
test("D25 gateway desconectado permanece bloqueado y no confirma ni abona", async () => {
    const c = fixture({
        legacy: true,
    });
    commands.markCommandAsProcessing(c.commandId, 1);
    const original = process.env.GATEWAY_URLS_JSON;
    process.env.GATEWAY_URLS_JSON = JSON.stringify({
        [process.env.DEVICE_ID]: "http://127.0.0.1:1",
    });
    try {
        const result = await diagnostics.diagnoseSession(c.sessionId);
        assert.equal(result.code, "GATEWAY_UNREACHABLE");
        assert.equal(balance(c), 100);
        assert.equal(machineState().sends, 0);
    } finally {
        process.env.GATEWAY_URLS_JSON = original;
    }
});
test("D26 un acuse negativo no puede revertir una carga confirmada", async () => {
    const c = fixture();
    await doProcess(c);
    const saved = journal.getDispatchReceipt(c.id);
    assert.throws(
        () =>
            dispatch.acceptDispatchReport(c.commandId, 1, {
                ...saved,
                phase: "not_sent",
            }),
        /RESULT_CONFLICT/,
    );
    assert.equal(balance(c), 0);
});
test("D27 error después de escribir intención no se clasifica como no enviado", () => {
    const c = fixture();
    grant(c);
    journal.prepareAftIntent(c.id, "to_machine", 10000, context(c));
    const report = journal.recordDispatchError(c.id, "EPIPE");
    assert.equal(report.phase, "dispatching");
    dispatch.acceptDispatchReport(c.commandId, 1, report);
    assert.equal(commandState(c), "processing");
});
test("D28 rollback real: fallo al cancelar carga revierte comando y recibo central", async () => {
    const c = fixture();
    grant(c);
    const report = journal.recordDispatchError(c.id, "PREFLIGHT");
    db.exec(
        "CREATE TEMP TRIGGER fail_cancel BEFORE UPDATE OF status ON machine_fund_loads WHEN NEW.status='cancelled' BEGIN SELECT RAISE(ABORT,'TEST_FAILURE'); END",
    );
    try {
        assert.throws(
            () => dispatch.acceptDispatchReport(c.commandId, 1, report),
            /TEST_FAILURE/,
        );
        assert.equal(commandState(c), "processing");
        assert.equal(
            dispatch.getDispatchReport(c.commandId).phase,
            "authorized",
        );
    } finally {
        db.exec("DROP TRIGGER fail_cancel");
    }
});
test("D29 acuse negativo persistente es visible en otro proceso", async () => {
    const c = fixture();
    grant(c);
    journal.recordDispatchError(c.id, "PRECHECK");
    const moduleUrl = gatewayFixtureUrl("gateway/sas/transfer-journal.js").href;
    const result = await new Promise((resolve, reject) => {
        const child = spawn(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `const j=await import(${JSON.stringify(moduleUrl)});console.log(j.getDispatchReceipt(${JSON.stringify(c.id)}).phase);j.closeJournal()`,
            ],
            {
                env: process.env,
                stdio: ["ignore", "pipe", "pipe"],
            },
        );
        let text = "";
        child.stdout.on("data", (data) => (text += data));
        child.on("error", reject);
        child.on("exit", (status) =>
            resolve({
                status,
                text,
            }),
        );
    });
    assert.equal(result.status, 0);
    assert.match(result.text, /not_sent/);
});
test("D30 integridad final y claves foráneas tras recuperación real del servicio", async () => {
    const c = fixture();
    await doProcess(c);
    const job = recovery.requestRecovery(
        c.sessionId,
        actor,
        "Cierre final de la prueba completa",
    );
    const result = await recovery.executeRecovery(job.id);
    assert.equal(result.status, "completed", result.last_error);
    assert.equal(balance(c), 100);
    assert.equal(
        db.pragma("integrity_check", {
            simple: true,
        }),
        "ok",
    );
    assert.deepEqual(db.pragma("foreign_key_check"), []);
});
function reserveCashout(c) {
    const id = transactionId("R");
    db.prepare(
        "UPDATE machine_sessions SET cashout_transaction_id=? WHERE id=?",
    ).run(id, c.sessionId);
    return id;
}
test("D31 retiro reservado sin intención aparece como caso distinto de una carga", async () => {
    const c = fixture();
    await doProcess(c);
    const id = reserveCashout(c);
    const report = await diagnostics.diagnoseSession(c.sessionId);
    assert.equal(report.code, "CASHOUT_INTENT_MISSING");
    assert.equal(report.cashout.transactionId, id);
    assert.equal(machineState().sends, 1);
});
test("D32 intención de retiro sin recibo se clasifica como resultado incierto", async () => {
    const c = fixture();
    await doProcess(c);
    const id = reserveCashout(c);
    journal.prepareAftIntent(id, "from_machine", 0, context(c));
    const report = await diagnostics.diagnoseSession(c.sessionId);
    assert.equal(report.code, "CASHOUT_RESULT_UNKNOWN");
    assert.equal(balance(c), 0);
    assert.equal(machineState().sends, 1);
});
test("D33 recibo de retiro sin fotografías no se presenta como liquidación lista", async () => {
    const c = fixture();
    await doProcess(c);
    const id = reserveCashout(c);
    journal.prepareAftIntent(id, "from_machine", 0, context(c));
    journal.rememberCompletedTransfer(id, {
        rawResponseHex: frameFor({
            transactionId: id,
            direction: "from_machine",
            amountCents: 10000,
        }),
    });
    assert.equal(
        (await diagnostics.diagnoseSession(c.sessionId)).code,
        "CASHOUT_METERS_REVIEW",
    );
    assert.equal(balance(c), 0);
});
test("D34 recibo y fotografías de retiro coherentes se muestran pendientes de contabilizar", async () => {
    const c = fixture();
    await doProcess(c);
    const id = reserveCashout(c);
    const meters = machineState().meters;
    journal.prepareAftIntent(id, "from_machine", 0, context(c));
    journal.rememberCompletedTransfer(id, {
        rawResponseHex: frameFor({
            transactionId: id,
            direction: "from_machine",
            amountCents: 10000,
        }),
    });
    journal.rememberCashoutMeters(id, meters, meters);
    db.prepare(
        "INSERT INTO session_cashout_snapshots(session_id,session_created_at,meters_json,created_at) VALUES (?,?,?,?)",
    ).run(
        c.sessionId,
        c.createdAt,
        JSON.stringify(meters),
        new Date().toISOString(),
    );
    const report = await diagnostics.diagnoseSession(c.sessionId);
    assert.equal(report.code, "CASHOUT_ACCOUNTING_PENDING");
    assert.equal(balance(c), 0, "El diagnóstico no acredita dinero");
});
test("D35 medidores de retiro cambiados permanecen en revisión", async () => {
    const c = fixture();
    await doProcess(c);
    const id = reserveCashout(c);
    const meters = machineState().meters;
    journal.prepareAftIntent(id, "from_machine", 0, context(c));
    journal.rememberCompletedTransfer(id, {
        rawResponseHex: frameFor({
            transactionId: id,
            direction: "from_machine",
            amountCents: 10000,
        }),
    });
    journal.rememberCashoutMeters(id, meters, {
        ...meters,
        coinIn: meters.coinIn + 1,
    });
    db.prepare(
        "INSERT INTO session_cashout_snapshots(session_id,session_created_at,meters_json,created_at) VALUES (?,?,?,?)",
    ).run(
        c.sessionId,
        c.createdAt,
        JSON.stringify(meters),
        new Date().toISOString(),
    );
    assert.equal(
        (await diagnostics.diagnoseSession(c.sessionId)).code,
        "CASHOUT_METERS_REVIEW",
    );
    assert.equal(balance(c), 0);
});
test("D36 dos entregas HTTP simultáneas no producen dos cargas", async () => {
    const c = fixture();
    await Promise.all([doProcess(c), doProcess(c)]);
    assert.equal(machineState().sends, 1);
    assert.equal(balance(c), 0);
});
test("D37 no envío con sesión recreada no libera al cliente incorrecto", () => {
    const c = fixture();
    grant(c);
    const negative = journal.recordDispatchError(c.id, "PRECHECK");
    db.prepare("UPDATE machine_sessions SET created_at=? WHERE id=?").run(
        "2020-01-01T00:00:00.000Z",
        c.sessionId,
    );
    assert.throws(
        () => dispatch.acceptDispatchReport(c.commandId, 1, negative),
        /SESSION_IDENTITY_CONFLICT/,
    );
    assert.equal(commandState(c), "processing");
});
test("D38 heartbeat real entrega el comando con su contrato real y lo contabiliza", async () => {
    const c = fixture();
    const heartbeat =
        await import(gatewayFixtureUrl("gateway/heartbeat/heartbeat.service.js"));
    const result = await heartbeat.processPendingCommandsNow();
    assert.equal(result.canOperate, true);
    assert.equal(commandState(c), "completed");
    assert.equal(machineState().sends, 1);
    assert.equal(balance(c), 0);
});
test("D39 dos lecturas RFID por HTTP real: abre, carga, retira y cierra sin PIN", async () => {
    const c = fixture();
    db.prepare("DELETE FROM machine_fund_loads WHERE id=?").run(c.loadId);
    db.prepare("DELETE FROM gateway_commands WHERE id=?").run(c.commandId);
    db.prepare(
        "DELETE FROM machine_session_meter_observations WHERE session_id=?",
    ).run(c.sessionId);
    db.prepare("DELETE FROM machine_session_events WHERE session_id=?").run(
        c.sessionId,
    );
    db.prepare("DELETE FROM session_operating_context WHERE session_id=?").run(
        c.sessionId,
    );
    db.prepare("DELETE FROM machine_sessions WHERE id=?").run(c.sessionId);
    const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Mexico_City",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
    insert(db, "business_days", {
        business_date: today,
        opening_time: "00:00:00",
        status: "open",
        opened_by_user_id: actor,
        ...stamp,
    });
    const { gatewayFetch } =
        await import(gatewayFixtureUrl("security/gatewayHttp.js"));
    const request = () =>
        gatewayFetch(backendUrl + "/machines/1/rfid", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                cardUid: "092333C2",
            }),
        });
    const first = await request();
    const opened = await first.json();
    assert.equal(first.ok, true, JSON.stringify(opened));
    assert.equal(machineState().credit, 10000);
    assert.equal(balance(c), 0);
    const second = await request();
    const closed = await second.json();
    assert.equal(second.ok, true, JSON.stringify(closed));
    assert.equal(balance(c), 100);
    assert.equal(machineState().credit, 0);
    assert.equal(machineState().sends, 2);
    assert.equal(
        db
            .prepare("SELECT status FROM machine_sessions WHERE client_id=?")
            .get(c.clientId).status,
        "completed",
    );
});
test("D40 una sesión atascada antigua no desaparece detrás de 510 cierres nuevos", () => {
    const c = fixture();
    db.transaction(() => {
        for (let i = 0; i < 510; i++)
            insert(db, "machine_sessions", {
                machine_id: 1,
                client_id: c.clientId,
                status: "completed",
                business_date: "2026-10-15",
                denomination: 0.05,
                started_date: "2026-10-15",
                started_time: "19:00:00",
                ...stamp,
            });
    })();
    const report = recovery.listRecoveries();
    assert.equal(report.total, 1);
    assert.equal(report.rows[0].session_id, c.sessionId);
    const all = recovery.listRecoveries({
        all: "1",
    });
    assert.equal(all.total, 511);
    assert.equal(all.truncated, true);
});
// Recorrido nuevo con HTTP, HMAC, SQLite y journal reales; sólo la IGT es simulada.
async function adminRequest(path, body) {
    const token = jwt.sign(
        { id: actor, role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "5m" },
    );
    const response = await fetch(backendUrl + path, {
        method: "POST",
        headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
        },
        body: JSON.stringify({
            ...body,
            adminPassword: "OnlyTestPassword123!",
        }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result.data;
}
test("D41 un administrador resuelve por HTTP y libera el journal real", async () => {
    const c = fixture();
    await doProcess(c);
    const plan = await adminRequest(
        `/recovery/sessions/${c.sessionId}/settlement-preview`,
        {
            mode: "sas",
            reason: "Resolución de prueba integral autorizada",
        },
    );
    assert.equal(plan.plan.money.returned, 10000);
    const done = await adminRequest(
        `/recovery/settlements/${plan.id}/approve`,
        { snapshotHash: plan.snapshotHash },
    );
    assert.equal(done.status, "settled", JSON.stringify(done));
    assert.equal(balance(c), 100);
    assert.equal(sessionState(c).cashout_amount, 100);
    assert.equal(machineState().credit, 0);
    assert.equal(machineState().sends, 2);
    assert.equal(journal.getOperationalHold(), null);
    const repeated = await adminRequest(
        `/recovery/settlements/${plan.id}/approve`,
        { snapshotHash: plan.snapshotHash },
    );
    assert.equal(repeated.status, "settled");
    assert.equal(machineState().sends, 2);
    assert.equal(balance(c), 100);
});
test("D42 abono administrativo retiene y recupera residual sin abonar dos veces", async () => {
    const c = fixture();
    await doProcess(c);
    const plan = await adminRequest(
        `/recovery/sessions/${c.sessionId}/settlement-preview`,
        {
            mode: "administrative_credit",
            reason: "Devolución administrativa de prueba integral",
        },
    );
    const done = await adminRequest(
        `/recovery/settlements/${plan.id}/approve`,
        {
            snapshotHash: plan.snapshotHash,
            acceptRetainedMachine: true,
        },
    );
    assert.equal(done.status, "settled_retained", JSON.stringify(done));
    assert.equal(balance(c), 100);
    assert.equal(sessionState(c).cashout_amount, null);
    assert.equal(machineState().credit, 10000);
    assert.equal(machineState().sends, 1);
    assert.equal(journal.getOperationalHold()?.resolutionId, plan.id);
    assert.throws(
        () =>
            journal.assertOperationalTransferAllowed("to_machine", context(c)),
        /RETAINED/,
    );
    const collected = await adminRequest(
        `/recovery/settlements/${plan.id}/collect-residual`,
        {},
    );
    assert.equal(collected.status, "settled", JSON.stringify(collected));
    assert.equal(balance(c), 100);
    assert.equal(machineState().credit, 0);
    assert.equal(machineState().sends, 2);
    assert.equal(sessionState(c).cashout_amount, null);
    await adminRequest(`/recovery/settlements/${plan.id}/collect-residual`, {});
    assert.equal(machineState().sends, 2);
});
after(async () => {
    sas.stopSas();
    await pause(200);
    diagnostics.stopRecoveryDiagnostics();
    await Promise.all([
        new Promise((resolve) => backend.close(resolve)),
        new Promise((resolve) => gatewayServer.close(resolve)),
    ]);
    store.close();
    journal.closeJournal();
    db.close();
    fs.rmSync(directory, {
        recursive: true,
        force: true,
    });
});

function mixedFixture() {
    const c = fixture();
    db.prepare(
        "UPDATE clients SET balance=25.5,courtesy_balance=74.5 WHERE id=?",
    ).run(c.clientId);
    db.prepare(
        "UPDATE machine_sessions SET initial_balance=25.5,initial_courtesy_balance=74.5 WHERE id=?",
    ).run(c.sessionId);
    db.prepare(
        "UPDATE machine_fund_loads SET balance_amount=25.5,courtesy_amount=74.5 WHERE id=?",
    ).run(c.loadId);
    Object.assign(c.command.payload, {
        source: "mixed",
        fundingBreakdown: {
            balance_amount: 25.5,
            promotion_amount: 0,
            promotion_locked_amount: 0,
            courtesy_amount: 74.5,
            promotion_withdrawable_amount: 0,
        },
    });
    db.prepare("UPDATE gateway_commands SET payload=? WHERE id=?").run(
        JSON.stringify(c.command.payload),
        c.commandId,
    );
    return c;
}
test("carga mixta: una transferencia física, dos carteras y repetición sin duplicado", async () => {
    const c = mixedFixture();
    await doProcess(c);
    await doProcess(c);
    assert.equal(commandState(c), "completed");
    assert.equal(machineState().sends, 1);
    assert.equal(machineState().credit, 10000);
    assert.equal(balance(c), 0);
    assert.equal(
        db
            .prepare("SELECT courtesy_balance FROM clients WHERE id=?")
            .get(c.clientId).courtesy_balance,
        0,
    );
    assert.equal(sessionState(c).balance_used, 25.5);
    assert.equal(sessionState(c).courtesy_used, 74.5);
    assert.equal(
        db
            .prepare(
                "SELECT COUNT(*) n FROM wallet_transactions WHERE reference GLOB ?",
            )
            .get(`FUND_LOAD:${c.loadId}:*`).n,
        2,
    );
});
test("carga mixta rechazada antes del envío no descuenta ninguna cartera", async () => {
    const c = mixedFixture();
    await simulateDoor(true);
    await doProcess(c);
    assert.equal(machineState().sends, 0);
    assert.equal(balance(c), 25.5);
    assert.equal(
        db
            .prepare("SELECT courtesy_balance FROM clients WHERE id=?")
            .get(c.clientId).courtesy_balance,
        74.5,
    );
    assert.equal(journal.getDispatchReceipt(c.id).phase, "not_sent");
});

test("carga mixta: fallo contable de segunda cartera revierte todo el débito", () => {
    const c = mixedFixture();
    grant(c);
    const proof = parseAftEvidence(
        frameFor({ transactionId: c.id, amountCents: 10000 }),
    );
    db.exec(`CREATE TEMP TRIGGER reject_mixed_courtesy BEFORE UPDATE OF courtesy_balance ON clients
    WHEN NEW.courtesy_balance < OLD.courtesy_balance BEGIN SELECT RAISE(ABORT,'TEST_COURTESY_FAILURE'); END;`);
    try {
        assert.throws(
            () => commands.completeCommand(c.commandId, 1, { result: proof }),
            /TEST_COURTESY_FAILURE/,
        );
        assert.equal(balance(c), 25.5);
        assert.equal(
            db
                .prepare("SELECT courtesy_balance FROM clients WHERE id=?")
                .get(c.clientId).courtesy_balance,
            74.5,
        );
        assert.equal(sessionState(c).balance_used, 0);
        assert.equal(
            db
                .prepare(
                    "SELECT COUNT(*) n FROM wallet_transactions WHERE machine_session_id=?",
                )
                .get(c.sessionId).n,
            0,
        );
    } finally {
        db.exec("DROP TRIGGER reject_mixed_courtesy");
    }
    commands.completeCommand(c.commandId, 1, { result: proof });
    assert.equal(balance(c), 0);
    assert.equal(sessionState(c).courtesy_used, 74.5);
});
