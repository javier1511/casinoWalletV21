// Las restricciones comerciales de esta matriz se representan como condiciones en reglas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePromotion } from './commercial-rule-fixture.mjs';
import { isWithinPromotionTime, calculateCampaignDeadline } from '../src/promotions/promotionValidity.service.js';
import { evaluateCondition, evaluateRule } from '../src/rules/ruleEvaluator.js';
import { formatDate, toIsoDate } from '../../frontend/DateFormat.js';

const basePromotion = {
  id: 1, name: 'LAB', amount: 100, status: 'active',
  valid_from_date: '2026-10-20', valid_until_date: '2026-10-30',
  valid_from_time: '16:00:00', valid_until_time: '19:00:00',
  valid_weekdays: null, allowed_categories: null,
  new_clients_only: 0, new_client_days: null,
  auto_assign: 1, auto_activate: 1
};
const baseClient = { id:1, registro:'2026-10-21', category:null };
const evaluate = (changes = {}, client = baseClient, date = '2026-10-21', time = '17:00:00') =>
  evaluatePromotion({ promotion:{ ...basePromotion, ...changes }, client, currentDate:date, currentTime:time });
const disallowed = [
  ['promoción deshabilitada', {status:'inactive'}, 'PROMOTION_NOT_ACTIVE'],
  ['no iniciada', {valid_from_date:'2026-10-22'}, 'PROMOTION_NOT_STARTED'],
  ['vencida', {valid_until_date:'2026-10-20'}, 'PROMOTION_EXPIRED'],
  ['fuera de horario', {valid_from_time:'18:00:00'}, 'OUTSIDE_PROMOTION_TIME'],
  ['categoría restringida', {allowed_categories:'[2]'}, 'CLIENT_CATEGORY_NOT_ALLOWED'],
  ['día no permitido', {valid_weekdays:'[7]'}, 'INVALID_WEEKDAY'],
  ['cliente no nuevo', {new_clients_only:1,new_client_days:0}, 'CLIENT_NOT_NEW'],
  ['faltan días de nuevo', {new_clients_only:1,new_client_days:null}, 'NEW_CLIENT_DAYS_NOT_CONFIGURED']
];
for (const [label, change, reason] of disallowed) test(`promoción rechaza ${label}`, () => {
  const res = evaluate(change, {...baseClient, registro:'2026-10-20'});
  assert.equal(res.eligible,false); assert.equal(res.reason,reason);
});
for (const [label, change, client] of [
  ['vigente categoría libre', {}, baseClient],
  ['categoría permitida', { allowed_categories:'[2,3]' }, { ...baseClient, category:2 }],
  ['lunes permitido', {valid_weekdays:'[3]'}, baseClient],
  ['cliente recién registrado', {new_clients_only:1,new_client_days:0}, baseClient],
  ['sin horarios', {valid_from_time:null,valid_until_time:null}, baseClient],
  ['horario nocturno 23h', {valid_from_time:'22:00:00',valid_until_time:'02:00:00'}, baseClient],
]) test(`promoción permite ${label}`, () => {
  const at = label === 'horario nocturno 23h' ? '23:00:00' : '17:00:00';
  assert.equal(evaluate(change,client,'2026-10-21',at).eligible,true);
});
test('vigencia diaria respeta límites y horario cruzando medianoche', () => {
  assert.equal(isWithinPromotionTime('16:00:00','16:00:00','18:00:00'),true);
  assert.equal(isWithinPromotionTime('18:00:01','16:00:00','18:00:00'),false);
  assert.equal(isWithinPromotionTime('23:30:00','22:00:00','02:00:00'),true);
  assert.equal(isWithinPromotionTime('01:30:00','22:00:00','02:00:00'),true);
  assert.equal(isWithinPromotionTime('12:00:00','22:00:00','02:00:00'),false);
});
test('el final de campaña no depende de activar y normaliza horarios históricos', () => {
  const campaign = { valid_from_time: '22:00', valid_until_time: '03:00' };
  assert.deepEqual(calculateCampaignDeadline({ campaign, businessDay: { created_date: '2026-10-21', created_time: '17:00:00' } }), { date: '2026-10-22', time: '03:00:00' });
  assert.throws(() => calculateCampaignDeadline({ campaign, businessDay: { created_date: '2026-02-30', created_time: '17:00:00' } }), /INVALID_CAMPAIGN_BUSINESS_DATE/);
  assert.equal(isWithinPromotionTime('03:00:00', '22:00', '03:00'), true);
  assert.equal(isWithinPromotionTime('03:00:01', '22:00', '03:00'), false);
});
const profile = {deposit_amount:1000,total_deposits:10000,coin_in:50000,netwin:20000,deposit_time:'21:00:00',current_category:'5',age:39,gender:'M'};
for (const [label,parameter,operator,value,second,expected] of [
  ['depósito mínimo', 'deposit_amount','>=',1000,null,true],
  ['depósito bajo umbral', 'deposit_amount','>',1000,null,false],
  ['últimos depósitos', 'total_deposits','>=',10000,null,true],
  ['coin-in', 'coin_in','>=',50000,null,true],
  ['netwin', 'netwin','>=',20000,null,true],
  ['horario rango', 'deposit_time','between','18:00:00','23:59:59',true],
  ['horario no permitido', 'deposit_time','between','08:00:00','10:00:00',false],
  ['categoría textual', 'current_category','in','["5","8"]',null,true],
  ['categoría excluida', 'current_category','not_in','["5","8"]',null,false],
  ['edad', 'age','between',25,50,true],
  ['sexo', 'gender','=', 'M',null,true],
  ['parámetro desconocido', 'no_existe','=',1,null,false],
]) test(`regla: ${label}`, () => {
  const condition = {parameter,operator,value,second_value:second};
  assert.equal(evaluateCondition({condition,profile}),expected);
});
test('regla exige TODAS las condiciones', () => {
  const conditions = [
    {parameter:'deposit_amount',operator:'>=',value:1000},
    {parameter:'deposit_time',operator:'between',value:'18:00:00',second_value:'23:59:59'}
  ];
  assert.equal(evaluateRule({conditions,profile}),true);
  assert.equal(evaluateRule({conditions,profile:{...profile,deposit_amount:100}}),false);
  assert.equal(evaluateRule({conditions:[],profile}),false);
});
test('fecha visible DD/MM/AAAA y API ISO sin perder día', () => {
  assert.equal(formatDate('1987-08-27'),'27/08/1987');
  assert.equal(formatDate('2026-10-21T10:11:12Z'),'21/10/2026');
  assert.equal(toIsoDate('27/08/1987'),'1987-08-27');
  assert.equal(toIsoDate('1987-08-27'),'1987-08-27');
});
