import test,{after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {insert} from "./helpers.mjs";
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cw-raffle-"));
process.env.CASINO_DB_PATH=path.join(dir,"test.sqlite");
process.env.CASINO_FINANCIAL_TEST="1";
process.env.CASINO_TEST_NOW="2026-11-30T22:00:00Z";
const {default:db}=await import("../src/database/db.js");
const {saveCampaign:saveCampaignReal,listCampaigns,eligibleCampaigns,saveSegment}=await import("../src/loyalty/campaigns.service.js");
const {getRaffleTicket,listRaffleTickets,reverseRaffleSale}=await import("../src/loyalty/campaignRaffle.service.js");
const {raffleTicketPaper,streamRaffleTicketPdf}=await import("../src/loyalty/raffleTicketPdf.service.js");
const {default:rules}=await import("../src/repositories/rules.repository.js");
const {validateRuleInput}=await import("../src/rules/ruleInput.js");
const {dispatchPendingRuleEvents}=await import("../src/rules/ruleEvents.service.js");
const {PassThrough}=await import("node:stream");
function saveCampaign(input,actor,id=null) {
    const saved=saveCampaignReal(input,actor,id);
    if(id===null){
        db.prepare("UPDATE marketing_campaigns SET created_at=? WHERE id=?").run(process.env.CASINO_TEST_NOW,saved);
        db.prepare("UPDATE campaign_raffles SET configured_at=? WHERE campaign_id=?").run(process.env.CASINO_TEST_NOW,saved);
    }
    return saved;
}
const date="2026-11-30",stamp={created_date:date,created_time:"10:00:00",updated_date:date,updated_time:"10:00:00"};
const admin=insert(db,"users",{username:"admin-test",password:"fixture",role:"admin",...stamp});
const day=insert(db,"business_days",{business_date:date,opening_time:"10:00:00",status:"open",opened_by_user_id:admin,...stamp});
const cashier=insert(db,"cashier_sessions",{business_day_id:day,user_id:admin,opening_time:"10:00:00",status:"open",...stamp});
function client(id){return insert(db,"clients",{nombre:"CLIENTE",primer_apellido:"PRUEBA",celular:"T"+id,curp:"TEST"+id,nacimiento:"1990-01-01",genero:"M",registro:date,hora:"10:00:00",card_uid:"0000000"+id,...stamp});}
const member=client(1),outsider=client(2);
const segment=saveSegment({name:"SEGMENTO PRUEBA",clientIds:[member]},admin);
const rule=rules.create(validateRuleInput({name:"FOLIOS POR DEPOSITO",rule_type:"category",event:"deposit_created",analysis_scope:"campaign",recurrence:"per_threshold",threshold_parameter:"total_deposits",threshold_amount:200,max_grants:100,conditions:[{parameter:"total_deposits",operator:">=",value:200}],actions:[]},{allowLegacyPromotion:false}));
const base={name:"SORTEO PRUEBA",objective:"Pruebas aisladas",starts_on:date,ends_on:date,starts_time:"17:00",ends_time:"18:00",budget_cents:null,status:"active",segments:[segment],rules:[rule.id],promotions:[],promotion_delivery_mode:"rule_automatic",promotion_auto_activate:1,promotion_forfeit_winnings:1,
    raffle:{rule_id:rule.id,claim_until:"2026-12-01T23:00:00-06:00",draws:[{at:"2026-11-30T18:30:00-06:00",prizeCents:500000}],terms:"Prueba",eligibility_text:"Clientes del segmento"}};
function createSale(cid,amount,hour){
    const sale=insert(db,"sales",{business_day_id:day,cashier_session_id:cashier,user_id:admin,client_id:cid,nombre:"CLIENTE",card_uid:"0000000"+cid,business_date:date,client_register_date:date,client_birth_date:"1990-01-01",client_gender:"M",usuario:"admin-test",fecha_real:date,hora_real:hour,efectivo:amount,status:"active",...stamp});
    db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?").run(date+"T"+hour+"-06:00",sale);
    dispatchPendingRuleEvents();
    return sale;
}
after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
let c1,c2,firstSale;
test("campanas simultaneas, vigencia horaria, segmento y umbral acumulado independiente",()=>{
    c1=saveCampaign(base,admin);
    c2=saveCampaign({...base,name:"SORTEO PARA TODOS",segments:[]},admin);
    assert.deepEqual(eligibleCampaigns(rule.id,member,date,date+"T16:59:59-06:00"),[]);
    assert.deepEqual(eligibleCampaigns(rule.id,member,date,date+"T17:00:00-06:00"),[c1,c2]);
    createSale(member,150,"16:59:00");
    firstSale=createSale(member,150,"17:01:00");
    assert.equal(listRaffleTickets(c1).length,0);
    createSale(member,850,"17:05:00");
    createSale(outsider,200,"17:10:00");
    createSale(member,500,"18:01:00");
    assert.equal(listRaffleTickets(c1)[0].folios,5);
    assert.equal(listRaffleTickets(c2,member)[0].folios,5);
    assert.equal(listRaffleTickets(c2,outsider)[0].folios,1);
    assert.equal(listRaffleTickets(c1,outsider).length,0);
    dispatchPendingRuleEvents();
    assert.equal(listCampaigns().find(c=>c.id===c1).results.raffle_folios,5);
});
test("ticket conserva folios, horario, premio e identidad; reimpresion no aumenta folios",async()=>{
    const row=listRaffleTickets(c1)[0],ticket=getRaffleTicket(row.id);
    assert.equal(ticket.folios.length,5);
    assert.deepEqual(raffleTicketPaper(ticket).rows.map(r=>r.length),[2,2,1]);
    assert.equal(raffleTicketPaper(ticket).brand,"DIAMANTE CASINO");
    const output=new PassThrough();let bytes=0;output.on("data",d=>{bytes+=d.length;});
    await streamRaffleTicketPdf(ticket,output);assert.ok(bytes>1000);
    assert.deepEqual(getRaffleTicket(row.id),ticket);
});
test("anular un deposito conserva los numeros originales y anula los folios excedentes",()=>{
    db.transaction(()=>{db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(firstSale);reverseRaffleSale(firstSale);}).immediate();
    assert.equal(listRaffleTickets(c1)[0].valid_folios,4);
    assert.equal(getRaffleTicket(listRaffleTickets(c1)[0].id).voidedFolios.length,1);
    reverseRaffleSale(firstSale);
    assert.equal(listRaffleTickets(c1)[0].valid_folios,4);
});
test("no se modifica vigencia con folios y no hay cambios en carteras por generar tickets",()=>{
    assert.throws(()=>saveCampaign({...base,ends_time:"19:00"},admin,c1),/vigencia/);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(member),0);
    assert.doesNotThrow(()=>saveCampaign({...base,objective:"Objetivo actualizado"},admin,c1));
});
test("politica de promociones se administra desde campana y las promociones no se comparten",()=>{
    const promo=insert(db,"promotions",{name:"PLANTILLA",amount:50,status:"draft",valid_from_date:"9999-12-31",valid_until_date:"9999-12-31",auto_activate:0,...stamp});
    const config={...base,raffle:null,promotions:[promo],name:"PROMO"};
    const id=saveCampaign(config,admin);
    const current=db.prepare("SELECT * FROM promotions WHERE id=?").get(promo);
    assert.equal(current.status,"active");assert.equal(current.delivery_mode,"rule_automatic");assert.equal(current.valid_from_time,"17:00:00");assert.equal(current.auto_activate,1);
    assert.throws(()=>saveCampaign(config,admin),/exclusiva/);
    saveCampaign({...config,status:"draft"},admin,id);
    assert.equal(db.prepare("SELECT status FROM promotions WHERE id=?").pluck().get(promo),"draft");
});
test("Coin In y creditos agotados usan sesiones confirmadas y no saldo promocional perdido",()=>{
    const gateway=insert(db,"gateways",{device_id:"raffle-gateway",name:"GATEWAY",authorization_status:"authorized",connection_status:"online",...stamp});
    const machine=insert(db,"machines",{gateway_id:gateway,machine_code:"R-1",status:"connected",denomination:0.05,...stamp});
    const apply=(basis,name)=>rules.create(validateRuleInput({name,rule_type:"category",event:"machine_session_completed",analysis_scope:"campaign",recurrence:"per_threshold",threshold_parameter:basis,threshold_amount:200,max_grants:100,conditions:[{parameter:basis,operator:">=",value:200}],actions:[]},{allowLegacyPromotion:false}));
    const coin=apply("coin_in","FOLIOS COIN IN"),exhausted=apply("machine_win","FOLIOS CREDITOS");
    const create=(r,name)=>saveCampaign({...base,name,rules:[r.id],raffle:{...base.raffle,rule_id:r.id}},admin);
    const coinCampaign=create(coin,"COIN IN"),exhaustedCampaign=create(exhausted,"CREDITOS");
    const session=insert(db,"machine_sessions",{machine_id:machine,client_id:member,business_date:date,status:"active",denomination:0.05,started_date:date,started_time:"17:00:00",coin_in_amount:1000,machine_win:600,balance_machine_win:250,promotion_machine_win:350,balance_coin_in_amount:500,promotion_coin_in_amount:500,...stamp});
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=?").run(session);
    db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='machine_session' AND subject_id=?").run(date+"T17:30:00-06:00",session);
    dispatchPendingRuleEvents();
    assert.equal(listRaffleTickets(coinCampaign)[0].folios,5);
    assert.equal(listRaffleTickets(exhaustedCampaign)[0].folios,1);
});
test("jornada de madrugada y fin de horario",()=>{
    const overnight=saveCampaign({...base,name:"MEDIANOCHE",starts_time:"22:00",ends_time:"03:00",raffle:{...base.raffle,draws:[{at:"2026-12-01T04:00:00-06:00",prizeCents:500000}]}},admin);
    assert.ok(eligibleCampaigns(rule.id,member,date,"2026-12-01T02:59:00-06:00").includes(overnight));
    assert.ok(!eligibleCampaigns(rule.id,member,date,"2026-11-30T02:59:00-06:00").includes(overnight));
    assert.ok(!eligibleCampaigns(rule.id,member,date,"2026-12-01T03:01:00-06:00").includes(overnight));
});
test("proyeccion B contiene folios y montos pero no las copias de identidad del ticket",async()=>{
    const {extractReportProjection}=await import("../src/audit/auditReportProjection.js");
    const projection=extractReportProjection(db);
    const tickets=projection.tables.find(t=>t.table==="campaign_raffle_tickets").rows.map(JSON.parse);
    const folios=projection.tables.find(t=>t.table==="campaign_raffle_folios").rows.map(JSON.parse);
    assert.ok(tickets.length>0);assert.ok(folios.length>tickets.length);
    assert.ok(tickets.every(t=>!Object.hasOwn(t,"snapshot_json")));
    assert.equal(folios.length,db.prepare("SELECT COUNT(*) FROM campaign_raffle_folios").pluck().get());
    assert.ok(folios.some(f=>f.voided_at));
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("una regla por tramos sin limite emite todos los folios y conserva el acumulado",async()=>{
    const input={name:"FOLIOS SIN LIMITE",rule_type:"category",event:"deposit_created",analysis_scope:"campaign",recurrence:"per_threshold",threshold_amount:1000,conditions:[{parameter:"total_deposits",operator:">=",value:1000}],actions:[]};
    assert.throws(()=>validateRuleInput({...input,threshold_parameter:"coin_in"},{allowLegacyPromotion:false}),/condición acumulativa/);
    const validated=validateRuleInput(input,{allowLegacyPromotion:false});
    assert.equal(validated.threshold_parameter,"total_deposits");
    const unlimitedRule=rules.create(validated);
    const campaign=saveCampaign({...base,name:"SORTEO SIN LIMITE",rules:[unlimitedRule.id],raffle:{...base.raffle,rule_id:unlimitedRule.id}},admin);
    assert.equal(db.prepare("SELECT max_folios FROM campaign_raffles WHERE campaign_id=?").pluck().get(campaign),null);
    createSale(member,100000,"17:40:00");
    assert.equal(listRaffleTickets(campaign,member).reduce((total,ticket)=>total+ticket.valid_folios,0),100);
    createSale(member,1000000,"17:45:00");
    dispatchPendingRuleEvents();
    assert.equal(listRaffleTickets(campaign,member).reduce((total,ticket)=>total+ticket.valid_folios,0),1100);
    const {extractReportProjection}=await import("../src/audit/auditReportProjection.js");
    const projection=extractReportProjection(db);
    const config=projection.tables.find(t=>t.table==="campaign_raffles").rows.map(JSON.parse).find(row=>row.campaign_id===campaign);
    assert.equal(config.max_folios,null);
});
