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

const directory=fs.mkdtempSync(path.join(os.tmpdir(),"qa-replay-extended-"));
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
const audit=createAudit("cierres-combinados-sqlite");
/* =========================================================
   CIERRE NORMAL Y ADMINISTRATIVO CON TODAS LAS FUENTES
   Repite cada aprobación para comprobar invariantes de dinero,
   aporte al requisito y una sola salida AFT por sesión.
========================================================= */
test('31 conjuntos de carteras × 3 patrones de juego × 3 requisitos × 2 cierres',async()=>{
    for(let mask=1;mask<32;mask++)for(const outcome of ['no_play','loss','win'])for(const remaining of [0,500,10000])for(const mode of ['normal','administrative']){
        await audit.checkAsync('matriz-cierres',{mask,outcome,remaining,mode},async()=>{
            const funds=REPLAY_SOURCES.flatMap((source,index)=>mask&(1<<index)?[{source,amount:1000}]:[]);
            const total=funds.reduce((sum,x)=>sum+x.amount,0);
            const bet=outcome==='no_play'?0:Math.floor(total*0.6);
            const prize=outcome==='win'?total:0;
            const config={balance:1000,principal:mask&2?1000:0,courtesy:1000,released:1000,locked:6000,remaining,funding:funds,intervals:[{bet,prize}]};
            prepare(config);
            const expected=calculateReplayAttribution({loads:funds.map(x=>({source:x.source,amountCents:x.amount,beforeInterval:0})),intervals:[{wageredCents:bet,wonCents:prize}]});
            const beforeWallet=wallet(),beforePromo=promo();
            let plan;
            if(mode==='normal')await sessions.closeSession(9);
            else {plan=await preview();assertSettled(await approve(plan));}
            assert.equal(session().status,'completed');
            assert.equal(Math.round(session().coin_in_amount*100),bet);assert.equal(Math.round(session().coin_out_amount*100),prize);
            assert.equal(Math.round(session().machine_win*100),bet-prize);
            const applied=Math.min(remaining,expected.eligibleWagered);
            assert.equal(Math.round(promo().wagered_amount*100),10000-remaining+applied);
            assert.equal(Math.round(promo().remaining_amount*100),remaining-applied);
            const finalPrincipal=Math.round(beforeWallet.promotion_balance*100)+expected.ending.promotion;
            const lockedBeforeRelease=Math.round(beforePromo.locked_winnings_amount*100)+expected.ending.promotion_locked;
            const releases=remaining-applied===0&&finalPrincipal===0;
            assert.equal(Math.round(promo().locked_winnings_amount*100),releases?0:lockedBeforeRelease);
            assert.equal(Math.round(wallet().promotion_balance*100),finalPrincipal);
            assert.equal(Math.round(wallet().balance*100),Math.round(beforeWallet.balance*100)+expected.ending.balance);
            assert.equal(Math.round(wallet().courtesy_balance*100),Math.round(beforeWallet.courtesy_balance*100)+expected.ending.courtesy);
            assert.equal(Math.round(wallet().promotion_withdrawable_balance*100),Math.round(beforeWallet.promotion_withdrawable_balance*100)+expected.ending.promotion_withdrawable+(releases?lockedBeforeRelease:0));
            const after=JSON.stringify({wallet:wallet(),promotion:promo(),progress:db.prepare('SELECT * FROM promotion_wager_session_progress').all()});
            if(plan)await approve(plan);else {try{await sessions.closeSession(9);}catch(error){assert.match(error.message,/NOT_ACTIVE|ALREADY_CLOSED|NOT_FOUND|La sesión ya está cerrada/);}}
            assert.equal(JSON.stringify({wallet:wallet(),promotion:promo(),progress:db.prepare('SELECT * FROM promotion_wager_session_progress').all()}),after);
            assert.equal(machine.cashouts,1);
            assert.deepEqual(db.pragma('foreign_key_check'),[]);
        });
    }
    audit.assertGroup('matriz-cierres');
});
test('reglas por ganancias promocionales contemplan premios del nuevo suborigen',async()=>{
    await audit.checkAsync('reglas-ganancias-reutilizadas',{},async()=>{
        prepare({locked:10000,remaining:10000,funding:[{source:'promotion_locked',amount:10000}],intervals:[{bet:2000,prize:6000}]});
        await sessions.closeSession(9);
        const {default:profiles}=await import('../src/services/clientRuleProfile.service.js');
        const {default:rulesRepository}=await import('../src/repositories/rules.repository.js');
        const {default:rulesService}=await import('../src/services/rules.service.js');
        rulesRepository.create({name:'Premios promocionales >=50',rule_type:'category',event:'machine_session_completed',period_days:null,priority:100,
            conditions:[{parameter:'promotion_winnings',operator:'>=',value:50}],actions:[{action_type:'set_category',action_value:20}]});
        const profile=profiles.getClientRuleProfile({clientId:1});
        const outcome=rulesService.processEvent({clientId:1,event:'machine_session_completed'});
        assert.equal(profile.promotion_winnings,60,`Perfil devuelve ${profile.promotion_winnings}; sesión guarda ${session().promotion_locked_winnings} en promotion_locked_winnings`);
        assert.equal(outcome.results[0].matched,true);
    });
    audit.assertGroup('reglas-ganancias-reutilizadas');
});
test('fallo SQLite después de retiro con 5 carteras: conserva recibo y reanuda una vez',async()=>{
    for(const trigger of ['promotion_wager_session_progress','promotion_replay_session_activity','machine_sessions']){
        await audit.checkAsync('fallos-multicartera',{trigger},async()=>{
            prepare({locked:2000,principal:1000,balance:1000,courtesy:1000,released:1000,remaining:10000,
                funding:REPLAY_SOURCES.map(source=>({source,amount:1000})),intervals:[{bet:3500,prize:250}]});
            const plan=await preview();const initial=JSON.stringify({wallet:wallet(),promotion:promo()});
            const clause=trigger==='promotion_wager_session_progress'?'BEFORE INSERT':trigger==='machine_sessions'?"BEFORE UPDATE OF status":"BEFORE UPDATE OF status";
            const when=trigger==='machine_sessions'?"WHEN NEW.status='completed'":trigger==='promotion_replay_session_activity'?"WHEN NEW.status='settled'":'';
            db.exec(`CREATE TRIGGER qa_fail ${clause} ON ${trigger} ${when} BEGIN SELECT RAISE(ABORT,'QA_INJECTED_FAILURE'); END;`);
            try{
                assert.equal((await approve(plan)).status,'needs_review');
                assert.equal(JSON.stringify({wallet:wallet(),promotion:promo()}),initial);
                assert.equal(machine.cashouts,1);
                assert.equal(db.prepare('SELECT state FROM sas_cashout_dispatch_audit WHERE machine_session_id=9').get().state,'sas_response_received');
            }finally{db.exec('DROP TRIGGER qa_fail');}
            assertSettled(await resolution.executeSessionResolution(plan.id,3));assert.equal(machine.cashouts,1);
        });
    }
    audit.assertGroup('fallos-multicartera');
});
test('caducidad durante juego: retorno conciliado antes de confiscar o preservar',async()=>{
    const {refreshClientPromotions}=await import('../src/promotions/promotionExpiration.service.js');
    for(const forfeit of [0,1]){
        await audit.checkAsync('caducidad-durante-sesion',{forfeit},async()=>{
            prepare();
            // Vence la campaña, no una duración individual que ya no existe.
            // La jornada cerrada no debe impedir contabilizar un AFT confirmado.
            db.prepare(`
                UPDATE promotions
                SET
                    valid_until_date = (SELECT business_date FROM business_days ORDER BY id DESC LIMIT 1),
                    forfeit_winnings_on_expiration = ?
                WHERE id = 1
            `).run(forfeit);
            db.prepare("UPDATE business_days SET status = 'closed'").run();
            refreshClientPromotions(1);assert.equal(promo().status,'active','La expiración debe diferirse mientras hay una sesión activa');
            await sessions.closeSession(9);
            refreshClientPromotions(1);assert.equal(promo().status,'expired');
            assert.equal(promo().locked_winnings_amount,forfeit?0:85);
            assert.equal(wallet().promotion_withdrawable_balance,0);assert.equal(machine.cashouts,1);
        });
    }
    audit.assertGroup('caducidad-durante-sesion');
});
after(()=>{audit.save();global.fetch=realFetch;db.close();fs.rmSync(directory,{recursive:true,force:true});});
