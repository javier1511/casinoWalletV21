import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureSyntheticOperationsFixture, insert } from "./helpers.mjs";
import { aggregateReportMoney } from "../src/utils/reportMoney.js";

const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cw-qa-integrity-"));
process.env.CASINO_DB_PATH=path.join(dir,"test.sqlite");
process.env.CASINO_FINANCIAL_TEST="1";
process.env.CASINO_TEST_NOW="2026-11-30T18:00:00Z";
const {default:db}=await import("../src/database/db.js");
const {createOpenBusinessDay,reopenBusinessDay,closeBusinessDay}=await import("../src/controllers/businessDays.controller.js");
const {createClient}=await import("../src/controllers/register.controller.js");
const {cancelSaleById}=await import("../src/controllers/sales.controller.js");
const {getSasStatus}=await import("../src/controllers/sas.controller.js");
const date="2026-11-30",stamp={created_date:date,created_time:"12:00:00",updated_date:date,updated_time:"12:00:00"};
const admin=insert(db,"users",{username:"qa-admin",password:"fixture",role:"admin",...stamp});
configureSyntheticOperationsFixture(db, admin);
const cashier=insert(db,"users",{username:"qa-cashier",password:"fixture",role:"user",...stamp});
const actor={id:admin,role:"admin"};
function invoke(controller,req){let status; const body=controller(req,{status(code){status=code;return this;},json(data){return data;}});return {status,body};}
after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});

test("jornadas validan el calendario, sólo una abierta y reapertura conserva hora original",()=>{
    const open=(business_date,opening_time="09:00:00")=>invoke(createOpenBusinessDay,{user:actor,body:{business_date,opening_time}});
    assert.equal(open("2026-11-31").status,400);
    assert.equal(open(date,"28:00:00").status,400);
    assert.equal(open("2026-12-01").status,400);
    assert.equal(open("2026-11-29").status,201);
    assert.equal(open(date).status,409);
    assert.equal(invoke(closeBusinessDay,{user:actor,body:{business_date:"2026-11-29",closing_time:"22:00:00"}}).status,200);
    assert.equal(open(date).status,201);
    assert.equal(invoke(closeBusinessDay,{user:actor,body:{business_date:date,closing_time:"22:00:00"}}).status,200);
    assert.equal(invoke(reopenBusinessDay,{user:actor,body:{business_date:"2026-11-29",opening_time:"10:30:00"}}).status,409);
    const reopened=invoke(reopenBusinessDay,{user:actor,body:{business_date:date,opening_time:"10:30:00"}});
    assert.equal(reopened.status,200);assert.equal(reopened.body.opening_time,"09:00:00");
});

test("alta de cliente conserva carteras en cero y no registra abonos ajenos al flujo contable",()=>{
    const registration={nombre:"CLIENTE FICTICIO",primer_apellido:"QA",celular:"5550000000",email:"cliente.qa@example.com",curp:"TESTONLY0000000000",card_uid:"AB000099",genero:"M",nacimiento:"1990-01-01"};
    for(const field of ["balance","promotion_balance","promotion_withdrawable_balance","courtesy_balance"]){
        assert.equal(invoke(createClient,{user:actor,body:{...registration,[field]:1}}).status,400);
    }
    assert.equal(db.prepare("SELECT COUNT(*) FROM clients").pluck().get(),0);
    const valid=invoke(createClient,{user:actor,body:registration});
    assert.equal(valid.status,201);
    assert.deepEqual(db.prepare("SELECT balance,promotion_balance,promotion_withdrawable_balance,courtesy_balance FROM clients").get(),{balance:0,promotion_balance:0,promotion_withdrawable_balance:0,courtesy_balance:0});
});

test("las cancelaciones respetan la titularidad y no modifican jornadas cerradas",()=>{
    const cid=db.prepare("SELECT id FROM clients LIMIT 1").pluck().get();
    const day=db.prepare("SELECT id FROM business_days WHERE status='open'").pluck().get();
    const shift=insert(db,"cashier_sessions",{business_day_id:day,user_id:admin,opening_time:"09:00:00",status:"open",...stamp});
    const saleId=insert(db,"sales",{business_day_id:day,cashier_session_id:shift,user_id:admin,client_id:cid,nombre:"CLIENTE FICTICIO",card_uid:"AB000099",business_date:date,client_register_date:date,client_birth_date:"1990-01-01",client_gender:"M",usuario:"qa-admin",fecha_real:date,hora_real:"12:00:00",status:"active",...stamp});
    const cancellation={cancelled_date:date,cancelled_time:"12:01:00",cancellation_reason:"Prueba de autorización"};
    assert.equal(invoke(cancelSaleById,{params:{id:saleId},user:{id:cashier,role:"user"},body:cancellation}).status,403);
    db.prepare("UPDATE cashier_sessions SET status='closed' WHERE id=?").run(shift);
    assert.equal(invoke(cancelSaleById,{params:{id:saleId},user:actor,body:cancellation}).status,409);
    assert.equal(db.prepare("SELECT status FROM sales WHERE id=?").pluck().get(saleId),"active");
});

test("telemetría SAS devuelve los campos canónicos de último evento",()=>{
    const gateway=insert(db,"gateways",{device_id:"qa-gateway",name:"GATEWAY QA",authorization_status:"authorized",connection_status:"online",...stamp});
    const machine=insert(db,"machines",{gateway_id:gateway,machine_code:"QA-1",status:"connected",denomination:0.05,sas_online:1,sas_last_event_code:"1A",sas_last_event_name:"EVENTO QA",sas_last_event_at:"2026-11-30T18:01:00Z",sas_last_seen_at:"2026-11-30T18:02:00Z",...stamp});
    const status=invoke(getSasStatus,{query:{machineId:machine},params:{}});
    assert.equal(status.status,200);assert.equal(status.body.data.machine.lastSasEvent,"EVENTO QA");
    assert.equal(status.body.data.machine.lastSasSeenAt,"2026-11-30T18:02:00Z");
});

test("totales monetarios suman centavos y no duplican saldos instantáneos",()=>{
    const rows=[{id:1,pago_balance:.1,balance:12.34},{id:1,pago_balance:.2,balance:12.34},{id:2,pago_balance:.07,balance:.11}];
    assert.deepEqual(aggregateReportMoney(rows,{},["pago_balance","balance"],["balance"]),{pago_balance:.37,balance:12.45});
});
