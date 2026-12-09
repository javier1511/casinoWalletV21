/* =========================================================
   REGRESIÓN DE CORRECCIONES P01–P06

   SQLite nativa, datos saneados y temporales. Comprueba cancelación
   atómica, eventos después del COMMIT, reintentos, concurrencia y
   validación real de las rutas. Nunca contacta a un gateway.
========================================================= */
import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { insert, configureSyntheticOperationsFixture } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-rule-fixes-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.CASINO_TEST_NOW = "2026-10-24T01:00:00.000Z";
const { default: db } = await import("../src/database/db.js");
const { default: engine } = await import("../src/services/rules.service.js");
const { default: repo } = await import("../src/repositories/rules.repository.js");
const { default: profileService } = await import("../src/services/clientRuleProfile.service.js");
const { cancelPromotionAssignment } = await import("../src/promotions/promotionCancellation.service.js");
const { createRule, updateRuleStatus } = await import("../src/controllers/rules.controller.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { dispatchPendingRuleEvents, startRuleEventDispatcher, stopRuleEventDispatcher } = await import("../src/rules/ruleEvents.service.js");
const { initializeDatabase: ensureRuleEventsSchema } = await import("../src/database/initializeDatabase.js");
const { runWriteTransaction } = await import("../src/database/writeTransaction.js");
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url)));
const exec = promisify(execFile);
const worker = fileURLToPath(new URL("./rules-fixes-worker.mjs", import.meta.url));
const originalProcess = engine.processEvent;
const client = () => db.prepare("SELECT * FROM clients WHERE id=1").get();
const promotion = () => db.prepare("SELECT * FROM client_promotions WHERE id=1").get();
const events = () => db.prepare("SELECT * FROM rule_event_outbox ORDER BY id").all();
const response = () => ({ statusCode: 200, body: null, status(n) { this.statusCode=n; return this; }, json(value) { this.body=value;return this; } });
const rule = (extra = {}) => ({ name:"Regla de prueba", rule_type:"category", event:"machine_session_completed", priority:10,
    conditions:[{parameter:"coin_in",operator:">=",value:20}], actions:[{action_type:"set_category",action_value:20}], ...extra });

/* Cada caso comienza sin una sesión activa. El capital y las ganancias
   bloqueadas quedan separados para comprobar que la cancelación no
   libera premios ni toca otras carteras. */
beforeEach(() => {
    engine.processEvent = originalProcess;
    stopRuleEventDispatcher();
    db.exec("DROP TRIGGER IF EXISTS fail_cancel_audit; DROP TRIGGER IF EXISTS category_effect; DROP TRIGGER IF EXISTS fail_rule_assignment;");
    db.transaction(() => {
        db.pragma("defer_foreign_keys = ON");
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
            if (!["security_metadata", "fiscal_profiles", "fiscal_tax_concepts", "commercial_deposit_policies", "balance_wagering_rules"].includes(name)) db.exec(`DELETE FROM "${name}"`);
        }
        for (const table of ["users","business_days","clients","promotions","client_promotions","gateways","machines"]) {
            for (const row of fixture[table]) insert(db, table, row);
        }
        db.prepare("UPDATE clients SET balance=25,promotion_balance=100,promotion_withdrawable_balance=15,courtesy_balance=40").run();
        db.prepare("UPDATE promotions SET auto_activate=0").run();
        db.prepare("UPDATE client_promotions SET reuse_locked_winnings=1,replay_policy_version=1,locked_winnings_amount=50,gross_winnings_amount=50,wagered_amount=20,remaining_amount=80").run();
    }).immediate();
    if (!db.prepare("SELECT 1 FROM fiscal_profiles WHERE status='active'").get()) configureSyntheticOperationsFixture(db, 3);
});
function session() { insert(db,"machine_sessions",{...fixture.machine_sessions[0],id:9,status:"active"}); }
function cancel() { return cancelPromotionAssignment({clientId:1,clientPromotionId:1,actorId:3,reason:"Prueba autorizada"}); }
function closeInSql() { session();db.prepare("UPDATE machine_sessions SET status='completed',coin_in_amount=20 WHERE id=9").run(); }

/* CANCELACIÓN: referencias, dinero y auditoría en el mismo COMMIT. */
test("cancelar activa conserva premios bloqueados, wagering y otras carteras; registra débito y auditoría", () => {
    const result=cancel(); assert.equal(result.status,"cancelled");
    assert.equal(client().promotion_balance,0); assert.equal(client().balance,25);
    assert.equal(client().courtesy_balance,40); assert.equal(client().promotion_withdrawable_balance,15);
    assert.equal(promotion().locked_winnings_amount,50); assert.equal(promotion().wagered_amount,20);
    const tx=db.prepare("SELECT * FROM wallet_transactions").get();
    assert.equal(tx.amount,100);assert.equal(tx.wallet_type,"promotion");assert.equal(tx.transaction_type,"adjustment_debit");
    const audit=db.prepare("SELECT * FROM promotion_cancellation_audit").get();
    assert.equal(audit.actor_id,3);assert.equal(JSON.parse(audit.before_json).client.promotion_balance,100);
    assert.equal(JSON.parse(audit.after_json).client.promotion_balance,0);assert.equal(events()[0].event_name,"promotion_canceled");
});
test("repetir cancelación no vuelve a debitar ni duplica su evento", () => {
    cancel();assert.throws(cancel,/NOT_CANCELLABLE/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions").get().n,1);assert.equal(events().length,1);
});
test("cancelar disponible no retira el principal de otra promoción activa", () => {
    insert(db,"promotions",{...fixture.promotions[0],id:2,auto_activate:0});
    insert(db,"client_promotions",{...fixture.client_promotions[0],id:2,promotion_id:2,status:"available"});
    cancelPromotionAssignment({clientId:1,clientPromotionId:2,actorId:3,reason:"No se usará"});
    assert.equal(client().promotion_balance,100);assert.equal(promotion().status,"active");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions").get().n,0);
});
for (const state of ["active_session","pending_load","reserved_locked","loaded_locked","recovery","resolution"]) {
    test(`no cancela fondos pendientes: ${state}`, () => {
        session();
        if(state!=="active_session")db.prepare("UPDATE machine_sessions SET status='cancelled' WHERE id=9").run();
        if(state==="pending_load"||state.endsWith("locked")) {
            const loadId=insert(db,"machine_fund_loads",{...fixture.machine_fund_loads[0],id:100,gateway_command_id:null,status:"pending"});
            if(state.endsWith("locked")) {
                db.prepare("UPDATE machine_fund_loads SET status='completed' WHERE id=?").run(loadId);
                insert(db,"promotion_locked_loads",{fund_load_id:loadId,session_id:9,client_promotion_id:1,amount_cents:1000,state:state==="reserved_locked"?"reserved":"loaded",created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
            }
        }
        if(state==="recovery")insert(db,"financial_recoveries",{id:"test-recovery",session_id:9,session_created_at:fixture.machine_sessions[0].created_at,machine_id:1,client_id:1,status:"needs_review",requested_by:3,reason:"Prueba",created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
        if(state==="resolution")db.prepare(`INSERT INTO session_resolutions (id,session_id,session_created_at,machine_id,client_id,business_date,mode,status,snapshot_hash,plan_json,proposed_by,reason,created_at,updated_at) VALUES ('test-resolution',9,?,1,1,'2026-10-15','sas','proposed','x','{}',3,'Prueba',?,?)`).run(fixture.machine_sessions[0].created_at,new Date().toISOString(),new Date().toISOString());
        assert.throws(cancel,/REQUIRES_SETTLED_FUNDS/);assert.equal(client().promotion_balance,100);assert.equal(promotion().status,"active");
        assert.equal(db.prepare("SELECT COUNT(*) n FROM promotion_cancellation_audit").get().n,0);
    });
}
test("fallo al guardar auditoría revierte estado, débito y evento de cancelación", () => {
    db.exec("CREATE TEMP TRIGGER fail_cancel_audit BEFORE INSERT ON promotion_cancellation_audit BEGIN SELECT RAISE(ABORT,'TEST_AUDIT_FAILURE'); END;");
    assert.throws(cancel,/TEST_AUDIT_FAILURE/);assert.equal(client().promotion_balance,100);assert.equal(promotion().status,"active");
    assert.equal(events().length,0);assert.equal(db.prepare("SELECT COUNT(*) n FROM wallet_transactions").get().n,0);
});

/* EVENTOS: efecto una vez, después del COMMIT y recuperable al reiniciar. */
test("un rollback financiero no publica reglas", () => {
    repo.create(rule()); session();
    assert.throws(()=>db.transaction(()=>{db.prepare("UPDATE machine_sessions SET status='completed',coin_in_amount=20 WHERE id=9").run();
        assert.equal(dispatchPendingRuleEvents().skipped,"financial_transaction_open");throw Error("TEST_FINANCIAL_ROLLBACK");})(),/TEST_FINANCIAL_ROLLBACK/);
    assert.equal(events().length,0);assert.equal(client().category,null);
});
test("evento persistido: procesar dos veces sólo ejecuta la regla una vez", () => {
    repo.create(rule());closeInSql();let calls=0;
    engine.processEvent=(args)=>{calls++;return originalProcess(args);};
    dispatchPendingRuleEvents();dispatchPendingRuleEvents();
    assert.equal(calls,1);assert.equal(client().category,"20");assert.equal(events()[0].attempts,1);assert.equal(events()[0].status,"processed");
});
test("fallo de regla revierte sus efectos, no el cierre; reintento sólo aplica esa regla", () => {
    repo.create(rule());closeInSql();
    engine.processEvent=()=>{db.prepare("UPDATE clients SET category='7'").run();throw Error("TEST_RULE_FAILURE");};
    dispatchPendingRuleEvents();assert.equal(client().category,null);assert.equal(events()[0].last_error,"TEST_RULE_FAILURE");
    assert.equal(db.prepare("SELECT status FROM machine_sessions WHERE id=9").get().status,"completed");
    engine.processEvent=originalProcess;db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0").run();
    dispatchPendingRuleEvents();assert.equal(client().category,"20");assert.equal(events()[0].attempts,2);assert.equal(events()[0].last_error,null);
});
test("fallo SQLite de autoasignación no consume el evento de categoría", () => {
    insert(db,"promotions",{...fixture.promotions[0],id:2,name:"Nueva",delivery_mode:"rule_automatic",auto_activate:0,valid_from_date:"2026-10-01",valid_until_date:"2026-12-31",valid_from_time:"00:00:00",valid_until_time:"23:59:59"});
    repo.create(rule({actions:[{action_type:"set_category",action_value:20},{action_type:"assign_promotion",action_value:2}]}));closeInSql();
    db.exec("CREATE TEMP TRIGGER fail_rule_assignment BEFORE INSERT ON client_promotions WHEN NEW.promotion_id=2 BEGIN SELECT RAISE(ABORT,'TEST_ASSIGNMENT_FAILURE'); END;");
    dispatchPendingRuleEvents();assert.equal(events()[0].status,"pending");assert.equal(client().category,null);
    db.exec("DROP TRIGGER fail_rule_assignment");db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0").run();dispatchPendingRuleEvents();
    assert.equal(events()[0].status,"processed");assert.equal(client().category,"20");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM client_promotions WHERE promotion_id=2").get().n,1);
});
test("reiniciar después del COMMIT recupera el evento sin repetir el cierre", async () => {
    session();repo.create(rule());
    try { await exec(process.execPath,[worker,"commit_and_exit"],{env:process.env});assert.fail("El proceso debe simular una interrupción"); }
    catch(error) { assert.equal(error.code,23); }
    assert.equal(events()[0].status,"pending");assert.equal(client().category,null);
    startRuleEventDispatcher();stopRuleEventDispatcher();assert.equal(events()[0].status,"processed");assert.equal(client().category,"20");
});
test("tres procesos de reglas no duplican el efecto de categoría", async () => {
    repo.create(rule());closeInSql();
    db.exec("CREATE TABLE IF NOT EXISTS rule_effect_counter (id INTEGER PRIMARY KEY,n INTEGER); INSERT INTO rule_effect_counter VALUES(1,0); CREATE TRIGGER category_effect AFTER UPDATE OF category ON clients BEGIN UPDATE rule_effect_counter SET n=n+1 WHERE id=1; END;");
    const outputs=await Promise.all(Array.from({length:3},()=>exec(process.execPath,[worker,"dispatch"],{env:process.env,timeout:20000})));
    for(const output of outputs)assert.ok(output.stdout.includes("FIX_RESULT:"));
    assert.equal(db.prepare("SELECT n FROM rule_effect_counter WHERE id=1").get().n,1);
    assert.equal(events()[0].status,"processed");assert.equal(events()[0].attempts,1);
});
test("migración repetida no vuelve a publicar promociones o sesiones históricas", () => {
    session();db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=9").run();
    db.prepare("DELETE FROM rule_event_outbox").run();ensureRuleEventsSchema(db);ensureRuleEventsSchema(db);assert.equal(events().length,0);
});
test("completar promoción publica una vez y mantiene su identidad en el evento", () => {
    repo.create(rule({event:"promotion_completed",conditions:[{parameter:"promotion_status",operator:"=",value:"completed"}]}));
    db.prepare("UPDATE client_promotions SET status='completed',remaining_amount=0,completed_date='2026-10-15' WHERE id=1").run();
    db.prepare("UPDATE client_promotions SET status='completed' WHERE id=1").run();
    assert.equal(events().length,1);assert.equal(JSON.parse(events()[0].context_json).client_promotion_id,1);
    dispatchPendingRuleEvents();assert.equal(client().category,"20");
});

/* VALIDACIONES: crear y reactivar, sin mutaciones cuando hay errores. */
for (const value of [0,21,-1,2.5,"VIP",true,false,null,{},[],"",Infinity]) {
    test(`categoría inválida ${JSON.stringify(value)} no se guarda`,()=>{
        const res=response();createRule({body:rule({actions:[{action_type:"set_category",action_value:value}]})},res);
        assert.equal(res.statusCode,400);assert.equal(db.prepare("SELECT COUNT(*) n FROM rules").get().n,0);
    });
}
test("admite las veinte categorías enteras",()=>{
    for(let value=1;value<=20;value++)assert.equal(validateRuleInput(rule({actions:[{action_type:"set_category",action_value:value}]})).actions[0].action_value,value);
});
test("no reactiva una regla histórica inválida, pero permite desactivarla",()=>{
    const created=repo.create(rule({actions:[{action_type:"set_category",action_value:99}]}));
    const res=response();updateRuleStatus({params:{ruleId:created.id},body:{status:"active"}},res);assert.equal(res.statusCode,400);
    const disabled=response();updateRuleStatus({params:{ruleId:created.id},body:{status:"inactive"}},disabled);assert.equal(disabled.statusCode,200);
});
test("una categoría histórica inválida no impide evaluar una regla válida de menor prioridad",()=>{
    repo.create(rule({priority:100,actions:[{action_type:"set_category",action_value:99}]}));repo.create(rule({priority:1}));closeInSql();
    dispatchPendingRuleEvents();assert.equal(client().category,"20");
});
test("listas numéricas y horarios nocturnos conservan su comportamiento",()=>{
    const input=validateRuleInput(rule({event:"deposit_created",conditions:[{parameter:"deposit_amount",operator:"in",value:[10,20]},{parameter:"deposit_time",operator:"between",value:"22:00",second_value:"03:00"}]}));
    assert.equal(input.conditions[0].value,"[10,20]");assert.equal(input.conditions[1].second_value,"03:00:00");
    repo.create({...input,event:"deposit_created"});engine.processEvent({event:"deposit_created",clientId:1,context:{deposit_amount:20,deposit_time:"01:00"}});
    assert.equal(client().category,"20");
});
for(const condition of [
    {parameter:"age",operator:">=",value:true},
    {parameter:"age",operator:"in",value:"[]"},
    {parameter:"age",operator:"not_in",value:"1,,2"},
    {parameter:"age",operator:"between",value:10,second_value:3},
    {parameter:"birth_date",operator:"between",value:"2026-10-23",second_value:"2025-01-01"},
    {parameter:"birth_date",operator:"=",value:"2026-02-29"},
    {parameter:"deposit_time",operator:"=",value:"24:00"},
    {parameter:"age",operator:"in",value:'[1,{"bad":2}]'}
]) test(`rechaza condición mal tipada ${JSON.stringify(condition)}`,()=>assert.throws(()=>validateRuleInput(rule({conditions:[condition]})),error=>error.status===400));
test("perfil de premios suma principal y reutilizadas, pero no retornos ni liberaciones",()=>{
    session();db.prepare("UPDATE machine_sessions SET status='completed',promotion_winnings=12,promotion_locked_winnings=60,promotion_locked_used=100 WHERE id=9").run();
    const p=profileService.getClientRuleProfile({clientId:1,periodDays:null,context:{}});
    assert.equal(p.promotion_winnings,72);assert.equal(p.promotion_principal_winnings,12);assert.equal(p.promotion_locked_winnings,60);
});
test("transacción anidada revierte con el padre y no confirma cambios parcialmente",()=>{
    assert.throws(()=>db.transaction(()=>{runWriteTransaction(()=>db.prepare("UPDATE clients SET category='3'").run());throw Error("TEST_PARENT_ABORT");})(),/TEST_PARENT_ABORT/);
    assert.equal(client().category,null);
});

/* Un fallo no debe invertir el orden de los hechos de un cliente. */
test("un evento fallido retiene los posteriores del mismo cliente hasta reanudar", () => {
    session();
    db.prepare("UPDATE client_promotions SET status='completed',remaining_amount=0 WHERE id=1").run();
    db.prepare("UPDATE machine_sessions SET status='completed',coin_in_amount=20 WHERE id=9").run();
    let names=[];
    engine.processEvent=args=>{names.push(args.event);throw Error("TEST_ORDER_FAILURE");};
    dispatchPendingRuleEvents();
    assert.deepEqual(names,["promotion_completed"]);
    assert.equal(events().filter(item=>item.status==="processed").length,0);
    names=[];
    engine.processEvent=args=>{names.push(args.event);return originalProcess(args);};
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=0").run();
    dispatchPendingRuleEvents();
    assert.deepEqual(names,["promotion_completed","machine_session_completed"]);
    assert.equal(events().filter(item=>item.status==="processed").length,2);
});

test("una regla fallida de un cliente no impide procesar otro cliente", () => {
    const second={...fixture.clients[0],id:2,celular:"TEST-OTHER-PHONE",curp:"TEST-OTHER-CURP",card_uid:"CCDDEEFF"};
    insert(db,"clients",second);session();
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=9").run();
    insert(db,"machine_sessions",{...fixture.machine_sessions[0],id:10,client_id:2,client_promotion_id:null,status:"active"});
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=10").run();
    engine.processEvent=args=>{if(args.clientId===1)throw Error("TEST_CLIENT_FAILURE");return originalProcess(args);};
    dispatchPendingRuleEvents();
    const rows=events();assert.equal(rows.find(item=>item.client_id===1).status,"pending");assert.equal(rows.find(item=>item.client_id===2).status,"processed");
});

/* Una cola larga de un cliente no debe ocupar el límite del lote cuando
   el primer evento de ese cliente está esperando su próximo reintento. */
test("cincuenta eventos detrás de una incidencia no bloquean el lote de otros clientes", () => {
    insert(db, "clients", {
        ...fixture.clients[0], id: 2, celular: "TEST-OTHER-PHONE",
        curp: "TEST-OTHER-CURP", card_uid: "CCDDEEFF"
    });
    session();
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=9").run();
    const first = events()[0];
    db.prepare("UPDATE rule_event_outbox SET next_attempt_ms=? WHERE id=?")
        .run(Date.now() + 60000, first.id);
    for (let index = 0; index < 50; index++) {
        db.prepare(`
            INSERT INTO rule_event_outbox (
                event_key, event_name, subject_type, subject_id,
                client_id, context_json, occurred_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(`pending-test:${index}`, first.event_name, first.subject_type,
            first.subject_id, 1, first.context_json, first.occurred_at);
    }
    insert(db, "machine_sessions", {
        ...fixture.machine_sessions[0], id: 10, client_id: 2,
        client_promotion_id: null, status: "active"
    });
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=10").run();
    const result = dispatchPendingRuleEvents({ limit: 25 });
    assert.equal(result.results.filter(item => item.status === "processed").length, 1);
    assert.equal(events().find(item => item.client_id === 2).status, "processed");
    assert.equal(events().filter(item => item.client_id === 1 && item.status === "processed").length, 0);
});

after(()=>{engine.processEvent=originalProcess;stopRuleEventDispatcher();db.close();fs.rmSync(directory,{recursive:true,force:true});});
