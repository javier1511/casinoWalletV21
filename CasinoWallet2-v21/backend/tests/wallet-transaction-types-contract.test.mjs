import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const readFile = relativePath => fs.readFileSync(
  fileURLToPath(new URL(relativePath, import.meta.url)),
  "utf8"
);

const transactionTypesInRepository = code => {
  const match = code.match(/const ALLOWED_TRANSACTION_TYPES = \[([\s\S]*?)\];/);
  assert.ok(match, "No se encontró la lista de tipos de movimientos");
  return [...match[1].matchAll(/"([a-z_]+)"/g)].map(match => match[1]);
};

const transactionTypesInDatabase = code => {
  const table = code.split("CREATE TABLE wallet_transactions (")[1];
  assert.ok(table, "No se encontró wallet_transactions en schema.sql");
  const match = table.match(/transaction_type IN \(([\s\S]*?)\)/);
  assert.ok(match, "No se encontró el CHECK de transaction_type");
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map(match => match[1]);
};

const repository = readFile("../src/gateway/walletTransactions.repository.js");
const compiledRepository = readFile("../build/gateway/walletTransactions.repository.js");
const database = readFile("../src/database/schema.sql");
const sessionService = readFile("../src/gateway/machineSessions.service.js");

const allowed = transactionTypesInRepository(repository);
const supported = transactionTypesInDatabase(database);

test("Los tipos aceptados por el repositorio coinciden con schema.sql", () => {
  assert.deepEqual([...new Set(allowed)].sort(), [...new Set(supported)].sort());
});

test("La ganancia de Promoción retirable se acepta en fuente y compilado", () => {
  assert.ok(allowed.includes("promotion_withdrawable_winnings"));
  assert.ok(transactionTypesInRepository(compiledRepository).includes("promotion_withdrawable_winnings"));
});

test("El cierre utiliza el concepto correcto sin convertirlo en Balance", () => {
  assert.match(sessionService, /walletType: "promotion_withdrawable",\s*transactionType: "promotion_withdrawable_winnings"/);
  assert.ok(supported.includes("promotion_withdrawable_winnings"));
});
