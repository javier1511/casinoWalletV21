// Las restricciones comerciales de esta matriz se representan como condiciones en reglas.
/* =========================================================
   PROMOCIONES Y REGLAS: MATRICES INDEPENDIENTES
   La expectativa se calcula por calendario/segundos y tablas
   independientes, sin llamar a la función que se está probando.
========================================================= */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import { createAudit } from './qa-support.mjs';
import {evaluatePromotion} from './commercial-rule-fixture.mjs';
import {isWithinPromotionTime,calculateCampaignDeadline} from '../src/promotions/promotionValidity.service.js';
import {validatePromotion} from '../src/promotions/promotionInput.js';
import {evaluateCondition,evaluateRule} from '../src/rules/ruleEvaluator.js';
import {allowedRuleParameters} from '../src/rules/ruleParameters.js';
import {operatorsByType,allowedRuleOperators} from '../src/rules/ruleOperators.js';
const audit=createAudit('matriz-promociones-reglas');
const dateShift=(date,offset)=>new Date(Date.parse(date+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const seconds=time=>time.split(':').reduce((n,x)=>n*60+Number(x),0);
const slots=[{from:null,to:null},{from:'09:00:00',to:'18:00:00'},{from:'22:00:00',to:'02:00:00'},{from:'12:00:00',to:null},{from:null,to:'03:00:00'}];
const inTime=(time,from,to)=>{
    const current=seconds(time),start=from===null?null:seconds(from),end=to===null?null:seconds(to);
    if(start!==null&&end!==null&&start>end)return current>=start||current<=end;
    return (start===null||current>=start)&&(end===null||current<=end);
};
const base={id:1,name:'MATRIZ',amount:100,status:'active',valid_from_date:'2026-10-01',valid_until_date:'2026-10-31',valid_from_time:null,valid_until_time:null,allowed_categories:null,valid_weekdays:null,new_clients_only:0,new_client_days:null};

test('cada minuto del día: horario diurno, nocturno, abierto y sin horario',()=>{
    for(const slot of slots)for(let minute=0;minute<1440;minute++){
        const time=String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0')+':00';
        audit.check('horarios-1440-minutos',{slot,time},()=>assert.equal(isWithinPromotionTime(time,slot.from,slot.to),inTime(time,slot.from,slot.to)));
    }
    audit.assertGroup('horarios-1440-minutos');
});
test('cruce completo: 7 días, 20 categorías, antigüedad, filtros, horarios y reutilización',()=>{
    for(let weekday=1;weekday<=7;weekday++)for(let category=1;category<=20;category++)
    for(const age of [0,3,4])for(const restrictions of [0,1])for(const slot of slots)
    for(const time of ['00:00:00','02:00:00','09:00:00','12:00:00','18:00:00','22:00:00','23:59:59'])for(const reuse of [0,1]){
        const date=dateShift('2026-10-19',weekday-1);
        const p={...base,valid_from_time:slot.from,valid_until_time:slot.to,new_clients_only:1,new_client_days:3,reuse_locked_winnings:reuse,
            allowed_categories:restrictions?'[1,2,10,20]':null,valid_weekdays:restrictions?'[1,3,5,7]':null};
        const client={id:1,category,registro:dateShift(date,-age)};
        const expected=age<=3&&inTime(time,slot.from,slot.to)&&(!restrictions||[1,2,10,20].includes(category)&&[1,3,5,7].includes(weekday));
        audit.check('cruce-elegibilidad',{weekday,category,age,restrictions,slot,time,reuse},()=>assert.equal(evaluatePromotion({promotion:p,client,currentDate:date,currentTime:time}).eligible,expected));
    }
    audit.assertGroup('cruce-elegibilidad');
});
test('categorías 1–20: representación numérica/texto/decimal de SQLite',()=>{
    for(let category=1;category<=20;category++)for(const repr of [category,String(category),`${category}.0`])for(let allowed=1;allowed<=20;allowed++){
        audit.check('representacion-categorias',{repr,allowed},()=>assert.equal(evaluatePromotion({promotion:{...base,allowed_categories:JSON.stringify([allowed])},client:{category:repr,registro:'2026-10-20'},currentDate:'2026-10-20',currentTime:'12:00:00'}).eligible,category===allowed));
    }
    audit.assertGroup('representacion-categorias');
});
test('cada combinación de puertas de elegibilidad, incluidos campos malformados',()=>{
    for(let mask=0;mask<256;mask++){
        const p={...base,status:mask&1?'inactive':'active',valid_from_date:mask&2?'2026-10-22':'2026-10-01',valid_until_date:mask&4?'2026-10-20':'2026-10-31',valid_from_time:mask&8?'18:00:00':null,valid_weekdays:mask&16?'[1]':null,allowed_categories:mask&32?'[20]':null,new_clients_only:1,new_client_days:mask&64?0:3};
        if(mask&128)p.allowed_categories='{malformado';
        audit.check('puertas-combinadas',{mask},()=>assert.equal(evaluatePromotion({promotion:p,client:{category:2,registro:'2026-10-20'},currentDate:'2026-10-21',currentTime:'17:00:00'}).eligible,mask===0));
    }
    audit.assertGroup('puertas-combinadas');
});
test('final de campaña: cruces de año, febrero bisiesto y aperturas de madrugada',()=>{
    for(const date of ['2026-12-31','2028-02-28','2026-02-28','2026-10-21'])
    for(const opened of ['00:00:00','01:30:00','15:00:00','23:59:59'])
    for(const window of [{from:'22:00:00',to:'03:00:00'},{from:'08:00:00',to:'19:00:00'},{from:null,to:null}]){
        audit.check('limite-campana',{date,opened,window},()=>{
            const actual=calculateCampaignDeadline({campaign:{valid_from_time:window.from,valid_until_time:window.to},businessDay:{created_date:date,created_time:opened}});
            if(!window.to)return assert.equal(actual,null);
            const next=Boolean((!window.from||window.from>window.to)&&opened>window.to);
            assert.deepEqual(actual,{date:dateShift(date,next?1:0),time:window.to});
        });
    }
    audit.assertGroup('limite-campana');
});
test('formulario: tres modos por dos opciones de activación y confiscación',()=>{
    for(const delivery_mode of ['operator','rule_manual','rule_automatic'])for(const auto_activate of [0,1])for(const forfeit_winnings_on_expiration of [0,1]) {
        assert.equal(validatePromotion({...base,delivery_mode,auto_activate,forfeit_winnings_on_expiration}).valid,true);
    }
    for(const [field,values] of Object.entries({amount:['',0,-1,'1.001','NaN','Infinity',true],valid_from_date:['2026-02-30','2026-13-01','x'],valid_from_time:['24:00','12:60','1:00'],duration_hours:[-1,1,1.5,Infinity],reuse_locked_winnings:[0],allowed_categories:[[0],[21],['x']],valid_weekdays:[[0],[8],['lunes']],auto_assign:[1],new_clients_only:[1]}))for(const value of values){
        audit.check('entradas-invalidas',{field,value},()=>assert.equal(validatePromotion({...base,[field]:value}).valid,false));
    }
    audit.assertGroup('entradas-invalidas');
});
/* Cada parámetro declarado debe implementar sólo sus operadores permitidos. */
const comparison=(operator,current,value,second)=>{
    if(operator==='=')return current===value;
    if(operator==='!=')return current!==value;
    if(operator==='>')return current>value;
    if(operator==='>=')return current>=value;
    if(operator==='<')return current<value;
    if(operator==='<=')return current<=value;
    if(operator==='between')return current>=value&&current<=second;
    if(operator==='in')return value.includes(current);
    if(operator==='not_in')return !value.includes(current);
};
test('todos los parámetros y operadores de reglas: límites, nulos y tipos',()=>{
    const examples={number:[9,10,11],date:['2026-10-20','2026-10-21','2026-10-22'],time:['09:59:59','10:00:00','10:00:01'],text:['A','B','C']};
    for(const parameter of allowedRuleParameters)for(const operator of allowedRuleOperators)for(const current of [...examples[parameter.type],null,undefined]){
        const values=examples[parameter.type];const list=['in','not_in'].includes(operator);const value=list?[values[1],values[2]]:values[1];
        const expected=current!=null&&operatorsByType[parameter.type].includes(operator)&&comparison(operator,current,value,values[2]);
        audit.check('operadores-parametros',{parameter:parameter.key,type:parameter.type,operator,current},()=>assert.equal(evaluateCondition({condition:{parameter:parameter.key,operator,value,second_value:values[2]},profile:{[parameter.key]:current}}),expected));
    }
    audit.assertGroup('operadores-parametros');
});
test('conjunción AND de seis restricciones: todas sus 64 combinaciones',()=>{
    const conditions=[{parameter:'deposit_amount',operator:'>=',value:100},{parameter:'current_category',operator:'in',value:'["2","20"]'},{parameter:'age',operator:'between',value:18,second_value:80},{parameter:'deposit_time',operator:'between',value:'22:00',second_value:'02:00'},{parameter:'gender',operator:'=',value:'M'},{parameter:'promotion_wagered_amount',operator:'>=',value:50}];
    for(let mask=0;mask<64;mask++){
        const profile={deposit_amount:mask&1?99:100,current_category:mask&2?'1':'2',age:mask&4?17:18,deposit_time:mask&8?'12:00':'01:00',gender:mask&16?'F':'M',promotion_wagered_amount:mask&32?49:50};
        audit.check('reglas-and',{mask},()=>assert.equal(evaluateRule({conditions,profile}),mask===0));
    }
    audit.assertGroup('reglas-and');
});
after(()=>audit.save());
