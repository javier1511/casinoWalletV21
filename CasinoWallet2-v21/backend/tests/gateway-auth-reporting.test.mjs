/* Regresión HTTP/HMAC: autenticación válida frente a recibos de otra SQLite.
 * No utiliza claves, bases ni máquinas del usuario.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { insert } from "./helpers.mjs";
import { requestHeaders, responseSignature } from "../src/security/signedTransport.js";
import { dispatchIdentity } from "../src/security/dispatchIdentity.js";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw2-gateway-auth-"));
process.env.CASINO_DB_PATH = path.join(directory, "isolated.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "not-present.env");
const secret = "laboratory-only-key-".repeat(4);
const device = "test-gateway-one";
process.env.GATEWAY_KEYS_JSON = JSON.stringify({ [device]: secret });
const { default: db } = await import("../src/database/db.js");
const { verifyGateway } = await import("../src/security/gatewayAuth.js");
const { heartbeatGateway } = await import("../src/gateway/gateway.controller.js");
const { receiveMeterFrames } = await import("../src/gateway/meterFrames.controller.js");
const { sasCrc } = await import("../src/security/aftEvidence.js");
const instanceId = db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
const stamp = {
  created_date: "2026-10-28", created_time: "18:00:00",
  updated_date: "2026-10-28", updated_time: "18:00:00"
};
for (let id = 1; id <= 2; id++) {
  insert(db, "gateways", {
    id, device_id: id === 1 ? device : "other-device", name: "TEST",
    authorization_status: "authorized", connection_status: "online", ...stamp
  });
}
insert(db, "machines", { id: 1, gateway_id: 1, machine_code: "TEST-IGT", status: "connected", ...stamp });
const payload = {
  sasTransactionId: "L111111111111111111", backendInstanceId: instanceId,
  sessionCreatedAt: "2026-10-28T18:00:00.000Z", machineId: 1,
  machineSessionId: 10, clientId: 3, requestedAmount: 10
};
insert(db, "gateway_commands", {
  id: 1, gateway_id: 1, command: "SAS_CREDIT_TRANSFER", payload: JSON.stringify(payload), status: "pending", ...stamp
});
insert(db, "gateway_commands", {
  id: 2, gateway_id: 2, command: "READ_SYSTEM_INFO", payload: "{}", status: "pending", ...stamp
});
const identity = dispatchIdentity({ id: 1, payload });
let controllerCalls = 0;
const app = express();
app.use(express.json({ verify(req, res, buffer) { req.rawBody = buffer.toString("utf8"); } }));
app.post("/gateway/meter-snapshots", verifyGateway, receiveMeterFrames);
app.post("/gateway/heartbeat", verifyGateway, heartbeatGateway);
app.post("/gateway/commands/:commandId/probe", verifyGateway, (req, res) => {
  controllerCalls++;
  res.json({ ok: true, instance: req.gatewayBackendInstanceId });
});
app.post("/gateway/commands/:commandId/failure", verifyGateway, () => { throw new Error("CONTROLLER_FAILED"); });
app.use((error, req, res, next) => res.status(500).json({ ok: false, code: error.message }));
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function call(route, data = {}, options = {}) {
  const body = JSON.stringify(data);
  const headers = options.headers || requestHeaders(secret, device, "POST", route, body, options.now || Date.now());
  const response = await fetch(origin + route, { method: "POST", headers, body: options.body ?? body });
  const text = await response.text();
  return {
    status: response.status,
    data: JSON.parse(text),
    signed: response.headers.get("x-gateway-response-signature") ===
      responseSignature(secret, headers["X-Gateway-Nonce"], response.status, text)
  };
}

test("heartbeat real autorizado devuelve la instancia persistente en respuesta firmada", async () => {
  const response = await call("/gateway/heartbeat", { deviceId: device, machineName: "TEST-IGT", ip: "127.0.0.1" });
  assert.equal(response.status, 200);
  assert.equal(response.signed, true);
  assert.equal(response.data.data.gateway.authorizationStatus, "authorized");
  assert.equal(response.data.data.backendInstanceId, instanceId);
});
test("acuse de comando inexistente es 404 firmado, no falso rechazo HMAC", async () => {
  const before = controllerCalls;
  const response = await call("/gateway/commands/999/probe", { gatewayId: 1 });
  assert.equal(response.status, 404);
  assert.equal(response.data.code, "GATEWAY_COMMAND_NOT_FOUND");
  assert.equal(response.signed, true);
  assert.equal(controllerCalls, before);
});
test("nonce reutilizado se rechaza y no ejecuta por segunda vez", async () => {
  const route = "/gateway/commands/1/probe", body = { gatewayId: 1 };
  const headers = requestHeaders(secret, device, "POST", route, JSON.stringify(body));
  const before = controllerCalls;
  assert.equal((await call(route, body, { headers })).status, 200);
  const response = await call(route, body, { headers });
  assert.equal(response.status, 401);
  assert.equal(response.data.code, "GATEWAY_REQUEST_REPLAYED");
  assert.equal(response.signed, true);
  assert.equal(controllerCalls, before + 1);
});
test("reintento legítimo usa nonce fresco y pasa autenticación", async () => {
  assert.equal((await call("/gateway/commands/1/probe", { gatewayId: 1 })).status, 200);
  assert.equal((await call("/gateway/commands/1/probe", { gatewayId: 1 })).status, 200);
});
test("firma con cuerpo alterado se rechaza antes del controlador", async () => {
  const before = controllerCalls;
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1 }, { body: '{"gatewayId":2}' });
  assert.equal(response.status, 401); assert.equal(response.signed, false); assert.equal(controllerCalls, before);
});
test("timestamp fuera de ventana permanece rechazado", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1 }, { now: Date.now() - 120001 });
  assert.equal(response.status, 401); assert.equal(response.data.code, "GATEWAY_AUTH_REJECTED");
});
test("comando de otro gateway permanece bloqueado por pertenencia", async () => {
  const response = await call("/gateway/commands/2/probe", { gatewayId: 1 });
  assert.equal(response.status, 403); assert.equal(response.data.code, "GATEWAY_COMMAND_CONFLICT");
});
test("deviceId en cuerpo diferente no cambia la identidad autenticada", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, deviceId: "other-device" });
  assert.equal(response.status, 403); assert.equal(response.data.code, "GATEWAY_IDENTITY_CONFLICT");
});
test("otro gatewayId en cuerpo se rechaza", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 2 });
  assert.equal(response.status, 403); assert.equal(response.data.code, "GATEWAY_IDENTITY_CONFLICT");
});
test("recibo de otra base con mismo commandId no llega a contabilidad", async () => {
  const before = controllerCalls;
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: { ...identity, backendInstanceId: "old-database" } });
  assert.equal(response.status, 409); assert.equal(response.signed, true);
  assert.equal(response.data.code, "GATEWAY_REPORT_BACKEND_MISMATCH");
  assert.equal(controllerCalls, before);
});
test("recibo de despacho de otra base se reconoce aun sin commandId existente", async () => {
  const response = await call("/gateway/commands/999/probe", { gatewayId: 1, receipt: { identity: { ...identity, backendInstanceId: "old-database" } } });
  assert.equal(response.status, 409); assert.equal(response.data.code, "GATEWAY_REPORT_BACKEND_MISMATCH");
});
test("igual instancia con sesión distinta se rechaza", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: { ...identity, sessionId: 11 } });
  assert.equal(response.status, 409); assert.equal(response.data.code, "GATEWAY_REPORT_IDENTITY_CONFLICT");
});
test("igual instancia con importe distinto se rechaza", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: { ...identity, amountCents: 2000 } });
  assert.equal(response.status, 409); assert.equal(response.data.code, "GATEWAY_REPORT_IDENTITY_CONFLICT");
});
test("identidad completa coincidente llega al controlador", async () => {
  const before = controllerCalls;
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: identity });
  assert.equal(response.status, 200); assert.equal(response.signed, true); assert.equal(controllerCalls, before + 1);
});
test("dos identidades contradictorias en un cuerpo no se aceptan", async () => {
  const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: identity, receipt: { identity: { ...identity, clientId: 4 } } });
  assert.equal(response.status, 400); assert.equal(response.data.code, "GATEWAY_REPORT_IDENTITY_INVALID");
});
test("gateway desautorizado sigue sin operar aunque la firma sea válida", async () => {
  const original = db.prepare("SELECT authorization_status FROM gateways WHERE id=1").get().authorization_status;
  // revoked no es un estado permitido en este esquema; usar pending.
  db.prepare("UPDATE gateways SET authorization_status='pending' WHERE id=1").run();
  try {
    const response = await call("/gateway/commands/1/probe", { gatewayId: 1, reportIdentity: identity });
    assert.equal(response.status, 403); assert.equal(response.data.code, "GATEWAY_NOT_AUTHORIZED");
  } finally { db.prepare("UPDATE gateways SET authorization_status=? WHERE id=1").run(original); }
});
test("fallo de SQLite se clasifica como indisponibilidad, no contraseña incorrecta", async () => {
  db.exec("ALTER TABLE gateway_request_nonces RENAME TO nonces_temporarily_unavailable");
  try {
    const response = await call("/gateway/commands/1/probe", { gatewayId: 1 });
    assert.equal(response.status, 500); assert.equal(response.signed, true);
    assert.equal(response.data.code, "GATEWAY_VALIDATION_UNAVAILABLE");
  } finally { db.exec("ALTER TABLE nonces_temporarily_unavailable RENAME TO gateway_request_nonces"); }
});
test("excepción posterior a autenticación no se transforma en 401", async () => {
  const response = await call("/gateway/commands/1/failure", { gatewayId: 1 });
  assert.equal(response.status, 500); assert.equal(response.data.code, "CONTROLLER_FAILED"); assert.equal(response.signed, true);
});
test("rechazos no crean contabilidad ni alteran el estado del comando", () => {
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wallet_transactions").get().n, 0);
  assert.equal(db.prepare("SELECT status FROM gateway_commands WHERE id=1").get().status, "pending");
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close(); fs.rmSync(directory, { recursive: true, force: true });
});

test("tramas por giro: endpoint firmado, idempotente y sin aceptar otro device", async () => {
  const raw=Buffer.alloc(24);raw[0]=1;raw[1]=0x19;raw.writeUInt16LE(sasCrc(raw.subarray(0,22)),22);
  const snapshots=[{storeId:"57a11d32-872b-4ed2-9ec7-7410460893c1",id:1,observedAt:new Date().toISOString(),rawResponseHex:raw.toString('hex')}];
  for(let i=0;i<2;i++) {
    const result=await call('/gateway/meter-snapshots',{deviceId:device,snapshots});
    assert.equal(result.status,200);assert.equal(result.signed,true);
    assert.deepEqual(result.data.data.acknowledged,[{storeId:snapshots[0].storeId,id:1}]);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM machine_meter_frames').get().n,1);
  assert.equal((await call('/gateway/meter-snapshots',{deviceId:'other-device',snapshots})).status,403);
});
