/* Regresión de consultas SAS: SQLite temporal, sin gateway ni movimientos reales. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-sas-period-'));
process.env.CASINO_DB_PATH = path.join(temp, 'test.sqlite');
process.env.CASINO_FINANCIAL_TEST = '1';
process.env.NODE_ENV = 'test';
const { default: db } = await import('../src/database/db.js');
const { insert } = await import('./helpers.mjs');
const { findSasEventsByPeriod } = await import('../src/gateway/sasEvents.repository.js');
const { getAllSasEvents } = await import('../src/gateway/sasEvents.controller.js');
const { registrationReport } = await import('../src/operations/reports.service.js');
const stamp = { created_date: '2026-10-20', created_time: '09:00:00', updated_date: '2026-10-21', updated_time: '06:00:00' };
const gateway1 = insert(db,'gateways',{ device_id:'TEST-A', name:'Gateway A', ...stamp });
const gateway2 = insert(db,'gateways',{ device_id:'TEST-B', name:'Gateway B', ...stamp });
const machine = insert(db,'machines',{machine_code:'TEST',gateway_id:gateway1,...stamp});
insert(db,'business_days',{ business_date:'2026-10-20', opening_time:'09:00:00', closing_time:'06:00:00', status:'closed', ...stamp });
for (const [gateway,eventDate,eventTime] of [[gateway1,'2026-10-21','01:00:00'],[gateway2,'2026-10-21','02:00:00'],[gateway1,'2026-10-21','06:00:00'],[gateway1,'2026-10-20','08:59:59']]) {
 insert(db,'sas_events',{ machine_id:machine, gateway_id:gateway,event_code:1,event_name:'Prueba',event_date:eventDate,event_time:eventTime,...stamp });
}
const filters={startDate:'2026-10-20',endDate:'2026-10-20',gatewayId:null,machineId:null};
test('madrugada pertenece al día operativo abierto, no a su fecha real',()=>{
 const events=findSasEventsByPeriod(filters);
 assert.equal(events.length,2);
 assert.ok(events.every(e=>e.business_date==='2026-10-20'&&e.event_date==='2026-10-21'));
});
test('filtra gateway y máquina simultáneamente',()=>{
 const events=findSasEventsByPeriod({...filters,gatewayId:gateway1,machineId:machine});
 assert.equal(events.length,1); assert.equal(events[0].gateway_id,gateway1);
 assert.equal(findSasEventsByPeriod({...filters,machineId:999}).length,0);
});
test('fecha real no se usa como sustituto de fecha operativa',()=>{
 assert.equal(findSasEventsByPeriod({...filters,startDate:'2026-10-21',endDate:'2026-10-21'}).length,0);
});
test('intervalos operativos ambiguos no duplican ni atribuyen eventos',()=>{
 const duplicate=insert(db,'business_days',{business_date:'2026-10-19',opening_time:'09:00:00',closing_time:'06:00:00',status:'closed',...stamp});
 assert.equal(findSasEventsByPeriod(filters).length,0);
 db.prepare('DELETE FROM business_days WHERE id=?').run(duplicate);
});
test('GET rechaza fechas incompletas, imposibles, rango invertido y gateway inválido',()=>{
 for(const query of [{startDate:'2026-10-20'},{startDate:'2026-02-30',endDate:'2026-03-01'},{startDate:'2026-10-21',endDate:'2026-10-20'},{...filters,gatewayId:'abc'}]){
  let code;const res={status(value){code=value;return this;},json(value){return value;}};
  getAllSasEvents({query,params:{}},res);assert.equal(code,400);
 }
});
test('consultar no modifica eventos ni saldos',()=>{
 const before=db.prepare('SELECT * FROM sas_events ORDER BY id').all();
 const clients=db.prepare('SELECT * FROM clients').all();
 findSasEventsByPeriod(filters);
 assert.deepEqual(db.prepare('SELECT * FROM sas_events ORDER BY id').all(),before);
 assert.deepEqual(db.prepare('SELECT * FROM clients').all(),clients);
});
test('91 días incluyen trece de cada día de semana',()=>{
 const report=registrationReport({startDate:'2026-01-01',endDate:'2026-04-01'});
 assert.deepEqual(report.weekdays.map(d=>d.occurrences),[13,13,13,13,13,13,13]);
});
test('un periodo de ocho días no devuelve 13 fijo',()=>{
 const report=registrationReport({startDate:'2026-10-19',endDate:'2026-10-26'});
 assert.equal(report.weekdays.reduce((sum,d)=>sum+d.occurrences,0),8);
 assert.equal(report.weekdays[1].occurrences,2);
});
after(()=>{db.close();fs.rmSync(temp,{recursive:true,force:true});});
