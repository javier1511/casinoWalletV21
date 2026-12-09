import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Writable } from "node:stream";
import { insert } from "./helpers.mjs";

// Todas las operaciones y publicaciones se realizan sobre una pareja temporal.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-receipt-presentation-"));
const day = "2026-11-26";
Object.assign(process.env, {
    CASINO_DB_PATH: path.join(directory, "test.sqlite"), CASINO_FINANCIAL_TEST: "1",
    CASINO_TEST_NOW: `${day}T16:00:00Z`, DOTENV_CONFIG_PATH: path.join(directory,"absent.env"),
    JWT_SECRET: "isolated-receipt-presentation-test-secret", NODE_ENV: "test",
});
const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { createReceiptTemplate, activateReceiptTemplate } = await import("../src/receipts/receiptTemplates.service.js");
const { synchronizeAudit } = await import("../src/audit/auditStore.service.js");
const { getAuditTicket } = await import("../src/audit/auditReports.service.js");
const { receiptPaper, receiptText } = await import("../src/utils/receiptPaper.js");
const { exportSaleReceiptPdf } = await import("../src/audit/auditExport.js");

const stamp = { created_date: day, created_time: "10:00:00", updated_date: day, updated_time: "10:00:00" };
const password = "Prueba-plantilla-aislada-123!";
const adminId = insert(db,"users",{ username:"admin",role:"admin",password:bcrypt.hashSync(password,4),...stamp });
insert(db,"users",{ username:"super",role:"superadmin",password:bcrypt.hashSync(password,4),...stamp });
const client = insert(db,"clients",{ nombre:"Cliente", primer_apellido:"Prueba", celular:"000000",curp:"fixture",nacimiento:"1990-01-01",genero:"M", registro:day,hora:"10:00:00",card_uid:"12345678",balance:0,...stamp });
const actor = { id:adminId, username:"admin", role:"admin" };
const server = app.listen(0,"127.0.0.1");
await new Promise(resolve => server.once("listening",resolve));
const origin = `http://127.0.0.1:${server.address().port}/api`;
after(async () => { await new Promise(resolve=>server.close(resolve)); db.close();fs.rmSync(directory,{recursive:true,force:true}); });

async function request(route,{method="GET",auth,body,key}={}) {
    const res=await fetch(`${origin}${route}`,{method,headers:{...(body?{"Content-Type":"application/json"}:{}),...(auth?{cookie:auth.cookie,"X-CSRF-Token":auth.csrf}:{}),...(key?{"Idempotency-Key":key}:{})},body:body?JSON.stringify(body):undefined});
    return {status:res.status,body:await res.json(),headers:res.headers};
}
async function login(username) {
    const res=await request("/auth/signin",{method:"POST",body:{username,password}});
    assert.equal(res.status,200,JSON.stringify(res.body));
    return {cookie:res.headers.getSetCookie().at(-1).split(";")[0],csrf:res.body.csrfToken};
}
const cashier=await login("admin");
const superadmin=await login("super");
const reauth = async () => assert.equal((await request("/auth/reauthenticate",{method:"POST",auth:cashier,body:{adminPassword:password}})).status,200);
const checked = async (route, opts, expected) => {
    const result=await request(route,opts);assert.equal(result.status,expected,JSON.stringify(result.body));return result.body;
};
const post = (route, auth, body, expected = 200) => checked(route,{method:"POST",auth,body},expected);

function setTemplate(target,kind,value) {
    const draft=createReceiptTemplate({target,kind,reason:"Configuración sintética de prueba",layout:{rows:[{concept:"Mensaje",value}],align:"left"}},actor);
    return activateReceiptTemplate(draft.id,{reason:"Activación sintética de prueba"},actor);
}
function pdf(receipt) {
    const chunks=[];
    const stream=new Writable({write(chunk,_,done){chunks.push(chunk);done();}});
    return exportSaleReceiptPdf(receipt,stream).then(()=>Buffer.concat(chunks));
}

test("congelar seis plantillas y publicar B no altera recargas, devoluciones, folios ni tickets previos",async()=>{
    await checked("/settings/balance-wagering",{method:"PUT",auth:superadmin,body:{enabled:false,multiplier:1}},200);
    const draft=await post("/fiscal/profiles/reference-draft",cashier,{validFromDate:day},201);
    const id=draft.data.id;
    await post(`/fiscal/profiles/${id}/validate`,cashier,{validationReference:"DICTAMEN-SINTETICO",reason:"Prueba aislada"});
    await reauth();
    await post(`/fiscal/profiles/${id}/activate`,cashier,{approvalReason:"Prueba aislada",validFromDate:day,validUntilDate:day});
    const businessDay=(await post("/days/open",cashier,{business_date:day,opening_time:"10:00:00"},201)).day.id;
    const cashierId=Number((await post("/cashier/open",cashier,{business_day_id:businessDay,opening_time:"10:00:00"},201)).session.id);
    const base={client_id:client,user_id:adminId,business_day_id:businessDay,cashier_session_id:cashierId,business_date:day,
        nombre:"Cliente",primer_apellido:"Prueba",card_uid:"12345678",client_register_date:day,client_birth_date:"1990-01-01",client_gender:"M",usuario:"admin",fecha_real:day,hora_real:"10:00:00",hora_transaccion:"10:00:00"};
    async function depositBody() {
        const preview=await post("/sales/deposit-preview",cashier,{efectivo:1000});
        assert.equal(preview.deposit.credited,900);
        return {...base,efectivo:1000,deposit_expected:preview.fingerprint};
    }
    const sale=(body,key,status=201)=>checked("/sales",{method:"POST",auth:cashier,body,key},status);
    const historical=await sale(await depositBody(),"presentation-test-sale-old");
    assert.equal(historical.receipt.presentation,undefined);
    const a=setTemplate("A","deposit","Gracias por su visita"), b=setTemplate("B","deposit","Hasta pronto");
    setTemplate("A","refund","Le esperamos pronto");
    setTemplate("B","refund","Que tenga buen día");
    setTemplate("A","prize","Enhorabuena por su visita");
    setTemplate("B","prize","Atención al visitante");
    const depositInput=await depositBody();
    const first=await sale(depositInput,"presentation-test-sale-first");
    assert.equal(first.client.balance,1800);
    assert.equal(first.receipt.deposit.credited,900);
    assert.equal(first.receipt.deposit.fiscalWithheld,100);
    assert.equal(first.receipt.presentation.id,a.id);
    assert.equal(first.receipt.presentations,undefined);
    assert.equal(first.receipt.receiptSource,"A");
    assert.match(receiptText(first.receipt),/Gracias por su visita/);
    assert.doesNotMatch(receiptText(first.receipt),/Hasta pronto/);
    const originalSnapshot=db.prepare("SELECT snapshot_json FROM digital_receipts WHERE sale_id=?").pluck().get(first.id);
    assert.equal(JSON.parse(originalSnapshot).presentations.B.id,b.id);
    const a2=setTemplate("A","deposit","Vuelva pronto"), b2=setTemplate("B","deposit","Saludos cordiales");
    assert.notEqual(a.id,a2.id);assert.notEqual(b.id,b2.id);
    const newer=await sale(await depositBody(),"presentation-test-sale-new");
    assert.equal(newer.client.balance,2700);
    assert.equal(newer.receipt.presentation.id,a2.id);
    assert.equal(newer.receipt.deposit.credited,900);
    assert.equal(db.prepare("SELECT snapshot_json FROM digital_receipts WHERE sale_id=?").pluck().get(first.id),originalSnapshot);
    const repeated=await sale(depositInput,"presentation-test-sale-first",200);
    assert.equal(repeated.receipt.folio,first.receipt.folio);
    assert.equal(repeated.receipt.presentation.id,a.id);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(client),2700);
    const oldRead=(await checked(`/sales/${historical.id}/receipt`,{auth:cashier},200)).data;
    assert.equal(oldRead.presentation,undefined);
    assert.equal(oldRead.folio,historical.receipt.folio);

    const previewRefund=await post(`/sales/withdrawal-preview/${client}`,cashier,{withdrawal_kind:"full",pago:2700,pago_balance:2700});
    assert.equal(previewRefund.eligible,true,JSON.stringify(previewRefund));
    const refund=await sale({...base,pago:2700,pago_balance:2700,withdrawal_kind:"full",withdrawal_expected:previewRefund.fingerprint},"presentation-test-sale-refund");
    assert.equal(refund.client.balance,0);
    assert.equal(refund.receipt.withdrawal.refund,2700);
    assert.equal(refund.receipt.withdrawal.prize,0);
    assert.equal(refund.receipt.presentation.kind,"refund");

    // Nueva recarga y ganancia conciliada sintética en una sesión de laboratorio.
    // Es el fixture usado para comprobar un retiro mixto real en el motor fiscal.
    const newCycle=await sale(await depositBody(),"presentation-test-new-cycle");
    assert.equal(newCycle.client.balance,900);
    const gateway=insert(db,"gateways",{device_id:"G-PLANTILLA",name:"Gateway de laboratorio",authorization_status:"authorized",connection_status:"online",...stamp});
    const machine=insert(db,"machines",{machine_code:"M-PLANTILLA",name:"Máquina de laboratorio",serial_number:"M-PLANTILLA",gateway_id:gateway,status:"connected",denomination:1,zone:"Pruebas",...stamp});
    insert(db,"machine_sessions",{machine_id:machine,client_id:client,card_uid:"12345678",business_date:day,denomination:1,
        started_date:day,started_time:"12:10:00",ended_date:day,ended_time:"12:40:00",status:"completed",
        coin_in_amount:4000,coin_out_amount:9000,machine_win:-5000,balance_coin_in_amount:4000,balance_winnings:5000,...stamp});
    db.prepare("UPDATE clients SET balance=5900 WHERE id=?").run(client);
    const previewPrize=await post(`/sales/withdrawal-preview/${client}`,cashier,{withdrawal_kind:"full",pago:5900,pago_balance:5900});
    assert.equal(previewPrize.eligible,true,JSON.stringify(previewPrize));
    const prize=await sale({...base,pago:5900,pago_balance:5900,withdrawal_kind:"full",withdrawal_expected:previewPrize.fingerprint},"presentation-test-sale-prize");
    assert.equal(prize.client.balance,0);
    assert.equal(prize.receipt.withdrawal.refund,900);
    assert.equal(prize.receipt.withdrawal.prize,5000);
    assert.equal(prize.receipt.withdrawal.net,5550);
    assert.equal(prize.receipt.presentation.kind,"prize");

    // La publicación no puede consultar la versión B vigente hoy. Se copia
    // únicamente la fotografía guardada con cada operación en A.
    await synchronizeAudit(actor);
    const originalB=getAuditTicket(first.id).receipt;
    const newerB=getAuditTicket(newer.id).receipt;
    const refundB=getAuditTicket(refund.id).receipt;
    const prizeB=getAuditTicket(prize.id).receipt;
    assert.equal(originalB.presentation.id,b.id);
    assert.equal(newerB.presentation.id,b2.id);
    assert.equal(refundB.presentation.kind,"refund");
    assert.equal(prizeB.presentation.kind,"prize");
    assert.equal(prizeB.folio,prize.receipt.folio);
    assert.deepEqual(prizeB.withdrawal,prize.receipt.withdrawal);
    assert.deepEqual(prizeB.fiscal,prize.receipt.fiscal);
    assert.deepEqual(receiptPaper(prizeB).amounts,receiptPaper(prize.receipt).amounts);
    assert.equal(originalB.presentations,undefined);
    assert.equal(originalB.receiptSource,"B");
    assert.equal(originalB.folio,first.receipt.folio);
    assert.deepEqual(originalB.deposit,first.receipt.deposit);
    assert.deepEqual(originalB.fiscal,first.receipt.fiscal);
    assert.deepEqual(originalB.amounts,first.receipt.amounts);
    assert.deepEqual(receiptPaper(originalB).amounts,receiptPaper(first.receipt).amounts);
    assert.match(receiptText(originalB),/Hasta pronto/);
    assert.doesNotMatch(receiptText(originalB),/Gracias por su visita|Vuelva pronto|Saludos cordiales/);
    assert.match(receiptText(refundB),/Que tenga buen día/);
    assert.match(receiptText(prizeB),/Atención al visitante/);
    assert.doesNotMatch(receiptText(prizeB),/Enhorabuena por su visita/);
    assert.equal(getAuditTicket(historical.id).receipt.presentation,undefined);
    for(const receipt of [first.receipt,originalB,refundB,prizeB]) assert.equal((await pdf(receipt)).toString("ascii",0,5),"%PDF-");
});
