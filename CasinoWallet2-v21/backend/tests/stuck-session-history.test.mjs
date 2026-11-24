import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { updateClientWalletForFundLoad } from "../src/gateway/clientWalletUpdate.js";

const database = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE clients (
    id INTEGER PRIMARY KEY, balance REAL NOT NULL,
    promotion_balance REAL NOT NULL, promotion_withdrawable_balance REAL NOT NULL,
    courtesy_balance REAL NOT NULL
  );`);
  return db;
};

test("Saldos decimales originales: evita CLIENT_WALLET_UPDATE_FAILED por redondeo", () => {
  const db = database();
  const original = 0.1 + 0.2;
  db.prepare("INSERT INTO clients VALUES (1,?,?,?,?)").run(original, 0, 0, 0);
  const client = db.prepare("SELECT * FROM clients WHERE id=1").get();
  const before = Number(client.balance.toFixed(2));
  assert.notEqual(client.balance, before);
  updateClientWalletForFundLoad(db, client, "balance", { balance: 0 });
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=1").get().balance, 0);
  db.close();
});

test("Cargas desde promoción preservan exactamente las otras tres carteras", () => {
  const db = database();
  const strangeFloat = 0.1 + 0.2;
  db.prepare("INSERT INTO clients VALUES (1,?,?,?,?)").run(strangeFloat, 20, 40, 7);
  const client = db.prepare("SELECT * FROM clients WHERE id=1").get();
  updateClientWalletForFundLoad(db, client, "promotion", { promotion: 10 });
  const after = db.prepare("SELECT * FROM clients WHERE id=1").get();
  assert.equal(after.balance, strangeFloat);
  assert.equal(after.promotion_balance, 10);
  assert.equal(after.promotion_withdrawable_balance, 40);
  assert.equal(after.courtesy_balance, 7);
  db.close();
});

test("No permite reutilizar la misma fotografía financiera para una segunda carga", () => {
  const db = database();
  db.prepare("INSERT INTO clients VALUES (1,100,0,0,0)").run();
  const original = db.prepare("SELECT * FROM clients WHERE id=1").get();
  updateClientWalletForFundLoad(db, original, "balance", { balance: 75 });
  assert.throws(() => updateClientWalletForFundLoad(db, original, "balance", { balance: 50 }),
    /CLIENT_WALLET_UPDATE_FAILED/);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=1").get().balance, 75);
  db.close();
});

test("Rechaza saldos nuevos inválidos y no modifica el cliente", () => {
  const db = database();
  db.prepare("INSERT INTO clients VALUES (1,100,0,0,0)").run();
  const client = db.prepare("SELECT * FROM clients WHERE id=1").get();
  assert.throws(() => updateClientWalletForFundLoad(db, client, "balance", { balance: -1 }),
    /CLIENT_WALLET_INVALID_NEW_AMOUNT/);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=1").get().balance, 100);
  db.close();
});

// Una estructura anterior debe rechazarse sin añadir columnas ni alterar datos.
test("La base anterior se rechaza sin migración", async () => {
    const { initializeDatabase } = await import("../src/database/initializeDatabase.js");
    const db = new DatabaseSync(":memory:");
    db.pragma = (statement, options) => {
        const rows = db.prepare(`PRAGMA ${statement}`).all();
        return options?.simple ? Object.values(rows[0])[0] : rows;
    };
    db.exec("CREATE TABLE machine_sessions (id INTEGER PRIMARY KEY, status TEXT); INSERT INTO machine_sessions VALUES (9, 'active');");
    const before = JSON.stringify(db.prepare("SELECT * FROM sqlite_master").all());
    assert.throws(() => initializeDatabase(db), /BASE_ANTERIOR_NO_COMPATIBLE/);
    assert.equal(JSON.stringify(db.prepare("SELECT * FROM sqlite_master").all()), before);
    assert.equal(db.prepare("SELECT status FROM machine_sessions WHERE id=9").get().status, "active");
    db.close();
});

test("Carga de promoción retirable modifica su cartera, nunca Balance", () => {
  const db = database();
  db.prepare("INSERT INTO clients VALUES (1,?,?,?,?)").run(100, 50, 25, 10);
  const client = db.prepare("SELECT * FROM clients WHERE id=1").get();
  updateClientWalletForFundLoad(db, client, "promotion_withdrawable",
    {promotionWithdrawable: 20});
  const actual = db.prepare("SELECT * FROM clients WHERE id=1").get();
  assert.equal(actual.promotion_withdrawable_balance, 20);
  assert.equal(actual.balance, 100);
  assert.equal(actual.promotion_balance, 50);
  assert.equal(actual.courtesy_balance, 10);
  db.close();
});
