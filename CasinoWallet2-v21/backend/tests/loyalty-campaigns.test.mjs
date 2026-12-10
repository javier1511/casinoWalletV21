import test,{after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {insert,configureSyntheticOperationsFixture} from "./helpers.mjs";
import bcrypt from "bcryptjs";
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"cw-loyalty-"));
process.env.CASINO_DB_PATH=path.join(dir,"test.sqlite");process.env.CASINO_FINANCIAL_TEST="1";
process.env.CASINO_TEST_NOW="2026-11-26T18:00:00Z";process.env.SALES_REQUIRE_IDEMPOTENCY="0";
const {default:db}=await import("../src/database/db.js");
const service=await import("../src/loyalty/loyalty.service.js");
const campaigns=await import("../src/loyalty/campaigns.service.js");
const {loyaltyReport}=await import("../src/loyalty/loyaltyReport.service.js");
const {createSale}=await import("../src/controllers/sales.controller.js");
const {default:rulesRepository}=await import("../src/repositories/rules.repository.js");
const {validateRuleInput}=await import("../src/rules/ruleInput.js");
const {dispatchPendingRuleEvents}=await import("../src/rules/ruleEvents.service.js");
const date="2026-11-26",stamp={created_date:date,created_time:"12:00:00",updated_date:date,updated_time:"12:00:00"};
const admin=insert(db,"users",{username:"admin",password:"fixture",role:"admin",...stamp});
configureSyntheticOperationsFixture(db,admin);
const superadmin=insert(db,"users",{username:"super",password:"fixture",role:"superadmin",...stamp});
const day=insert(db,"business_days",{business_date:date,opening_time:"10:00:00",status:"open",opened_by_user_id:admin,...stamp});
const cashier=insert(db,"cashier_sessions",{business_day_id:day,user_id:admin,opening_time:"10:00:00",status:"open",...stamp});
let serial=0;
function customer(){serial++;return insert(db,"clients",{nombre:"CLIENTE",primer_apellido:"PRUEBA",celular:`T${serial}`,curp:`T${serial}`,nacimiento:"1990-11-26",genero:"M",registro:date,hora:"12:00:00",card_uid:serial.toString(16).padStart(8,"0"),...stamp});}
function sale(clientId,amount){const card_uid=db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(clientId);const body={business_day_id:day,cashier_session_id:cashier,user_id:admin,client_id:clientId,nombre:"CLIENTE",card_uid,business_date:date,client_register_date:date,client_birth_date:"1990-11-26",client_gender:"M",usuario:"admin",fecha_real:date,hora_real:"12:00:00",efectivo:amount};let status;const result=createSale({user:{id:admin,role:"admin"},body},{status(code){status=code;return this;},json(data){return data;}});assert.equal(status,201,JSON.stringify(result));return result.id;}
const gateway=insert(db,"gateways",{device_id:"test-gateway",name:"GATEWAY",authorization_status:"authorized",connection_status:"online",...stamp});
const machine=insert(db,"machines",{gateway_id:gateway,machine_code:"TEST-1",status:"connected",denomination:0.05,...stamp});
const rules=service.getLoyaltySettings().rules.map(r=>({...r,enabled:["deposit","coin_in","coin_out","win","visit","registration","birthday","manual","event"].includes(r.source),points:["visit","registration","birthday","event"].includes(r.source)?2:1,amount_cents:10000}));
const config={allowMultiple:true,expirationDays:30,courtesyEnabled:true,courtesyPoints:5,courtesyCents:2500,rules};
const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9koAAAAASUVORK5CYII=";
after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});

test("configura acumulación con alcance prospectivo, puntos de depósitos, sesión y visita sin duplicar",()=>{
    const before=customer();
    assert.throws(()=>service.saveLoyaltySettings({...config,allowMultiple:false},superadmin),/solo origen/);
    service.saveLoyaltySettings(config,superadmin);service.dispatchLoyaltyEvents();
    assert.equal(service.pointSummary(before).available,0);
    const cid=customer();const saleId=sale(cid,1000);
    assert.equal(service.pointSummary(cid).available,12); // Registro 2 más 1,000 pesos recibidos.
    const session=insert(db,"machine_sessions",{machine_id:machine,client_id:cid,business_date:date,status:"active",denomination:0.05,started_date:date,started_time:"12:35:00",...stamp});
    db.prepare("UPDATE machine_sessions SET balance_coin_in_amount=200,balance_winnings=300,cashout_transaction_id='fixture',status='completed' WHERE id=?").run(session);
    service.dispatchLoyaltyEvents();service.dispatchLoyaltyEvents();
    assert.equal(service.pointSummary(cid).available,20); // 2+3+1+2
    service.awardBirthdayPoints();service.awardBirthdayPoints();assert.equal(service.pointSummary(cid).available,22);
    db.transaction(()=>service.reverseDepositPoints(saleId)).immediate();assert.equal(service.pointSummary(cid).available,12);
});

test("canjes automáticos verifican tarjeta, stock, idempotencia y solamente acreditan cortesía",async()=>{
    const cid=customer();service.dispatchLoyaltyEvents();
    const assign={clientId:cid,amount:15,reason:"Puntos libres",requestKey:"assignment-1234567890"};
    service.assignFreePoints(assign,admin);service.assignFreePoints(assign,admin);
    assert.equal(service.pointSummary(cid).available,17);
    const rewardId=service.saveReward({name:"cafetera",description:"cafetera eléctrica",kind:"product",points:5,stock:1,active:true,image_data:png,starts_on:null,ends_on:null},admin);
    assert.equal(service.rewardCatalog().find(r=>r.id===rewardId).name,"CAFETERA");
    const uid=db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(cid);
    const access=service.openPlayerAccess(gateway,uid);
    assert.equal(access.summary.available,17);
    assert.throws(()=>service.playerLoyalty(gateway+1,access.token),/vencida/);
    const payload={rewardId,expectedPoints:5,expectedCourtesyCents:0,requestKey:"redemption-product-1234"};
    const receipt=service.redeemPlayerPoints(gateway,access.token,payload);
    assert.equal(service.redeemPlayerPoints(gateway,access.token,payload).id,receipt.id);
    assert.equal(service.pointSummary(cid).available,12);
    assert.equal(service.rewardCatalog().some(r=>r.id===rewardId),false);
    assert.throws(()=>service.redeemPlayerPoints(gateway,access.token,{...payload,requestKey:"redemption-other-1234"}),/agotó/);
    service.fulfillRedemption(receipt.id,admin);
    const courtesy=service.redeemPlayerPoints(gateway,access.token,{rewardId:"courtesy",expectedPoints:5,expectedCourtesyCents:2500,requestKey:"redemption-courtesy-1234"});
    assert.equal(courtesy.status,"delivered");
    assert.equal(service.redeemPlayerPoints(gateway,access.token,{rewardId:"courtesy",expectedPoints:5,expectedCourtesyCents:2500,requestKey:"redemption-courtesy-1234"}).id,courtesy.id);
    assert.equal(service.rewardCatalog({includeInactive:true}).some(r=>r.id==="courtesy"),false);
    const wallet=db.prepare("SELECT courtesy_balance,promotion_balance,balance FROM clients WHERE id=?").get(cid);
    assert.deepEqual(wallet,{courtesy_balance:25,promotion_balance:0,balance:0});
    assert.equal(service.pointSummary(cid).available,7);
    assert.ok(db.prepare("SELECT 1 FROM wallet_transactions WHERE reference=? AND wallet_type='courtesy'").get(`LOYALTY_REDEMPTION:${courtesy.id}`));
    const {extractAuditProjection}=await import("../src/audit/auditProjection.js");
    const ledger=extractAuditProjection(db).records.find(record=>record.record_type==="wallet_transactions" && JSON.parse(record.payload_json).reference===`LOYALTY_REDEMPTION:${courtesy.id}`);
    assert.equal(ledger.business_date,date);
    assert.equal(ledger.dependency_key,`loyalty-redemption:${courtesy.id}`);
    const report=loyaltyReport(date,date);assert.equal(report.redemptions.find(r=>r.kind==="courtesy").courtesy,25);
});

test("asignación y canje de madrugada conservan la jornada y los metadatos civiles",()=>{
    const cid=customer();service.dispatchLoyaltyEvents();
    process.env.CASINO_TEST_NOW="2026-11-27T07:30:00Z";
    try {
        service.assignFreePoints({clientId:cid,amount:10,reason:"Prueba de madrugada",requestKey:"midnight-points-123456"},admin);
        const redemption=service.redeemPoints({clientId:cid,rewardId:"courtesy",expectedPoints:5,expectedCourtesyCents:2500,requestKey:"midnight-courtesy-123456"});
        assert.equal(redemption.business_date,date);
        const movements=db.prepare("SELECT DISTINCT business_date FROM loyalty_movements WHERE client_id=?").pluck().all(cid);
        assert.deepEqual(movements,[date]);
        assert.equal(db.prepare("SELECT updated_date FROM clients WHERE id=?").pluck().get(cid),"2026-11-27");
    } finally {process.env.CASINO_TEST_NOW="2026-11-26T18:00:00Z";}
});

test("reglas vinculadas a una campaña se ejecutan exclusivamente para su segmento CRM",()=>{
    const member=customer(),outsider=customer();
    const segment=campaigns.saveSegment({name:"Segmento prueba",clientIds:[member]},admin);
    const rule=rulesRepository.create(validateRuleInput({name:"PUNTOS CAMPAÑA",rule_type:"category",event:"deposit_created",analysis_scope:"business_day",recurrence:"per_event",conditions:[{parameter:"deposit_amount",operator:">=",value:100}],actions:[{action_type:"award_points",action_value:10}]}));
    const promotion = insert(db, "promotions", { name: "PROMOCIÓN DE PRUEBA", amount: 100, status: "draft", valid_from_date: date, valid_until_date: date, auto_activate: 0, ...stamp });
    const campaignId=campaigns.saveCampaign({name:"CAMPANA",objective:"Prueba",starts_on:date,ends_on:date,budget_cents:10000,status:"active",segments:[segment],rules:[rule.id],promotions:[promotion]},admin);
    sale(member,200);sale(outsider,200);dispatchPendingRuleEvents();
    const awarded=db.prepare("SELECT client_id,points_units FROM loyalty_movements WHERE campaign_id=? AND source='rule'").all(campaignId);
    assert.deepEqual(awarded,[{client_id:member,points_units:10*service.POINT_SCALE}]);
    assert.equal(campaigns.listCampaigns().find(c=>c.id===campaignId).results.points_earned,10);
    campaigns.saveMarketingMessage({campaign_id:campaignId,rule_id:rule.id,channel:"internal",subject:"Mensaje de prueba",body:"Campaña activa",status:"ready"},admin);
    const memberUid=db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(member);
    const outsiderUid=db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(outsider);
    assert.equal(service.openPlayerAccess(gateway,memberUid).messages.length,1);
    assert.equal(service.openPlayerAccess(gateway,outsiderUid).messages.length,0);
    const activity=campaigns.saveActivity({campaign_id:campaignId,kind:"event",name:"Evento",description:"Asistencia",scheduled_on:date},admin);
    const pointsBefore=service.pointSummary(member).available;
    assert.equal(campaigns.registerActivityParticipant(activity,member,admin).duplicate,false);
    assert.equal(campaigns.registerActivityParticipant(activity,member,admin).duplicate,true);
    assert.equal(service.pointSummary(member).available,pointsBefore+2);
    assert.throws(()=>campaigns.registerActivityParticipant(activity,outsider,admin),/público objetivo/);
    const raffle=campaigns.saveActivity({campaign_id:campaignId,kind:"raffle",name:"Sorteo",description:"Registro de participantes",scheduled_on:date},admin);
    campaigns.registerActivityParticipant(raffle,member,admin);
    assert.equal(service.pointSummary(member).available,pointsBefore+2);
    const saved = campaigns.listCampaigns().find((campaign) => campaign.id === campaignId);
    const edited = campaigns.saveCampaign({ ...saved, name: "CAMPANA EDITADA", objective: "Objetivo actualizado", budget_cents: 25000, status: "inactive" }, admin, campaignId);
    assert.equal(edited, campaignId);
    const refreshed = campaigns.listCampaigns().find((campaign) => campaign.id === campaignId);
    assert.equal(refreshed.name, "CAMPANA EDITADA");
    assert.equal(refreshed.status, "inactive");
    assert.equal(refreshed.budget_cents, 25000);
    assert.deepEqual(refreshed.segments, [segment]);
    assert.deepEqual(refreshed.rules, [rule.id]);
    assert.deepEqual(refreshed.promotions, [promotion]);
    assert.equal(refreshed.results.points_earned, saved.results.points_earned);
    assert.deepEqual(campaigns.eligibleCampaigns(rule.id, member, date), []);
});

test("puntos vencidos no se canjean y un depósito con puntos usados exige conciliación",()=>{
    const cid=customer();const id=sale(cid,1000); // Acumula 2 de registro y 10 del depósito bruto.
    const uid=db.prepare("SELECT card_uid FROM clients WHERE id=?").pluck().get(cid);
    const access=service.openPlayerAccess(gateway,uid);
    service.redeemPlayerPoints(gateway,access.token,{rewardId:"courtesy",expectedPoints:5,expectedCourtesyCents:2500,requestKey:"redemption-deposit-test"});
    assert.throws(()=>db.transaction(()=>service.reverseDepositPoints(id)).immediate(),/ya fueron canjeados/);
    process.env.CASINO_TEST_NOW="2027-01-01T18:00:00Z";
    // El reloj civil no debe vencer puntos mientras siga abierta la jornada anterior.
    let laterDay;
    try {
        assert.equal(service.pointSummary(cid).available,7);
        db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(day);
        laterDay=insert(db,"business_days",{business_date:"2027-01-01",opening_time:"10:00:00",status:"open",opened_by_user_id:admin,...stamp});
        assert.equal(service.pointSummary(cid).available,0);
        assert.ok(service.pointSummary(cid).expired>0);
    } finally {
        if(laterDay) db.prepare("DELETE FROM business_days WHERE id=?").run(laterDay);
        db.prepare("UPDATE business_days SET status='open' WHERE id=?").run(day);
        process.env.CASINO_TEST_NOW="2026-11-26T18:00:00Z";
    }
});

test("una campaña entrega su propia promoción aunque la regla histórica conserve otro destino", () => {
    const clientId = customer();
    const promotion = (name) => insert(db, "promotions", {
        name, amount: 20, status: "active", valid_from_date: date, valid_until_date: date,
        auto_activate: 0, delivery_mode: "rule_automatic", ...stamp,
    });
    const correct = promotion("PROMOCION CORRECTA"), incorrect = promotion("PROMOCION DISTINTA");
    const rule = rulesRepository.create(validateRuleInput({
        name: "PROMOCION DE CAMPAÑA", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event",
        conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }],
        actions: [{ action_type: "assign_promotion", action_value: String(correct) }],
    }));
    const payload = { name: "CAMPAÑA PROMO", objective: "Prueba", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [], rules: [rule.id], promotions: [incorrect] };
    const id = campaigns.saveCampaign(payload, admin);
    const overlap = campaigns.saveCampaign({ ...payload, name: "MISMO DESTINO" }, admin);
    assert.equal(campaigns.campaignAllowsPromotion(rule.id, clientId, date, correct), false);
    sale(clientId, 200);
    dispatchPendingRuleEvents();
    assert.equal(db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(clientId, correct), 0);
    assert.equal(db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(clientId, incorrect), 1);
    const audit = JSON.parse(db.prepare("SELECT result_json FROM rule_evaluation_audit WHERE rule_id=? AND client_id=? ORDER BY id DESC LIMIT 1").pluck().get(rule.id, clientId));
    assert.deepEqual(audit.marketing_campaign_ids, [id, overlap]);
    assert.equal(audit.actions.filter(action => action.executed).length, 1);
    assert.equal(audit.actions[0].marketing_campaign_id, id);
    assert.equal(campaigns.listCampaigns().find(c => c.id === id).results.promotion_assigned_count, 1);
    assert.equal(campaigns.listCampaigns().find(c => c.id === overlap).results.promotion_assigned_count, 0);
    campaigns.saveCampaign({ ...payload, promotions: [correct] }, admin, id);
    assert.equal(campaigns.campaignAllowsPromotion(rule.id, clientId, date, correct), true);
    sale(clientId, 200);
    dispatchPendingRuleEvents();
    assert.equal(db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(clientId, correct), 1);
    campaigns.saveCampaign({ ...payload, status: "inactive" }, admin, id);
    campaigns.saveCampaign({ ...payload, status: "inactive" }, admin, overlap);
    // Eliminar todos los vínculos no reactiva la entrega de la antigua acción.
    campaigns.saveCampaign({ ...payload, rules: [], promotions: [] }, admin, id);
    campaigns.saveCampaign({ ...payload, rules: [], promotions: [] }, admin, overlap);
    assert.equal(rulesRepository.findById(rule.id).campaign_managed, 1);
    assert.equal(rulesRepository.findById(rule.id).actions[0].action_type,"assign_promotion");
    sale(clientId,200);dispatchPendingRuleEvents();
    assert.equal(db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(clientId,correct),1);
});

test("regla sin acciones: campañas simultáneas, ventanas propias, tramos y límite por promoción", () => {
    const cid = customer();
    const promotion = name => insert(db,"promotions", { name, amount: 10, status:"active", valid_from_date:"2026-11-25", valid_until_date: date, auto_activate:0, delivery_mode:"rule_automatic", ...stamp });
    const first = promotion("TRAMOS 1"), second = promotion("TRAMOS 2");
    const rule = rulesRepository.create(validateRuleInput({ name:"TRAMOS POR CAMPAÑA", rule_type:"category", event:"deposit_created", analysis_scope:"campaign", recurrence:"per_threshold", threshold_parameter:"total_deposits", threshold_amount:100, max_grants:2, conditions:[{ parameter:"total_deposits",operator:">=",value:100 }], actions:[] }, { allowLegacyPromotion:false }));
    const base = { name:"TRAMOS", objective:"Escenario", starts_on:"2026-11-25", ends_on:date, budget_cents:null, status:"active", segments:[], rules:[rule.id], promotions:[first,second] };
    const id = campaigns.saveCampaign(base,admin);
    const duplicate = campaigns.saveCampaign({ ...base,name:"TRAMOS SOLAPADOS",starts_on:date,promotions:[second] },admin);
    sale(cid,90); dispatchPendingRuleEvents();
    const count = promo => db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(cid,promo);
    assert.equal(count(first),0); assert.equal(count(second),0);
    sale(cid,160); dispatchPendingRuleEvents(); dispatchPendingRuleEvents();
    assert.equal(count(first),2); assert.equal(count(second),2);
    const audit = JSON.parse(db.prepare("SELECT result_json FROM rule_evaluation_audit WHERE rule_id=? AND client_id=? ORDER BY id DESC LIMIT 1").pluck().get(rule.id,cid));
    assert.equal(audit.actions.filter(a => a.executed).length,2);
    const evidence = db.prepare("SELECT evidence_json FROM rule_grant_claims WHERE rule_id=? ORDER BY id LIMIT 1").pluck().get(rule.id);
    assert.equal(JSON.parse(evidence).window.startDate,"2026-11-25");
    sale(cid,200); dispatchPendingRuleEvents(); assert.equal(count(first),2); assert.equal(count(second),2);
    campaigns.saveCampaign({ ...base,status:"inactive" },admin,id);
    campaigns.saveCampaign({ ...base,status:"inactive" },admin,duplicate);
});

test("reserva manual conserva vínculo de campaña y se bloquea al desactivarla", async () => {
    const { approveRuleGrant, pendingGrantReason } = await import("../src/rules/ruleGrant.service.js");
    const cid = customer();
    const promotion = insert(db,"promotions",{ name:"RESERVA MARKETING",amount:15,status:"active",valid_from_date:date,valid_until_date:date,auto_activate:0,delivery_mode:"rule_manual",...stamp });
    const rule = rulesRepository.create(validateRuleInput({ name:"RESERVA",rule_type:"category",event:"deposit_created",analysis_scope:"business_day",recurrence:"once_per_period",conditions:[{parameter:"deposit_amount",operator:">=",value:50}],actions:[] },{allowLegacyPromotion:false}));
    const outsider=customer();
    const segment=campaigns.saveSegment({name:"RESERVA SEGMENTO",clientIds:[cid]},admin);
    const base={name:"RESERVA",objective:"Escenario",starts_on:date,ends_on:date,budget_cents:null,status:"active",segments:[segment],rules:[rule.id],promotions:[promotion]};
    const id=campaigns.saveCampaign(base,admin);
    sale(cid,50);dispatchPendingRuleEvents();sale(cid,50);dispatchPendingRuleEvents();
    const allClaims=db.prepare("SELECT * FROM rule_grant_claims WHERE rule_id=? AND client_id=?").all(rule.id,cid);
    assert.equal(allClaims.length,1); assert.equal(allClaims[0].status,"pending");
    assert.equal(campaigns.listCampaigns().find(c=>c.id===id).results.promotion_pending_count,1);
    campaigns.saveCampaign({...base,status:"inactive"},admin,id);
    assert.match(pendingGrantReason(allClaims[0]),/campaña vinculada/);
    assert.throws(()=>approveRuleGrant({claimId:allClaims[0].id,actorId:admin}),/campaña vinculada/);
    campaigns.saveCampaign(base,admin,id);
    campaigns.saveSegment({name:"RESERVA SEGMENTO",clientIds:[outsider]},admin,segment);
    assert.match(pendingGrantReason(allClaims[0]),/campaña vinculada/);
    assert.throws(()=>approveRuleGrant({claimId:allClaims[0].id,actorId:admin}),/campaña vinculada/);
    campaigns.saveSegment({name:"RESERVA SEGMENTO",clientIds:[cid]},admin,segment);
    campaigns.saveCampaign({...base,starts_on:"2026-11-25",ends_on:"2026-11-25"},admin,id);
    assert.match(pendingGrantReason(allClaims[0]),/campaña vinculada/);
    campaigns.saveCampaign(base,admin,id);
    assert.throws(()=>db.transaction(()=>{
        db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(day);
        assert.ok(pendingGrantReason(allClaims[0]));
        assert.throws(()=>approveRuleGrant({claimId:allClaims[0].id,actorId:admin}),/campaña/i);
        throw Error("RESTORE_TEST_DAY");
    }).immediate(),/RESTORE_TEST_DAY/);
    assert.equal(approveRuleGrant({claimId:allClaims[0].id,actorId:admin}).changed,true);
    assert.equal(approveRuleGrant({claimId:allClaims[0].id,actorId:admin}).changed,false);
    assert.equal(campaigns.listCampaigns().find(c=>c.id===id).results.promotion_assigned_count,1);
    campaigns.saveCampaign({...base,status:"inactive"},admin,id);
});

test("CRM permite consultar y editar sin perder los vínculos de campaña", () => {
    const a=customer(), b=customer();
    const id=campaigns.saveSegment({name:"CRM EDITABLE",clientIds:[a]},admin);
    const found=campaigns.getSegment(id); assert.deepEqual(found.clientIds,[a]); assert.equal(found.members[0].id,a);
    const rule=rulesRepository.create(validateRuleInput({name:"CRM CAMPAÑA",rule_type:"category",event:"deposit_created",conditions:[{parameter:"deposit_amount",operator:">=",value:1}],actions:[]}));
    const campaign=campaigns.saveCampaign({name:"CRM EDITABLE",objective:"Prueba",starts_on:date,ends_on:date,budget_cents:null,status:"active",segments:[id],rules:[rule.id],promotions:[]},admin);
    assert.deepEqual(campaigns.eligibleCampaigns(rule.id,a,date),[campaign]);
    assert.equal(campaigns.saveSegment({name:"CRM ACTUALIZADO",clientIds:[b]},admin,id),id);
    assert.deepEqual(campaigns.getSegment(id).clientIds,[b]);
    assert.deepEqual(campaigns.eligibleCampaigns(rule.id,a,date),[]);
    assert.deepEqual(campaigns.eligibleCampaigns(rule.id,b,date),[campaign]);
    assert.throws(()=>campaigns.saveSegment({name:"CRM ACTUALIZADO",clientIds:[a]},admin),/Ya existe/);
    assert.throws(()=>campaigns.saveSegment({name:"CRM ACTUALIZADO",clientIds:[9999999]},admin,id),/inexistentes/);
    assert.deepEqual(campaigns.getSegment(id).clientIds,[b]);
});

test("una campaña creada después de un evento pendiente no entrega retroactivamente", () => {
    const cid = customer();
    const promo = insert(db,"promotions",{ name:"NUEVA CAMPAÑA",amount:10,status:"active",valid_from_date:date,valid_until_date:date,auto_activate:0,delivery_mode:"rule_automatic",...stamp });
    const rule = rulesRepository.create(validateRuleInput({ name:"REGLA ANTERIOR",rule_type:"category",event:"deposit_created",conditions:[{parameter:"deposit_amount",operator:">=",value:1}],actions:[]}));
    const previousSale = db.transaction(()=>sale(cid,100)).immediate();
    assert.equal(db.prepare("SELECT status FROM rule_event_outbox WHERE event_name='deposit_created' AND subject_id=?").pluck().get(previousSale),"pending");
    // La evidencia se fija con un instante inequívocamente anterior en el laboratorio.
    db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE event_name='deposit_created' AND subject_id=?").run(new Date(Date.now()-1000).toISOString(),previousSale);
    const id = campaigns.saveCampaign({name:"NUEVA CAMPAÑA",objective:"Prueba",starts_on:date,ends_on:date,budget_cents:null,status:"active",segments:[],rules:[rule.id],promotions:[promo]},admin);
    dispatchPendingRuleEvents({clientId:cid});
    const count=()=>db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(cid,promo);
    assert.equal(count(),0);
    sale(cid,100);dispatchPendingRuleEvents({clientId:cid});assert.equal(count(),1);
    assert.equal(campaigns.listCampaigns().find(c=>c.id===id).results.promotion_assigned_count,1);
});

test("registro real de cliente y actividad conservan la jornada abierta al cruzar medianoche", async () => {
    const { createClient } = await import("../src/controllers/register.controller.js");
    const promo = insert(db,"promotions",{ name:"REGISTRO NOCTURNO",amount:10,status:"active",valid_from_date:date,valid_until_date:date,auto_activate:0,delivery_mode:"rule_automatic",...stamp });
    const rule = rulesRepository.create(validateRuleInput({ name:"REGISTRO NOCTURNO",rule_type:"category",event:"client_registered",analysis_scope:"campaign",conditions:[{parameter:"registration_date",operator:"=",value:date}],actions:[]}));
    const id = campaigns.saveCampaign({name:"REGISTRO NOCTURNO",objective:"Prueba",starts_on:date,ends_on:date,budget_cents:null,status:"active",segments:[],rules:[rule.id],promotions:[promo]},admin);
    const activity=campaigns.saveActivity({campaign_id:id,kind:"event",name:"EVENTO NOCTURNO",description:"Prueba",scheduled_on:date},admin);
    try {
        for (const [i,now,civilDay] of [[1,"2026-11-27T05:59:00Z",date],[2,"2026-11-27T06:01:00Z","2026-11-27"]]) {
            process.env.CASINO_TEST_NOW=now;
            let status;
            const result=createClient({body:{nombre:"Cliente nocturno",celular:`555100000${i}`,email:`nocturno${i}@example.com`,curp:`NOCTURNO${i}`,nacimiento:"1990-01-01",genero:"M",card_uid:`BBCCDD0${i}`}}, {status(code){status=code;return this;},json(data){return data;}});
            assert.equal(status,201,JSON.stringify(result));
            const client=result.data.client;
            assert.equal(client.registro,date);
            assert.equal(client.created_date,civilDay);
            dispatchPendingRuleEvents({clientId:client.id});
            assert.equal(db.prepare("SELECT business_date FROM rule_event_outbox WHERE event_name='client_registered' AND client_id=?").pluck().get(client.id),date);
            assert.equal(db.prepare("SELECT COUNT(*) FROM client_promotions WHERE client_id=? AND promotion_id=?").pluck().get(client.id,promo),1);
            assert.equal(campaigns.registerActivityParticipant(activity,client.id,admin).registered,true);
            assert.equal(db.prepare("SELECT business_date FROM marketing_activity_participants WHERE activity_id=? AND client_id=?").pluck().get(activity,client.id),date);
        }
    } finally { process.env.CASINO_TEST_NOW="2026-11-26T18:00:00Z"; }
});

test("los reportes de puntos publicados en B coinciden con los de A",async()=>{
    const {synchronizeAudit,withAuditSnapshot}=await import("../src/audit/auditStore.service.js");
    const {installReportViews}=await import("../src/audit/auditReportProjection.js");
    const {withReportDatabase}=await import("../src/audit/auditReportContext.js");
    const expected=loyaltyReport(date,date);
    await synchronizeAudit(db.prepare("SELECT id,username,role FROM users WHERE id=?").get(superadmin));
    const result=withAuditSnapshot(snapshot=>{installReportViews(snapshot);return withReportDatabase(snapshot,()=>loyaltyReport(date,date));});
    assert.deepEqual(result,expected);
});

test("matriz de campañas: estados, fechas inclusivas, varios segmentos, límites y umbral exacto", () => {
    const member = customer(), inSecond = customer(), outsider = customer();
    const firstSegment = campaigns.saveSegment({ name: "MATRIZ A", clientIds: [member] }, admin);
    const secondSegment = campaigns.saveSegment({ name: "MATRIZ B", clientIds: [inSecond] }, admin);
    const rule = rulesRepository.create(validateRuleInput({ name: "MATRIZ UMBRAL", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "per_event", conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [{ action_type: "award_points", action_value: 7 }] }));
    const base = { name: "MATRIZ", objective: "Escenarios", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [firstSegment, secondSegment], rules: [rule.id], promotions: [] };
    const id = campaigns.saveCampaign(base, admin);
    const second = campaigns.saveCampaign({ ...base, name: "MATRIZ SOLAPADA" }, admin);
    for (const [client, eventDate, expected] of [[member, date, [id, second]], [inSecond, date, [id, second]], [outsider, date, []], [member, "2026-11-25", []], [member, "2026-11-27", []]]) {
        assert.deepEqual(campaigns.eligibleCampaigns(rule.id, client, eventDate), expected);
    }
    for (const status of ["draft", "inactive"]) {
        campaigns.saveCampaign({ ...base, status }, admin, second);
        assert.deepEqual(campaigns.eligibleCampaigns(rule.id, member, date), [id]);
    }
    campaigns.saveCampaign({ ...base, name: "MATRIZ SOLAPADA" }, admin, second);
    const movements = client => db.prepare("SELECT campaign_id,points_units FROM loyalty_movements WHERE rule_id=? AND client_id=? AND source='rule' ORDER BY id").all(rule.id, client);
    sale(member, 99.99); dispatchPendingRuleEvents(); assert.equal(movements(member).length, 0);
    const exact = sale(member, 100); dispatchPendingRuleEvents(); dispatchPendingRuleEvents();
    assert.deepEqual(movements(member), [{ campaign_id: id, points_units: 7 * service.POINT_SCALE }]);
    sale(member, 100.01); dispatchPendingRuleEvents(); assert.equal(movements(member).length, 2);
    sale(inSecond, 100); sale(outsider, 200); dispatchPendingRuleEvents();
    assert.equal(movements(inSecond).length, 1); assert.equal(movements(outsider).length, 0);
    db.transaction(() => service.reverseDepositPoints(exact)).immediate();
    assert.equal(campaigns.listCampaigns().find(c => c.id === id).results.points_reversed, 7);
    campaigns.saveCampaign({ ...base, status: "inactive" }, admin, id);
    sale(member, 100); dispatchPendingRuleEvents(); assert.equal(movements(member).at(-1).campaign_id, second);
    campaigns.saveCampaign({ ...base, status: "inactive" }, admin, second);
    sale(member, 200); dispatchPendingRuleEvents(); assert.equal(movements(member).length, 3);
});

test("una regla de puntos por periodo mantiene su límite al cambiar de campaña", () => {
    const cid = customer();
    const rule = rulesRepository.create(validateRuleInput({ name: "MATRIZ PERIODO", rule_type: "category", event: "deposit_created", analysis_scope: "business_day", recurrence: "once_per_period", max_grants: 1, conditions: [{ parameter: "deposit_amount", operator: ">=", value: 10 }], actions: [{ action_type: "award_points", action_value: 3 }] }));
    const base = { name: "MATRIZ PERIODO", objective: "Limite", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [], rules: [rule.id], promotions: [] };
    const first = campaigns.saveCampaign(base, admin);
    sale(cid, 10); dispatchPendingRuleEvents();
    campaigns.saveCampaign({ ...base, status: "inactive" }, admin, first);
    const second = campaigns.saveCampaign({ ...base, name: "MATRIZ PERIODO SEGUNDA" }, admin);
    sale(cid, 20); dispatchPendingRuleEvents();
    assert.equal(db.prepare("SELECT COUNT(*) FROM loyalty_movements WHERE rule_id=? AND client_id=? AND source='rule'").pluck().get(rule.id, cid), 1);
    campaigns.saveCampaign({ ...base, status: "inactive" }, admin, second);
});

test("campaña por sesión: Coin In, Win, cierre conciliado, reintento y cliente fuera del segmento", () => {
    const member = customer(), outsider = customer();
    const segment = campaigns.saveSegment({ name: "MATRIZ SESIONES", clientIds: [member] }, admin);
    const rule = rulesRepository.create(validateRuleInput({ name: "MATRIZ SESION", rule_type: "category", event: "machine_session_completed", analysis_scope: "business_day", recurrence: "per_event", conditions: [{ parameter: "session_coin_in", operator: ">=", value: 100 }, { parameter: "session_machine_win", operator: ">=", value: 20 }], actions: [{ action_type: "award_points", action_value: 5 }] }));
    const id = campaigns.saveCampaign({ name: "MATRIZ SESION", objective: "Juego conciliado", starts_on: date, ends_on: date, budget_cents: null, status: "active", segments: [segment], rules: [rule.id], promotions: [] }, admin);
    const count = () => db.prepare("SELECT COUNT(*) FROM loyalty_movements WHERE campaign_id=? AND rule_id=? AND source='rule'").pluck().get(id, rule.id);
    for (const [client, coinIn, win, expected] of [[member, 99, 20, 0], [member, 100, 19, 0], [outsider, 100, 20, 0], [member, 100, 20, 1]]) {
        const session = insert(db, "machine_sessions", { machine_id: machine, client_id: client, business_date: date, status: "active", denomination: 0.05, started_date: date, started_time: "12:35:00", ...stamp });
        dispatchPendingRuleEvents(); assert.equal(count(), 0);
        db.prepare("UPDATE machine_sessions SET coin_in_amount=?,machine_win=?,cashout_transaction_id=?,status='completed' WHERE id=?").run(coinIn, win, `matrix-${session}`, session);
        dispatchPendingRuleEvents(); dispatchPendingRuleEvents(); assert.equal(count(), expected);
    }
});

test("equivalencias sólo se consultan y modifican por admin autenticado",async()=>{
    const password="Prueba-loyalty-123456789";db.prepare("UPDATE users SET password=? WHERE id IN (?,?)").run(bcrypt.hashSync(password,4),admin,superadmin);
    const {default:app}=await import("../src/app.js");const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
    const origin=`http://127.0.0.1:${server.address().port}/api`;
    const login=async username=>{const response=await fetch(`${origin}/auth/signin`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username,password})});assert.equal(response.status,200);const data=await response.json();return {"Content-Type":"application/json",cookie:response.headers.getSetCookie().at(-1).split(";")[0],"x-csrf-token":data.csrfToken};};
    try{assert.equal((await fetch(`${origin}/loyalty/settings`)).status,401);
        const superHeaders=await login("super");
        assert.equal((await fetch(`${origin}/loyalty/settings`,{headers:superHeaders})).status,403);
        assert.equal((await fetch(`${origin}/loyalty/settings`,{method:"PUT",headers:superHeaders,body:JSON.stringify(config)})).status,403);
        const headers=await login("admin");assert.equal((await fetch(`${origin}/loyalty/settings`,{headers})).status,200);
        assert.equal((await fetch(`${origin}/loyalty/settings`,{method:"PUT",headers,body:JSON.stringify(config)})).status,200);
        const catalog=await (await fetch(`${origin}/rules/catalog`,{headers})).json();
        assert.ok(!catalog.actions.some(action=>action.key==="assign_promotion"));
        const body={name:"REGLA HTTP CAMPAÑA",rule_type:"category",event:"deposit_created",analysis_scope:"campaign",conditions:[{parameter:"deposit_amount",operator:">=",value:1}],actions:[]};
        const rejected=await fetch(`${origin}/rules`,{method:"POST",headers,body:JSON.stringify({...body,actions:[{action_type:"assign_promotion",action_value:1}]})});
        assert.equal(rejected.status,400);
        const saved=await fetch(`${origin}/rules`,{method:"POST",headers,body:JSON.stringify(body)});
        assert.equal(saved.status,201);assert.deepEqual((await saved.json()).data.actions,[]);
    }finally{await new Promise(resolve=>server.close(resolve));}
});
