import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-operation-readiness-"));
const date = "2026-11-26";
Object.assign(process.env, {
    CASINO_DB_PATH: path.join(directory,"test.sqlite"),
    CASINO_FINANCIAL_TEST: "1",
    CASINO_TEST_NOW: `${date}T16:00:00Z`,
    DOTENV_CONFIG_PATH: path.join(directory,"absent.env"),
    JWT_SECRET: "isolated-operation-readiness-test-secret",
    NODE_ENV: "test",
});
const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { getOperationReadiness } = await import("../src/services/operationReadiness.service.js");
const { default: sessions } = await import("../src/gateway/machineSessions.service.js");
const stamp = { created_date: date, created_time: "10:00:00", updated_date: date, updated_time: "10:00:00" };
const password = "Prueba-operativa-aislada-123!";
const admin = insert(db,"users",{ username:"admin",role:"admin",password:bcrypt.hashSync(password,4),...stamp });
insert(db,"users",{ username:"super",role:"superadmin",password:bcrypt.hashSync(password,4),...stamp });
const client = insert(db,"clients",{ nombre:"Cliente", primer_apellido:"Prueba", celular:"000000",curp:"fixture",nacimiento:"1990-01-01",genero:"M", registro:date,hora:"10:00:00",card_uid:"12345678",balance:0,...stamp });
const server = app.listen(0,"127.0.0.1");
await new Promise(resolve => server.once("listening",resolve));
const origin = `http://127.0.0.1:${server.address().port}/api`;
after(async () => { await new Promise(resolve=>server.close(resolve)); db.close();fs.rmSync(directory,{recursive:true,force:true}); });

async function request(route,{method="GET",auth,body,key}={}) {
    const res = await fetch(`${origin}${route}`,{method,headers:{...(body?{"Content-Type":"application/json"}:{}),...(auth?{cookie:auth.cookie,"X-CSRF-Token":auth.csrf}:{}),...(key?{"Idempotency-Key":key}:{})},body:body?JSON.stringify(body):undefined});
    return { status:res.status,body:await res.json(),headers:res.headers };
}
async function login(username) {
    const res = await request("/auth/signin",{method:"POST",body:{username,password}});
    assert.equal(res.status,200,JSON.stringify(res.body));
    return { cookie:res.headers.getSetCookie().at(-1).split(";")[0], csrf:res.body.csrfToken };
}
const cashier = await login("admin");
const superadmin = await login("super");
const reauth = async auth => assert.equal((await request("/auth/reauthenticate",{method:"POST",auth,body:{adminPassword:password}})).status,200);
const openDay = () => request("/days/open",{method:"POST",auth:cashier,body:{business_date:date,opening_time:"10:00:00"}});
function assertBlocked(result,missing) {
    assert.equal(result.status,409,JSON.stringify(result.body));
    assert.equal(result.body.code,"OPERATION_CONFIGURATION_REQUIRED");
    assert.deepEqual(result.body.data.missing,missing);
}

test("interbloqueo sin wagering y apertura sólo al guardar la política de Wagering de Balance",async()=>{
    assert.equal((await request("/fiscal/operation-readiness")).status,401);
    const initial=await request("/fiscal/operation-readiness",{auth:cashier});
    assert.equal(initial.status,200);
    assert.deepEqual(initial.body.data.missing,["wagering"]);
    assert.equal(initial.body.data.ready,false);
    assert.equal(
        initial.body.data.message,
        "No se pueden iniciar nuevas operaciones. Completa: Wagering de Balance (guardar la política).",
    );
    await reauth(cashier);
    assertBlocked(await openDay(),["wagering"]);
    assertBlocked(await request("/sales/deposit-preview",{method:"POST",auth:cashier,body:{efectivo:100}}),["wagering"]);
    await assert.rejects(sessions.openSession({machineId:1,clientId:client}),{code:"OPERATION_CONFIGURATION_REQUIRED"});
    assert.equal(db.prepare("SELECT COUNT(*) FROM business_days").pluck().get(),0);
    assert.equal(db.prepare("SELECT COUNT(*) FROM machine_sessions").pluck().get(),0);
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(),0);

    // Una jornada/caja preexistentes tampoco permiten saltar el gate sin wagering guardado.
    const preDay=insert(db,"business_days",{business_date:date,status:"open",opening_time:"10:00:00",opened_by_user_id:admin,...stamp});
    assertBlocked(await request("/cashier/open",{method:"POST",auth:cashier,body:{business_day_id:preDay,opening_time:"10:00:00"}}),["wagering"]);
    const preCashier=insert(db,"cashier_sessions",{business_day_id:preDay,user_id:admin,status:"open",opening_time:"10:00:00",...stamp});
    assertBlocked(await request("/sales/withdrawal-preview/"+client,{method:"POST",auth:cashier,body:{pago:90,pago_balance:90}}),["wagering"]);
    assertBlocked(await request("/cashier/funds",{method:"POST",auth:cashier,body:{cashierSessionId:preCashier,amountCents:10000,requestKey:"readiness-cashier-fund-001"}}),["wagering"]);
    assertBlocked(await request("/machine-sessions/machine/1",{method:"POST",auth:cashier,body:{clientId:client}}),["wagering"]);
    assert.equal(db.prepare("SELECT COUNT(*) FROM cashier_fund_movements").pluck().get(),0);
    // Cierre de caja/jornada que quedaron previamente abiertas sigue permitido.
    assert.equal((await request("/cashier/close",{method:"POST",auth:cashier,body:{closing_time:"10:15:00"}})).status,200);
    await reauth(cashier);
    assert.equal((await request("/days/close",{method:"POST",auth:cashier,body:{business_date:date,closing_time:"10:20:00"}})).status,200);
    db.prepare("DELETE FROM cashier_sessions").run();
    db.prepare("DELETE FROM business_days").run();

    // La decisión explícita de deshabilitar wagering habilita la operación sin exigir validación fiscal previa.
    const wager=await request("/settings/balance-wagering",{method:"PUT",auth:superadmin,body:{enabled:false,multiplier:1}});
    assert.equal(wager.status,200);
    assert.deepEqual(getOperationReadiness(date).missing,[]);
    assert.equal(getOperationReadiness(date).ready,true);
    assert.equal((await request("/fiscal/operation-readiness",{auth:cashier})).body.data.ready,true);

    // Si además existe perfil fiscal validado y activo, su cálculo sigue aplicándose con normalidad.
    const draft=await request("/fiscal/profiles/reference-draft",{method:"POST",auth:cashier,body:{validFromDate:date}});
    assert.equal(draft.status,201,JSON.stringify(draft.body));
    const id=draft.body.data.id;
    const validation=await request(`/fiscal/profiles/${id}/validate`,{method:"POST",auth:cashier,body:{validationReference:"DICTAMEN-SINTETICO-AISLADO",reason:"Prueba aislada de operación"}});
    assert.equal(validation.status,200,JSON.stringify(validation.body));
    await reauth(cashier);
    const activated=await request(`/fiscal/profiles/${id}/activate`,{method:"POST",auth:cashier,body:{approvalReason:"Prueba aislada",validFromDate:date,validUntilDate:date}});
    assert.equal(activated.status,200,JSON.stringify(activated.body));

    await reauth(cashier);
    const opened=await openDay();
    assert.equal(opened.status,201,JSON.stringify(opened.body));
    const day=opened.body.day.id;
    const cashierOpened=await request("/cashier/open",{method:"POST",auth:cashier,body:{business_day_id:day,opening_time:"10:00:00"}});
    assert.equal(cashierOpened.status,201,JSON.stringify(cashierOpened.body));
    const cashierId=Number(cashierOpened.body.session.id);
    const preview=await request("/sales/deposit-preview",{method:"POST",auth:cashier,body:{efectivo:100}});
    assert.equal(preview.status,200,JSON.stringify(preview.body));
    assert.equal(preview.body.deposit.credited,90);
    const payload={ client_id:client,user_id:admin,business_day_id:day,cashier_session_id:cashierId,business_date:date,
        nombre:"Cliente",primer_apellido:"Prueba",card_uid:"12345678",client_register_date:date,client_birth_date:"1990-01-01",client_gender:"M",usuario:"admin",fecha_real:date,hora_real:"10:00:00",hora_transaccion:"10:00:00",efectivo:100,deposit_expected:preview.body.fingerprint };
    const requestKey="readiness-isolated-sale-001";
    const sale=()=>request("/sales",{method:"POST",auth:cashier,body:payload,key:requestKey});
    const created=await sale();
    assert.equal(created.status,201,JSON.stringify(created.body));
    assert.equal(created.body.receipt.deposit.credited,90);
    assert.equal(created.body.client.balance,90);

    // El cierre y la recuperación idempotente de una venta previa siguen disponibles.
    assert.equal((await request("/cashier/close",{method:"POST",auth:cashier,body:{closing_time:"11:00:00"}})).status,200);
    await reauth(cashier);
    const closed=await request("/days/close",{method:"POST",auth:cashier,body:{business_date:date,closing_time:"11:10:00"}});
    assert.equal(closed.status,200,JSON.stringify(closed.body));
    const replay=await sale();
    assert.equal(replay.status,200,JSON.stringify(replay.body));
    assert.equal(replay.body.id,created.body.id);
    assert.equal(db.prepare("SELECT COUNT(*) FROM sales").pluck().get(),1);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(client),90);
});
