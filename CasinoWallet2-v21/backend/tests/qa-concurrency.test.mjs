/* =========================================================
   INTEGRACIÓN REAL SQLITE + SIMULADOR AFT FIRMADO

   Los servicios y la base son reales. Únicamente se sustituye
   la IGT por respuestas SAS sintéticas con CRC y firma.
   Ninguna prueba se conecta a una Raspberry ni a una BD del usuario.
========================================================= */
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { frameFor, insert } from "./helpers.mjs";
import { parseAftEvidence, sasCrc } from "../src/security/aftEvidence.js";
import { parseMachineInformation, parseAftStatusCredit } from "../src/security/sasTelemetry.js";
import { responseSignature } from "../src/security/signedTransport.js";
import { dispatchIdentity } from "../src/security/dispatchIdentity.js";

const directory=fs.mkdtempSync(path.join(os.tmpdir(),"qa-concurrency-"));
process.env.CASINO_DB_PATH=path.join(directory,"replay.sqlite");
process.env.CASINO_FINANCIAL_TEST="1";
process.env.NODE_ENV="test";
const secret="TEST-ONLY-"+"r".repeat(56);
process.env.GATEWAY_KEYS_JSON=JSON.stringify({"test-resolution-device":secret});
process.env.GATEWAY_URLS_JSON=JSON.stringify({"test-resolution-device":"http://replay-simulator:3001"});
const {default:db}=await import("../src/database/db.js");
const replay=await import("../src/promotions/replay/promotionReplay.service.js");
const resolution=await import("../src/recovery/sessionResolution.service.js");
const {default:loads}=await import("../src/gateway/machineFundLoads.repository.js");
const {default:commands}=await import("../src/gateway/gatewayCommands.repository.js");
const {default:commandService}=await import("../src/gateway/gatewayCommands.service.js");
const {default:sessions}=await import("../src/gateway/machineSessions.service.js");
const {default:promotions}=await import("../src/promotions/clientPromotions.repository.js");
const {sessionDossier,sessionTimeline}=await import("../src/operations/sessions.service.js");
const {registerPromotionWagerProgress}=await import("../src/promotions/promotionWagerProgress.service.js");
const {buildMeterSourceAttribution}=await import("../src/operations/sourceAttribution.js");
const {initializeDatabase: ensurePromotionReplaySchema}=await import("../src/database/initializeDatabase.js");
const fixture=JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json",import.meta.url),"utf8"));
const accountingHex="011F41324C303001FF002000444D53445043393439370962";
const zeroHex="01742301000000FF1303F6460000000000000000000000000000000010000000000000000000F347";
let machine;
const session=()=>db.prepare("SELECT * FROM machine_sessions WHERE id=9").get();
const promo=()=>promotions.findById(1);
const wallet=()=>db.prepare("SELECT balance,promotion_balance,courtesy_balance,promotion_withdrawable_balance FROM clients WHERE id=1").get();
const iso=time=>new Date(time).toISOString();
function creditFrame(value){
    const frame=Buffer.from(zeroHex,"hex");
    const digits=String(value).padStart(10,"0");
    for(let i=0;i<5;i++) frame[12+i]=parseInt(digits.slice(i*2,i*2+2),16);
    frame.writeUInt16LE(sasCrc(frame.subarray(0,-2)),38);
    return frame.toString("hex").toUpperCase();
}
function sas(){
    const now=iso(Date.now());const raw=creditFrame(machine.credit);
    return {
        online:true,sasAddress:1,doorOpen:false,gameInProgress:false,lastSeenAt:now,
        accounting:{...parseMachineInformation(accountingHex,1),updatedAt:now},
        denomination:{code:3,value:0.1,updatedAt:now},
        meters:{coinIn:machine.coinIn,coinOut:machine.coinOut,gamesPlayed:machine.games,updatedAt:now},
        aftStatus:{rawResponseHex:raw,updatedAt:now,credit:{...parseAftStatusCredit(raw,1),updatedAt:now}}
    };
}
function snapshot(){
    const current=sas();
    return {
        protocolVersion:4,creditGuardVersion:1,storage:{storeId:"test-store"},sas:current,
        unresolved:[],pendingDispatches:[],operationalHold:machine.hold,
        readProof:{source:"LP1F_METERS_AFT74_FRESH",elapsedMs:10,accounting:current.accounting,credit:current.aftStatus.credit,meters:current.meters}
    };
}
const realFetch=global.fetch;
global.fetch=async(url,options)=>{
    if(new URL(url).hostname!=="replay-simulator") throw Error("UNEXPECTED_NETWORK");
    const route=new URL(url).pathname,input=options.body?JSON.parse(options.body):{};
    let data;
    if(route==="/api/recovery/settlement-status") data=snapshot();
    else if(route==="/api/recovery/retain") {machine.hold=input;data={retained:true,...input,storeId:"test-store"};}
    else if(route==="/api/recovery/release") {
        if(machine.credit!==0) throw Error("NONZERO_CREDIT");
        data={released:true,...input,storeId:"test-store",snapshot:snapshot()};machine.hold=null;
    }else if(route==="/api/sas/meters/refresh") {const current=sas();data={sas:current,meters:current.meters};}
    else if(route==="/api/sas/accounting/refresh") {
        const current=sas();data={sas:current,accounting:current.accounting,
            refreshProof:{...current.accounting,source:"LP1F_ENGINE_RESPONSE",requestId:input.requestId,elapsedMs:10}};
    }else if(route==="/api/sas/cashout-all") {
        machine.cashouts++;
        data={...parseAftEvidence(frameFor({transactionId:input.transactionId,direction:"from_machine",amountCents:machine.credit,status:1}),
            {transactionId:input.transactionId,direction:"from_machine",allowPartialCashout:true}),
            metersBefore:sas().meters,metersAfter:sas().meters};
        machine.receipts.set(input.transactionId,data);machine.credit=0;
        if(machine.dropAfter){machine.dropAfter=false;throw Error("fetch failed");}
    }else if(route==="/api/recovery/confirm") {data=machine.receipts.get(input.transactionId);if(!data)throw Error("NO_RECEIPT");}
    else throw Error("UNEXPECTED_ROUTE "+route);
    const text=JSON.stringify({ok:true,data});
    return new Response(text,{status:200,headers:{"x-gateway-response-signature":responseSignature(secret,options.headers["X-Gateway-Nonce"],200,text)}});
};

/* Prepara una asignación con política nueva; los fondos se cargan
   mediante completeCommand real para probar el débito atómico. */
function prepare({locked=10000,principal=0,balance=0,courtesy=0,released=0,remaining=5000,
    funding=[{source:"promotion_locked",amount:4000}],intervals=[{bet:2000,prize:500}],status="active"}={}){
    const time=Date.now()-120000;
    db.transaction(()=>{
        db.pragma("defer_foreign_keys = ON");
        for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all())
            if(name!=="security_metadata") db.exec(`DELETE FROM "${name}"`);
        for(const key of ["users","business_days","clients","promotions","client_promotions","gateways","machines"])
            for(const item of fixture[key])insert(db,key,item);
        db.prepare("UPDATE security_metadata SET value='test-backend-instance' WHERE key='instance_id'").run();
        db.prepare("UPDATE clients SET balance=?,promotion_balance=?,courtesy_balance=?,promotion_withdrawable_balance=? WHERE id=1")
            .run(balance/100,principal/100,courtesy/100,released/100);
        db.prepare(`UPDATE client_promotions SET status=?,reuse_locked_winnings=1,replay_policy_version=1,
            wagered_amount=?,remaining_amount=?,locked_winnings_amount=?,gross_winnings_amount=?,
            withdrawable_amount=0,released_winnings_amount=0,replayed_winnings_amount=0,valid_until_date=NULL WHERE id=1`)
            .run(status,(10000-remaining)/100,remaining/100,locked/100,locked/100);
        const old=fixture.machine_sessions[0];
        const row={...old,id:9,created_at:iso(time),updated_at:iso(time),status:"active",
            balance_used:0,promotion_used:0,courtesy_used:0,promotion_withdrawable_used:0,
            initial_balance:balance/100,initial_promotion_balance:principal/100,initial_courtesy_balance:courtesy/100,
            initial_promotion_withdrawable_balance:released/100,
            coin_in_start:10000,coin_out_start:20000,games_played_start:100};
        for(const field of Object.keys(row)) if(field.endsWith("_coin_in_amount")||field.endsWith("_machine_win")||field.endsWith("_winnings"))row[field]=0;
        insert(db,"machine_sessions",row);
        const accounting={...parseMachineInformation(accountingHex,1),updatedAt:iso(time-100)};
        insert(db,"session_operating_context",{session_id:9,session_created_at:iso(time),zone:"Prueba",accounting_json:JSON.stringify(accounting),captured_at:iso(time)});
        replay.captureReplaySession(session());
    }).immediate();
    let loadIndex=0;
    for(const {source,amount}of funding){
        const created=loads.create({machine_session_id:9,machine_id:1,gateway_id:1,client_id:1,requested_amount:amount/100,[`${source}_amount`]:amount/100});
        const loadId=Number(created.lastInsertRowid);
        if(source==="promotion_locked")db.transaction(()=>replay.reserveLockedLoad({session:session(),loadId,amount:amount/100})).immediate();
        const result=commands.createCommand({gateway_id:1,command:"SAS_CREDIT_TRANSFER",payload:{fundLoadId:loadId,machineSessionId:9,machineId:1,clientId:1,clientPromotionId:["promotion","promotion_locked"].includes(source)?1:null,source,requestedAmount:amount/100}});
        const commandId=Number(result.lastInsertRowid);
        loads.assignGatewayCommand({id:loadId,gateway_command_id:commandId});
        const command=commands.findById(commandId),payload=JSON.parse(command.payload),identity=dispatchIdentity(command);
        const stamp=iso(time+1000+loadIndex*1000), confirmed=iso(time+1500+loadIndex*1000);
        const receipt={version:3,storeId:"test-store",identity,phase:"confirmed",createdAt:stamp,updatedAt:confirmed};
        insert(db,"gateway_command_dispatches",{command_id:commandId,gateway_id:1,store_id:"test-store",identity_json:JSON.stringify(identity),phase:"confirmed",receipt_json:JSON.stringify(receipt),created_at:stamp,updated_at:confirmed});
        const proof=parseAftEvidence(frameFor({transactionId:payload.sasTransactionId,amountCents:amount}),{transactionId:payload.sasTransactionId,direction:"to_machine",amountCents:amount});
        commandService.completeCommand(commandId,1,{result:proof});
        // Un segundo ACK no vuelve a descontar el subsaldo ni wagering.
        commandService.completeCommand(commandId,1,{result:proof});
        loadIndex++;
    }
    let ci=10000,co=20000,games=100;
    const addMeters=(stamp)=>insert(db,"machine_meters",{machine_id:1,coin_in:ci,coin_out:co,games_played:games,
        recorded_date:"2026-10-26",recorded_time:"18:00:00",created_date:"2026-10-26",created_time:"18:00:00",updated_date:"2026-10-26",updated_time:"18:00:00",created_at:stamp,updated_at:stamp});
    addMeters(iso(time+10000));
    for(const [index,{bet,prize}]of intervals.entries()){
        const gameTime=time+15000+index*10000;
        insert(db,"sas_events",{...Object.fromEntries(Object.entries(fixture.sas_events[0]).filter(([key])=>key!=="id")),machine_id:1,gateway_id:1,event_code:"7E",event_name:"GAME_START",created_at:iso(gameTime)});
        ci+=bet;co+=prize;games++;
        addMeters(iso(gameTime+2000));
    }
    machine={credit:funding.reduce((sum,item)=>sum+item.amount,0)+intervals.reduce((sum,item)=>sum+item.prize-item.bet,0),
        coinIn:ci,coinOut:co,games,cashouts:0,receipts:new Map(),hold:null};
    return {time};
}
beforeEach(()=>{ try { prepare(); } catch(error) { console.error(error.message,error.stack); throw error; } });
const preview=options=>resolution.previewSessionResolution(9,3,options||{});
const approve=plan=>resolution.approveSessionResolution(plan.id,3,{snapshotHash:plan.snapshotHash,acceptRetainedMachine:true});
const assertSettled=result=>assert.equal(result.status,"settled",result.lastError);


/* Matriz adicional de cierres. Reutiliza el simulador firmado existente,
   no sustituye el servicio de contabilidad ni las transacciones SQLite. */
import { createAudit } from "./qa-support.mjs";
import { calculateReplayAttribution, REPLAY_SOURCES, totalSources } from "../src/promotions/replay/promotionReplay.logic.js";
const audit=createAudit("concurrencia-y-limites");
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const runFile=promisify(execFile);
const worker=new URL('./qa-worker.mjs',import.meta.url);
async function work(operation,id=''){
    const result=await runFile(process.execPath,[fileURLToPath(worker),operation,String(id)],{env:process.env,timeout:15000});
    return JSON.parse(result.stdout.split('\n').find(x=>x.startsWith('QA_RESULT:')).slice(10));
}
test('cuatro procesos aplican el mismo wagering: un solo aporte por sesión',async()=>{
    for(let round=0;round<3;round++)await audit.checkAsync('concurrencia-wagering',{round},async()=>{
        prepare();const outputs=await Promise.all(Array.from({length:4},()=>work('progress')));
        const failed=outputs.filter(x=>!x.ok);
        (audit.report.concurrentRequests ||= []).push({round,outputs,wagered:promo().wagered_amount,remaining:promo().remaining_amount});
        assert.equal(promo().wagered_amount,70);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM promotion_wager_session_progress').get().n,1);
        assert.equal(db.prepare('SELECT applied_cents FROM promotion_wager_session_progress').get().applied_cents,2000);
        for(const error of failed){const resumed=await work('progress');assert.equal(resumed.ok,true,JSON.stringify(resumed));}
        assert.equal(promo().wagered_amount,70);
        assert.equal(failed.length,0,JSON.stringify(failed));
    });audit.assertGroup('concurrencia-wagering');
});
test('dos procesos compiten por 60 disponibles: sólo uno reserva40',async()=>{
    for(let round=0;round<3;round++)await audit.checkAsync('concurrencia-reservas',{round},async()=>{
        prepare();const ids=[];
        for(let i=0;i<2;i++)ids.push(Number(loads.create({machine_session_id:9,machine_id:1,gateway_id:1,client_id:1,requested_amount:40,promotion_locked_amount:40}).lastInsertRowid));
        const outputs=await Promise.all(ids.map(id=>work('reserve',id)));
        assert.equal(outputs.filter(x=>x.ok).length,1,JSON.stringify(outputs));
        assert.match(outputs.find(x=>!x.ok).message,/FUNDS_NOT_AVAILABLE/);
        assert.equal(promo().locked_winnings_amount,60);
        assert.equal(replay.getReplayBalance(1).reservedCents,4000);assert.equal(replay.getReplayBalance(1).availableCents,2000);
    });audit.assertGroup('concurrencia-reservas');
});
test('se rechazan avance regresivo, asignación ajena, sesión cerrada y lectura falsa',async()=>{
    for(const variant of ['other_promotion','invalid_source','negative_amount','negative_meter','missing_unit','regression','closed','policy_off']){
        audit.check('wagering-rechazos',{variant},()=>{
            prepare();let args={sessionId:9,promotionId:1,attributedAmount:20,principalAmount:0,lockedAmount:20,coinInEnd:12000,accountingValue:0.01,evidenceSource:'VERIFIED_METER_ATTRIBUTION'};
            if(variant==='other_promotion')args.promotionId=999;
            if(variant==='invalid_source')args.evidenceSource='RAW_HEARTBEAT';
            if(variant==='negative_amount'){args.attributedAmount=-1;args.lockedAmount=-1;}
            if(variant==='negative_meter')args.coinInEnd=-1;
            if(variant==='missing_unit')args.accountingValue=null;
            if(variant==='regression'){registerPromotionWagerProgress(args);args.attributedAmount=10;args.lockedAmount=10;args.coinInEnd=11000;}
            if(variant==='closed')db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=9").run();
            if(variant==='policy_off')db.prepare('UPDATE machine_sessions SET promotion_replay_version=0 WHERE id=9').run();
            const before=JSON.stringify(promo());assert.throws(()=>registerPromotionWagerProgress(args));assert.equal(JSON.stringify(promo()),before);
        });
    }audit.assertGroup('wagering-rechazos');
});
after(()=>{audit.save();global.fetch=realFetch;db.close();fs.rmSync(directory,{recursive:true,force:true});});
