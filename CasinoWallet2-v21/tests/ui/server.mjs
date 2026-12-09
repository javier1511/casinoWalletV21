import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require=createRequire(root+'/backend/package.json');
const bcrypt=require('bcryptjs');
const express=require('express');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cw-browser-lab-'));
process.env.CASINO_DB_PATH=path.join(temp,'browser.sqlite');
process.env.CASINO_FINANCIAL_TEST='1';
process.env.NODE_ENV='test';
process.env.ALLOW_LEGACY_BEARER='0';
process.env.EXCEPTIONAL_NO_MOVEMENT_ENABLED='1';
const backendDir = process.env.TEST_BACKEND_BUILD === "1" ? "build" : "src";
const { default: db } = await import(pathToFileURL(path.join(root, "backend", backendDir, "database/db.js")).href);
const { default: app } = await import(pathToFileURL(path.join(root, "backend", backendDir, "app.js")).href);
const {insert,transactionId,configureSyntheticOperationsFixture}=await import(pathToFileURL(path.join(root, "/backend/tests/helpers.mjs")).href);
const stamp={created_date:'2026-10-20',created_time:'10:00:00',updated_date:'2026-10-20',updated_time:'10:00:00'};
const password='SoloPruebas2026-no-real!';
const aid=insert(db,'users',{username:'admin',password:bcrypt.hashSync(password,4),role:'admin',...stamp});
const uid=insert(db,'users',{username:'vendedor',password:bcrypt.hashSync(password,4),role:'user',...stamp});
if (process.env.TEST_UI_SUPERADMIN === "1") {
    insert(db, "users", { username: "superadmin-ui", password: bcrypt.hashSync(password, 4), role: "superadmin", ...stamp });
}
const day=insert(db,'business_days',{business_date:'2026-10-20',opening_time:'09:00:00',status:'open',opened_by_user_id:aid,...stamp});
for(const id of [aid,uid]) insert(db,'cashier_sessions',{user_id:id,business_day_id:day,opening_time:'10:00:00',status:'open',...stamp});
const cid=insert(db,'clients',{nombre:'CLIENTE',primer_apellido:'DE PRUEBAS',celular:'0000000000',curp:'TEST000000HDFXXX00',nacimiento:'1990-01-01',genero:'M',registro:'2026-10-20',hora:'10:00:00',card_uid:'AABBCCDD',balance:0,...stamp});
const gid=insert(db,'gateways',{device_id:'BROWSER-LAB',name:'Laboratorio simulado',authorization_status:'authorized',connection_status:'offline',...stamp});
const mid=insert(db,'machines',{machine_code:'IGT-LAB',gateway_id:gid,denomination:0.05,status:'disconnected',...stamp});
const created=new Date().toISOString();
const sid=insert(db,'machine_sessions',{machine_id:mid,client_id:cid,card_uid:'AABBCCDD',status:'active',business_date:'2026-10-20',initial_balance:0,denomination:.05,started_date:'2026-10-20',started_time:'10:00:00',created_at:created,...stamp});
const commandId=insert(db,'gateway_commands',{gateway_id:gid,command:'SAS_CREDIT_TRANSFER',status:'processing',...stamp});
const loadId=insert(db,'machine_fund_loads',{machine_session_id:sid,machine_id:mid,gateway_id:gid,client_id:cid,requested_amount:100,balance_amount:100,status:'processing',gateway_command_id:commandId,requested_date:'2026-10-20',requested_time:'10:00:00',...stamp});
const tx=transactionId();
db.prepare('UPDATE gateway_commands SET payload=? WHERE id=?').run(JSON.stringify({fundLoadId:loadId,machineSessionId:sid,machineId:mid,clientId:cid,sasTransactionId:tx,sessionCreatedAt:created,backendInstanceId:db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value,requestedAmount:100}),commandId);
db.prepare("INSERT INTO financial_recoveries(id,session_id,session_created_at,machine_id,client_id,business_date,status,requested_by,reason,last_error,attempts,created_at,updated_at) VALUES (?,?,?,?,?,?,'needs_review',?,?,?,1,?,?)").run('browser-recovery',sid,created,mid,cid,'2026-10-20',aid,'Prueba de interfaz','AFT_INTENT_NOT_FOUND_REQUIRES_REVIEW',created,created);
// Sirve el resultado real de Webpack para probar módulos, gráficas y Excel.
insert(db, 'sas_events', { machine_id: mid, gateway_id: gid, device_id: 'BROWSER-LAB', event_code: 1, event_name: 'Puerta abierta (prueba)', event_date: '2026-10-21', event_time: '01:00:00', ...stamp });
if (process.env.TEST_UI_WITHDRAWAL === "1") {
    configureSyntheticOperationsFixture(db,aid);
    const clientId = insert(db, "clients", { nombre: "RETIRO", primer_apellido: "DE PRUEBAS", celular: "0000000001", curp: "PRUEBA000000HDFXXX01", nacimiento: "1990-01-01", genero: "M", registro: stamp.created_date, hora: "10:00:00", card_uid: "AABBCCEE", balance: 0, ...stamp });
    const cashierId = db.prepare("SELECT id FROM cashier_sessions WHERE user_id=? AND business_day_id=?").pluck().get(aid, day);
    const { createSale } = await import(pathToFileURL(path.join(root, "backend", backendDir, "controllers/sales.controller.js")).href);
    let status;
    const body = { business_day_id: day, cashier_session_id: cashierId, user_id: aid, client_id: clientId, nombre: "RETIRO", primer_apellido: "DE PRUEBAS", card_uid: "AABBCCEE", business_date: stamp.created_date, client_register_date: stamp.created_date, client_birth_date: "1990-01-01", client_gender: "M", usuario: "admin", fecha_real: stamp.created_date, hora_real: "10:00:00", efectivo: 1000 };
    const result = createSale({ user: { id: aid, role: "admin" }, body, get(name) { return name.toLowerCase() === "idempotency-key" ? "ui-withdrawal-deposit-fixture" : undefined; } }, { status(code) { status = code; return this; }, json(data) { return data; } });
    if (status !== 201) throw new Error(`No se pudo crear el depósito de prueba: ${JSON.stringify(result)}`);
    // Fixture aislada de un cliente cuyo saldo aumentó tras una sesión de juego.
    db.prepare("UPDATE clients SET balance=1500 WHERE id=?").run(clientId);
}
app.use(express.static(root+'/frontend/dist', { dotfiles: 'deny' }));
const port = Number(process.env.TEST_BROWSER_PORT ?? 4013);
const server = app.listen(port, "127.0.0.1", (error) => {
    if (error) {
        throw error;
    }
    console.log("BROWSER_LAB_READY", server.address().port, temp);
});

process.on("SIGTERM", () => { db.close(); fs.rmSync(temp,{recursive:true,force:true}); process.exit(0); });
