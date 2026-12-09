import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert, configureSyntheticOperationsFixture, assertSyntheticDeposit, assertSyntheticWithdrawal } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-balance-"));
process.env.CASINO_DB_PATH = path.join(dir, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";
const { default: db } = await import("../src/database/db.js");
const { classifyWithdrawal } = await import("../src/services/withdrawalAccounting.service.js");
const { requiredBalanceWagerCents, remainingBalanceWagerCents, setBalanceWageringRule, getBalanceWageringProgress } =
    await import("../src/services/balanceWagering.service.js");
const { createSale, previewWithdrawal, cancelSaleById } = await import("../src/controllers/sales.controller.js");
const { getDailyReport } = await import("../src/services/dailyReport.service.js");
const { receiptPaper } = await import("../src/utils/receiptPaper.js");
const date = "2026-11-26";
const stamp = { created_date: date, created_time: "10:00:00", updated_date: date, updated_time: "10:00:00" };
const password = "Prueba-aislada-de-configuracion-123!";
const admin = insert(db, "users", { username: "super", password: bcrypt.hashSync(password, 4), role: "superadmin", ...stamp });
configureSyntheticOperationsFixture(db,admin,{wagering:false});
const cashier = insert(db, "users", { username: "cashier", password: bcrypt.hashSync(password, 4), role: "user", ...stamp });
const day = insert(db, "business_days", { business_date: date, opening_time: "10:00:00", status: "open", opened_by_user_id: cashier, ...stamp });
const cashierSession = insert(db, "cashier_sessions", { business_day_id: day, user_id: cashier, opening_time: "10:00:00", status: "open", ...stamp });
const customer = insert(db, "clients", { nombre: "Fixture", primer_apellido: "Prueba", celular: "0000", curp: "fixture", nacimiento: "1990-01-01", genero: "M", registro: date, hora: "10:00:00", card_uid: "00000001", balance: 0, ...stamp });
const base = { business_day_id: day, cashier_session_id: cashierSession, user_id: cashier, client_id: customer,
    nombre: "Fixture", card_uid: "00000001", business_date: date, client_register_date: date,
    client_birth_date: "1990-01-01", client_gender: "M", usuario: "cashier", fecha_real: date, hora_real: "10:00:00" };

function sale(amounts) {
    let status;
    const body = createSale({ user: { id: cashier, role: "user" }, body: { ...base, ...amounts } },
        { status(code) { status = code; return this; }, json(data) { return data; } });
    return { status, body };
}
function preview(amounts, clientId=customer) {
    let status;
    const body=previewWithdrawal({params:{clientId},user:{id:cashier,role:"user"},body:amounts},
        {status(code){status=code;return this;},json(data){return data;}});
    return {status,body};
}
function cancel(id) {
    let status;
    const body=cancelSaleById({params:{id},user:{id:cashier},body:{cancelled_date:date,cancelled_time:"15:00:00",cancellation_reason:"Anulación de prueba fiscal"}},
        {status(code){status=code;return this;},json(data){return data;}});
    return {status,body};
}
const fiscalFields = (availablePrize,remainingCapital,kind="full") => ({kind,availablePrize,remainingCapital,
    priorRefundPaid:0,priorPrizePaid:0,priorFederal:0,priorState:0,priorNetPaid:0});

after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("reproduce premios mixtos y devoluciones con redondeo por cada impuesto", () => {
    assert.deepEqual(classifyWithdrawal(28602895, 1570000, true), {
        grossCents: 28602895, refundCents: 1570000, prizeCents: 27032895,
        federalCents: 270329, stateCents: 1621974, netCents: 26710592, unclassifiedCents: 0,
    });
    for (const grossCents of [4862050, 3016124, 49240]) {
        assert.deepEqual(classifyWithdrawal(grossCents, grossCents + 100, true), {
            grossCents, refundCents: grossCents, prizeCents: 0, federalCents: 0,
            stateCents: 0, unclassifiedCents: 0, netCents: grossCents,
        });
    }
    // Los importes del ticket se redondean por separado a centavos.
    assert.deepEqual(classifyWithdrawal(25879350, 17510, true), {
        grossCents: 25879350, refundCents: 17510, prizeCents: 25861840,
        federalCents: 258618, stateCents: 1551710, unclassifiedCents: 0, netCents: 24069022,
    });
    assert.deepEqual(classifyWithdrawal(8068581, 2641405, true), {
        grossCents: 8068581, refundCents: 2641405, prizeCents: 5427176,
        federalCents: 54272, stateCents: 325631, unclassifiedCents: 0, netCents: 7688678,
    });
    assert.equal(classifyWithdrawal(50000, 20000, false).unclassifiedCents, 50000);
});

test("multiplicadores de 0.5 a 3x y cronología sin acreditar juego anterior", () => {
    for (const [tenths, expected] of [[5, 5000], [10, 10000], [15, 15000], [20, 20000], [25, 25000], [30, 30000]]) {
        assert.equal(requiredBalanceWagerCents(10000, tenths), expected);
    }
    assert.equal(requiredBalanceWagerCents(1, 5), 1);
    const deposits = [{ createdAt: 2, requiredCents: 10000 }, { createdAt: 4, requiredCents: 20000 }];
    assert.equal(remainingBalanceWagerCents(deposits, [{ startedAt: 1, wageredCents: 50000 }, { startedAt: 3, wageredCents: 15000 }, { startedAt: 5, wageredCents: 10000 }]), 10000);
    assert.throws(() => setBalanceWageringRule({ enabled: true, multiplier: 3.1, userId: admin }), /INVALID_BALANCE_WAGERING_RULE/);
});

test("recargas de efectivo, tarjeta y dólares generan condición; desactivar libera el retiro", () => {
    setBalanceWageringRule({ enabled: true, multiplier: 0.5, userId: admin });
    process.env.CASINO_TEST_NOW = `${date}T16:00:00Z`;
    const deposit = sale({ efectivo: 500, tarjeta: 300, dolares: 200 });
    assert.equal(deposit.status, 201);
    assert.equal(deposit.body.client.balance, 925);
    assert.deepEqual(deposit.body.receipt.wagering, { multiplier: 0.5, required: 500, base:1000, baseKind:"gross" });
    assert.equal(getBalanceWageringProgress(customer).pendingCents, 50000);
    const wagerPreview=preview({pago:925,pago_balance:925});
    assert.equal(wagerPreview.body.code,"BALANCE_WAGERING_PENDING"); assert.equal(wagerPreview.body.pendingWagering,500);
    const blocked = sale({ pago: 925, pago_balance: 925 });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "BALANCE_WAGERING_PENDING");
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id = ?").get(customer).balance, 925);
    setBalanceWageringRule({ enabled: false, multiplier: 0.5, userId: admin });
    assert.equal(sale({ pago: 100, pago_balance: 100 }).body.code, "WITHDRAWAL_MUST_BE_TOTAL");
    assert.equal(preview({pago:100,pago_balance:100}).body.code,"WITHDRAWAL_MUST_BE_TOTAL");
    const simulated=preview({pago:925,pago_balance:925});
    assert.equal(simulated.status,200); assert.equal(simulated.body.eligible,true);
    const refund = sale({ pago: 925, pago_balance: 925, withdrawal_expected:simulated.body.fingerprint });
    assert.equal(refund.status, 201);
    assertSyntheticWithdrawal(refund.body.receipt.withdrawal, { gross: 925, refund: 925, prize: 0, federal: 0, state: 0, unclassified: 0, net: 925,
        origin:{depositGross:1000,redeemableCapital:925,deposits:[{saleId:deposit.body.id,businessDate:date,gross:1000,redeemable:925}],cycleAfterSaleId:null,cycleAfterSessionId:null},balanceAfter:0,...fiscalFields(0,0) });
    assertSyntheticWithdrawal(refund.body.receipt.withdrawal,simulated.body.withdrawal);
    assert.equal(refund.body.client.balance, 0);
    const [daily] = getDailyReport({ startDate: date, endDate: date });
    assert.equal(daily.withdrawal_refund, 925);
    assert.equal(daily.withdrawal_net, 925);
    assert.equal(daily.withdrawal_origin_gross,1000);assert.equal(daily.withdrawal_origin_redeemable,925);assert.equal(daily.withdrawal_origin_unknown_count,0);
    assert.equal(daily.totalVentas,1000);
    assert.ok(receiptPaper(refund.body.receipt).amounts.some(([label]) => label === "Total pagado"));
});

test("la sesión conciliada de Balance completa 3x; el retiro mixto concilia ticket y reporte", () => {
    setBalanceWageringRule({ enabled: true, multiplier: 3, userId: admin });
    process.env.CASINO_TEST_NOW = `${date}T17:00:00Z`;
    const deposit=sale({ efectivo: 1000 });assert.equal(deposit.status, 201);
    assert.equal(getBalanceWageringProgress(customer).pendingCents, 300000);
    const gateway = insert(db, "gateways", { device_id: "fixture", name: "Fixture", ...stamp });
    const machine = insert(db, "machines", { gateway_id: gateway, machine_code: "fixture", denomination: 0.05, ...stamp });
    const session = insert(db, "machine_sessions", { machine_id: machine, client_id: customer,
        business_date: date, started_date: date, started_time: "11:01:00", denomination: 0.05,
        status: "active", balance_coin_in_amount: 3000, promotion_coin_in_amount: 5000,
        ...stamp, created_at: `${date}T17:01:00Z` });
    assert.equal(getBalanceWageringProgress(customer).pendingCents, 300000);
    assert.equal(preview({pago:925,pago_balance:925}).body.eligible,false);
    db.prepare("UPDATE machine_sessions SET status = 'completed', cashout_transaction_id = 'fixture-confirmed', balance_coin_in_amount = 2000 WHERE id = ?").run(session);
    assert.equal(getBalanceWageringProgress(customer).pendingCents, 100000);
    db.prepare("UPDATE machine_sessions SET balance_coin_in_amount = 3000 WHERE id = ?").run(session);
    assert.equal(getBalanceWageringProgress(customer).pendingCents, 0);
    // Saldo final después de liquidar la sesión de prueba: $925 de capital + $575 de premio.
    db.prepare("UPDATE clients SET balance = 1500 WHERE id = ?").run(customer);
    process.env.CASINO_TEST_NOW = `${date}T17:10:00Z`;
    const paid = sale({ pago: 1500, pago_balance: 1500 });
    assert.equal(paid.status, 201);
    const previous=db.prepare("SELECT MAX(sale_id) FROM sale_withdrawal_breakdown WHERE sale_id<?").pluck().get(deposit.body.id);
    assertSyntheticWithdrawal(paid.body.receipt.withdrawal, { gross: 1500, refund: 925, prize: 575,
        federal: 5.75, state: 34.5, unclassified: 0, net: 1459.75,
        origin:{depositGross:1000,redeemableCapital:925,deposits:[{saleId:deposit.body.id,businessDate:date,gross:1000,redeemable:925}],cycleAfterSaleId:previous,cycleAfterSessionId:null},balanceAfter:0,...fiscalFields(575,0) });
    assert.equal(paid.body.client.balance, 0);
    const [daily] = getDailyReport({ startDate: date, endDate: date });
    assert.equal(daily.withdrawal_refund, 1850);
    assert.equal(daily.withdrawal_prize, 575);
    assert.equal(daily.withdrawal_federal, 5.75);
    assert.equal(daily.withdrawal_state, 34.5);
    assert.equal(daily.withdrawal_tax_total, 40.25);
    assert.equal(daily.withdrawal_net, 2384.75);
    assert.equal(daily.withdrawal_origin_gross,2000); assert.equal(daily.withdrawal_origin_redeemable,1850);
});

test("solo superadmin autenticado puede guardar la configuración", async () => {
    const { default: app } = await import("../src/app.js");
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const origin = `http://127.0.0.1:${server.address().port}/api`;
    const login = async (username) => {
        const response = await fetch(`${origin}/auth/signin`, { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password }) });
        assert.equal(response.status, 200);
        const data = await response.json();
        return { "Content-Type": "application/json", cookie: response.headers.getSetCookie().at(-1).split(";")[0], "x-csrf-token": data.csrfToken };
    };
    const url = `${origin}/settings/balance-wagering`;
    const put = (headers, multiplier) => fetch(url, { method: "PUT", headers, body: JSON.stringify({ enabled: true, multiplier }) });
    try {
        assert.equal((await fetch(url)).status, 401);
        assert.equal((await put(await login("cashier"), 1)).status, 403);
        const headers = await login("super");
        assert.equal((await put(headers, 3.1)).status, 400);
        const result = await put(headers, 1.5);
        assert.equal(result.status, 200);
        assert.deepEqual(await result.json(), { enabled: true, multiplier: 1.5 });
        const previewUrl=`${origin}/sales/withdrawal-preview/${customer}`;
        const previewBody=JSON.stringify({pago:5,pago_balance:5});
        assert.equal((await fetch(previewUrl,{method:"POST",headers:{"Content-Type":"application/json"},body:previewBody})).status,401);
        assert.equal((await fetch(previewUrl,{method:"POST",headers,body:previewBody})).status,403);
        const cashierHeaders=await login("cashier");
        const previewResponse=await fetch(previewUrl,{method:"POST",headers:cashierHeaders,body:previewBody});
        assert.equal(previewResponse.status,200);assert.equal((await previewResponse.json()).eligible,false);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test("anticipo de caja es sólo lectura y valida la huella bajo la transacción de pago", async () => {
    setBalanceWageringRule({enabled:false,multiplier:1,userId:admin});
    const first=sale({efectivo:500});assert.equal(first.status,201);
    const beforeCount=db.prepare("SELECT COUNT(*) FROM sales").pluck().get();
    const beforeWallets=db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get();
    const initial=preview({pago:462.5,pago_balance:462.5});assert.equal(initial.body.eligible,true);
    assert.match(initial.body.fingerprint,/^[a-f0-9]{64}$/);
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(),beforeCount);
    assert.equal(db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get(),beforeWallets);
    const second=sale({tarjeta:500});assert.equal(second.status,201);
    const stale=sale({pago:925,pago_balance:925,withdrawal_expected:initial.body.fingerprint});
    assert.equal(stale.status,409);assert.equal(stale.body.code,"WITHDRAWAL_PREVIEW_CHANGED");
    const revised=preview({pago:925,pago_balance:925});assert.equal(revised.body.eligible,true);
    assert.equal(revised.body.withdrawal.origin.depositGross,1000);
    assert.deepEqual(revised.body.withdrawal.origin.deposits.map(row=>row.saleId),[first.body.id,second.body.id]);
    const confirmed=sale({pago:925,pago_balance:925,withdrawal_expected:revised.body.fingerprint});assert.equal(confirmed.status,201);
    assertSyntheticWithdrawal(confirmed.body.receipt.withdrawal,revised.body.withdrawal);
    const { extractAuditProjection }=await import("../src/audit/auditProjection.js");
    const row=extractAuditProjection(db).records.find(row=>row.record_type==="digital_receipts" && Number(row.record_id)===confirmed.body.id);
    assert.deepEqual(JSON.parse(row.payload_json).withdrawal,confirmed.body.receipt.withdrawal);
});

test("el depósito y retiro combinados identifican el folio definitivo en el mismo comprobante", () => {
    const combined={efectivo:1000,pago:925,pago_balance:925};
    const simulated=preview(combined);assert.equal(simulated.body.eligible,true);
    assert.equal(simulated.body.withdrawal.origin.depositGross,1000);
    assert.equal(simulated.body.withdrawal.origin.redeemableCapital,925);
    assert.equal(simulated.body.withdrawal.origin.deposits[0].saleId,null);
    const actual=sale({...combined,withdrawal_expected:simulated.body.fingerprint});assert.equal(actual.status,201);
    assert.deepEqual(actual.body.receipt.withdrawal.origin.deposits,[{saleId:actual.body.id,businessDate:date,gross:1000,redeemable:925}]);
    assert.equal(actual.body.receipt.withdrawal.refund,925);assert.equal(actual.body.receipt.withdrawal.prize,0);
});

test("dos pagos de premio conservan capital y retenciones originales; el pago total final no vuelve a gravarlos", async () => {
    const before=getDailyReport({startDate:date,endDate:date})[0];
    const deposit=sale({efectivo:1000});assert.equal(deposit.status,201);
    db.prepare("UPDATE clients SET balance=1500 WHERE id=?").run(customer);
    const over=preview({withdrawal_kind:"prize_only",pago:600,pago_balance:600});
    assert.equal(over.body.code,"WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE");assert.equal(over.body.withdrawal.availablePrize,575);
    assert.equal(over.body.withdrawal.remainingCapital,925);assert.equal(over.body.withdrawal.net,null);assert.equal(over.body.fingerprint,null);
    assert.equal(sale({withdrawal_kind:"prize_only",pago:600,pago_balance:600}).status,409);
    const p1={withdrawal_kind:"prize_only",pago:300,pago_balance:300};
    const firstPreview=preview(p1);assert.equal(firstPreview.body.eligible,true);
    const first=sale({...p1,withdrawal_expected:firstPreview.body.fingerprint});assert.equal(first.status,201);
    assertSyntheticWithdrawal(first.body.receipt.withdrawal,firstPreview.body.withdrawal);
    const a=first.body.receipt.withdrawal;
    assert.equal(a.kind,"prize_only");assert.equal(a.prize,300);assert.equal(a.refund,0);assert.equal(a.federal,3);assert.equal(a.state,18);
    assert.equal(a.net,279);assert.equal(a.balanceAfter,1200);assert.equal(a.remainingCapital,925);assert.equal(a.priorPrizePaid,0);
    assert.equal(db.prepare("SELECT full_withdrawal FROM sale_withdrawal_breakdown WHERE sale_id=?").pluck().get(first.body.id),0);
    const p2={withdrawal_kind:"prize_only",pago:275,pago_balance:275};
    assert.equal(sale({...p2,withdrawal_expected:firstPreview.body.fingerprint}).body.code,"WITHDRAWAL_PREVIEW_CHANGED");
    const secondPreview=preview(p2);assert.equal(secondPreview.body.eligible,true);
    assert.equal(secondPreview.body.withdrawal.availablePrize,275);assert.equal(secondPreview.body.withdrawal.priorPrizePaid,300);
    assert.equal(secondPreview.body.withdrawal.priorFederal,3);assert.equal(secondPreview.body.withdrawal.priorState,18);
    const second=sale({...p2,withdrawal_expected:secondPreview.body.fingerprint});assert.equal(second.status,201);
    const b=second.body.receipt.withdrawal;assert.equal(b.net,255.75);assert.equal(b.balanceAfter,925);assert.equal(b.remainingCapital,925);
    const finalPreview=preview({withdrawal_kind:"full",pago:925,pago_balance:925});assert.equal(finalPreview.body.eligible,true);
    const final=sale({withdrawal_kind:"full",pago:925,pago_balance:925,withdrawal_expected:finalPreview.body.fingerprint});assert.equal(final.status,201);
    const c=final.body.receipt.withdrawal;
    assert.equal(c.refund,925);assert.equal(c.prize,0);assert.equal(c.federal,0);assert.equal(c.state,0);assert.equal(c.net,925);assert.equal(c.balanceAfter,0);
    assert.equal(c.priorPrizePaid,575);assert.equal(c.priorFederal,5.75);assert.equal(c.priorState,34.5);assert.equal(c.priorNetPaid,534.75);
    const blockedCancellation=cancel(first.body.id);
    assert.equal(blockedCancellation.status,409);assert.equal(blockedCancellation.body.code,"SALE_FISCAL_HISTORY_REQUIRES_REVIEW");
    assert.equal(db.prepare("SELECT full_withdrawal FROM sale_withdrawal_breakdown WHERE sale_id=?").pluck().get(final.body.id),1);
    assert.equal(c.origin.depositGross,1000);assert.equal(c.origin.deposits[0].saleId,deposit.body.id);
    const after=getDailyReport({startDate:date,endDate:date})[0];
    assert.equal(after.withdrawal_origin_gross-before.withdrawal_origin_gross,1000);
    assert.equal(after.withdrawal_origin_redeemable-before.withdrawal_origin_redeemable,925);
    assert.equal(after.withdrawal_tax_total-before.withdrawal_tax_total,40.25);
    assert.equal(after.withdrawal_prize-before.withdrawal_prize,575);
    assert.equal(after.withdrawal_refund-before.withdrawal_refund,925);
    const {synchronizeAudit,withAuditSnapshot}=await import("../src/audit/auditStore.service.js");
    const {installReportViews}=await import("../src/audit/auditReportProjection.js");
    const {withReportDatabase}=await import("../src/audit/auditReportContext.js");
    await synchronizeAudit(db.prepare("SELECT id,username,role FROM users WHERE id=?").get(admin));
    const published=withAuditSnapshot(snapshot=>{installReportViews(snapshot);return withReportDatabase(snapshot,()=>getDailyReport({startDate:date,endDate:date}));});
    assert.deepEqual(published,getDailyReport({startDate:date,endDate:date}));
});

test("juego y depósitos posteriores amplían el premio disponible; una pérdida conciliada abre un ciclo fiscal", () => {
    const initial=sale({efectivo:1000});assert.equal(initial.status,201);
    db.prepare("UPDATE clients SET balance=1500 WHERE id=?").run(customer);
    const first=sale({withdrawal_kind:"prize_only",pago:400,pago_balance:400});assert.equal(first.status,201);
    assert.equal(first.body.client.balance,1100);
    // El cliente vuelve a jugar y cobra una ganancia adicional en su Balance.
    db.prepare("UPDATE clients SET balance=1300 WHERE id=?").run(customer);
    const newer=sale({efectivo:500});assert.equal(newer.status,201);
    const blockedAfterDeposit=cancel(first.body.id);assert.equal(blockedAfterDeposit.status,409);
    assert.equal(blockedAfterDeposit.body.code,"SALE_FISCAL_HISTORY_REQUIRES_REVIEW");
    const candidate=preview({withdrawal_kind:"prize_only",pago:375,pago_balance:375});
    assert.equal(candidate.body.eligible,true);assert.equal(candidate.body.withdrawal.availablePrize,375);
    assert.equal(candidate.body.withdrawal.remainingCapital,1387.5);assert.equal(candidate.body.withdrawal.priorPrizePaid,400);
    assert.deepEqual(candidate.body.withdrawal.origin.deposits.map(item=>item.saleId),[initial.body.id,newer.body.id]);
    const second=sale({withdrawal_kind:"prize_only",pago:375,pago_balance:375,withdrawal_expected:candidate.body.fingerprint});assert.equal(second.status,201);
    assert.equal(second.body.receipt.withdrawal.net,348.75);

    const machine=db.prepare("SELECT id FROM machines LIMIT 1").pluck().get();
    const session=insert(db,"machine_sessions",{machine_id:machine,client_id:customer,business_date:date,started_date:date,started_time:"12:20:00",status:"active",denomination:0.05,...stamp});
    const blockedWhilePlaying=cancel(second.body.id);assert.equal(blockedWhilePlaying.status,409);
    assert.equal(preview({withdrawal_kind:"prize_only",pago:100,pago_balance:100}).body.activeSession,true);
    db.prepare("UPDATE clients SET balance=0 WHERE id=?").run(customer);
    db.prepare(`UPDATE machine_sessions SET status='completed',balance_used=1387.5,balance_coin_in_amount=1387.5,balance_machine_win=1387.5,
        final_balance=0,final_promotion_withdrawable_balance=0,final_courtesy_balance=0,cashout_amount=0,cashout_transaction_id='LOSS-RECONCILED' WHERE id=?`).run(session);
    const blockedAfterGame=cancel(second.body.id);assert.equal(blockedAfterGame.status,409);
    assert.equal(blockedAfterGame.body.code,"SALE_FISCAL_HISTORY_REQUIRES_REVIEW");
    const newCycle=sale({efectivo:1000});assert.equal(newCycle.status,201);
    db.prepare("UPDATE clients SET balance=1125 WHERE id=?").run(customer);
    const afterLoss=preview({pago:1125,pago_balance:1125});assert.equal(afterLoss.body.eligible,true);
    const w=afterLoss.body.withdrawal;
    assert.equal(w.origin.cycleAfterSessionId,session);assert.equal(w.origin.cycleAfterSaleId,null);
    assert.deepEqual(w.origin.deposits.map(item=>item.saleId),[newCycle.body.id]);
    assert.equal(w.origin.depositGross,1000);assert.equal(w.refund,925);assert.equal(w.prize,200);assert.equal(w.priorPrizePaid,0);
    assert.equal(w.federal,2);assert.equal(w.state,12);assert.equal(w.net,1111);
    assert.equal(sale({pago:1125,pago_balance:1125,withdrawal_expected:afterLoss.body.fingerprint}).status,201);
    assert.equal(db.prepare("SELECT federal_cents+state_cents FROM sale_withdrawal_breakdown WHERE sale_id=?").pluck().get(first.body.id),2800);
});

test("un retiro sólo de premio puede cerrar el ciclo si no queda capital; no se reinicia por saldo provisional", () => {
    // En el ciclo anterior se liquidó todo. Los nuevos premios no reutilizan los abonos antiguos.
    db.prepare("UPDATE clients SET balance=150 WHERE id=?").run(customer);
    const payout=sale({withdrawal_kind:"prize_only",pago:150,pago_balance:150});assert.equal(payout.status,201);
    const w=payout.body.receipt.withdrawal;assert.equal(w.prize,150);assert.equal(w.refund,0);assert.equal(w.balanceAfter,0);
    assert.equal(db.prepare("SELECT full_withdrawal FROM sale_withdrawal_breakdown WHERE sale_id=?").pluck().get(payout.body.id),1);
    const deposit=sale({efectivo:1000});assert.equal(deposit.status,201);
    const machine=db.prepare("SELECT id FROM machines LIMIT 1").pluck().get();
    const session=insert(db,"machine_sessions",{machine_id:machine,client_id:customer,business_date:date,started_date:date,started_time:"13:00:00",status:"active",denomination:0.05,...stamp});
    db.prepare("UPDATE clients SET balance=0 WHERE id=?").run(customer);
    // Cierre sin evidencia del retiro: NO se elimina el origen de depósito por el saldo cero.
    db.prepare("UPDATE machine_sessions SET status='completed',final_balance=0,final_promotion_withdrawable_balance=0,final_courtesy_balance=0,balance_used=925,balance_coin_in_amount=925,balance_machine_win=925 WHERE id=?").run(session);
    const newDeposit=sale({efectivo:500});assert.equal(newDeposit.status,201);
    const previewed=preview({pago:462.5,pago_balance:462.5});assert.equal(previewed.body.eligible,true);
    assert.equal(previewed.body.withdrawal.origin.cycleAfterSessionId,null);
    assert.deepEqual(previewed.body.withdrawal.origin.deposits.map(item=>item.saleId),[deposit.body.id,newDeposit.body.id]);
    assert.equal(sale({pago:462.5,pago_balance:462.5,withdrawal_expected:previewed.body.fingerprint}).status,201);
});

test("una anulación inmediata sin actividad posterior elimina sus referencias del reporte y permite recalcular el siguiente pago", () => {
    const before=getDailyReport({startDate:date,endDate:date})[0];
    const deposit=sale({efectivo:1000});assert.equal(deposit.status,201);
    db.prepare("UPDATE clients SET balance=1125 WHERE id=?").run(customer);
    const prize=sale({withdrawal_kind:"prize_only",pago:100,pago_balance:100});assert.equal(prize.status,201);
    assert.equal(cancel(prize.body.id).status,200);
    assert.equal(db.prepare("SELECT status FROM sales WHERE id=?").pluck().get(prize.body.id),"cancelled");
    const newPrize=preview({withdrawal_kind:"prize_only",pago:200,pago_balance:200});
    assert.equal(newPrize.body.eligible,true);assert.equal(newPrize.body.withdrawal.priorPrizePaid,0);
    const paid=sale({withdrawal_kind:"prize_only",pago:200,pago_balance:200,withdrawal_expected:newPrize.body.fingerprint});assert.equal(paid.status,201);
    assert.equal(sale({pago:925,pago_balance:925}).status,201);
    const after=getDailyReport({startDate:date,endDate:date})[0];
    assert.equal(after.withdrawal_origin_gross-before.withdrawal_origin_gross,1000);
    assert.equal(after.withdrawal_prize-before.withdrawal_prize,200);
    assert.equal(after.withdrawal_tax_total-before.withdrawal_tax_total,14);
});

test("retiros con sesión abierta o historial fiscal incompleto se bloquean; crédito histórico de juego no es capital redimible", () => {
    const legacy=insert(db,"clients",{nombre:"Histórico",primer_apellido:"Prueba",celular:"0003",curp:"history",nacimiento:"1990-01-01",genero:"M",registro:date,hora:"10:00:00",card_uid:"00000003",balance:0,...stamp});
    const context={client_id:legacy,card_uid:"00000003",nombre:"Histórico"};
    const deposit=sale({...context,efectivo:1000});assert.equal(deposit.status,201);
    // Reproduce un desglose antiguo cuyo componente de 25% sólo servía para jugar.
    db.prepare("UPDATE sale_deposit_breakdown SET play_only_cents=25000 WHERE sale_id=?").run(deposit.body.id);
    db.prepare("UPDATE clients SET balance=1000 WHERE id=?").run(legacy);
    const machine=db.prepare("SELECT id FROM machines LIMIT 1").pluck().get();
    const session=insert(db,"machine_sessions",{machine_id:machine,client_id:legacy,business_date:date,started_date:date,started_time:"12:01:00",status:"active",denomination:0.05,...stamp});
    const blocked=preview({pago:1000,pago_balance:1000},legacy);assert.equal(blocked.body.code,"WITHDRAWAL_MUST_BE_TOTAL");assert.equal(blocked.body.activeSession,true);
    db.prepare("UPDATE machine_sessions SET status='completed',cashout_transaction_id='legacy-fixture' WHERE id=?").run(session);
    const valid=preview({pago:1000,pago_balance:1000},legacy);assert.equal(valid.body.eligible,true);
    assert.equal(valid.body.withdrawal.origin.depositGross,1000);assert.equal(valid.body.withdrawal.origin.redeemableCapital,675);
    assert.equal(valid.body.withdrawal.refund,675);assert.equal(valid.body.withdrawal.prize,325);
    assert.equal(sale({...context,pago:1000,pago_balance:1000,withdrawal_expected:valid.body.fingerprint}).status,201);

    const unknown=insert(db,"clients",{nombre:"Sin historial",primer_apellido:"Prueba",celular:"0004",curp:"unknown",nacimiento:"1990-01-01",genero:"M",registro:date,hora:"10:00:00",card_uid:"00000004",balance:250,...stamp});
    const unresolved=preview({pago:250,pago_balance:250},unknown);
    assert.equal(unresolved.body.code,"WITHDRAWAL_FISCAL_HISTORY_PENDING");assert.equal(unresolved.body.withdrawal.origin,null);assert.equal(unresolved.body.withdrawal.unclassified,250);assert.equal(unresolved.body.fingerprint,null);
    const rejected=sale({client_id:unknown,card_uid:"00000004",nombre:"Sin historial",pago:250,pago_balance:250});
    assert.equal(rejected.status,409);assert.equal(rejected.body.code,"WITHDRAWAL_FISCAL_HISTORY_PENDING");
});

test("reimpresión y auditoría recuperan el desglose histórico de los importes guardados", async () => {
    const { visibleReceipt } = await import("../src/services/digitalReceipts.service.js");
    const { extractAuditProjection } = await import("../src/audit/auditProjection.js");
    const saleId = insert(db, "sales", { ...base, pago: 500, pago_balance: 500, ...stamp });
    const snapshot = { saleId, folio: "CW-HISTORICO-PRUEBA", businessDate: date,
        customer: "Cliente de prueba", cashier: "cashier", status: "active", amounts: { pago: 500, pago_balance: 500 } };
    insert(db, "digital_receipts", { sale_id: saleId, folio: snapshot.folio,
        snapshot_json: JSON.stringify(snapshot), created_at: `${date}T18:00:00Z` });
    const reader = { id: cashier, role: "user" };
    assert.equal(visibleReceipt(reader, saleId).withdrawal, undefined);
    assert.equal(receiptPaper(visibleReceipt(reader, saleId)).amounts.at(-1)[0], "Retiro sin desglose fiscal");
    insert(db, "sale_withdrawal_breakdown", { sale_id: saleId, full_withdrawal: 1,
        gross_cents: 50000, refund_cents: 20000, prize_cents: 30000,
        federal_cents: 300, state_cents: 1800, unclassified_cents: 0 });
    const expected = { gross: 500, refund: 200, prize: 300, federal: 3, state: 18, unclassified: 0, net: 479, origin:null,balanceAfter:null,
        kind:null,availablePrize:null,remainingCapital:null,priorRefundPaid:null,priorPrizePaid:null,priorFederal:null,priorState:null,priorNetPaid:null };
    const restored = visibleReceipt(reader, saleId);
    assert.deepEqual(restored.withdrawal, expected);
    assert.equal(restored.cashierSessionId, cashierSession);
    assert.equal(restored.cashierOpeningTime, "10:00:00");
    assert.equal(restored.transactionDate, date);
    const projected = extractAuditProjection(db).records.find(row => row.record_type === "digital_receipts" && Number(row.record_id) === saleId);
    assert.ok(projected);
    const payload = JSON.parse(projected.payload_json);
    assert.deepEqual(payload.withdrawal, expected);
    assert.equal(db.prepare("SELECT snapshot_json FROM digital_receipts WHERE sale_id=?").pluck().get(saleId), JSON.stringify(snapshot));
    assert.equal(getDailyReport({startDate:date,endDate:date})[0].withdrawal_origin_unknown_count,1);
});

test("los centavos en efectivo, tarjeta y dólares concilian la venta, wagering, retiro y cancelación", () => {
    const client = insert(db, "clients", { nombre: "Centavos", primer_apellido: "Prueba",
        celular: "0005", curp: "cents", nacimiento: "1990-01-01", genero: "M",
        registro: date, hora: "10:00:00", card_uid: "00000005", balance: 0, ...stamp });
    const context = { client_id: client, card_uid: "00000005", nombre: "Centavos" };
    const before = getDailyReport({ startDate: date, endDate: date })[0];
    const count = db.prepare("SELECT COUNT(*) FROM sales WHERE client_id=?");
    const balanceAfter = reference => db.prepare("SELECT balance_after FROM wallet_transactions WHERE reference=? ORDER BY id DESC LIMIT 1").pluck().get(reference);

    for (const invalid of [0.001, "0.019", "-0.01", "90071992547409.91"]) {
        assert.equal(sale({ ...context, efectivo: invalid }).status, 400);
    }
    assert.equal(count.pluck().get(client), 0);

    setBalanceWageringRule({ enabled: true, multiplier: 0.5, userId: admin });
    const deposit = sale({ ...context, efectivo: 0.11, tarjeta: "0.11", dolares: "0.10" });
    assert.equal(deposit.status, 201);
    assert.equal(deposit.body.receipt.deposit.gross, 0.32);
    assert.equal(deposit.body.receipt.deposit.reserve, 0.02);
    assert.equal(deposit.body.receipt.deposit.credited, 0.3);
    assert.equal(deposit.body.client.balance, 0.3);
    assert.equal(getBalanceWageringProgress(client).pendingCents, 16);
    const distribution = { pago: 0.1, pago_balance: 0.1, jackpot: 0.2 };
    const blocked = preview(distribution, client);
    assert.equal(blocked.body.code, "BALANCE_WAGERING_PENDING");
    setBalanceWageringRule({ enabled: false, multiplier: 0.5, userId: admin });

    const refundPreview = preview(distribution, client);
    assert.equal(refundPreview.body.eligible, true);
    assert.equal(refundPreview.body.withdrawal.refund, 0.3);
    const refund = sale({ ...context, ...distribution, withdrawal_expected: refundPreview.body.fingerprint });
    assert.equal(refund.status, 201);
    assertSyntheticWithdrawal(refund.body.receipt.withdrawal, refundPreview.body.withdrawal);
    assert.equal(refund.body.client.balance, 0);
    assert.equal(balanceAfter(`SALE:${refund.body.id}`), 0);
    assert.equal(cancel(refund.body.id).status, 200);
    assert.equal(balanceAfter(`SALE_CANCEL:${refund.body.id}`), 0.3);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(client), 0.3);

    // Saldo de prueba tras liquidar una ganancia de once centavos.
    db.prepare("UPDATE clients SET balance=0.41 WHERE id=?").run(client);
    const prizeDistribution = { pago: 0.21, pago_balance: 0.21, jackpot: 0.2 };
    const prizePreview = preview(prizeDistribution, client);
    assert.equal(prizePreview.body.eligible, true);
    const prize = sale({ ...context, ...prizeDistribution, withdrawal_expected: prizePreview.body.fingerprint });
    assert.equal(prize.status, 201);
    assert.equal(prize.body.receipt.withdrawal.gross, 0.41);
    assert.equal(prize.body.receipt.withdrawal.refund, 0.3);
    assert.equal(prize.body.receipt.withdrawal.prize, 0.11);
    assert.equal(prize.body.receipt.withdrawal.federal, 0);
    assert.equal(prize.body.receipt.withdrawal.state, 0.01);
    assert.equal(prize.body.receipt.withdrawal.net, 0.4);
    assert.equal(prize.body.client.balance, 0);
    const report = getDailyReport({ startDate: date, endDate: date })[0];
    for (const [field, cents] of Object.entries({ totalVentas: 32, withdrawal_refund: 30,
        withdrawal_prize: 11, withdrawal_tax_total: 1, withdrawal_net: 40 })) {
        assert.equal(Math.round((report[field] - before[field]) * 100), cents);
    }

    const first = sale({ ...context, efectivo: 0.11 });
    const second = sale({ ...context, tarjeta: 0.22 });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.body.client.balance, 0.3);
    assert.equal(cancel(second.body.id).status, 200);
    assert.equal(cancel(first.body.id).status, 200);
    assert.equal(balanceAfter(`SALE_CANCEL:${first.body.id}`), 0);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(client), 0);
});

test("el desglose de $5,500 distingue el Balance vigente del crédito histórico no retirable", async () => {
    const { calculateSaleDeposit } = await import("../src/services/saleDeposit.service.js");
    const { createReceipt } = await import("../src/services/digitalReceipts.service.js");
    const breakdown = calculateSaleDeposit({ cash: 2000, card: 2000, dollars: 1500 });
    assert.deepEqual(breakdown, { grossCents: 550000, baseCents: 412500,
        reserveCents: 41250, custodyCents: 371250, componentCents: 137500, creditedCents: 508750 });

    setBalanceWageringRule({ enabled: false, multiplier: 0.5, userId: admin });
    const newClient = (name, serial) => {
        const card_uid = `0000000${serial}`;
        const client_id = insert(db, "clients", { nombre: name, primer_apellido: "Prueba",
            celular: `000${serial}`, curp: name, nacimiento: "1990-01-01", genero: "M",
            registro: date, hora: "10:00:00", card_uid, balance: 0, ...stamp });
        return { client_id, card_uid, nombre: name };
    };
    const current = newClient("Vigente", 6);
    const deposit = sale({ ...current, efectivo: 2000, tarjeta: 2000, dolares: 1500 });
    assert.equal(deposit.status, 201);
    assertSyntheticDeposit(deposit.body.receipt.deposit, { gross: 5500, base: 4125, reserve: 412.5, custody: 3712.5, credited: 5087.5 });
    assert.equal(deposit.body.client.balance, 5087.5);
    assert.equal(deposit.body.client.deposit_play_only_balance, 0);
    const currentPreview = preview({ pago: 5087.5, pago_balance: 5087.5 }, current.client_id);
    assert.equal(currentPreview.body.eligible, true);
    assert.equal(currentPreview.body.withdrawal.refund, 5087.5);
    assert.equal(currentPreview.body.withdrawal.prize, 0);
    assert.equal(currentPreview.body.withdrawal.net, 5087.5);

    // Depósito de una versión anterior, con 25% reservado exclusivamente para juego.
    const historical = newClient("Historico", 7);
    const saleId = insert(db, "sales", { ...base, ...historical, efectivo: 5500, ...stamp });
    insert(db, "sale_deposit_breakdown", { sale_id: saleId, gross_cents: breakdown.grossCents,
        base_cents: breakdown.baseCents, reserve_cents: breakdown.reserveCents, custody_cents: breakdown.custodyCents,
        credited_cents: breakdown.creditedCents, play_only_cents: breakdown.componentCents });
    insert(db, "wallet_transactions", { client_id: historical.client_id, transaction_type: "deposit", wallet_type: "balance",
        amount: 3712.5, balance_before: 0, balance_after: 3712.5, promotion_balance_before: 0, promotion_balance_after: 0,
        promotion_withdrawable_balance_before: 0, promotion_withdrawable_balance_after: 0, courtesy_balance_before: 0, courtesy_balance_after: 0,
        status: "completed", reference: `SALE:${saleId}`, ...stamp });
    db.prepare("UPDATE clients SET balance=? WHERE id=?").run(3712.5, historical.client_id);
    assert.deepEqual(createReceipt(saleId).deposit, { gross:5500,base:4125,reserve:412.5,custody:3712.5,credited:5087.5,playOnly:1375 });
    assert.equal(preview({ pago: 5087.5, pago_balance: 5087.5 }, historical.client_id).body.code, "INSUFFICIENT_BALANCE");
    const historicalPreview = preview({ pago: 3712.5, pago_balance: 3712.5 }, historical.client_id);
    assert.equal(historicalPreview.body.eligible, true);
    assert.equal(historicalPreview.body.withdrawal.refund, 3712.5);
    assert.equal(historicalPreview.body.withdrawal.prize, 0);
    assert.equal(historicalPreview.body.withdrawal.net, 3712.5);
});
