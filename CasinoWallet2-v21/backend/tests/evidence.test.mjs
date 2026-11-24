import test from "node:test";
import assert from "node:assert/strict";
import { frameFor } from "./helpers.mjs";
import { parseAftEvidence, moneyToCents, sasCrc } from "../src/security/aftEvidence.js";
import { requestHeaders, verifyRequest } from "../src/security/signedTransport.js";
const proof = {
  transactionId: "L1234ABCD",
  direction: "to_machine",
  amountCents: 10000
};
const mutate = changes => {
  const frame = Buffer.from(frameFor(proof), "hex");
  changes(frame);
  frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), frame.length - 2);
  return frame.toString("hex");
};
for (const [value, cents] of [[0, 0], [100, 10000], ["0.05", 5], ["99999.99", 9999999]]) test(`importes exactos ${value}`, () => assert.equal(moneyToCents(value), cents));
for (const value of ["", null, undefined, NaN, Infinity, -1, "01", "1.001", true, "1e3", {}, " 100 "]) test(`importe inválido ${String(value)}`, () => assert.throws(() => moneyToCents(value)));
test("trama íntegra calcula identidad, dirección e importe", () => {
  const data = parseAftEvidence(frameFor(proof), proof);
  assert.equal(data.amount, 100);
  assert.equal(data.transactionIdVerified, true);
});
test("sumatoria de bolsas cashable/restricted/nonrestricted", () => assert.equal(parseAftEvidence(frameFor({
  ...proof,
  restricted: 3000,
  nonrestricted: 1000
}), proof).amountCents, 10000));
test("no acepta bandera success sin trama", () => assert.throws(() => parseAftEvidence(undefined, proof), /RAW/));
test("ID diferente", () => assert.throws(() => parseAftEvidence(frameFor(proof), {
  ...proof,
  transactionId: "OTHER"
}), /CONFLICT/));
test("dirección diferente", () => assert.throws(() => parseAftEvidence(frameFor(proof), {
  ...proof,
  direction: "from_machine"
}), /DIRECTION/));
test("importe difiere un centavo", () => assert.throws(() => parseAftEvidence(frameFor(proof), {
  ...proof,
  amountCents: 9999
}), /AMOUNT/));
test("trama CRC alterada", () => {
  const bad = Buffer.from(frameFor(proof), "hex");
  bad[7] ^= 1;
  assert.throws(() => parseAftEvidence(bad.toString("hex"), proof), /CRC/);
});
test("longitud declarada incorrecta", () => assert.throws(() => parseAftEvidence(mutate(f => f[2]--), proof), /LENGTH/));
test("ID ausente no se sustituye por solicitado", () => assert.throws(() => parseAftEvidence(mutate(f => f[27] = 0), proof), /ID_ABSENT/));
test("ID fuera de tamaño", () => assert.throws(() => parseAftEvidence(mutate(f => f[27] = 21), proof), /ID_ABSENT/));
test("BCD inválido", () => assert.throws(() => parseAftEvidence(mutate(f => f[7] = 0xfa), proof), /BCD/));
test("estado distinto de 00 no liquida automáticamente", () => assert.throws(() => parseAftEvidence(frameFor({
  ...proof,
  status: 1
}), proof), /REVIEW/));
test("estado pendiente 40 no liquida", () => assert.throws(() => parseAftEvidence(frameFor({
  ...proof,
  status: 0x40
}), proof), /NOT_CONFIRMED/));
test("dirección SAS distinta", () => assert.throws(() => parseAftEvidence(frameFor(proof), {
  ...proof,
  sasAddress: 2
}), /ADDRESS/));
test("asset distinto", () => assert.throws(() => parseAftEvidence(frameFor(proof), {
  ...proof,
  assetNumber: "02000000"
}), /ASSET/));
const secret = "test-signature-" + "x".repeat(32),
  route = "/api/recovery/confirm",
  body = '{"transactionId":"GW1"}';
const lower = object => Object.fromEntries(Object.entries(object).map(([k, v]) => [k.toLowerCase(), v]));
test("firma verificable", () => assert.ok(verifyRequest(secret, lower(requestHeaders(secret, "pi1", "POST", route, body)), "POST", route, body)));
for (const [name, method, url, content] of [["método", "GET", route, body], ["ruta", "POST", route + "x", body], ["body", "POST", route, body + " "]]) test(`HMAC detecta ${name} cambiado`, () => assert.throws(() => verifyRequest(secret, lower(requestHeaders(secret, "pi1", "POST", route, body)), method, url, content)));
test("HMAC caducado", () => assert.throws(() => verifyRequest(secret, lower(requestHeaders(secret, "pi1", "POST", route, body, Date.now() - 61000)), "POST", route, body)));
test("HMAC llave diferente", () => assert.throws(() => verifyRequest(secret + "z", lower(requestHeaders(secret, "pi1", "POST", route, body)), "POST", route, body)));
