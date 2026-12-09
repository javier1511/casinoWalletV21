import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import bcrypt from "bcryptjs";
import { insert, transactionId, configureSyntheticOperationsFixture, assertSyntheticDeposit } from "./helpers.mjs";
import { responseSignature, verifyRequest } from "../src/security/signedTransport.js";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-web-tests-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.SALES_REQUIRE_IDEMPOTENCY = "1";
process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED = "1";
process.env.NODE_ENV = "test";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "nonexistent.env");
const {
  default: db
} = await import("../src/database/db.js");
const {
  default: app
} = await import("../src/app.js");
const {
  default: commands
} = await import("../src/gateway/gatewayCommands.service.js");
const resolution = await import("../src/recovery/resolution.service.js");
const stamp = {
  created_date: "2026-10-20",
  created_time: "10:00:00",
  updated_date: "2026-10-20",
  updated_time: "10:00:00"
};
const password = "SoloPruebas-no-es-una-clave-real-123!";
const users = ["adminA", "adminB", "cajero"].map((username, index) => insert(db, "users", {
  username,
  password: bcrypt.hashSync(password, 4),
  role: index < 2 ? "admin" : "user",
  ...stamp
}));
configureSyntheticOperationsFixture(db,users[0]);
const businessDay = insert(db, "business_days", {
  business_date: "2026-10-20",
  opening_time: "09:00:00",
  status: "open",
  opened_by_user_id: users[0],
  ...stamp
});
const cashierSession = insert(db, "cashier_sessions", {
  user_id: users[2],
  business_day_id: businessDay,
  opening_time: "10:00:00",
  status: "open",
  ...stamp
});
const replacementCashierSession = insert(db, "cashier_sessions", {
  user_id: users[0],
  business_day_id: businessDay,
  opening_time: "10:10:00",
  status: "open",
  ...stamp
});
let serial = 0;
function client() {
  serial++;
  return insert(db, "clients", {
    nombre: "PRUEBA",
    primer_apellido: "MÓVIL",
    celular: "test-" + serial,
    curp: "test-" + serial,
    nacimiento: "1990-01-01",
    genero: "M",
    registro: "2026-10-20",
    hora: "10:00:00",
    card_uid: serial.toString(16).padStart(8, "0"),
    balance: 0,
    ...stamp
  });
}
const customer = client();
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
async function request(route, {
  method = "GET",
  data,
  auth,
  headers = {}
} = {}) {
  const response = await fetch(origin + "/api" + route, {
    method,
    headers: {
      "content-type": "application/json",
      ...(auth ? {
        cookie: auth.cookie,
        "x-csrf-token": auth.csrf
      } : {}),
      ...headers
    },
    ...(data === undefined ? {} : {
      body: JSON.stringify(data)
    })
  });
  return {
    status: response.status,
    body: await response.json(),
    response
  };
}
async function login(index) {
  const r = await request("/auth/signin", {
    method: "POST",
    data: {
      username: ["adminA", "adminB", "cajero"][index],
      password
    }
  });
  assert.equal(r.status, 200);
  return {
    cookie: r.response.headers.get("set-cookie").split(", ").find(v => v.startsWith("cw_session=") && !v.startsWith("cw_session=;"))?.split(";")[0] || r.response.headers.getSetCookie().at(-1).split(";")[0],
    csrf: r.body.csrfToken,
    body: r.body,
    cookieHeader: r.response.headers.getSetCookie().at(-1)
  };
}
let admin = await login(0);
const second = await login(1),
  cashier = await login(2);
async function reauth(auth) {
  return request("/auth/reauthenticate", {
    method: "POST",
    auth,
    data: {
      adminPassword: password
    }
  });
}
function saleBody() {
  return {
    business_day_id: businessDay,
    cashier_session_id: cashierSession,
    user_id: users[2],
    client_id: customer,
    nombre: "PRUEBA",
    primer_apellido: "MÓVIL",
    card_uid: "00000001",
    business_date: "2026-10-20",
    client_register_date: "2026-10-20",
    client_birth_date: "1990-01-01",
    client_gender: "M",
    usuario: "cajero",
    fecha_real: "2026-10-20",
    hora_real: "10:00:00",
    efectivo: 5500,
    pago: 0
  };
}
let sale;
test("login entrega cookie HttpOnly y CSRF, sin JWT en el body", () => {
  assert.ok(admin.cookie);
  assert.match(admin.cookieHeader, /HttpOnly/i);
  assert.match(admin.cookieHeader, /SameSite=Lax/i);
  assert.equal(admin.body.token, undefined);
  assert.equal(admin.body.user.role, "admin");
  assert.match(admin.csrf, /^[a-f0-9]{64}$/);
});
test("sesión por cookie y me", async () => {
  const r = await request("/auth/session", {
    auth: admin
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, users[0]);
});
test("petición sin sesión rechazada", async () => {
  assert.equal((await request("/recovery/sessions")).status, 401);
});
test("OCR IdentiFlow requiere una sesión válida y dos imágenes antes de consultar al proveedor", async () => {
  const previous = process.env.IDENTIFLOW_API_KEY;
  try {
    process.env.IDENTIFLOW_API_KEY = "ck_test_fixture_local";
    const anonymous = await request("/ocr", { method: "POST", data: {} });
    assert.equal(anonymous.status, 401);
    const deniedCashier = await request("/ocr", { method: "POST", auth: cashier, data: {} });
    assert.equal(deniedCashier.status, 403);
    const withoutImages = await request("/ocr", { method: "POST", auth: admin, data: {} });
    assert.equal(withoutImages.status, 400);
  } finally {
    if (previous === undefined) delete process.env.IDENTIFLOW_API_KEY;
    else process.env.IDENTIFLOW_API_KEY = previous;
  }
});
test("Bearer manual deshabilitado por defecto", async () => {
  assert.equal((await request("/recovery/sessions", {
    headers: {
      authorization: "Bearer prueba"
    }
  })).status, 401);
});
test("CSRF ausente impide cambiar contraseña", async () => {
  const r = await request("/auth/password", {
    method: "POST",
    auth: {
      ...admin,
      csrf: ""
    },
    data: {
      username: "ilegal",
      password
    }
  });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "CSRF_INVALID");
});
test("origen ajeno rechazado", async () => {
  const r = await request("/auth/signin", {
    method: "POST",
    headers: {
      origin: "https://sitio-ajeno.invalid"
    },
    data: {
      username: "adminA",
      password
    }
  });
  assert.equal(r.status, 403);
});
test("un cajero no puede crear una cuenta administrativa", async () => {
  assert.equal((await request("/auth/signup", {
    method: "POST",
    auth: cashier,
    data: {
      username: "otro",
      password,
      role: "admin"
    }
  })).status, 403);
});
test("admin crea usuario dentro de aplicación", async () => {
  assert.equal((await request("/auth/signup", {
    method: "POST",
    auth: admin,
    data: {
      username: "nuevo-cajero",
      password,
      role: "user"
    }
  })).status, 201);
});
test("signup requiere sesión de un administrador", async () => {
  const result = await request("/auth/signup", {
    method: "POST",
    data: { username: "intruso-prueba", password, role: "admin" }
  });
  assert.equal(result.status, 401);
});
test("admin registra cajero y vendedor sin cambiar roles de seguridad", async () => {
  for (const [role, expected] of [["cashier", "caja"], ["seller", "vendedor"]]) {
    const username = `prueba-${role}`;
    const result = await request("/auth/signup", {
      method: "POST", auth:admin,
      data: { username, password, role }
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const stored = db.prepare("SELECT role,cashier_type FROM users WHERE username=?").get(username);
    assert.deepEqual(stored, { role:"user", cashier_type: expected });
  }
});
test("primera autorización sensible exige contraseña", async () => {
  const r = await request("/auth/reauthenticate", {
    method: "POST",
    auth: admin,
    data: {}
  });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "REAUTH_REQUIRED");
});
test("autorización breve evita repetir contraseña", async () => {
  assert.equal((await reauth(admin)).status, 200);
  assert.equal((await request("/auth/reauthenticate", {
    method: "POST",
    auth: admin,
    data: {}
  })).status, 200);
});
test("venta exige clave idempotente", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    data: saleBody()
  });
  assert.equal(r.status, 400);
});
test("venta de $5,500 abona $5,087.50 a Balance y conserva la custodia informativa", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: {
      "idempotency-key": "0123456789abcdef-test-sale"
    },
    data: saleBody()
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  sale = r.body;
  assert.ok(sale.receipt.folio);
  assert.equal(db.prepare("SELECT efectivo FROM sales WHERE id = ?").get(sale.id).efectivo, 5500);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(customer).balance, 5087.50);
  assert.equal(db.prepare("SELECT amount FROM wallet_transactions WHERE reference = ?").get(`SALE:${sale.id}`).amount, 5087.50);
  assert.equal(sale.client.deposit_play_only_balance, 0);
  assert.deepEqual(db.prepare("SELECT credited_cents, play_only_cents FROM sale_deposit_breakdown WHERE sale_id = ?").get(sale.id), {
    credited_cents: 508750, play_only_cents: null
  });
  assertSyntheticDeposit(sale.receipt.deposit, {
    gross: 5500,
    base: 4125,
    reserve: 412.50,
    custody: 3712.50,
    credited: 5087.50,
  });
  assert.equal(sale.receipt.businessDate, "2026-10-20");
});
test("reintento devuelve mismo folio sin duplicar saldo ni venta", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: {
      "idempotency-key": "0123456789abcdef-test-sale"
    },
    data: saleBody()
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.receipt.folio, sale.receipt.folio);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sales").get().n, 1);
  assert.deepEqual(r.body.receipt.deposit, sale.receipt.deposit);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sale_deposit_breakdown").get().n, 1);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(customer).balance, 5087.50);
  assert.equal(r.body.client.deposit_play_only_balance, 0);
});
test("misma clave con importe cambiado es rechazada", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: {
      "idempotency-key": "0123456789abcdef-test-sale"
    },
    data: {
      ...saleBody(),
      efectivo: 200
    }
  });
  assert.equal(r.status, 409);
});
test("reposición y depósito de $1,000 registran la tarjeta nueva y abonan $925 retirables", async () => {
  const replacementClient = client();
  const oldCard = db.prepare("SELECT card_uid FROM clients WHERE id = ?").get(replacementClient).card_uid;
  const newCard = "AABB1025";
  const data = {
    ...saleBody(),
    cashier_session_id: replacementCashierSession,
    user_id: users[0],
    usuario: "adminA",
    client_id: replacementClient,
    card_uid: oldCard,
    efectivo: 1000,
    reposicion_tarjeta: 25,
    replacement_card_uid: newCard
  };
  const submit = (auth, body = data) => request("/sales/card-replacement", {
    method: "POST",
    auth,
    headers: { "idempotency-key": "test-deposit-and-replacement" },
    data: body
  });

  const coldAdmin = await login(0);
  // La política de sesión exclusiva revoca la cookie anterior al volver a entrar.
  assert.equal((await request("/auth/session", { auth: admin })).status, 401);
  admin = coldAdmin;
  assert.equal((await submit(cashier)).status, 403);
  assert.equal((await submit(coldAdmin)).body.code, "REAUTH_REQUIRED");
  assert.equal((await submit(coldAdmin, { ...data, replacement_card_uid: undefined })).status, 400);
  assert.equal((await reauth(coldAdmin)).status, 200);
  const duplicate = await submit(coldAdmin, { ...data, replacement_card_uid: "00000001" });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, "CARD_REPLACEMENT_DUPLICATE_UID");
  assert.equal(duplicate.body.saleCommitted, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM sales WHERE client_id = ?").get(replacementClient).total, 0);
  assert.deepEqual(db.prepare("SELECT card_uid, balance FROM clients WHERE id = ?").get(replacementClient), {
    card_uid: oldCard,
    balance: 0
  });

  const accepted = await submit(coldAdmin);
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assertSyntheticDeposit(accepted.body.receipt.deposit, { gross: 1000, base: 750, reserve: 75, custody: 675, credited: 925 });
  assert.equal(accepted.body.receipt.amounts.reposicion_tarjeta, 25);
  assert.equal(accepted.body.receipt.cardUid, newCard);
  assert.equal(accepted.body.receipt.cardEnding, "1025");
  assert.equal(accepted.body.receipt.cashierOpeningTime, "10:10:00");
  assert.equal(accepted.body.client.card_uid, newCard);
  assert.equal(accepted.body.client.balance, 925);
  assert.equal(accepted.body.client.deposit_play_only_balance, 0);
  assert.equal(db.prepare("SELECT reposicion_tarjeta FROM sales WHERE id = ?").get(accepted.body.id).reposicion_tarjeta, 25);
  const replay = await submit(coldAdmin);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.receipt.folio, accepted.body.receipt.folio);
  assert.equal(replay.body.receipt.cardUid, newCard);
  assert.deepEqual(db.prepare("SELECT amount FROM wallet_transactions WHERE reference = ?").all(`SALE:${accepted.body.id}`), [
    { amount: 925 }
  ]);
  const events = db.prepare("SELECT detail_json FROM security_events WHERE client_id = ? AND event_type = 'card_replaced'").all(replacementClient);
  assert.deepEqual(events.map(event => JSON.parse(event.detail_json)), [{ saleId: accepted.body.id }]);
});
test("solo reposición genera comprobante de ingreso sin movimientos de cartera ni depósito", async () => {
  const replacementClient = client();
  const oldCard = db.prepare("SELECT card_uid FROM clients WHERE id = ?").get(replacementClient).card_uid;
  assert.equal((await reauth(admin)).status, 200);
  const result = await request("/sales/card-replacement", {
    method: "POST",
    auth: admin,
    headers: { "idempotency-key": "test-replacement-income-only" },
    data: {
      ...saleBody(),
      cashier_session_id: replacementCashierSession,
      user_id: users[0],
      usuario: "adminA",
      client_id: replacementClient,
      card_uid: oldCard,
      efectivo: 0,
      reposicion_tarjeta: 25,
      replacement_card_uid: "AABB2025"
    }
  });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.receipt.amounts.reposicion_tarjeta, 25);
  assert.equal(result.body.receipt.deposit, undefined);
  assert.equal(result.body.automaticPromotions, null);
  assert.equal(result.body.client.balance, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM wallet_transactions WHERE client_id = ?").get(replacementClient).total, 0);

  const cancelled = await request(`/sales/${result.body.id}`, {
    method: "PUT",
    auth: admin,
    data: {
      cancelled_date: "2026-10-20",
      cancelled_time: "10:25:00",
      cancellation_reason: "Cancelación del ingreso por reposición"
    }
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(db.prepare("SELECT status FROM sales WHERE id = ?").get(result.body.id).status, "cancelled");
  assert.equal(db.prepare("SELECT card_uid FROM clients WHERE id = ?").get(replacementClient).card_uid, "AABB2025");
});
test("comprobante consultable por venta sin mutar contabilidad", async () => {
  const r = await request(`/sales/${sale.id}/receipt`, {
    auth: cashier
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.folio, sale.receipt.folio);
  assert.equal(r.body.data.cardUid, saleBody().card_uid);
  assert.equal(r.body.data.cellphone, undefined);
  const before = db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get();
  const pdf = await fetch(`${origin}/api/sales/${sale.id}/receipt/pdf`, { headers: { cookie: cashier.cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition"), /attachment;.*\.pdf/);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  const document = bytes.toString("latin1");
  assert.equal((document.match(/\/Type \/Page\b/g) ?? []).length, 1);
  // El comprobante estructurado de nueva operación incorpora el logotipo,
  // manteniendo el formato térmico de 80 mm y una sola página.
  assert.match(document, /\/Subtype \/Image\b/);
  const mediaBox = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(document);
  assert.ok(mediaBox);
  assert.ok(Math.abs(Number(mediaBox[1]) - 80 * 72 / 25.4) < 0.01);
  const inline = await fetch(`${origin}/api/sales/${sale.id}/receipt/pdf?inline=1`, { headers: { cookie: cashier.cookie } });
  assert.equal(inline.status, 200);
  assert.equal(inline.headers.get("content-type"), "application/pdf");
  assert.match(inline.headers.get("content-disposition"), /^inline;.*\.pdf/);
  assert.equal(Buffer.from(await inline.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  assert.equal(db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get(), before);
});
test("comprobante recuperable por clave tras perder respuesta", async () => {
  assert.equal((await request('/sales/requests/0123456789abcdef-test-sale', {
    auth: cashier
  })).body.data.folio, sale.receipt.folio);
});
test("el PDF del reporte diario abre en el visor con la sesión y valida el periodo", async () => {
  const route = "/dailyReport/pdf";
  assert.equal((await request(route)).status, 401);
  assert.equal((await request(`${route}?startDate=2026-10-21&endDate=2026-10-20`, { auth: admin })).status, 400);
  const deniedPdf = await fetch(`${origin}/api${route}?startDate=2026-10-20&endDate=2026-10-20`, {
    headers: { cookie: cashier.cookie },
  });
  assert.equal(deniedPdf.status, 403);
  const pdf = await fetch(`${origin}/api${route}?startDate=2026-10-20&endDate=2026-10-20`, {
    headers: { cookie: admin.cookie },
  });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition"), /^inline;.*\.pdf/);
  assert.match(pdf.headers.get("cache-control"), /no-store/);
  const document = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
  assert.ok(document.startsWith("%PDF-"));
  assert.equal((document.match(/\/Type \/Page\b/g) ?? []).length, 1);
});
test("otro cajero no ve comprobante ajeno", async () => {
  const u = await request('/auth/signin', {
    method: 'POST',
    data: {
      username: 'nuevo-cajero',
      password
    }
  });
  const auth = {
    cookie: u.response.headers.getSetCookie().at(-1).split(';')[0],
    csrf: u.body.csrfToken
  };
  assert.equal((await request(`/sales/${sale.id}/receipt`, {
    auth
  })).status, 404);
  assert.equal((await request(`/sales/${sale.id}/receipt/pdf?inline=1`, { auth })).status, 404);
});
test("la cancelación revierte lo acreditado y el recibo conserva el desglose", async () => {
  assert.equal((await reauth(cashier)).status, 200);
  const cancellation = await request(`/sales/${sale.id}`, {
    method: "PUT",
    auth: cashier,
    data: {
      cancelled_date: "2026-10-20",
      cancelled_time: "10:15:00",
      cancellation_reason: "Prueba de reversión del depósito"
    }
  });
  assert.equal(cancellation.status, 200, JSON.stringify(cancellation.body));
  assert.equal(cancellation.body.reversedWalletChanges.balance, -5087.50);
  assert.equal(cancellation.body.client.deposit_play_only_balance, 0);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(customer).balance, 0);
  const r = await request(`/sales/${sale.id}/receipt`, {
    auth: cashier
  });
  assert.equal(r.body.data.currentStatus, "cancelled");
  assert.equal(r.body.data.status, "active");
  assert.deepEqual(r.body.data.deposit, sale.receipt.deposit);
});
test("depósito mixto de $4,500 permite retirar los $4,162.50 abonados", async () => {
  const depositClient = client();
  const cardUid = db.prepare("SELECT card_uid FROM clients WHERE id = ?").pluck().get(depositClient);
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: { "idempotency-key": "test-mixed-4500-deposit" },
    data: { ...saleBody(), client_id: depositClient, card_uid: cardUid, efectivo: 2000, tarjeta: 1500, dolares: 1000 }
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assertSyntheticDeposit(r.body.receipt.deposit, { gross: 4500, base: 3375, reserve: 337.50, custody: 3037.50, credited: 4162.50 });
  assert.equal(r.body.client.balance, 4162.50);
  assert.equal(r.body.client.deposit_play_only_balance, 0);
  const withdraw = (amount, key) => request("/sales", {
    method: "POST", auth: cashier, headers: { "idempotency-key": key },
    data: { ...saleBody(), client_id: depositClient, card_uid: cardUid, efectivo: 0, pago: amount, pago_balance: amount },
  });
  assert.equal((await withdraw(4162.51, "test-block-excess-deposit-payout")).status, 409);
  const payout = await withdraw(4162.50, "test-pay-withdrawable-deposit");
  assert.equal(payout.status, 201, JSON.stringify(payout.body));
  assert.equal(payout.body.client.balance, 0);
  assert.equal(payout.body.client.deposit_play_only_balance, 0);
});
test("las cancelaciones históricas respetan el saldo abonado con o sin desglose previo", async () => {
  for (const [hasBreakdown, originalCredit, creditedCents, playOnlyCents] of [
    [true, 3037.50, null, null],
    [true, 4162.50, 416250, null],
    [true, 3037.50, 416250, 112500],
    [false, 4500, null, null],
  ]) {
    const depositClient = client();
    const cardUid = db.prepare("SELECT card_uid FROM clients WHERE id = ?").pluck().get(depositClient);
    const legacySale = insert(db, "sales", {
      ...saleBody(), client_id: depositClient, card_uid: cardUid, efectivo: 4500, ...stamp
    });
    db.prepare("UPDATE clients SET balance = ? WHERE id = ?").run(originalCredit, depositClient);
    if (hasBreakdown) {
      db.prepare(`
        INSERT INTO sale_deposit_breakdown (sale_id, gross_cents, base_cents, reserve_cents, custody_cents, credited_cents, play_only_cents)
        VALUES (?, 450000, 337500, 33750, 303750, ?, ?)
      `).run(legacySale, creditedCents, playOnlyCents);
    }
    const cancellation = await request(`/sales/${legacySale}`, {
      method: "PUT",
      auth: cashier,
      data: { cancelled_date: "2026-10-20", cancelled_time: "10:16:00", cancellation_reason: "Prueba de reversión histórica" }
    });
    assert.equal(cancellation.status, 200, JSON.stringify(cancellation.body));
    assert.equal(cancellation.body.reversedWalletChanges.balance, -originalCredit);
    assert.equal(cancellation.body.client.deposit_play_only_balance, 0);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id = ?").pluck().get(depositClient), 0);
  }
});
test("importe con más de dos decimales se rechaza sin venta", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: {
      "idempotency-key": "key-invalid-decimal-123"
    },
    data: {
      ...saleBody(),
      efectivo: 100.001
    }
  });
  assert.equal(r.status, 400);
});
test("comprobante usa identidad del cliente y cajero de SQLite, no nombres falsos del formulario", async () => {
  const r = await request("/sales", {
    method: "POST",
    auth: cashier,
    headers: {
      "idempotency-key": "key-server-identity-123"
    },
    data: {
      ...saleBody(),
      nombre: "NOMBRE FALSO",
      usuario: "OTRO CAJERO"
    }
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.receipt.customer, "PRUEBA MÓVIL");
  assert.equal(r.body.receipt.cashier, "cajero");
});

// Gateway HTTP/HMAC simulado, sin motor SAS ni hardware.
const gatewaySecret = "test-hmac-" + "a".repeat(48);
let quarantineCalls = 0,
  offline = false;
const gateway = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  try {
    verifyRequest(gatewaySecret, req.headers, req.method, req.url, body);
    if (offline) {
      res.destroy();
      return;
    }
    assert.equal(req.url, "/api/recovery/quarantine");
    quarantineCalls++;
    const input = JSON.parse(body),
      data = {
        ok: true,
        data: {
          ...input,
          storeId: "test-store",
          quarantined: true,
          futureDispatchBlocked: true
        }
      };
    const text = JSON.stringify(data);
    res.writeHead(200, {
      "content-type": "application/json",
      "x-gateway-response-signature": responseSignature(gatewaySecret, req.headers['x-gateway-nonce'], 200, text)
    });
    res.end(text);
  } catch (error) {
    res.writeHead(500);
    res.end(JSON.stringify({
      message: error.message
    }));
  }
});
await new Promise(resolve => gateway.listen(0, "127.0.0.1", resolve));
process.env.GATEWAY_KEYS_JSON = JSON.stringify({
  "resolution-device": gatewaySecret
});
process.env.GATEWAY_URLS_JSON = JSON.stringify({
  "resolution-device": `http://127.0.0.1:${gateway.address().port}`
});
const gid = insert(db, "gateways", {
  device_id: "resolution-device",
  name: "Test",
  authorization_status: "authorized",
  connection_status: "online",
  ...stamp
});
let fixtureCount = 0;
function resolutionFixture() {
  fixtureCount++;
  const cid = client();
  db.prepare("UPDATE clients SET balance=100 WHERE id=?").run(cid);
  const fixtureGateway = fixtureCount === 1 ? gid : insert(db, "gateways", {
    device_id: "resolution-device-" + fixtureCount,
    name: "Test",
    authorization_status: "authorized",
    connection_status: "online",
    ...stamp
  });
  const device = fixtureCount === 1 ? "resolution-device" : "resolution-device-" + fixtureCount;
  process.env.GATEWAY_KEYS_JSON = JSON.stringify({
    ...JSON.parse(process.env.GATEWAY_KEYS_JSON),
    [device]: gatewaySecret
  });
  process.env.GATEWAY_URLS_JSON = JSON.stringify({
    ...JSON.parse(process.env.GATEWAY_URLS_JSON),
    [device]: `http://127.0.0.1:${gateway.address().port}`
  });
  const mid = insert(db, "machines", {
    gateway_id: fixtureGateway,
    machine_code: "RES-" + fixtureCount,
    status: "connected",
    denomination: .05,
    ...stamp
  });
  const created = new Date().toISOString();
  const sid = insert(db, "machine_sessions", {
    machine_id: mid,
    client_id: cid,
    card_uid: db.prepare("SELECT card_uid FROM clients WHERE id=?").get(cid).card_uid,
    business_date: "2026-10-20",
    status: "active",
    initial_balance: 100,
    denomination: .05,
    started_date: "2026-10-20",
    started_time: "10:00:00",
    created_at: created,
    ...stamp
  });
  const cmd = insert(db, "gateway_commands", {
    gateway_id: fixtureGateway,
    command: "SAS_CREDIT_TRANSFER",
    status: "processing",
    ...stamp
  });
  const load = insert(db, "machine_fund_loads", {
    machine_session_id: sid,
    machine_id: mid,
    gateway_id: fixtureGateway,
    client_id: cid,
    requested_amount: 100,
    balance_amount: 100,
    status: "processing",
    gateway_command_id: cmd,
    requested_date: "2026-10-20",
    requested_time: "10:00:00",
    ...stamp
  });
  const tx = transactionId();
  db.prepare("UPDATE gateway_commands SET payload=? WHERE id=?").run(JSON.stringify({
    fundLoadId: load,
    machineSessionId: sid,
    machineId: mid,
    clientId: cid,
    sasTransactionId: tx,
    sessionCreatedAt: created,
    backendInstanceId: db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value,
    requestedAmount: 100
  }), cmd);
  db.prepare("INSERT INTO financial_recoveries(id,session_id,session_created_at,machine_id,client_id,business_date,status,requested_by,reason,attempts,created_at,updated_at) VALUES (?,?,?,?,?,?,'needs_review',?,? ,1,?,?)").run("job-" + sid, sid, created, mid, cid, "2026-10-20", users[0], "Caso de laboratorio", created, created);
  return {
    sid,
    cid,
    mid,
    cmd,
    load,
    tx,
    gid: fixtureGateway
  };
}
const evidence = {
  creditZeroVerified: true,
  noInterveningPlayOrWithdrawal: true,
  acceptUncertainOutcome: true
};
let case1, proposal;
test("opciones de resolución incluyen expediente sin datos inventados", () => {
  case1 = resolutionFixture();
  const o = resolution.resolutionOptions(case1.sid);
  assert.equal(o.allowed, true);
  assert.equal(o.preview.transactionId, case1.tx);
});
test("sin comprobación física no se crea resolución", () => {
  assert.throws(() => resolution.proposeResolution(case1.sid, users[0], {}), /PHYSICAL_ATTESTATIONS_REQUIRED/);
});
test("primer administrador propone sin tocar saldos", () => {
  proposal = resolution.proposeResolution(case1.sid, users[0], evidence);
  assert.equal(proposal.status, "pending_approval");
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(case1.cid).balance, 100);
});
test("mismo administrador no aprueba su decisión", async () => {
  await assert.rejects(resolution.approveResolution(proposal.id, users[0], evidence), /INDEPENDENT_ADMIN_REQUIRED/);
});
test("segundo administrador ejecuta cierre auditado, sin SAS de dinero ni nuevo abono", async () => {
  const r = await resolution.approveResolution(proposal.id, users[1], evidence);
  assert.equal(r.transferOutcome, "unproven");
  assert.equal(r.financialMutation, false);
  assert.equal(db.prepare("SELECT status,business_date FROM machine_sessions WHERE id=?").get(case1.sid).status, "cancelled");
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(case1.cid).balance, 100);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE machine_session_id=?").get(case1.sid).n, 0);
  assert.equal(quarantineCalls, 1);
});
test("repetir aprobación no vuelve a ejecutar", async () => {
  await resolution.approveResolution(proposal.id, users[1], evidence);
  assert.equal(quarantineCalls, 1);
});
test("confirmación tardía no puede contabilizar operación resuelta por excepción", () => {
  assert.throws(() => commands.completeCommand(case1.cmd, case1.gid, {
    result: {
      machineReference: case1.tx
    }
  }), /COMMAND_ADMINISTRATIVELY_QUARANTINED/);
});
test("cambio de saldo entre revisiones invalida resolución", async () => {
  const c = resolutionFixture();
  const p = resolution.proposeResolution(c.sid, users[0], evidence);
  db.prepare("UPDATE clients SET balance=200 WHERE id=?").run(c.cid);
  await assert.rejects(resolution.approveResolution(p.id, users[1], evidence), /RESOLUTION_SNAPSHOT_CHANGED/);
});
test("gateway inaccesible conserva sesión y saldo", async () => {
  const c = resolutionFixture();
  const p = resolution.proposeResolution(c.sid, users[0], evidence);
  offline = true;
  try {
    await assert.rejects(resolution.approveResolution(p.id, users[1], evidence));
  } finally {
    offline = false;
  }
  assert.equal(db.prepare("SELECT status FROM machine_sessions WHERE id=?").get(c.sid).status, "active");
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(c.cid).balance, 100);
});
test("doble aprobación concurrente tiene un único ejecutor", async () => {
  const c = resolutionFixture();
  const p = resolution.proposeResolution(c.sid, users[0], evidence);
  const before = quarantineCalls;
  const result = await Promise.allSettled([resolution.approveResolution(p.id, users[1], evidence), resolution.approveResolution(p.id, users[1], evidence)]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(quarantineCalls, before + 1);
});
test("política deshabilitada impide propuesta excepcional", () => {
  process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED = "0";
  try {
    assert.throws(() => resolution.proposeResolution(case1.sid, users[0], evidence), /EXCEPTIONAL_POLICY_DISABLED/);
  } finally {
    process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED = "1";
  }
});
test("cajero no puede ejecutar resolución excepcional", async () => {
  const r = await request(`/recovery/sessions/${case1.sid}/resolutions`, {
    method: "POST",
    auth: cashier,
    data: evidence
  });
  assert.equal(r.status, 403);
});
test("propuesta desactualizada puede renovarse con auditoría y nueva doble revisión", async () => {
  const c = resolutionFixture();
  const p = resolution.proposeResolution(c.sid, users[0], evidence);
  db.prepare("UPDATE clients SET balance=150 WHERE id=?").run(c.cid);
  assert.equal(resolution.resolutionOptions(c.sid).existing[0].snapshotChanged, true);
  const renewed = resolution.proposeResolution(c.sid, users[1], evidence);
  assert.equal(renewed.id, p.id);
  await assert.rejects(resolution.approveResolution(p.id, users[1], evidence), /INDEPENDENT_ADMIN_REQUIRED/);
  const done = await resolution.approveResolution(p.id, users[0], evidence);
  assert.equal(done.financialMutation, false);
  assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").get(c.cid).balance, 150);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM exceptional_resolution_events WHERE resolution_id=? AND event_type='proposal_refreshed'").get(p.id).n, 1);
});
test("cambio de contraseña desde Mi cuenta mantiene acceso y revoca cookie anterior", async () => {
  const r = await request("/auth/signin", {
    method: "POST",
    data: {
      username: "nuevo-cajero",
      password
    }
  });
  const auth = {
    cookie: r.response.headers.getSetCookie().at(-1).split(";")[0],
    csrf: r.body.csrfToken
  };
  const changed = await request("/auth/password", {
    method: "POST",
    auth,
    data: {
      currentPassword: password,
      newPassword: "NuevaClave-Propia12345!"
    }
  });
  assert.equal(changed.status, 200);
  const updated = {
    cookie: changed.response.headers.getSetCookie().at(-1).split(";")[0],
    csrf: changed.body.csrfToken
  };
  assert.equal((await request("/auth/session", {
    auth
  })).status, 401);
  assert.equal((await request("/auth/session", {
    auth: updated
  })).status, 200);
});
test("sesión expirada por inactividad se rechaza", async () => {
  const a = await login(1);
  db.prepare("UPDATE web_sessions SET idle_expires_at=? WHERE user_id=?").run(Date.now() - 1000, users[1]);
  assert.equal((await request("/auth/session", {
    auth: a
  })).status, 401);
});
test("cambiar contraseña revoca sesión aunque exista cookie", async () => {
  const a = await login(0);
  db.prepare("UPDATE users SET password=? WHERE id=?").run(bcrypt.hashSync("NuevaClaveSoloTest99!", 4), users[0]);
  assert.equal((await request("/auth/session", {
    auth: a
  })).status, 401);
});
test("logout revoca cookie sin afectar otros usuarios", async () => {
  const a = await login(2);
  assert.equal((await request("/auth/signout", {
    method: "POST",
    auth: a,
    data: {}
  })).status, 200);
  assert.equal((await request("/auth/session", {
    auth: a
  })).status, 401);
});
test("integridad y claves foráneas tras todas las operaciones", () => {
  assert.equal(db.pragma("integrity_check", {
    simple: true
  }), "ok");
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => gateway.close(resolve));
  db.close();
  fs.rmSync(directory, {
    recursive: true,
    force: true
  });
});
