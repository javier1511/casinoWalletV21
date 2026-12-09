import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-fiscal-config-"));
Object.assign(process.env, {
    CASINO_FINANCIAL_TEST: "1",
    CASINO_DB_PATH: path.join(directory, "production.sqlite"),
    DOTENV_CONFIG_PATH: path.join(directory, "absent.env"),
    JWT_SECRET: "prueba-fiscal-aislada-sin-credenciales-reales",
    NODE_ENV: "test",
});

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { percentBps } = await import("../src/fiscal/fiscalCalculation.engine.js");
const { receiptText } = await import("../src/utils/receiptPaper.js");

const password = "Fiscal-Prueba-Aislada-2026!";
const DAY_1 = "2026-11-10";
const DAY_2 = "2026-11-11";
const stamp = {
    created_date: DAY_1,
    created_time: "10:00:00",
    updated_date: DAY_1,
    updated_time: "10:00:00",
};

const users = Object.fromEntries(
    ["admin", "superadmin", "auditor", "user", "moderator", "marketing", "systems"].map((role) => [
        role,
        insert(db, "users", {
            username: role,
            role,
            password: bcrypt.hashSync(password, 4),
            ...stamp,
        }),
    ]),
);

const clientA = insert(db, "clients", {
    nombre: "JUAN",
    primer_apellido: "PEREZ",
    segundo_apellido: "FISCAL",
    celular: "8341112233",
    curp: "PEFJ900101HTMRRN01",
    nacimiento: "1990-01-01",
    genero: "M",
    registro: DAY_1,
    hora: "10:00:00",
    card_uid: "AA11BB22",
    balance: 0,
    ...stamp,
});

const clientB = insert(db, "clients", {
    nombre: "MARIA",
    primer_apellido: "GOMEZ",
    segundo_apellido: "PRUEBA",
    celular: "8342223344",
    curp: "GOMM920202MTMRRN02",
    nacimiento: "1992-02-02",
    genero: "F",
    registro: DAY_1,
    hora: "10:00:00",
    card_uid: "CC33DD44",
    balance: 0,
    ...stamp,
});

const gatewayId = insert(db, "gateways", {
    device_id: "gw-fiscal-01",
    name: "Gateway Fiscal 01",
    mac: "AA:BB:CC:DD:EE:01",
    hostname: "gw-fiscal-01",
    authorization_status: "authorized",
    connection_status: "online",
    ...stamp,
});
const machineId = insert(db, "machines", {
    machine_code: "M-FISC-001",
    name: "Maquina Fiscal 01",
    serial_number: "M-FISC-001",
    gateway_id: gatewayId,
    status: "connected",
    denomination: 1,
    zone: "Sala Principal",
    ...stamp,
});

function openBusinessDay(date, userId = users.admin) {
    db.prepare("UPDATE cashier_sessions SET status = 'closed' WHERE status = 'open'").run();
    db.prepare("UPDATE business_days SET status = 'closed' WHERE status = 'open'").run();
    const businessDayId = insert(db, "business_days", {
        business_date: date,
        opening_time: "09:00:00",
        status: "open",
        opened_by_user_id: userId,
        ...stamp,
        created_date: date,
        updated_date: date,
    });
    const cashierSessionId = insert(db, "cashier_sessions", {
        user_id: userId,
        business_day_id: businessDayId,
        opening_time: "09:05:00",
        status: "open",
        ...stamp,
        created_date: date,
        updated_date: date,
    });
    return { businessDayId, cashierSessionId };
}

let day1Ops = openBusinessDay(DAY_1, users.admin);

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

async function api(route, { method = "GET", auth, body, headers = {} } = {}) {
    const response = await fetch(`${origin}/api${route}`, {
        method,
        headers: {
            ...(auth ? { cookie: auth.cookie, "x-csrf-token": auth.csrfToken } : {}),
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
    });
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
        return { status: response.status, body: await response.json(), headers: response.headers };
    }
    return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()), headers: response.headers };
}

async function signIn(username) {
    const res = await api("/auth/signin", { method: "POST", body: { username, password } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const cookie = res.headers.getSetCookie().at(-1).split(";")[0];
    return { cookie, csrfToken: res.body.csrfToken };
}

async function reauth(auth) {
    const res = await api("/auth/reauthenticate", { method: "POST", auth, body: { adminPassword: password } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
}

let saleKeyCounter = 0;
function salePayload({ clientId, cardUid, ops, date, amounts = {}, extra = {} }) {
    saleKeyCounter += 1;
    return {
        headers: { "Idempotency-Key": `fiscal-test-key-${saleKeyCounter}-${Date.now()}` },
        body: {
            client_id: clientId,
            business_day_id: ops.businessDayId,
            cashier_session_id: ops.cashierSessionId,
            user_id: users.admin,
            nombre: clientId === clientA ? "JUAN" : "MARIA",
            primer_apellido: clientId === clientA ? "PEREZ" : "GOMEZ",
            segundo_apellido: "PRUEBA",
            client_gender: "M",
            client_register_date: DAY_1,
            client_birth_date: "1990-01-01",
            card_uid: cardUid,
            business_date: date,
            fecha_real: date,
            hora_real: "12:00:00",
            hora_transaccion: "12:00:00",
            fondo: 0,
            efectivo: 0,
            tarjeta: 0,
            dolares: 0,
            promocion: 0,
            cortesia: 0,
            pago: 0,
            pago_balance: 0,
            pago_promotion_withdrawable: 0,
            pago_courtesy: 0,
            jackpot: 0,
            usuario: "admin",
            ...amounts,
            ...extra,
        },
    };
}

const sessions = {};
for (const role of Object.keys(users)) {
    sessions[role] = await signIn(role);
}

test("1. Motor de redondeo en centavos y estado inicial limpio (sin activación automática)", async () => {
    // Redondeo half-up exacto en centavos enteros
    assert.equal(percentBps(10001, 100), 100); // $100.01 * 1% = $1.0001 -> $1.00
    assert.equal(percentBps(10050, 100), 101); // $100.50 * 1% = $1.005 -> $1.01
    assert.equal(percentBps(3333, 600), 200);  // $33.33 * 6% = $1.9998 -> $2.00
    assert.equal(percentBps(100000, 1000), 10000); // $1,000 * 10% = $100.00
    assert.equal(percentBps(500000, 100), 5000);   // $5,000 * 1% = $50.00
    assert.equal(percentBps(500000, 600), 30000);  // $5,000 * 6% = $300.00

    const active = await api("/fiscal/active", { auth: sessions.admin });
    assert.equal(active.status, 200);
    assert.equal(active.body.data.fiscalProfile, null);
    assert.equal(active.body.data.commercialPolicy, null);

    // Cajero también puede consultar estado activo y deposit-preview, pero NO administrar perfiles
    assert.equal((await api("/fiscal/active", { auth: sessions.user })).status, 200);
    assert.equal((await api("/fiscal/profiles", { auth: sessions.user })).status, 403);
    assert.equal((await api("/fiscal/profiles")).status, 401);
});

test("2. Matriz estricta de permisos por rol (admin, superadmin, auditor y roles operativos)", async () => {
    for (const deniedRole of ["user", "moderator", "marketing", "systems", "auditor"]) {
        assert.equal((await api("/fiscal/profiles", { auth: sessions[deniedRole] })).status, 403, `${deniedRole} /profiles`);
        assert.equal((await api("/fiscal/commercial-policies", { auth: sessions[deniedRole] })).status, 403, `${deniedRole} /commercial-policies`);
        assert.equal((await api("/fiscal/deductions", { auth: sessions[deniedRole] })).status, 403, `${deniedRole} /deductions`);
        assert.equal((await api("/fiscal/simulate", { method: "POST", auth: sessions[deniedRole], body: {} })).status, 403, `${deniedRole} /simulate`);
        assert.equal((await api("/fiscal/history", { auth: sessions[deniedRole] })).status, 403, `${deniedRole} /history`);
        assert.equal((await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_1}`, { auth: sessions[deniedRole] })).status, 403, `${deniedRole} /report A`);
    }
    assert.equal((await api("/fiscal/profiles", { auth: sessions.admin })).status, 200);
    assert.equal((await api("/fiscal/profiles", { auth: sessions.superadmin })).status, 200);
    assert.equal((await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_1}`, { auth: sessions.admin })).status, 200);
    // Superadmin no lee reporte fiscal directo de A; lo consulta desde B (/audit/production/fiscal/report)
    assert.equal((await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_1}`, { auth: sessions.superadmin })).status, 403);
});

test("3. Política comercial de acreditación 0%, personalizada y concurrencia de huella", async () => {
    // Crear borrador de reserva comercial 0%
    const draftZeroRes = await api("/fiscal/commercial-policies", {
        method: "POST",
        auth: sessions.admin,
        body: {
            template: "zero_reserve",
            valid_from_date: DAY_1,
            reason: "Prueba de acreditación 100% sin reserva comercial",
        },
    });
    assert.equal(draftZeroRes.status, 201, JSON.stringify(draftZeroRes.body));
    const policyZero = draftZeroRes.body.data;
    assert.equal(policyZero.status, "draft");
    assert.equal(policyZero.effective_reserve_bps, 0);

    // Crear un segundo borrador descartable y verificar que un borrador sin uso sí se puede eliminar
    const tempPolicy = await api("/fiscal/commercial-policies", {
        method: "POST",
        auth: sessions.admin,
        body: {
            code: "COM-TMP",
            name: "Borrador temporal 5%",
            valid_from_date: DAY_1,
            base_percent: 100,
            reserve_percent: 5,
            reason: "Prueba eliminación borrador",
        },
    });
    assert.equal(tempPolicy.status, 201);
    const delTemp = await api(`/fiscal/commercial-policies/${tempPolicy.body.data.id}`, {
        method: "DELETE",
        auth: sessions.admin,
        body: { reason: "No requerido" },
    });
    assert.equal(delTemp.status, 200);

    // Activar política 0% requiere reautenticación
    const noReauth = await api(`/fiscal/commercial-policies/${policyZero.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Activar reserva 0%" },
    });
    assert.equal(noReauth.status, 403);
    assert.equal(noReauth.body.code, "REAUTH_REQUIRED");

    await reauth(sessions.admin);
    const activatedZero = await api(`/fiscal/commercial-policies/${policyZero.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Activar acreditación sin reserva comercial" },
    });
    assert.equal(activatedZero.status, 200, JSON.stringify(activatedZero.body));
    assert.equal(activatedZero.body.data.status, "active");

    // La política comercial 0% por sí sola ya no habilita caja. Su cálculo se
    // conserva verificable en el simulador sin escritura ni fraude de retenciones.
    const simulated100 = await api("/fiscal/simulate", {
        method: "POST", auth: sessions.admin, body: { commercialDemoAmount: 100, commercialPolicyId: policyZero.id },
    });
    assert.equal(simulated100.status, 200);
    assert.equal(simulated100.body.data.commercialDemo.gross, 100);
    assert.equal(simulated100.body.data.commercialDemo.reserve, 0);
    assert.equal(simulated100.body.data.commercialDemo.credited, 100);
    const preview100 = await api("/sales/deposit-preview", {
        method: "POST",
        auth: sessions.admin,
        body: { efectivo: 100, business_date: DAY_1 },
    });
    assert.equal(preview100.status, 409, JSON.stringify(preview100.body));
    assert.equal(preview100.body.code, "OPERATION_CONFIGURATION_REQUIRED");

    // Registrar depósito de $100 con política 0%
    const req100 = salePayload({
        clientId: clientB,
        cardUid: "CC33DD44",
        ops: day1Ops,
        date: DAY_1,
        amounts: { efectivo: 100 },
    });
    const sale100 = await api("/sales", { method: "POST", auth: sessions.admin, ...req100 });
    assert.equal(sale100.status, 409, JSON.stringify(sale100.body));
    assert.equal(sale100.body.code, "OPERATION_CONFIGURATION_REQUIRED");
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(), 0);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id = ?").pluck().get(clientB), 0);
});

test("4. Ciclo de vida fiscal Tamaulipas 2026: separación sujeto obligado, depósito, premio, cancelación y vigencia v1->v2", async () => {
    // 4a. Rechaza configuración ilegal donde impuesto de operador intente retenerse al cliente
    const badProfile = await api("/fiscal/profiles", {
        method: "POST",
        auth: sessions.admin,
        body: {
            code: "BAD-OP",
            name: "Perfil inválido",
            entity_code: "MX-TAM",
            entity_name: "Tamaulipas",
            valid_from_date: DAY_1,
            withdrawal_rule_mode: "full_only",
            reason: "Prueba de rechazo",
            concepts: [{
                code: "ieps_mal",
                name: "IEPS cobrado al cliente",
                jurisdiction: "federal",
                taxpayer_role: "operator",
                event_type: "deposit",
                taxable_base_type: "gross_deposit",
                rate_bps: 5000,
                settlement_mode: "withheld_from_client",
                causation_moment: "deposit_receipt",
            }],
        },
    });
    assert.equal(badProfile.status, 400);
    assert.equal(badProfile.body.code, "FISCAL_OPERATOR_CONCEPT_MISCONFIGURED");

    // 4b. Crear borrador de referencia Tamaulipas 2026 (no activo por defecto)
    const refDraftRes = await api("/fiscal/profiles/reference-draft", {
        method: "POST",
        auth: sessions.admin,
        body: { valid_from_date: DAY_1 },
    });
    assert.equal(refDraftRes.status, 201, JSON.stringify(refDraftRes.body));
    const profileV1 = refDraftRes.body.data;
    assert.equal(profileV1.status, "draft");
    assert.equal(profileV1.fiscal_validated, false);
    assert.equal(profileV1.concepts.length, 5);
    assert.equal(profileV1.withdrawal_rule_mode, "full_only");

    // No permite activar sin validación fiscal
    await reauth(sessions.admin);
    const unvalidatedActivate = await api(`/fiscal/profiles/${profileV1.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Intento sin dictamen" },
    });
    assert.equal(unvalidatedActivate.status, 409);
    assert.equal(unvalidatedActivate.body.code, "FISCAL_VALIDATION_REQUIRED");

    // Validar y activar v1
    const validatedV1 = await api(`/fiscal/profiles/${profileV1.id}/validate`, {
        method: "POST",
        auth: sessions.admin,
        body: { validationReference: "DICTAMEN-TAM-2026-001", reason: "Revisión con asesor fiscal" },
    });
    assert.equal(validatedV1.status, 200);
    assert.equal(validatedV1.body.data.fiscal_validated, true);

    const activatedV1 = await api(`/fiscal/profiles/${profileV1.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Activación Tamaulipas 2026 v1" },
    });
    assert.equal(activatedV1.status, 200, JSON.stringify(activatedV1.body));
    assert.equal(activatedV1.body.data.status, "active");
    assert.equal((await api("/settings/balance-wagering", { method:"PUT",auth:sessions.superadmin,body:{enabled:false,multiplier:1} })).status,200);

    // Una huella obsoleta sigue rechazándose incluso tras completar ambas políticas.
    const stalePayload = salePayload({clientId:clientB,cardUid:"CC33DD44",ops:day1Ops,date:DAY_1,amounts:{efectivo:100},extra:{deposit_expected:"huella-obsoleta-000"}});
    const conflictSale = await api("/sales", { method:"POST",auth:sessions.admin,...stalePayload });
    assert.equal(conflictSale.status,409);
    assert.equal(conflictSale.body.code,"DEPOSIT_PREVIEW_CHANGED");

    // Inmutabilidad: un perfil activo no se puede editar ni eliminar
    assert.equal((await api(`/fiscal/profiles/${profileV1.id}`, {
        method: "PUT",
        auth: sessions.admin,
        body: { name: "Modificado", reason: "Intento ilícito" },
    })).status, 409);
    assert.equal((await api(`/fiscal/profiles/${profileV1.id}`, {
        method: "DELETE",
        auth: sessions.admin,
        body: { reason: "Intento ilícito" },
    })).status, 409);

    // 4c. Reserva comercial 0% activa + Tamaulipas v1 activo -> impuestos legales SIGUEN aplicando!
    const depPreview = await api("/sales/deposit-preview", {
        method: "POST",
        auth: sessions.admin,
        body: { efectivo: 1000, business_date: DAY_1 },
    });
    assert.equal(depPreview.status, 200);
    assert.equal(depPreview.body.deposit.gross, 1000);
    assert.equal(depPreview.body.deposit.reserve, 0);
    assert.equal(depPreview.body.deposit.fiscalWithheld, 100);
    assert.equal(depPreview.body.deposit.credited, 900);

    // Depósito real de $1,000 en Día 1 -> $100 Participación estatal, $900 acreditados
    const depSaleRes = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientA,
            cardUid: "AA11BB22",
            ops: day1Ops,
            date: DAY_1,
            amounts: { efectivo: 1000 },
            extra: { deposit_expected: depPreview.body.fingerprint },
        }),
    });
    assert.equal(depSaleRes.status, 201, JSON.stringify(depSaleRes.body));
    const day1DepositSaleId = depSaleRes.body.id;
    assert.equal(depSaleRes.body.client.balance, 900);
    assert.equal(depSaleRes.body.receipt.deposit.gross, 1000);
    assert.equal(depSaleRes.body.receipt.deposit.reserve, 0);
    assert.equal(depSaleRes.body.receipt.deposit.fiscalWithheld, 100);
    assert.equal(depSaleRes.body.receipt.deposit.credited, 900);
    const day1DepositTicketText = receiptText(depSaleRes.body.receipt);
    assert.match(day1DepositTicketText, /Participación estatal en apuestas \(10%\): \$100\.00/);
    assert.match(day1DepositTicketText, /Saldo acreditado: \$900\.00/);
    assert.doesNotMatch(day1DepositTicketText, /IEPS/);

    // Con saldo íntegro no apostado, la devolución pura no causa retención
    // adicional sobre premios y tampoco reembolsa los $100 ya retenidos.
    const refundPreview = await api(`/sales/withdrawal-preview/${clientA}`, {
        method: "POST",
        auth: sessions.admin,
        body: { withdrawal_kind: "full", pago: 900, pago_balance: 900 },
    });
    assert.equal(refundPreview.status, 200);
    assert.equal(refundPreview.body.eligible, true);
    assert.equal(refundPreview.body.withdrawal.refund, 900);
    assert.equal(refundPreview.body.withdrawal.prize, 0);
    assert.equal(refundPreview.body.withdrawal.federal, 0);
    assert.equal(refundPreview.body.withdrawal.state, 0);
    assert.equal(refundPreview.body.withdrawal.net, 900);

    // 4d. Depósito adicional de $500 para probar cancelación legítima compensatoria
    const cancelDepRes = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientB,
            cardUid: "CC33DD44",
            ops: day1Ops,
            date: DAY_1,
            amounts: { efectivo: 500 },
        }),
    });
    assert.equal(cancelDepRes.status, 201);
    assert.equal(cancelDepRes.body.client.balance, 450);

    const cancelResult = await api(`/sales/${cancelDepRes.body.id}`, {
        method: "PUT",
        auth: sessions.admin,
        body: {
            cancelled_date: DAY_1,
            cancelled_time: "12:08:00",
            cancellation_reason: "Cancelación legítima de depósito fiscalizado",
        },
    });
    assert.equal(cancelResult.status, 200, JSON.stringify(cancelResult.body));
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id = ?").pluck().get(clientB), 0);
    // Verifica que el asiento original NO se borró y que existe asiento compensatorio negativo
    const cancelAssessments = db.prepare("SELECT * FROM sale_fiscal_assessments WHERE sale_id = ? ORDER BY id").all(cancelDepRes.body.id);
    assert.equal(cancelAssessments.length, 2);
    assert.equal(cancelAssessments[0].entry_kind, "original");
    assert.equal(cancelAssessments[0].withheld_tax_cents, 5000);
    assert.equal(cancelAssessments[1].entry_kind, "cancellation_reversal");
    assert.equal(cancelAssessments[1].withheld_tax_cents, -5000);
    assert.equal(cancelAssessments[1].reverses_assessment_id, cancelAssessments[0].id);

    // 4e. Juego conciliado en máquina y pago de premio de $5,000 en Día 1
    // Simulamos ganancia neta conciliada de $5,000 (saldo clienteA pasa de $900 a $5,900)
    insert(db, "machine_sessions", {
        machine_id: machineId,
        client_id: clientA,
        card_uid: "AA11BB22",
        business_date: DAY_1,
        denomination: 1,
        started_date: DAY_1,
        started_time: "12:10:00",
        ended_date: DAY_1,
        ended_time: "12:40:00",
        status: "completed",
        coin_in_amount: 4000,
        coin_out_amount: 9000,
        machine_win: -5000,
        balance_coin_in_amount: 4000,
        balance_winnings: 5000,
        ...stamp,
    });
    db.prepare("UPDATE clients SET balance = 5900 WHERE id = ?").run(clientA);

    // La referencia Tamaulipas no permite liquidar sólo el premio ni dejar
    // capital remanente. Comprobar tanto vista previa como registro definitivo.
    const blockedPrizeOnly = await api(`/sales/withdrawal-preview/${clientA}`, {
        method: "POST",
        auth: sessions.admin,
        body: { withdrawal_kind: "prize_only", pago: 5000, pago_balance: 5000 },
    });
    assert.equal(blockedPrizeOnly.status, 200, JSON.stringify(blockedPrizeOnly.body));
    assert.equal(blockedPrizeOnly.body.eligible, false);
    assert.equal(blockedPrizeOnly.body.code, "WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE");
    const blockedPartialFull = await api(`/sales/withdrawal-preview/${clientA}`, {
        method: "POST",
        auth: sessions.admin,
        body: { withdrawal_kind: "full", pago: 5000, pago_balance: 5000 },
    });
    assert.equal(blockedPartialFull.status, 200);
    assert.equal(blockedPartialFull.body.eligible, false);
    assert.equal(blockedPartialFull.body.code, "WITHDRAWAL_MUST_BE_TOTAL");
    const salesBeforePrizeOnly = db.prepare("SELECT COUNT(*) FROM sales").pluck().get();
    const rejectedPrizeOnlySale = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientA,
            cardUid: "AA11BB22",
            ops: day1Ops,
            date: DAY_1,
            amounts: { pago: 5000, pago_balance: 5000 },
            extra: { withdrawal_kind: "prize_only" },
        }),
    });
    assert.equal(rejectedPrizeOnlySale.status, 409, JSON.stringify(rejectedPrizeOnlySale.body));
    assert.equal(rejectedPrizeOnlySale.body.code, "WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE");
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(), salesBeforePrizeOnly);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id = ?").pluck().get(clientA), 5900);

    const prizePreview = await api(`/sales/withdrawal-preview/${clientA}`, {
        method: "POST",
        auth: sessions.admin,
        body: { withdrawal_kind: "full", pago: 5900, pago_balance: 5900 },
    });
    assert.equal(prizePreview.status, 200, JSON.stringify(prizePreview.body));
    assert.equal(prizePreview.body.eligible, true);
    assert.equal(prizePreview.body.withdrawal.gross, 5900);
    assert.equal(prizePreview.body.withdrawal.refund, 900);
    assert.equal(prizePreview.body.withdrawal.prize, 5000);
    assert.equal(prizePreview.body.withdrawal.federal, 50);
    assert.equal(prizePreview.body.withdrawal.state, 300);
    assert.equal(prizePreview.body.withdrawal.net, 5550);

    const prizeSale = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientA,
            cardUid: "AA11BB22",
            ops: day1Ops,
            date: DAY_1,
            amounts: { pago: 5900, pago_balance: 5900 },
            extra: { withdrawal_kind: "full", withdrawal_expected: prizePreview.body.fingerprint },
        }),
    });
    assert.equal(prizeSale.status, 201, JSON.stringify(prizeSale.body));
    assert.equal(prizeSale.body.client.balance, 0);
    assert.equal(prizeSale.body.receipt.withdrawal.gross, 5900);
    assert.equal(prizeSale.body.receipt.withdrawal.refund, 900);
    assert.equal(prizeSale.body.receipt.withdrawal.prize, 5000);
    assert.equal(prizeSale.body.receipt.withdrawal.net, 5550);
    const prizeTicket = receiptText(prizeSale.body.receipt);
    assert.match(prizeTicket, /ISR federal sobre premios \(1%\): \$50\.00/);
    assert.match(prizeTicket, /Impuesto estatal sobre premios \(6%\): \$300\.00/);
    assert.match(prizeTicket, /Total pagado: \$5,550\.00/);
    assert.doesNotMatch(prizeTicket, /IEPS/);

    // 4g. Cambio de vigencia v1 -> v2 (Día 2 con impuesto asumido por operador + retiro full_only)
    const overlapDraft = await api("/fiscal/profiles", {
        method: "POST",
        auth: sessions.admin,
        body: {
            cloneFromProfileId: profileV1.id,
            name: "Tamaulipas 2026 v2 (Asumido + Retiro Total)",
            valid_from_date: DAY_2,
            withdrawal_rule_mode: "full_only",
            reason: "Cambio de tratamiento para Día 2",
        },
    });
    assert.equal(overlapDraft.status, 201);
    const profileV2 = overlapDraft.body.data;
    const v2Concepts = profileV2.concepts.map((c) => (
        c.code === "state_betting_participation"
            ? { ...c, settlement_mode: "assumed_by_operator" }
            : c
    ));
    await api(`/fiscal/profiles/${profileV2.id}`, {
        method: "PUT",
        auth: sessions.admin,
        body: { concepts: v2Concepts, withdrawal_rule_mode: "full_only", reason: "Asumido por operador en Día 2" },
    });
    await api(`/fiscal/profiles/${profileV2.id}/validate`, {
        method: "POST",
        auth: sessions.admin,
        body: { validationReference: "DICTAMEN-TAM-2026-002", reason: "Validado v2" },
    });

    // No puede activarse mientras v1 tiene vigencia abierta (solapamiento)
    const overlapErr = await api(`/fiscal/profiles/${profileV2.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Intento con traslape" },
    });
    assert.equal(overlapErr.status, 409);
    assert.equal(overlapErr.body.code, "FISCAL_PROFILE_OVERLAP_ACTIVE");

    // Cerrar vigencia de v1 al Día 1 y activar v2 a partir del Día 2
    const closeV1 = await api(`/fiscal/profiles/${profileV1.id}/close-validity`, {
        method: "POST",
        auth: sessions.admin,
        body: { validUntilDate: DAY_1, reason: "Transición a v2 en Día 2" },
    });
    assert.equal(closeV1.status, 200);

    const activateV2 = await api(`/fiscal/profiles/${profileV2.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Activación v2 desde Día 2" },
    });
    assert.equal(activateV2.status, 200);

    // Operar Día 2: depósito $1,000 con impuesto asumido -> cliente recibe $1,000 íntegros y operador asume $100
    const day2Ops = openBusinessDay(DAY_2, users.admin);
    const day2Deposit = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientB,
            cardUid: "CC33DD44",
            ops: day2Ops,
            date: DAY_2,
            amounts: { efectivo: 1000 },
        }),
    });
    assert.equal(day2Deposit.status, 201, JSON.stringify(day2Deposit.body));
    assert.equal(day2Deposit.body.client.balance, 1000);
    assert.equal(day2Deposit.body.receipt.deposit.fiscalWithheld, 0);
    assert.equal(day2Deposit.body.receipt.fiscal.deposit.assumedByOperator, 100);
    const day2Text = receiptText(day2Deposit.body.receipt);
    assert.match(day2Text, /asumido operador\): \$0\.00 \(op: \$100\.00\)/);
    assert.match(day2Text, /Saldo acreditado: \$1,000\.00/);

    // Verificar que full_only bloquea prize_only en Día 2
    const blockedPartial = await api(`/sales/withdrawal-preview/${clientB}`, {
        method: "POST",
        auth: sessions.admin,
        body: { withdrawal_kind: "prize_only", pago: 100, pago_balance: 100 },
    });
    assert.equal(blockedPartial.status, 200);
    assert.equal(blockedPartial.body.eligible, false);
    assert.equal(blockedPartial.body.code, "WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE");

    // Inmutabilidad histórica: reimprimir el ticket del Día 1 después de activar v2 conserva v1 exacto
    const reprintDay1 = await api(`/sales/${day1DepositSaleId}/receipt`, { auth: sessions.admin });
    assert.equal(reprintDay1.status, 200);
    assert.equal(reprintDay1.body.data.deposit.fiscalWithheld, 100);
    assert.equal(reprintDay1.body.data.deposit.credited, 900);
    assert.equal(reprintDay1.body.data.fiscal.profileVersion, 1);
    const reprintPdf = await api(`/sales/${day1DepositSaleId}/receipt/pdf`, { auth: sessions.admin });
    assert.equal(reprintPdf.status, 200);
    assert.equal(reprintPdf.bytes.toString("ascii", 0, 5), "%PDF-");
});

test("5. Disminuciones documentadas (borrador/aprobada/revocada), Simulador cero-escritura y Paridad Reporte Fiscal A/B", async () => {
    const profiles = (await api("/fiscal/profiles", { auth: sessions.admin })).body.data;
    const v1 = profiles.find((p) => p.version === 1);
    assert.ok(v1);

    // 5a. Registrar disminución documentada IEPS Art. 5-B en borrador -> NO afecta reporte antes de aprobar
    const dedDraftRes = await api("/fiscal/deductions", {
        method: "POST",
        auth: sessions.admin,
        body: {
            fiscal_profile_id: v1.id,
            concept_code: "federal_ieps_operator",
            kind: "acreditamiento",
            applies_to: "tax_due",
            period_start_date: DAY_1,
            period_end_date: DAY_1,
            amount: 25,
            legal_basis: "Art. 5-B LIEPS",
            document_reference: "POL-ACRED-TEST-01",
            description: "Acreditamiento documentado de impuesto estatal pagado",
        },
    });
    assert.equal(dedDraftRes.status, 201, JSON.stringify(dedDraftRes.body));
    const dedId = dedDraftRes.body.data.id;

    const beforeApprove = await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.admin });
    assert.equal(beforeApprove.status, 200);
    assert.equal(beforeApprove.body.data.reconciliation.operatorApprovedCreditsTax, 0);

    // Aprobar disminución -> se refleja de forma transparente sin ocultar ingresos brutos
    await reauth(sessions.admin);
    const approved = await api(`/fiscal/deductions/${dedId}/approve`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Soporte verificado por contabilidad" },
    });
    assert.equal(approved.status, 200);

    const reportA = await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.admin });
    assert.equal(reportA.status, 200, JSON.stringify(reportA.body));
    const rA = reportA.body.data;
    assert.equal(rA.source, "A");
    assert.equal(rA.parityChecks.allPassed, true);
    assert.equal(rA.reconciliation.depositsGross, 2000); // $1,000 Día 1 + $1,000 Día 2 (cancelados excluidos de activas)
    assert.equal(rA.reconciliation.depositFiscalWithheld, 100);
    assert.equal(rA.reconciliation.depositFiscalAssumed, 100);
    assert.equal(rA.reconciliation.withdrawalPrize, 5000);
    assert.equal(rA.reconciliation.withdrawalFederalWithheld, 50);
    assert.equal(rA.reconciliation.withdrawalStateWithheld, 300);
    assert.equal(rA.reconciliation.withdrawalRefund, 900);
    assert.equal(rA.reconciliation.withdrawalsGross, 5900);
    assert.equal(rA.reconciliation.withdrawalNetPaid, 5550);
    assert.equal(rA.reconciliation.cancellations.reversalAssessmentsCount, 1);
    assert.equal(rA.reconciliation.cancellations.reversalWithheldTax, -50);
    assert.equal(rA.deductions.length, 1);
    assert.equal(rA.deductions[0].status, "approved");

    // 5b. Simulador 100% cero-escritura (A y B intactos)
    const snapshotCounts = () => ({
        sales: db.prepare("SELECT COUNT(*) FROM sales").pluck().get(),
        wallet: db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get(),
        assessments: db.prepare("SELECT COUNT(*) FROM sale_fiscal_assessments").pluck().get(),
        lines: db.prepare("SELECT COUNT(*) FROM sale_fiscal_tax_lines").pluck().get(),
        receipts: db.prepare("SELECT COUNT(*) FROM digital_receipts").pluck().get(),
        auditCfg: db.prepare("SELECT COUNT(*) FROM fiscal_configuration_audit").pluck().get(),
    });
    const countsBeforeSim = snapshotCounts();

    const simRes = await api("/fiscal/simulate", {
        method: "POST",
        auth: sessions.admin,
        body: {
            profileId: "reference",
            commercialPolicyId: "zero",
            businessDate: DAY_1,
            commercialDemoAmount: 100,
            depositAmount: 1000,
            prizeAmount: 5000,
            operatorGrossDeposits: 100000,
            operatorWithdrawalsGross: 60000,
        },
    });
    assert.equal(simRes.status, 200, JSON.stringify(simRes.body));
    assert.equal(simRes.body.data.simulation, true);
    assert.equal(simRes.body.data.commercialDemo.gross, 100);
    assert.equal(simRes.body.data.commercialDemo.reserve, 0);
    assert.equal(simRes.body.data.commercialDemo.credited, 100);
    assert.equal(simRes.body.data.deposit.gross, 1000);
    assert.equal(simRes.body.data.deposit.fiscalWithheld, 100);
    assert.equal(simRes.body.data.deposit.credited, 900);
    assert.equal(simRes.body.data.deposit.paymentMethod, null);
    assert.deepEqual(simRes.body.data.deposit.receipt.amounts, {});
    for (const paymentMethod of ["efectivo", "tarjeta", "dolares"]) {
        const paymentSim = await api("/fiscal/simulate", {
            method: "POST", auth: sessions.admin,
            body: { profileId: "reference", commercialPolicyId: "zero", depositAmount: 1000, depositPaymentMethod: paymentMethod },
        });
        assert.equal(paymentSim.status, 200);
        assert.equal(paymentSim.body.data.deposit.fiscalWithheld, 100);
        assert.equal(paymentSim.body.data.deposit.credited, 900);
        assert.equal(paymentSim.body.data.deposit.paymentMethod, paymentMethod);
        assert.equal(paymentSim.body.data.deposit.receipt.amounts[paymentMethod], 1000);
    }
    assert.equal(simRes.body.data.prize.prize, 5000);
    assert.equal(simRes.body.data.prize.federal, 50);
    assert.equal(simRes.body.data.prize.state, 300);
    assert.equal(simRes.body.data.prize.net, 4650);
    assert.equal(simRes.body.data.operatorObligations.items.length, 2);
    assert.equal(simRes.body.data.prize.kind, "full");
    assert.equal(simRes.body.data.operatorObligations.metrics.netGamingRevenue, 40000);
    assert.equal(simRes.body.data.operatorObligations.items.find(item => item.conceptCode === "state_operator_gaming").grossTax, 2400);
    assert.equal(simRes.body.data.operatorObligations.items.find(item => item.conceptCode === "federal_ieps_operator").grossTax, 20000);

    const refundSim = await api("/fiscal/simulate", {
        method: "POST", auth: sessions.admin,
        body: {
            profileId: "reference", commercialPolicyId: "zero", businessDate: DAY_1,
            withdrawalKind: "full", withdrawalGrossAmount: 900, refundCapitalAmount: 900,
        },
    });
    assert.equal(refundSim.status, 200, JSON.stringify(refundSim.body));
    assert.equal(refundSim.body.data.prize.gross, 900);
    assert.equal(refundSim.body.data.prize.refund, 900);
    assert.equal(refundSim.body.data.prize.prize, 0);
    assert.equal(refundSim.body.data.prize.totalWithheld, 0);
    assert.equal(refundSim.body.data.prize.net, 900);
    const refusedPartialSim = await api("/fiscal/simulate", {
        method: "POST", auth: sessions.admin,
        body: { profileId: "reference", withdrawalKind: "prize_only", prizeAmount: 5000 },
    });
    assert.equal(refusedPartialSim.status, 400, JSON.stringify(refusedPartialSim.body));
    assert.equal(refusedPartialSim.body.code, "FISCAL_WITHDRAWAL_MODE_DISABLED");

    for (const kind of ["commercial_demo", "deposit", "prize"]) {
        const pdf = await api("/fiscal/simulate/ticket-pdf", {
            method: "POST",
            auth: sessions.admin,
            body: { profileId: "reference", commercialPolicyId: "zero", businessDate: DAY_1, ticketKind: kind },
        });
        assert.equal(pdf.status, 200, `PDF simulación ${kind}`);
        assert.equal(pdf.bytes.toString("ascii", 0, 5), "%PDF-");
    }
    assert.deepEqual(snapshotCounts(), countsBeforeSim, "El simulador no debe escribir en ninguna tabla");

    // 5c. Sincronizar A -> B y verificar paridad exacta A vs B + exportaciones PDF y Excel desde B
    await reauth(sessions.superadmin);
    const syncRes = await api("/audit/admin/sync", { method: "POST", auth: sessions.superadmin, body: {} });
    assert.equal(syncRes.status, 200, JSON.stringify(syncRes.body));

    const reportBAuditor = await api(`/audit/production/fiscal/report?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.auditor });
    assert.equal(reportBAuditor.status, 200, JSON.stringify(reportBAuditor.body));
    const rB = reportBAuditor.body.data;
    assert.equal(rB.source, "B");
    assert.ok(rB.audit?.generation);
    assert.deepEqual(rB.reconciliation, rA.reconciliation);
    assert.deepEqual(rB.participantTaxes, rA.participantTaxes);
    assert.deepEqual(rB.operatorObligations, rA.operatorObligations);
    assert.deepEqual(rB.deductions, rA.deductions);
    assert.deepEqual(rB.byDate, rA.byDate);
    assert.deepEqual(rB.operations, rA.operations);

    const reportBSuper = await api(`/audit/production/fiscal/report?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.superadmin });
    assert.equal(reportBSuper.status, 200);
    assert.deepEqual(reportBSuper.body.data, rB);

    const pdfB = await api(`/audit/production/fiscal/report/pdf?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.auditor });
    assert.equal(pdfB.status, 200);
    assert.equal(pdfB.bytes.toString("ascii", 0, 5), "%PDF-");

    const xlsxB = await api(`/audit/production/fiscal/report/xlsx?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.auditor });
    assert.equal(xlsxB.status, 200);
    assert.equal(xlsxB.bytes.toString("ascii", 0, 2), "PK");

    // 5d. Revocar disminución fiscal y verificar trazabilidad en historial y reporte
    const revoked = await api(`/fiscal/deductions/${dedId}/revoke`, {
        method: "POST",
        auth: sessions.admin,
        body: { revocationReason: "Ajuste posterior de cierre" },
    });
    assert.equal(revoked.status, 200);
    const afterRevoke = await api(`/fiscal/report?startDate=${DAY_1}&endDate=${DAY_2}`, { auth: sessions.admin });
    assert.equal(afterRevoke.body.data.reconciliation.operatorApprovedCreditsTax, 0);
    assert.equal(afterRevoke.body.data.deductions[0].status, "revoked");

    const historyRes = await api("/fiscal/history", { auth: sessions.admin });
    assert.equal(historyRes.status, 200);
    assert.ok(historyRes.body.data.length >= 10);
});

test("6. Política comercial personalizada (5% sobre 100%) conserva wagering bruto y capital redimible exacto", async () => {
    const DAY_3 = "2026-11-12";
    // Cerrar vigencia de política comercial 0% al DAY_2 y activar política 5% a partir del DAY_3
    await reauth(sessions.admin);
    const policies = (await api("/fiscal/commercial-policies", { auth: sessions.admin })).body.data;
    const activeZero = policies.find((p) => p.status === "active");
    assert.ok(activeZero);
    const closedZero = await api(`/fiscal/commercial-policies/${activeZero.id}/close-validity`, {
        method: "POST",
        auth: sessions.admin,
        body: { validUntilDate: DAY_2, reason: "Cambio comercial a 5% el día 3" },
    });
    assert.equal(closedZero.status, 200);

    // Conserva el perfil fiscal vigente v2: el impuesto de depósito es asumido
    // por el operador, por lo que la acreditación cambia sólo por la reserva.
    const profiles = (await api("/fiscal/profiles", { auth: sessions.admin })).body.data;
    const activeV2 = profiles.find((p) => p.status === "active" && p.version === 2);
    assert.ok(activeV2);
    assert.equal(activeV2.concepts.find(concept => concept.code === "state_betting_participation").settlement_mode, "assumed_by_operator");

    const customDraft = await api("/fiscal/commercial-policies", {
        method: "POST",
        auth: sessions.admin,
        body: {
            code: "COM-5PCT",
            name: "Reserva comercial 5% directa",
            valid_from_date: DAY_3,
            base_percent: 100,
            reserve_percent: 5,
            reason: "Prueba comercial personalizada 5%",
        },
    });
    assert.equal(customDraft.status, 201);
    const customAct = await api(`/fiscal/commercial-policies/${customDraft.body.data.id}/activate`, {
        method: "POST",
        auth: sessions.admin,
        body: { approvalReason: "Activar 5% en día 3" },
    });
    assert.equal(customAct.status, 200);

    // Habilitar wagering de Balance 1x para comprobar que toma importe bruto ($100) y NO el neto ($95)
    const wagSet = await api("/settings/balance-wagering", {
        method: "PUT",
        auth: sessions.superadmin,
        body: { enabled: true, multiplier: 1 },
    });
    assert.equal(wagSet.status, 200, JSON.stringify(wagSet.body));

    const clientC = insert(db, "clients", {
        nombre: "LUIS",
        primer_apellido: "COMERCIAL",
        segundo_apellido: "CINCO",
        celular: "8343334455",
        curp: "COML930303HTMRRN03",
        nacimiento: "1993-03-03",
        genero: "M",
        registro: DAY_3,
        hora: "10:00:00",
        card_uid: "EE55FF66",
        balance: 0,
        ...stamp,
    });
    const day3Ops = openBusinessDay(DAY_3, users.admin);
    const sale5 = await api("/sales", {
        method: "POST",
        auth: sessions.admin,
        ...salePayload({
            clientId: clientC,
            cardUid: "EE55FF66",
            ops: day3Ops,
            date: DAY_3,
            amounts: { efectivo: 100 },
        }),
    });
    assert.equal(sale5.status, 201, JSON.stringify(sale5.body));
    assert.equal(sale5.body.client.balance, 95);
    assert.equal(sale5.body.receipt.deposit.gross, 100);
    assert.equal(sale5.body.receipt.deposit.reserve, 5);
    assert.equal(sale5.body.receipt.deposit.credited, 95);
    assert.equal(sale5.body.receipt.deposit.fiscalWithheld, 0);
    assert.equal(sale5.body.receipt.fiscal.deposit.assumedByOperator, 10);
    assert.equal(sale5.body.receipt.wagering.base, 100);
    assert.equal(sale5.body.receipt.wagering.required, 100);
    const ticket5 = receiptText(sale5.body.receipt);
    assert.match(ticket5, /Reserva comercial \(5%\): \$5\.00/);
    assert.match(ticket5, /Saldo acreditado: \$95\.00/);
    assert.doesNotMatch(ticket5, /IEPS/);
});

test("7. Tamaulipas exige retiro total en nuevas versiones; borradores heredados e históricos no se modifican al rechazar", async () => {
    const snapshotHistory = () => ({
        assessments: db.prepare("SELECT * FROM sale_fiscal_assessments ORDER BY id").all(),
        historicalProfiles: db.prepare("SELECT * FROM fiscal_profiles WHERE status <> 'draft' ORDER BY id").all(),
        historicalReceipts: db.prepare("SELECT * FROM digital_receipts ORDER BY sale_id").all(),
    });
    const historyBefore = snapshotHistory();
    const nProfilesBefore = db.prepare("SELECT COUNT(*) FROM fiscal_profiles").pluck().get();
    const rejectedReference = await api("/fiscal/profiles/reference-draft", {
        method: "POST", auth: sessions.admin,
        body: { valid_from_date: "2027-01-01", withdrawal_rule_mode: "full_or_prize_only" },
    });
    assert.equal(rejectedReference.status, 400, JSON.stringify(rejectedReference.body));
    assert.equal(rejectedReference.body.code, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL");
    const historical = historyBefore.historicalProfiles.find(profile => profile.entity_code === "MX-TAM");
    const rejectedClone = await api("/fiscal/profiles", {
        method: "POST", auth: sessions.admin,
        body: { cloneFromProfileId: historical.id, valid_from_date: "2027-01-01", withdrawal_rule_mode: "full_or_prize_only" },
    });
    assert.equal(rejectedClone.status, 400, JSON.stringify(rejectedClone.body));
    assert.equal(rejectedClone.body.code, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL");
    assert.equal(db.prepare("SELECT COUNT(*) FROM fiscal_profiles").pluck().get(), nProfilesBefore);

    const newDraft = await api("/fiscal/profiles/reference-draft", {
        method: "POST", auth: sessions.admin,
        body: { valid_from_date: "2027-01-01" },
    });
    assert.equal(newDraft.status, 201, JSON.stringify(newDraft.body));
    const id = newDraft.body.data.id;
    const rejectedUpdate = await api(`/fiscal/profiles/${id}`, {
        method: "PUT", auth: sessions.admin,
        body: { withdrawal_rule_mode: "full_or_prize_only", reason: "Prueba de retiro parcial no aplicable" },
    });
    assert.equal(rejectedUpdate.status, 400, JSON.stringify(rejectedUpdate.body));
    assert.equal(rejectedUpdate.body.code, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL");
    assert.equal((await api(`/fiscal/profiles/${id}`, { auth: sessions.admin })).body.data.withdrawal_rule_mode, "full_only");

    // Fixture de un borrador anterior a la corrección, no modificar una versión
    // activa. Comprueba que ni siquiera una validación heredada permite activarlo.
    db.prepare(`UPDATE fiscal_profiles SET withdrawal_rule_mode = 'full_or_prize_only',
        fiscal_validated = 1, validation_reference = 'DICTAMEN-HEREDADO' WHERE id = ?`).run(id);
    const beforeLegacy = (await api(`/fiscal/profiles/${id}`, { auth: sessions.admin })).body.data;
    const nAuditBefore = db.prepare("SELECT COUNT(*) FROM fiscal_configuration_audit").pluck().get();
    const rejectedValidation = await api(`/fiscal/profiles/${id}/validate`, {
        method: "POST", auth: sessions.admin,
        body: { validationReference: "DICTAMEN-NUEVO", reason: "Prueba de validación de borrador heredado" },
    });
    assert.equal(rejectedValidation.status, 409, JSON.stringify(rejectedValidation.body));
    assert.equal(rejectedValidation.body.code, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL");
    await reauth(sessions.admin);
    const rejectedActivation = await api(`/fiscal/profiles/${id}/activate`, {
        method: "POST", auth: sessions.admin,
        body: { approvalReason: "Prueba de activación de borrador heredado" },
    });
    assert.equal(rejectedActivation.status, 409, JSON.stringify(rejectedActivation.body));
    assert.equal(rejectedActivation.body.code, "FISCAL_TAMAULIPAS_REQUIRES_FULL_WITHDRAWAL");
    assert.deepEqual((await api(`/fiscal/profiles/${id}`, { auth: sessions.admin })).body.data, beforeLegacy);
    assert.equal(db.prepare("SELECT COUNT(*) FROM fiscal_configuration_audit").pluck().get(), nAuditBefore);
    assert.deepEqual(snapshotHistory(), historyBefore);

    // Sí se puede preparar una nueva versión del borrador con retiro total; la
    // rectificación reinicia validación en lugar de activar el perfil por sí sola.
    const corrected = await api(`/fiscal/profiles/${id}`, {
        method: "PUT", auth: sessions.admin,
        body: { withdrawal_rule_mode: "full_only", reason: "Corregir modalidad aplicable" },
    });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.data.status, "draft");
    assert.equal(corrected.body.data.withdrawal_rule_mode, "full_only");
    assert.equal(corrected.body.data.fiscal_validated, false);
    assert.deepEqual(snapshotHistory(), historyBefore);

    // Captura manual de una versión de prueba: cualquier ajuste de las cinco
    // tasas es comprobable en un borrador, separado de la configuración activa.
    const validatedForEdit = await api(`/fiscal/profiles/${id}/validate`, {
        method: "POST", auth: sessions.admin,
        body: { validationReference: "DICTAMEN-TEST-MANUAL", reason: "Fixture anterior a edición manual" },
    });
    assert.equal(validatedForEdit.status, 200);
    assert.equal(validatedForEdit.body.data.fiscal_validated, true);
    const manualRates = {
        state_betting_participation: 1100,
        federal_isr_prize: 125,
        state_prize_tax: 650,
        state_operator_gaming: 700,
        federal_ieps_operator: 5100,
    };
    const manuallyEdited = await api(`/fiscal/profiles/${id}`, {
        method: "PUT", auth: sessions.admin,
        body: {
            withdrawal_rule_mode: "full_only", reason: "Fixture de tasas manuales hipotéticas",
            concepts: corrected.body.data.concepts.map(concept => ({
                ...concept, rate_bps: manualRates[concept.code],
            })),
        },
    });
    assert.equal(manuallyEdited.status, 200, JSON.stringify(manuallyEdited.body));
    assert.equal(manuallyEdited.body.data.status, "draft");
    assert.equal(manuallyEdited.body.data.fiscal_validated, false);
    assert.deepEqual(
        Object.fromEntries(manuallyEdited.body.data.concepts.map(c => [c.code, c.rate_bps])),
        manualRates,
    );
    const manualSimulation = await api("/fiscal/simulate", {
        method: "POST", auth: sessions.admin,
        body: {
            profileId: id, commercialPolicyId: "zero", depositAmount: 1000,
            withdrawalKind: "full", withdrawalGrossAmount: 5900, refundCapitalAmount: 900,
            operatorGrossDeposits: 100000, operatorWithdrawalsGross: 60000,
        },
    });
    assert.equal(manualSimulation.status, 200, JSON.stringify(manualSimulation.body));
    assert.equal(manualSimulation.body.data.deposit.fiscalWithheld, 110);
    assert.equal(manualSimulation.body.data.deposit.credited, 890);
    assert.equal(manualSimulation.body.data.prize.federal, 62.5);
    assert.equal(manualSimulation.body.data.prize.state, 325);
    assert.equal(manualSimulation.body.data.prize.net, 5512.5);
    assert.equal(manualSimulation.body.data.operatorObligations.items.find(item => item.conceptCode === "state_operator_gaming").grossTax, 2800);
    assert.equal(manualSimulation.body.data.operatorObligations.items.find(item => item.conceptCode === "federal_ieps_operator").grossTax, 20400);
    assert.deepEqual(snapshotHistory(), historyBefore);
});
