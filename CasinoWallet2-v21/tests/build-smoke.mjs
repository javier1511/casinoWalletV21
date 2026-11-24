// Prueba únicamente el backend compilado con SQLite temporal. No abre la base operativa.
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend");
const require = createRequire(path.join(root, "package.json"));
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-build-smoke-"));
const file = path.join(directory, "build.sqlite");
new Database(file).close();
Object.assign(process.env, {
  CASINO_DB_PATH: file, CASINO_FINANCIAL_TEST: "1", NODE_ENV: "production",
  TRUST_PROXY: "1", ALLOW_LEGACY_BEARER: "0", GATEWAY_KEYS_JSON: "{}", GATEWAY_URLS_JSON: "{}"
});
const initialDirectory = process.cwd();
process.chdir(directory);
let db;
let server;
try {
  db = (await import(pathToFileURL(path.join(root, "build/database/db.js")))).default;
  const { backendRoot } = await import(pathToFileURL(path.join(root, "build/config/paths.js")));
  assert.equal(backendRoot, root);
  db.prepare("INSERT INTO users(username,password,role,created_date,created_time,updated_date,updated_time) VALUES(?,?,'admin','2026-10-20','10:00:00','2026-10-20','10:00:00')")
    .run("build-test", bcrypt.hashSync("NoEsUnaClaveReal123!", 4));
  const { default: app } = await import(pathToFileURL(path.join(root, "build/app.js")));
  server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({ username: "build-test", password: "NoEsUnaClaveReal123!" });
  let response = await fetch(`${url}/health`);
  assert.equal(response.status, 200);
  response = await fetch(`${url}/api/auth/signin`, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal(response.status, 426);
  // Simula exclusivamente el único proxy confiable del laboratorio aislado.
  response = await fetch(`${url}/api/auth/signin`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-proto": "https" }, body });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /Secure/);
  assert.match(response.headers.get("set-cookie"), /HttpOnly/);
  assert.match(response.headers.get("set-cookie"), /SameSite=Lax/);
  assert.equal((await response.json()).token, undefined);
  console.log("BUILD_SMOKE_PASS: 8 verificaciones");
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) db.close();
  process.chdir(initialDirectory);
  fs.rmSync(directory, { recursive: true, force: true });
}
