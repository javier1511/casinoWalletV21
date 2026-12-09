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
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'qa-promotions-lifecycle-'));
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
const audit=createAudit('ciclos-reglas-sqlite');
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

test('12 eventos × 128 combinaciones: categoría sin asignaciones ocultas',()=>{
    for(const {key:event}of allowedRuleEvents)for(let mask=0;mask<128;mask++){
        const options={autoAssign:mask&1?1:0,autoActivate:mask&2?1:0,reuse:mask&4?1:0,inMachine:Boolean(mask&8),matches:Boolean(mask&16),inTime:Boolean(mask&32),forfeit:mask&64?1:0,event};
        audit.check('eventos-reglas-promociones',options,()=>{
            reset();if(!options.inTime)process.env.CASINO_TEST_NOW='2026-10-22T18:00:00.000Z';
            const p=campaign({auto_assign:options.autoAssign,auto_activate:options.autoActivate,reuse_locked_winnings:options.reuse,forfeit_winnings_on_expiration:options.forfeit});
            if(options.inMachine)machineSession();
            rules.create({name:'Primera',rule_type:'category',event,priority:100,conditions:[{parameter:'deposit_amount',operator:'>=',value:100}],actions:[{action_type:'set_category',action_value:2}]});
            rules.create({name:'Segunda',rule_type:'category',event,priority:10,conditions:[{parameter:'deposit_amount',operator:'>=',value:100}],actions:[{action_type:'set_category',action_value:3}]});
            const fire=()=>engine.processEvent({event,clientId:1,context:{deposit_amount:options.matches?100:99}});
            fire();fire();autoAssignPromotions(1);
            assert.equal(String(client().category),options.matches?'2':'1');
            const expectedAssigned=false;
            const assignment=db.prepare('SELECT * FROM client_promotions WHERE client_id=1 AND promotion_id=?').all(p.id);
            assert.equal(assignment.length,expectedAssigned?1:0);
            const active=expectedAssigned&&options.autoActivate&&!options.inMachine;
            assert.equal(client().promotion_balance,active?100:0);
            assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE transaction_type='promotion_grant'").get().n,active?1:0);
            if(expectedAssigned){assert.equal(assignment[0].reuse_locked_winnings,1);assert.equal(assignment[0].status,active?'active':'available');}
            if(active){assert.equal(assignment[0].assigned_date,'2026-10-21');assert.equal(assignment[0].valid_until_date,'2026-10-21');assert.equal(assignment[0].valid_until_time,'03:00:00');}
        });
    }
    audit.assertGroup('eventos-reglas-promociones');
});
test('manual y automática: no duplicar una campaña en ningún estado histórico',()=>{
    for(const state of ['available','active','completed','expired','cancelled'])for(const reuse of [0,1])for(const automatic of [0,1]){
        audit.check('duplicados-estados',{state,reuse,automatic},()=>{
            reset();db.prepare("UPDATE clients SET category='2'").run();
            const p=campaign({reuse_locked_winnings:reuse,auto_activate:0});
            const first=assignPromotion({clientId:1,promotionId:p.id,assignmentType:automatic?'automatic':'manual',activateIfNone:false});
            db.prepare('UPDATE client_promotions SET status=? WHERE id=?').run(state,first.clientPromotion.id);
            assert.throws(()=>assignPromotion({clientId:1,promotionId:p.id}),/ALREADY_HAS_THIS_PROMOTION/);
            autoAssignPromotions(1);assert.equal(db.prepare('SELECT COUNT(*) n FROM client_promotions WHERE promotion_id=?').get(p.id).n,1);
        });
    }
    audit.assertGroup('duplicados-estados');
});
test('vencimiento: política nueva × confiscación × cliente en máquina × antes/límite/después',()=>{
    for(const reuse of [0,1])for(const forfeit of [0,1])for(const inMachine of [false,true])for(const offset of [-1,0,1]){
        audit.check('expiracion-combinada',{reuse,forfeit,inMachine,offset},()=>{
            reset();db.prepare("UPDATE clients SET category='2'").run();
            const p=campaign({reuse_locked_winnings:reuse,forfeit_winnings_on_expiration:forfeit});
            const a=assignPromotion({clientId:1,promotionId:p.id}).clientPromotion;
            db.prepare('UPDATE client_promotions SET locked_winnings_amount=25,gross_winnings_amount=25 WHERE id=?').run(a.id);
            if(inMachine)machineSession(a.id);
            process.env.CASINO_TEST_NOW=new Date(Date.parse('2026-10-22T09:00:00Z')+offset*1000).toISOString();
            expireActivePromotion(a.id);expireActivePromotion(a.id);
            const current=db.prepare('SELECT * FROM client_promotions WHERE id=?').get(a.id);
            const expires=offset>0&&!inMachine;
            assert.equal(current.status,expires?'expired':'active');
            assert.equal(client().promotion_balance,expires?0:100);
            if(reuse)assert.equal(current.locked_winnings_amount,expires&&forfeit?0:25);
            assert.ok(db.prepare("SELECT COUNT(*) n FROM wallet_transactions WHERE reference=?").get(`PROMOTION-EXPIRATION:${a.id}`).n<=1);
        });
    }
    audit.assertGroup('expiracion-combinada');
});
test('planificador: activa una asignación existente, tandas y reinicio de cursor',async()=>{
    await audit.checkAsync('planificador',{},async()=>{
        reset();db.prepare("UPDATE clients SET category='2'").run();
        process.env.CASINO_TEST_NOW='2026-10-22T18:00:00.000Z';const p=campaign({valid_until_date:'2026-10-23'});
        await runPromotionAutomationBatch(1);assert.equal(db.prepare('SELECT COUNT(*) n FROM client_promotions').get().n,0);
        assignPromotion({clientId:1,promotionId:p.id,activateIfNone:false});
        process.env.CASINO_TEST_NOW='2026-10-23T05:00:00.000Z';
        await runPromotionAutomationBatch(1);await runPromotionAutomationBatch(1);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM client_promotions WHERE promotion_id=?').get(p.id).n,1);
        assert.equal(client().promotion_balance,100);
        db.prepare('UPDATE promotion_automation_state SET last_client_id=0 WHERE id=1').run();await runPromotionAutomationBatch(1);
        assert.equal(client().promotion_balance,100);
    });audit.assertGroup('planificador');
});
test('reglas: categorías fuera de 1–20 se rechazan antes de guardar',()=>{
    for(const actionValue of [0,21,-1,'VIP',2.5]){
        audit.check('validacion-categoria-regla',{actionValue},()=>{
            reset();let code=0;let body;
            const res={status(n){code=n;return this;},json(b){body=b;return this;}};
            createRule({body:{name:'INVALIDA',rule_type:'category',event:'deposit_created',priority:1,conditions:[{parameter:'deposit_amount',operator:'>=',value:100}],actions:[{action_type:'set_category',action_value:actionValue}]}},res);
            assert.equal(code,400,`Código ${code}; respuesta ${JSON.stringify(body)}`);
        });
    }audit.assertGroup('validacion-categoria-regla');
});
test('integridad final y conservación de relaciones',()=>{assert.deepEqual(db.pragma('foreign_key_check'),[]);assert.equal(db.pragma('integrity_check',{simple:true}),'ok');});
after(()=>{audit.save();db.close();fs.rmSync(directory,{recursive:true,force:true});});
