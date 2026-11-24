// Las restricciones comerciales de esta matriz se representan como condiciones en reglas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePromotion } from './commercial-rule-fixture.mjs';
import { getPromotionClock, isWithinPromotionTime, calculateCampaignDeadline } from '../src/promotions/promotionValidity.service.js';
import { subtractBusinessDays, daysBetweenBusinessDates, businessWeekday } from '../src/utils/businessDate.js';
import { evaluateCondition, evaluateRule } from '../src/rules/ruleEvaluator.js';
import { allowedRuleParameters } from '../src/rules/ruleParameters.js';
import { operatorsByType } from '../src/rules/ruleOperators.js';

const base = {
  status: 'active', valid_from_date: '2026-10-20', valid_until_date: '2026-10-21',
  valid_from_time:'22:00:00',valid_until_time:'03:00:00', valid_weekdays:null,
  allowed_categories:null,new_clients_only:0,new_client_days:null,auto_assign:1,auto_activate:1
};
const client = {id:1,category:2,registro:'2026-10-20'};
const assess = (promotion=base, person=client, businessDate='2026-10-21', time='01:30:00') => evaluatePromotion({promotion,client:person,currentDate:businessDate,currentTime:time});

test('reloj real y día operativo quedan separados al cruzar medianoche', () => {
 const fakeDb = {prepare(){return {get(){return {business_date:'2026-10-21'}}}}};
 const clock=getPromotionClock(fakeDb);
 assert.equal(clock.businessDate,'2026-10-21');
 // Control determinista del contexto de elegibilidad, aunque la hora física sea de otro día.
 assert.equal(assess(base,client,clock.businessDate,'01:30:00').eligible,true);
 assert.equal(assess(base,client,'2026-10-22','01:30:00').reason,'PROMOTION_EXPIRED');
});

test('calendario operativo calcula correctamente días y semana, incluyendo año bisiesto', () => {
 assert.equal(subtractBusinessDays('2026-10-21',30),'2026-09-21');
 assert.equal(subtractBusinessDays('2024-03-01',1),'2024-02-29');
 assert.equal(daysBetweenBusinessDates('2026-10-20','2026-10-21'),1);
 assert.equal(businessWeekday('2026-10-21'),3);
 assert.equal(businessWeekday('2026-10-18'),7);
 assert.throws(()=>subtractBusinessDays('2026-10-21',-1),/INVALID_RULE_PERIOD/);
 assert.throws(()=>businessWeekday('2026-02-30'),/INVALID_BUSINESS_DATE/);
});

test('elegibilidad: todas las combinaciones de estado, fecha, horario, weekday, categoría, antigüedad y flags', () => {
 let scenarios=0;
 const statuses=['active','inactive'];
 const ranges=['inside','before','after'];
 const hours=['inside','early','late'];
 const weekdays=[true,false];
 const categories=[true,false];
 const newClients=[true,false];
 const toggles=[0,1];
 for(const status of statuses) for(const range of ranges) for(const hour of hours)
 for(const allowedWeekday of weekdays) for(const allowedCategory of categories) for(const newClient of newClients)
 for(const auto_assign of toggles) for(const auto_activate of toggles) {
   let start='2026-10-20', end='2026-10-21';
   if(range==='before') start='2026-10-22';
   if(range==='after') end='2026-10-20';
   const promotion={
      ...base,status,valid_from_date:start,valid_until_date:end,
      valid_from_time:'22:00:00', valid_until_time:'03:00:00',
      valid_weekdays:JSON.stringify([allowedWeekday?3:4]),
      allowed_categories:JSON.stringify([allowedCategory?2:5]),
      new_clients_only:1,new_client_days:newClient?1:0,auto_assign,auto_activate
   };
   const time=hour==='inside'?'01:30:00':hour==='early'?'17:00:00':'10:00:00';
   const result=assess(promotion,client,'2026-10-21',time);
   const expected=status==='active'&&range==='inside'&&hour==='inside'&&allowedWeekday&&allowedCategory&&newClient;
   assert.equal(result.eligible,expected,JSON.stringify({status,range,hour,allowedWeekday,allowedCategory,newClient,auto_assign,auto_activate}));
   scenarios++;
 }
 assert.equal(scenarios,576);
});

test('horario nocturno: límites inclusivos y no cruce explícito', () => {
 for(const [now,from,to,expected] of [
  ['22:00:00','22:00:00','03:00:00',true],
  ['23:59:59','22:00:00','03:00:00',true],
  ['00:00:00','22:00:00','03:00:00',true],
  ['03:00:00','22:00:00','03:00:00',true],
  ['03:00:01','22:00:00','03:00:00',false],
  ['21:59:59','22:00:00','03:00:00',false],
  ['17:00:00','16:00:00','18:00:00',true],
  ['19:00:00','16:00:00','18:00:00',false],
  ['01:00:00',null,null,true]
 ]) assert.equal(isWithinPromotionTime(now,from,to),expected,`${now} / ${from} / ${to}`);
});

test('categoría nula, JSON malformado, exclusiones de días y nuevo cliente', () => {
 assert.equal(assess({...base,allowed_categories:'[2]'},{...client,category:null}).reason,'CLIENT_CATEGORY_NOT_ALLOWED');
 assert.equal(assess({...base,allowed_categories:null},{...client,category:null}).eligible,true);
 assert.equal(assess({...base,valid_weekdays:'nonsense'}).reason,'INVALID_PROMOTION_WEEKDAYS');
 assert.equal(assess({...base,allowed_categories:'{bad}'}).reason,'INVALID_PROMOTION_CATEGORIES');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:null}).reason,'NEW_CLIENT_DAYS_NOT_CONFIGURED');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:0}).reason,'CLIENT_NOT_NEW');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:1}).eligible,true);
 assert.equal(assess({...base,new_clients_only:1,new_client_days:'abc'}).reason,'INVALID_NEW_CLIENT_DAYS');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:2.5}).reason,'INVALID_NEW_CLIENT_DAYS');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:1},{...client,registro:'2026-02-30'}).reason,'INVALID_CLIENT_REGISTRATION_DATE');
 assert.equal(assess({...base,new_clients_only:1,new_client_days:5},{...client,registro:'2026-10-22'}).reason,'INVALID_CLIENT_REGISTRATION_DATE');
});

test('límite de campaña anclado a apertura real, nunca a activación del cliente', () => {
 const campaign = { valid_from_time: '22:00:00', valid_until_time: '03:00:00' };
 assert.deepEqual(calculateCampaignDeadline({campaign,businessDay:{created_date:'2026-10-21',created_time:'15:00:00'}}),{date:'2026-10-22',time:'03:00:00'});
 assert.deepEqual(calculateCampaignDeadline({campaign,businessDay:{created_date:'2026-10-22',created_time:'01:00:00'}}),{date:'2026-10-22',time:'03:00:00'});
 assert.equal(calculateCampaignDeadline({campaign:{...campaign,valid_until_time:null},businessDay:{created_date:'2026-10-22',created_time:'01:00:00'}}),null);
});

test('todas las combinaciones válidas de operadores y tipos de regla', () => {
 const profiles={number:100,date:'2026-10-21',time:'01:30:00',text:'M'};
 const pairs={
  number:{value:100,second:101,list:'[100,105]',not:'[110,111]'},
  date:{value:'2026-10-21',second:'2026-10-22'},
  time:{value:'01:30:00',second:'02:00:00'},
  text:{value:'M',list:'["M","F"]',not:'["F"]'}
 };
 let cases=0;
 for (const {key,type} of allowedRuleParameters) {
   for(const operator of operatorsByType[type]) {
     const info=pairs[type];
     const value=operator==='in'?info.list:operator==='not_in'?info.not:info.value;
     const condition={parameter:key,operator,value,second_value:info.second};
     const result=evaluateCondition({condition,profile:{[key]:profiles[type]}});
     assert.equal(typeof result,'boolean',`${key} ${operator}`);
     if (['=','>=','<=','between','in','not_in'].includes(operator)) assert.equal(result,true,`${key} ${operator}`);
     cases++;
   }
 }
 assert.ok(cases>200,`Se comprobaron ${cases} parejas de parámetros/operadores`);
});

test('reglas con horario cruzado, todas las condiciones, nulos y números inválidos', () => {
 const cond=(parameter,operator,value,second_value)=>({parameter,operator,value,second_value});
 assert.equal(evaluateCondition({condition:cond('deposit_time','between','22:00:00','02:00:00'),profile:{deposit_time:'01:30:00'}}),true);
 assert.equal(evaluateCondition({condition:cond('deposit_time','between','22:00:00','02:00:00'),profile:{deposit_time:'10:30:00'}}),false);
 assert.equal(evaluateCondition({condition:cond('total_deposits','!=','no es numero'),profile:{total_deposits:1500}}),false);
 assert.equal(evaluateCondition({condition:cond('netwin','not_in','[null]'),profile:{netwin:100}}),false);
 assert.equal(evaluateCondition({condition:cond('deposit_amount','>=','Infinity'),profile:{deposit_amount:9000}}),false);
 assert.equal(evaluateCondition({condition:cond('last_game_date','between','2026-10-22','2026-10-21'),profile:{last_game_date:'2026-10-21'}}),false);
 assert.equal(evaluateCondition({condition:cond('deposit_time','=', '25:00:00'),profile:{deposit_time:'01:00:00'}}),false);
 assert.equal(evaluateRule({conditions:[cond('deposit_amount','>=',1000),cond('netwin','>=',20000)],profile:{deposit_amount:1000,netwin:20000}}),true);
 assert.equal(evaluateRule({conditions:[cond('deposit_amount','>=',1000),cond('netwin','>=',20000)],profile:{deposit_amount:1000,netwin:19999}}),false);
 assert.equal(evaluateRule({conditions:[],profile:{deposit_amount:1000}}),false);
});
