/* =========================================================
   CICLO DE PROMOCIONES + REGLAS CON SQLITE REAL AISLADA
   Cruza acciones y eventos, automatismos, cliente en máquina,
   ganancias jugables y madrugada con día operativo anterior.
========================================================= */
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {configureSyntheticOperationsFixture,insert} from './helpers.mjs';
import {createAudit} from './qa-support.mjs';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'qa-promotions-validation-'));
process.env.CASINO_DB_PATH=path.join(directory,'test.sqlite');
process.env.CASINO_FINANCIAL_TEST='1';process.env.NODE_ENV='test';
process.env.CASINO_TEST_NOW='2026-10-22T07:30:00.000Z';
const {default:db}=await import('../src/database/db.js');
const {default:campaigns}=await import('../src/promotions/promotions.repository.js');
const {default:rules}=await import('../src/repositories/rules.repository.js');
const {default:engine}=await import('../src/services/rules.service.js');
const {assignPromotion,autoAssignPromotions}=await import('../src/promotions/promotionAssignment.service.js');
const {activatePromotion}=await import('../src/promotions/promotionActivation.service.js');
const {refreshClientPromotions,expireActivePromotion}=await import('../src/promotions/promotionExpiration.service.js');
const {runPromotionAutomationBatch}=await import('../src/promotions/promotionAutomation.service.js');
const {createRule}=await import('../src/controllers/rules.controller.js');
const {allowedRuleEvents}=await import('../src/rules/ruleEvents.js');
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/session9-sanitized.json',import.meta.url)));
const audit=createAudit('validaciones-y-cancelacion');
function reset(){
    process.env.CASINO_TEST_NOW='2026-10-22T07:30:00.000Z';
    db.transaction(()=>{
        db.pragma('defer_foreign_keys = ON');
        for(const {name}of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all())if(!['security_metadata','fiscal_profiles','fiscal_tax_concepts','commercial_deposit_policies','balance_wagering_rules'].includes(name))db.exec(`DELETE FROM "${name}"`);
        for(const table of ['users','business_days','clients','gateways','machines'])for(const row of fixture[table])insert(db,table,row);
        db.prepare("UPDATE business_days SET business_date='2026-10-21',created_date='2026-10-21',created_time='18:00:00'").run();
        db.prepare("UPDATE clients SET category='1',registro='2026-10-21',balance=200,promotion_balance=0,promotion_withdrawable_balance=0,courtesy_balance=100").run();
        db.prepare('INSERT INTO promotion_automation_state(id,last_client_id) VALUES(1,0)').run();
    }).immediate();
    if(!db.prepare("SELECT 1 FROM fiscal_profiles WHERE status='active'").get())configureSyntheticOperationsFixture(db,3);
}
function campaign(extra={}){return campaigns.create({name:'Matriz QA',description:null,amount:100,status:'active',valid_from_date:'2026-10-21',valid_until_date:'2026-10-21',valid_from_time:'22:00:00',valid_until_time:'03:00:00',valid_weekdays:[3],new_clients_only:1,new_client_days:0,allowed_categories:[2],auto_assign:1,auto_activate:1,forfeit_winnings_on_expiration:1,reuse_locked_winnings:0,duration_days:0,duration_hours:2,...extra});}
function machineSession(clientPromotionId=null){
    insert(db,'machine_sessions',{...fixture.machine_sessions[0],id:99,client_promotion_id:clientPromotionId,business_date:'2026-10-21',status:'active',created_at:'2026-10-22T07:00:00.000Z',promotion_used:0,courtesy_used:0,balance_used:0});
}
const client=()=>db.prepare('SELECT * FROM clients WHERE id=1').get();

/* =========================================================
   CANCELACIÓN E INTEGRIDAD DE FORMULARIOS DE REGLAS
   Son pruebas del controlador real con respuestas capturadas.
   La autenticación de rutas se verifica en la batería base.
========================================================= */
const {cancelClientPromotion}=await import('../src/promotions/clientPromotions.controller.js');
function response(){return {statusCode:200,body:null,status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};}
test('cancelación de disponibles y activas conserva controles con política nueva',()=>{
    for(const active of [false,true])for(const reuse of [0,1]){
        audit.check('cancelacion',{active,reuse},()=>{
            reset();db.prepare("UPDATE clients SET category='2'").run();
            const p=campaign({auto_activate:Number(active),reuse_locked_winnings:reuse});
            const a=assignPromotion({clientId:1,promotionId:p.id}).clientPromotion;
            const res=response();cancelClientPromotion({params:{clientId:1,clientPromotionId:a.id},body:{reason:'Cancelación de laboratorio'},user:{id:3,role:'admin'}},res);
            assert.equal(res.statusCode,200,JSON.stringify(res.body));
            assert.equal(db.prepare('SELECT status FROM client_promotions WHERE id=?').get(a.id).status,'cancelled');
            assert.equal(client().promotion_balance,0);
        });
    }
    audit.assertGroup('cancelacion');
});
test('las condiciones inválidas se rechazan al crear regla y no quedan inertes en producción',()=>{
    for(const condition of [
        {parameter:'deposit_amount',operator:'>=',value:'abc'},
        {parameter:'deposit_amount',operator:'between',value:200,second_value:100},
        {parameter:'birth_date',operator:'=',value:'2026-02-30'},
        {parameter:'deposit_time',operator:'between',value:'25:00',second_value:'26:00'},
        {parameter:'deposit_amount',operator:'in',value:'["invalido"]'}
    ]){
        audit.check('condiciones-invalidas',condition,()=>{
            reset();const res=response();
            createRule({body:{name:'QA valor inválido',rule_type:'category',event:'deposit_created',priority:1,conditions:[condition],actions:[{action_type:'set_category',action_value:2}]}},res);
            assert.equal(res.statusCode,400,`Se guardó: ${JSON.stringify(res.body)}`);
        });
    }
    audit.assertGroup('condiciones-invalidas');
});
test('sin día operativo no asigna ni activa; el planificador sí liquida lo vencido',async()=>{
    await audit.checkAsync('sin-dia-operativo',{},async()=>{
        reset();db.prepare("UPDATE clients SET category='2'").run();const p=campaign({auto_activate:0});
        const a=assignPromotion({clientId:1,promotionId:p.id}).clientPromotion;
        db.prepare("UPDATE business_days SET status='closed'").run();
        assert.throws(()=>autoAssignPromotions(1),/BUSINESS_DAY_NOT_OPEN/);
        assert.throws(()=>activatePromotion({clientId:1,clientPromotionId:a.id}),/BUSINESS_DAY_NOT_OPEN/);
        const result=await runPromotionAutomationBatch(1);assert.equal(result.lastError,null);assert.equal(db.prepare('SELECT status FROM client_promotions WHERE id=?').get(a.id).status,'expired');assert.equal(client().promotion_balance,0);
    });audit.assertGroup('sin-dia-operativo');
});
test('no activa promoción de otro cliente ni reemplaza una activa',()=>{
    audit.check('identidad-activacion',{},()=>{
        reset();db.prepare("UPDATE clients SET category='2'").run();
        const p1=campaign(),p2=campaign({name:'Siguiente',auto_activate:0});
        const a1=assignPromotion({clientId:1,promotionId:p1.id}).clientPromotion;
        const a2=assignPromotion({clientId:1,promotionId:p2.id}).clientPromotion;
        assert.throws(()=>activatePromotion({clientId:2,clientPromotionId:a1.id}),/NOT_OWNED/);
        assert.throws(()=>activatePromotion({clientId:1,clientPromotionId:a2.id}),/ALREADY_HAS_ACTIVE/);
        assert.equal(client().promotion_balance,100);
    });audit.assertGroup('identidad-activacion');
});
test('SMS sin proveedor se informa como pendiente y no como enviado',()=>{
    audit.check('sms-pendiente',{},()=>{
        reset();rules.create({name:'SMS QA',rule_type:'sms',event:'deposit_created',priority:1,
            conditions:[{parameter:'deposit_amount',operator:'>=',value:100}],actions:[{action_type:'send_sms',action_value:'Plantilla QA'}]});
        const action=engine.processEvent({event:'deposit_created',clientId:1,context:{deposit_amount:100}}).results[0].actions[0];
        assert.equal(action.executed,false);assert.equal(action.pending,true);assert.equal(action.reason,'SMS_PROVIDER_NOT_CONNECTED');
    });audit.assertGroup('sms-pendiente');
});
after(()=>{audit.save();db.close();fs.rmSync(directory,{recursive:true,force:true});});
