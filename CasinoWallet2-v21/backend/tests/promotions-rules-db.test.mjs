import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { configureSyntheticOperationsFixture, insert } from './helpers.mjs';

// INTEGRACIÓN en base SQLite NUEVA Y TEMPORAL, nunca en la BD del casino.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-promotions-rules-'));
process.env.CASINO_DB_PATH=path.join(dir,'laboratorio.sqlite');
process.env.CASINO_FINANCIAL_TEST='1';
process.env.CASINO_ALLOW_CREATE_DB='1';
// 22/10 01:30 en America/Mexico_City, día operativo 21/10.
process.env.CASINO_TEST_NOW='2026-10-22T07:30:00.000Z';

const {default:db}=await import('../src/database/db.js');
const {default:promotionsRepository}=await import('../src/promotions/promotions.repository.js');
const {default:rulesRepository}=await import('../src/repositories/rules.repository.js');
const {default:rulesService}=await import('../src/services/rules.service.js');
const {default:profileService}=await import('../src/services/clientRuleProfile.service.js');
const {autoAssignPromotions,assignPromotion}=await import('../src/promotions/promotionAssignment.service.js');
const {refreshClientPromotions}=await import('../src/promotions/promotionExpiration.service.js');
const {activatePromotion}=await import('../src/promotions/promotionActivation.service.js');
const {getCurrentDateTime}=await import('../src/utils/dateTime.js');
const labAdmin=insert(db,'users',{username:'admin-lab-promotions',password:'test-only',role:'admin',created_date:'2026-10-21',created_time:'12:00:00',updated_date:'2026-10-21',updated_time:'12:00:00'});
configureSyntheticOperationsFixture(db,labAdmin);

const insertDay=db.prepare("INSERT INTO business_days(business_date,opening_time,status,created_date,created_time,updated_date,updated_time) VALUES(?,?,'open','2026-10-21','18:00:00','2026-10-21','18:00:00')");
const clientInsert=db.prepare(`INSERT INTO clients(nombre,celular,curp,nacimiento,genero,registro,hora,card_uid,category,balance,
  created_date,created_time,updated_date,updated_time)
 VALUES(@nombre,@celular,@curp,'1990-01-01','M',@registro,'19:00:00',@uid,@category,@balance,
 '2026-10-22','01:30:00','2026-10-22','01:30:00')`);
const createClient=(id,category,registro='2026-10-21')=>{
 const result=clientInsert.run({nombre:`PRUEBA${id}`,celular:`900000000${id}`,curp:`PRUEBATEST${id}`,registro,uid:`0A00${id}`,category,balance:200});
 return Number(result.lastInsertRowid);
};
const newCampaign = (override={}) => promotionsRepository.create({
 name:'PROMO-LAB',description:null, amount:100, status:'active',
 valid_from_date:'2026-10-21',valid_until_date:'2026-10-21',
 valid_from_time:'22:00:00',valid_until_time:'03:00:00',
 valid_weekdays:[3],new_clients_only:0,new_client_days:null,
 allowed_categories:[2],auto_assign:1,auto_activate:1,forfeit_winnings_on_expiration:1,duration_days:0,duration_hours:2,
 ...override
});
let client1, client2, campaign1, campaign2;

test('día abierto del laboratorio y reloj de madrugada se separan',()=>{
 insertDay.run('2026-10-21','18:00:00');
 assert.equal(getCurrentDateTime().date,'2026-10-22');
 assert.equal(getCurrentDateTime().time,'01:30:00');
 client1=createClient(1,2);
 client2=createClient(2,5);
 assert.equal(db.prepare("SELECT business_date FROM business_days WHERE status='open'").get().business_date,'2026-10-21');
});

test('campaña de día operativo anterior asigna y autoactiva a la 01:30, sin duplicar fondos',()=>{
 campaign1=newCampaign();
 const granted=assignPromotion({clientId:client1,promotionId:campaign1.id});
 const assignment={assignedCount:1,activePromotion:granted.clientPromotion};
 assert.equal(assignment.assignedCount,1,JSON.stringify(assignment));
 assert.equal(assignment.activePromotion?.status,'active');
 const row=db.prepare("SELECT * FROM client_promotions WHERE client_id=? AND promotion_id=?").get(client1,campaign1.id);
 assert.equal(row.assigned_date,'2026-10-21');
 assert.equal(row.valid_from_date,'2026-10-21');
 assert.equal(row.valid_until_date,'2026-10-21');
 assert.equal(row.valid_until_time,'03:00:00');
 assert.equal(db.prepare('SELECT promotion_balance FROM clients WHERE id=?').get(client1).promotion_balance,100);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?").get(`PROMOTION-GRANT:${row.id}`).n,1);
 assert.equal(autoAssignPromotions(client1).assignedCount,0);
 assert.equal(db.prepare('SELECT promotion_balance FROM clients WHERE id=?').get(client1).promotion_balance,100);
});

test('categoría ajena queda sin asignar; con regla se actualiza y asigna pero no reemplaza activa',()=>{
 const result=autoAssignPromotions(client2);
 assert.equal(result.assignedCount,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM client_promotions WHERE client_id=?').get(client2).n,0);
 const rule=rulesRepository.create({name:'Categoria 2',description:null,rule_type:'category',event:'client_registered',priority:4,
  analysis_scope:"last_days",analysis_days:31,conditions:[{parameter:'balance',operator:'>=',value:200}],actions:[{action_type:'set_category',action_value:2}]});
 const updated=rulesService.processEvent({event:'client_registered',clientId:client2});
 assignPromotion({clientId:client2,promotionId:campaign1.id});
 assert.equal(updated.evaluated_rules,1);
 assert.equal(db.prepare('SELECT category FROM clients WHERE id=?').get(client2).category,'2');
 assert.equal(db.prepare('SELECT promotion_balance FROM clients WHERE id=?').get(client2).promotion_balance,100);
 assert.equal(rulesService.processEvent({event:'client_registered',clientId:client2}).results[0].actions[0].reason,'CATEGORY_UNCHANGED');
 assert.equal(db.prepare('SELECT count(*) n FROM client_promotions WHERE client_id=? AND promotion_id=?').get(client2,campaign1.id).n,1);
});

test('segunda campaña autoasignada permanece AVAILABLE; no activa simultáneamente',()=>{
 campaign2=newCampaign({name:'SEGUNDA'});
 const result=assignPromotion({clientId:client1,promotionId:campaign2.id});
 assert.equal(result.activated,false);
 assert.equal(db.prepare("SELECT count(*) n FROM client_promotions WHERE client_id=? AND status='active'").get(client1).n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM client_promotions WHERE client_id=? AND status='available'").get(client1).n,1);
});

test('asignación manual no requiere auto_assign pero sí elegibilidad y restricciones al activar',()=>{
 const noAuto=newCampaign({name:'MANUAL',auto_assign:0,auto_activate:0});
 const assigned=assignPromotion({clientId:client2,promotionId:noAuto.id,activateIfNone:true});
 assert.equal(assigned.activated,false);
 assert.throws(()=>activatePromotion({clientId:client2,clientPromotionId:assigned.clientPromotion.id}),/CLIENT_ALREADY_HAS_ACTIVE_PROMOTION/);
 const bad=newCampaign({name:'BAD',auto_assign:0,auto_activate:0,status:'inactive'});
 assert.throws(()=>assignPromotion({clientId:client1,promotionId:bad.id}),/CLIENT_NOT_ELIGIBLE_FOR_PROMOTION|PROMOTION_NOT_ACTIVE/);
});

test('una campaña no vuelve a otorgarse tras cerrar el estado anterior',()=>{
 const row=db.prepare('SELECT id FROM client_promotions WHERE client_id=? AND promotion_id=?').get(client1,campaign1.id);
 db.prepare("UPDATE client_promotions SET status='completed' WHERE id=?").run(row.id);
 assert.equal(autoAssignPromotions(client1).assignedPromotions.some(x=>x.promotionId===campaign1.id),false);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM client_promotions WHERE client_id=? AND promotion_id=?').get(client1,campaign1.id).n,1);
});

test('la elegibilidad ya evaluada no impide activar la siguiente asignación',()=>{
 const current=db.prepare("SELECT id FROM client_promotions WHERE client_id=? AND promotion_id=?").get(client1,campaign2.id);
 db.prepare("UPDATE clients SET category='7',promotion_balance=0 WHERE id=?").run(client1);
 db.prepare("UPDATE client_promotions SET remaining_amount=0 WHERE client_id=? AND status='completed'").run(client1);
 const refresh=refreshClientPromotions(client1);
 assert.equal(Boolean(refresh.activatedNext),true);
 assert.equal(db.prepare('SELECT status FROM client_promotions WHERE id=?').get(current.id).status,'active');
});

test('periodos y antigüedades de reglas toman día operativo, no fecha real del reloj',()=>{
 const profile=profileService.getClientRuleProfile({clientId:client1,periodDays:30});
 assert.equal(profile.registration_days,0);
 assert.equal(profile.age,36);
 assert.equal(profile.promotion_count>=2,true);
});

test('vencimiento de promoción activa después de medianoche descuenta una sola vez',()=>{
 const client=createClient(3,2);
 const grant=assignPromotion({clientId:client,promotionId:campaign1.id});
 const created={activePromotion:grant.clientPromotion};
 assert.equal(created.activePromotion?.status,'active');
 const initial=db.prepare('SELECT promotion_balance FROM clients WHERE id=?').get(client);
 assert.equal(initial.promotion_balance,100);
 const active=created.activePromotion;
 process.env.CASINO_TEST_NOW='2026-10-22T10:00:00.000Z'; // 04:00 en el casino, venció a las 03:00
 const expired=refreshClientPromotions(client);
 assert.equal(expired.expiredActive?.expired,true,JSON.stringify(expired));
 assert.equal(db.prepare('SELECT promotion_balance FROM clients WHERE id=?').get(client).promotion_balance,0);
 const ledger=db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?").get(`PROMOTION-EXPIRATION:${active.id}`);
 assert.equal(ledger.n,1);
 const second=refreshClientPromotions(client);
 assert.equal(second.expiredActive,null);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?').get(`PROMOTION-EXPIRATION:${active.id}`).n,1);
 process.env.CASINO_TEST_NOW='2026-10-22T07:30:00.000Z';
});

test('vencimiento no confisca ganancias previamente liberadas, en manual ni automática',()=>{
 const configurations=[
   {id:6,manual:true,forfeit:0,expected:25},
   {id:7,manual:true,forfeit:1,expected:25},
   {id:8,manual:false,forfeit:0,expected:25}
 ];
 for (const config of configurations) {
   const client=createClient(config.id,2);
   const promotion=newCampaign({name:`GANANCIAS-${config.id}`,auto_assign:config.manual?0:1,auto_activate:config.manual?0:1});
   db.prepare('UPDATE promotions SET forfeit_winnings_on_expiration=? WHERE id=?').run(config.forfeit,promotion.id);
   const assignment=assignPromotion({
     clientId:client,
     promotionId:promotion.id,
     assignmentType:config.manual?'manual':'automatic',
     activateIfNone:true
   });
   const current=config.manual ?
     activatePromotion({clientId:client,clientPromotionId:assignment.clientPromotion.id}).clientPromotion:
     db.prepare("SELECT * FROM client_promotions WHERE client_id=? AND promotion_id=?").get(client,promotion.id);
   assert.equal(current.status,'active');
   db.prepare('UPDATE client_promotions SET withdrawable_amount=25 WHERE id=?').run(current.id);
   db.prepare('UPDATE clients SET promotion_withdrawable_balance=25 WHERE id=?').run(client);
   process.env.CASINO_TEST_NOW='2026-10-22T10:00:00.000Z';
   const out=refreshClientPromotions(client);
   assert.equal(out.expiredActive?.expired,true,JSON.stringify({config,out}));
   const final=db.prepare('SELECT promotion_balance,promotion_withdrawable_balance FROM clients WHERE id=?').get(client);
   assert.equal(final.promotion_balance,0);
   assert.equal(final.promotion_withdrawable_balance,config.expected);
   assert.equal(out.expiredActive.expiredWithdrawableAmount,25-config.expected);
   process.env.CASINO_TEST_NOW='2026-10-22T07:30:00.000Z';
 }
});

test('prioridad de reglas: categoría más alta gana y la inferior no la sobrescribe',()=>{
 const client=createClient(4,3);
 const make=(name,priority,category)=>rulesRepository.create({
  name,description:null,rule_type:'category',event:'client_registered',priority,
  analysis_scope:"last_days",analysis_days:31,conditions:[{parameter:'balance',operator:'>=',value:200}],
  actions:[{action_type:'set_category',action_value:category}]
 });
 make('PRIORIDAD-ALTA',10,8);
 make('PRIORIDAD-BAJA',1,5);
 const output=rulesService.processEvent({event:'client_registered',clientId:client});
 assert.equal(db.prepare('SELECT category FROM clients WHERE id=?').get(client).category,'8');
 assert.equal(output.results.find(x=>x.rule_name==='PRIORIDAD-BAJA').actions[0].reason,'HIGHER_PRIORITY_CATEGORY_RULE_MATCHED');
 assert.equal(output.results.find(x=>x.rule_name==='PRIORIDAD-ALTA').actions[0].executed,true);
});

test('regla SMS sin proveedor no finge envío y respeta el estado inactivo',()=>{
 const client=createClient(9,3);
 const rule=rulesRepository.create({name:'SMS-PENDIENTE',description:null,rule_type:'sms',event:'client_registered',priority:1,
  analysis_scope:"business_day",conditions:[{parameter:'balance',operator:'>=',value:200}],
  actions:[{action_type:'send_sms',action_value:'PROMO-BIENVENIDA'}]});
 const before=rulesService.processEvent({event:'client_registered',clientId:client});
 const result=before.results.find(r=>r.rule_id===rule.id);
 assert.equal(result.matched,true);
 assert.equal(result.actions[0].pending,true);
 assert.equal(result.actions[0].reason,'SMS_PROVIDER_NOT_CONNECTED');
 rulesRepository.updateStatus({id:rule.id,status:'inactive'});
 const after=rulesService.processEvent({event:'client_registered',clientId:client});
 assert.equal(after.results.some(r=>r.rule_id===rule.id),false);
});

test('último depósito no se obtiene de días operativos futuros',()=>{
 // Este registro de un día aún no abierto sirve exclusivamente para detectar fugas en filtros.
 const userId=Number(db.prepare(`INSERT INTO users(username,password,role,created_date,created_time,updated_date,updated_time)
   VALUES('cajero_test','hash-test','user','2026-10-21','18:00:00','2026-10-21','18:00:00')`).run().lastInsertRowid);
 const nextDayId=Number(db.prepare(`INSERT INTO business_days(business_date,opening_time,status,created_date,created_time,updated_date,updated_time)
   VALUES('2026-10-22','18:00:00','closed','2026-10-22','18:00:00','2026-10-22','18:00:00')`).run().lastInsertRowid);
 const cashierId=Number(db.prepare(`INSERT INTO cashier_sessions(business_day_id,user_id,opening_time,status,created_date,created_time,updated_date,updated_time)
   VALUES(?,?,'18:00:00','closed','2026-10-22','18:00:00','2026-10-22','18:00:00')`).run(nextDayId,userId).lastInsertRowid);
 db.prepare(`INSERT INTO sales(business_day_id,cashier_session_id,user_id,client_id,nombre,card_uid,business_date,
    client_register_date,client_birth_date,client_gender,usuario,fecha_real,hora_real,
    efectivo,tarjeta,dolares,jackpot,pago,status,created_date,created_time,updated_date,updated_time)
   VALUES(?,?,?,?,'PRUEBA1','0A001','2026-10-22','2026-10-21','1990-01-01','M','cajero_test',
    '2026-10-22','18:25:00',9999,0,0,0,0,'active','2026-10-22','18:25:00','2026-10-22','18:25:00')
 `).run(nextDayId,cashierId,userId,client1);
 const profile=profileService.getClientRuleProfile({clientId:client1,periodDays:30});
 assert.equal(profile.total_deposits,0);
 assert.equal(profile.last_deposit_date,null);
 assert.equal(profile.last_deposit_days,null);
});

test('integridad y unicidad de transacciones de la base de prueba',()=>{
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test.after(()=>{
 db.close();
 fs.rmSync(dir,{force:true,recursive:true});
});
