import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-room-alerts-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "room-alert-fixture-secret-never-used-in-production";
const { default: db } = await import("../src/database/db.js");
const { scanRoomAlerts, roomAlertsReport, attendRoomAlert } = await import("../src/operations/roomAlerts.service.js");
const { startRoomAlerts, stopRoomAlerts } = await import("../src/operations/roomAlerts.worker.js");
const { synchronizeAudit, withAuditSnapshot } = await import("../src/audit/auditStore.service.js");
const { default: app } = await import("../src/app.js");
const { roomHealth } = await import("../src/operations/reports.service.js");

const password = "test-room-password";
const date = "2026-11-30";
const stamp = { created_date: date, created_time: "12:00:00", updated_date: date, updated_time: "12:00:00" };
const employee = (username, role) => insert(db,"users", { username, role, password:bcrypt.hashSync(password,4), ...stamp });
const adminId = employee("room-alert-admin","admin");
const moderatorId = employee("room-alert-moderator","moderator");
const cashierId = employee("room-alert-cashier","user");
employee("room-alert-auditor","auditor");
const gatewayId = insert(db,"gateways", { device_id:"room-alert-fixture", name:"Raspberry fixture", authorization_status:"authorized", connection_status:"online", ...stamp });
const machineId = insert(db,"machines", { machine_code:"ROOM-FIXTURE", name:"Máquina de prueba", zone:"A", gateway_id:gatewayId, status:"connected", sas_online: 1, sas_address:1, ...stamp });
const client = (n, uid) => insert(db,"clients", { nombre:`Cliente ${n}`, celular:`TEST-${n}`, curp:`TEST-${n}`, nacimiento:"1990-01-01", genero:"M", registro:date, hora:"12:00:00", card_uid:uid, balance:100, ...stamp });
const clientId = client(1,"ABCD0001");
insert(db,"gateway_provisioning", { gateway_id:gatewayId, secret_encrypted:"private-gateway-fixture", assigned_ip:"192.168.99.5", assigned_port:3001 });

function evidence({ door=false, credit=0, blocked=false, old=false, offline=false, active=true, proof=true, doorKnown=true } = {}) {
    const observed = new Date(Date.now() - (old ? 180000 : 0)).toISOString();
    const telemetry = { online:active, doorOpen:door, doorObservedAt:doorKnown?observed:null, credit: { verified:proof, source:"SAS_74", sasAddress:1,
        totalCents:credit, cashableCents:credit, restrictedCents:0, nonrestrictedCents:0, updatedAt:observed } };
    const aft = { success:true, updatedAt:observed, transferToMachine:!blocked, transferFromMachine:!blocked,
        anyAftEnabled:!blocked, inHouseEnabled:!blocked, availableTransfers:blocked?0:2 };
    db.prepare("UPDATE gateways SET connection_status=?,last_seen_at=? WHERE id=?").run(offline?"offline":"online",observed,gatewayId);
    db.prepare("UPDATE machines SET sas_online=?,door_open=? WHERE id=?").run(active?1:0,door?1:0,machineId);
    db.prepare(`INSERT INTO machine_telemetry(machine_id,payload_json,received_at) VALUES(?,?,?)
        ON CONFLICT(machine_id) DO UPDATE SET payload_json=excluded.payload_json,received_at=excluded.received_at`)
        .run(machineId,JSON.stringify(telemetry),observed);
    db.prepare("UPDATE gateway_provisioning SET report_json=?,reported_at=? WHERE gateway_id=?")
        .run(JSON.stringify({aft,privateIdentity:"private-provisioning-fixture"}),Date.parse(observed),gatewayId);
}

const active = code => roomAlertsReport({code}).alerts[0];
const history = code => roomAlertsReport({code}).history;
const scan = () => scanRoomAlerts({ now:Date.now() });

test("detección de máquina, atención atribuida, deduplicación, falta de prueba y recurrencia", () => {
    assert.equal(roomAlertsReport().generatedAt,null);
    evidence({door:true,credit:325,blocked:true});
    scan();
    const door = active("SAS_DOOR_OPEN"), credit = active("CREDIT_WITHOUT_SESSION"), aft = active("AFT_UNAVAILABLE");
    assert.ok(door && credit && aft);
    assert.equal(credit.details.totalCents,325);
    assert.equal(door.machineId,machineId);
    assert.equal(door.zone,"A");
    assert.equal(roomAlertsReport({severity:"critical"}).alerts.length,1);
    assert.throws(() => attendRoomAlert(door.id,"",moderatorId), error => error.status===400);
    assert.throws(() => attendRoomAlert(door.id,"Revisión",cashierId), error => error.status===403);
    const attended = attendRoomAlert(door.id,"Revisión del gabinete",moderatorId);
    assert.equal(attended.status,"attended");
    assert.equal(attended.attendedBy,"room-alert-moderator");
    assert.equal(attendRoomAlert(door.id,"Revisión del gabinete",moderatorId).id,door.id);
    assert.throws(() => attendRoomAlert(door.id,"Otra nota",adminId),error=>error.status===409);
    scan();
    assert.equal(active("SAS_DOOR_OPEN").id,door.id);
    assert.equal(active("SAS_DOOR_OPEN").status,"attended");
    assert.equal(active("CREDIT_WITHOUT_SESSION").id,credit.id);
    assert.equal(db.prepare("SELECT COUNT(*) FROM room_alert_events WHERE alert_id=?").pluck().get(door.id),2);

    // Desconexión y datos antiguos no prueban que puerta, AFT o crédito se resolvieron.
    evidence({door:false,credit:0,old:true,offline:true,active:false});
    scan();
    const disconnected = active("MACHINE_DISCONNECTED");
    assert.ok(disconnected);
    assert.equal(active("SAS_DOOR_OPEN").status,"attended");
    assert.ok(active("CREDIT_WITHOUT_SESSION"));
    assert.ok(active("AFT_UNAVAILABLE"));

    evidence();
    scan();
    assert.equal(active("SAS_DOOR_OPEN"),undefined);
    assert.equal(active("CREDIT_WITHOUT_SESSION"),undefined);
    assert.equal(active("AFT_UNAVAILABLE"),undefined);
    assert.equal(active("MACHINE_DISCONNECTED"),undefined);
    assert.equal(history("MACHINE_DISCONNECTED")[0].id,disconnected.id);
    assert.equal(history("SAS_DOOR_OPEN")[0].note,"Revisión del gabinete");
    assert.equal(history("SAS_DOOR_OPEN")[0].status,"resolved");
    assert.throws(() => attendRoomAlert(door.id,"Otra nota",adminId),error=>error.status===409);
    assert.equal(db.prepare("SELECT COUNT(*) FROM room_alert_events WHERE alert_id=?").pluck().get(door.id),3);
    const original = db.prepare("SELECT details_json FROM room_alert_events WHERE alert_id=? AND event_type='detected'").pluck().get(door.id);
    assert.equal(JSON.parse(original).doorOpen,true);
    const resolution = db.prepare("SELECT details_json FROM room_alert_events WHERE alert_id=? AND event_type='resolved'").pluck().get(door.id);
    assert.equal(JSON.parse(resolution).doorOpen,false);
    assert.throws(() => db.prepare("UPDATE room_alert_events SET details_json='{}' WHERE alert_id=?").run(door.id),/ROOM_ALERT_EVENT_IMMUTABLE/);
    assert.throws(() => db.prepare("DELETE FROM room_alert_events WHERE alert_id=?").run(door.id),/ROOM_ALERT_EVENT_IMMUTABLE/);

    evidence({door:true,credit:325,proof:false,doorKnown:false});
    scan();
    assert.equal(active("SAS_DOOR_OPEN"),undefined);
    evidence({door:true,credit:325,proof:false});
    scan();
    assert.notEqual(active("SAS_DOOR_OPEN").id,door.id);
    assert.equal(active("CREDIT_WITHOUT_SESSION"),undefined);
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(clientId),100);
    assert.equal(db.prepare("SELECT COUNT(*) FROM wallet_transactions").pluck().get(),0);
    assert.ok(roomAlertsReport().generatedAt);
});

test("reserva financiera real, conflictos agregados y cola B retrasada", () => {
    const closed = new Date(Date.now()-30000).toISOString();
    const session = insert(db,"machine_sessions", { machine_id:machineId, client_id:clientId, business_date:date, status:"completed", denomination:1,
        started_date:date, started_time:"12:00:00", ended_date:date, ended_time:"12:05:00", created_at:closed, updated_at:closed, ...stamp });
    insert(db,"financial_recoveries", { id:"recover-fixture", session_id:session, session_created_at:closed, machine_id:machineId, client_id:clientId,
        status:"needs_review", requested_by:adminId, reason:"Evidencia de prueba", created_at:closed, updated_at:closed });
    const duplicate = client(2,"abcd0001");
    const promo = insert(db,"promotions", { name:"Promoción vencida", amount:50, status:"active", auto_activate:0,
        valid_from_date:date, valid_until_date:date, delivery_mode:"rule_manual", ...stamp });
    insert(db,"promotion_campaign_expirations", { promotion_id:promo,business_date:date,reason:"expiry",detected_at:closed });
    const rule = insert(db,"rules",{name:"Regla de sorteo",rule_type:"category",...stamp});
    const claim = insert(db,"rule_grant_claims", { client_id:clientId,promotion_id:promo,rule_id:rule,event_key:"test-event",grant_key:"test-grant",business_date:date,
        amount:50,status:"pending",evidence_json:"{}",created_at:closed });
    const campaign = insert(db,"marketing_campaigns",{name:"Sorteo",objective:"Prueba",starts_on:date,ends_on:date,status:"active",created_by:adminId});
    insert(db,"campaign_raffles",{campaign_id:campaign,rule_id:rule,basis:"coin_in",threshold_cents:100,max_folios:5,claim_until:closed,configured_at:closed});
    const event = insert(db,"campaign_raffle_events",{campaign_id:campaign,client_id:clientId,event_key:"fixture-raffle",subject_type:"machine_session",subject_id:session,business_date:date,amount_cents:100,occurred_at:closed});
    const ticket = insert(db,"campaign_raffle_tickets",{campaign_id:campaign,client_id:clientId,raffle_event_id:event,business_date:date,issued_at:closed,snapshot_json:"{}"});
    insert(db,"campaign_raffle_folios",{ticket_id:ticket});
    const excess = insert(db,"campaign_raffle_folios",{ticket_id:ticket});
    const previous = new Date(Date.now()-600000).toISOString();
    insert(db,"audit_publication_queue",{id:"publication-fixture",operation:"sync",request_key:"publication-fixture",request_hash:"fixture",source_instance_id:"fixture",created_at:previous,published_at:previous});
    // Un corte antiguo sin trabajo pendiente no es error de sincronización.
    scan();
    assert.equal(active("AUDIT_PUBLICATION_DELAYED"),undefined);
    db.prepare("UPDATE audit_publication_queue SET published_at=NULL WHERE id='publication-fixture'").run();
    scan();
    assert.equal(active("RECOVERY_REVIEW").details.sessionId,session);
    assert.equal(active("CARD_REGISTRY_CONFLICT").machineId,null);
    assert.equal(active("CARD_REGISTRY_CONFLICT").details.duplicateGroups,1);
    assert.equal(active("EXPIRED_PROMOTION_RESERVATIONS").details.reservedCents,5000);
    assert.equal(active("RAFFLE_FOLIOS_CONFLICT").details.excessFolios,1);
    assert.equal(active("AUDIT_PUBLICATION_DELAYED").details.pendingSince,previous);

    db.prepare("UPDATE financial_recoveries SET status='completed' WHERE id='recover-fixture'").run();
    db.prepare("UPDATE clients SET card_uid='ABCD0002' WHERE id=?").run(duplicate);
    db.prepare("UPDATE rule_grant_claims SET status='cancelled' WHERE id=?").run(claim);
    db.prepare("UPDATE campaign_raffle_folios SET voided_at=? WHERE id=?").run(closed,excess);
    db.prepare("UPDATE audit_publication_queue SET published_at=? WHERE id='publication-fixture'").run(new Date().toISOString());
    scan();
    for (const code of ["RECOVERY_REVIEW","CARD_REGISTRY_CONFLICT","EXPIRED_PROMOTION_RESERVATIONS","RAFFLE_FOLIOS_CONFLICT","AUDIT_PUBLICATION_DELAYED"]) {
        assert.equal(active(code),undefined,code);
        assert.equal(history(code)[0].status,"resolved",code);
    }
    assert.equal(db.prepare("SELECT balance FROM clients WHERE id=?").pluck().get(clientId),100);
});

test("eventos reales de coordinación se deduplican, sólo exponen tipo/fecha y se archivan atendidos", () => {
    const healthCount = () => roomHealth().rows.find(row=>row.id===machineId).persistentAlerts;
    const baseline = healthCount();
    const eventTypes = ["rfid_simultaneous_presentation","web_session_conflict","web_session_transfer_denied","terminal_access_denied"];
    const sourceAt = new Date().toISOString();
    for(const eventType of eventTypes) insert(db,"security_events",{event_type:eventType,actor_id:cashierId,client_id:clientId,
        machine_id:eventType==="rfid_simultaneous_presentation"?machineId:null,detail_json:JSON.stringify({token:"private-token-fixture",clientId}),created_at:sourceAt});
    insert(db,"security_events",{event_type:"rfid_simultaneous_presentation",machine_id:machineId,detail_json:"{}",created_at:new Date(Date.now()-25*3600000).toISOString()});
    scan();
    scan();
    assert.equal(healthCount(),baseline+1);
    for(const eventType of eventTypes){
        const code=eventType.toUpperCase();
        const events=roomAlertsReport({code}).alerts;
        assert.equal(events.length,1);
        assert.deepEqual(events[0].details,{eventType,occurredAt:sourceAt});
        const attended=attendRoomAlert(events[0].id,"Evento revisado",moderatorId);
        assert.equal(attended.status,"attended");
        assert.equal(attended.resolvedAt,null);
        assert.equal(roomAlertsReport({code}).alerts.length,0);
        assert.equal(roomAlertsReport({code,status:"attended"}).history[0].id,events[0].id);
    }
    scan();
    assert.equal(roomAlertsReport({code:"RFID_SIMULTANEOUS_PRESENTATION"}).history.length,1);
    assert.equal(healthCount(),baseline);
});

const server = app.listen(0,"127.0.0.1");
await new Promise(resolve=>server.once("listening",resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const request = (url,headers={},body) => fetch(origin+"/api"+url,{headers:body?{...headers,"Content-Type":"application/json"}:headers,
    method:body?"POST":"GET",body:body?JSON.stringify(body):undefined});
const login = async username => {
    const response = await request("/auth/signin",{}, {username,password});
    assert.equal(response.status,200);
    return {cookie:response.headers.getSetCookie().at(-1).split(";")[0],"x-csrf-token":(await response.json()).csrfToken};
};

test("API roles, lectura sin escritura, atención y proyección B sin notas ni referencias privadas", async () => {
    const url = "/analytics/room-alerts", admin = await login("room-alert-admin"), moderator=await login("room-alert-moderator"), cashier=await login("room-alert-cashier"), auditor=await login("room-alert-auditor");
    assert.equal((await request(url)).status,401);
    assert.equal((await request(url,cashier)).status,403);
    assert.equal((await request(url,auditor)).status,403);
    assert.equal((await request(url,moderator)).status,200);
    const before = db.prepare("SELECT total_changes() AS count").pluck().get();
    const read = await request(url+"?zone=A&status=open",admin);
    assert.equal(read.status,200);
    const report = (await read.json()).data;
    assert.equal(report.canAttend,true);
    assert.equal(report.alerts.length,1);
    assert.equal(report.history.length,0);
    assert.equal(db.prepare("SELECT total_changes() AS count").pluck().get(),before);
    assert.equal((await request(url+"?severity=bogus",admin)).status,400);
    const id = report.alerts[0].id;
    assert.equal((await request(`${url}/${id}/attend`,cashier,{note:"Sin permiso"})).status,403);
    assert.equal((await request(`${url}/${id}/attend`,admin,{note:""})).status,400);
    const attended = await request(`${url}/${id}/attend`,admin,{note:"Nota privada fixture",actorId:cashierId});
    assert.equal(attended.status,200);
    assert.equal((await attended.json()).data.attendedBy,"room-alert-admin");
    assert.ok(roomHealth().rows.find(row=>row.id===machineId).persistentAlerts>0);
    await synchronizeAudit({id:adminId,username:"room-alert-admin"});
    const audit = await request("/audit/production"+url,auditor);
    assert.equal(audit.status,200);
    const published = (await audit.json()).data;
    assert.equal(published.canAttend,false);
    assert.equal(published.alerts[0].status,"attended");
    assert.equal(published.alerts[0].attendedBy,null);
    assert.equal(published.alerts[0].note,null);
    assert.equal(published.generatedAt,roomAlertsReport().generatedAt);
    assert.equal(published.history.find(row=>row.code==="RECOVERY_REVIEW").details.sessionId,undefined);
    const recordedEvent=published.history.find(row=>row.code==="RFID_SIMULTANEOUS_PRESENTATION");
    assert.equal(recordedEvent.status,"attended");
    assert.equal(recordedEvent.resolvedAt,null);
    assert.equal(recordedEvent.details.eventType,"rfid_simultaneous_presentation");
    assert.equal(recordedEvent.attendedBy,null);
    assert.equal(recordedEvent.note,null);
    assert.equal((await request(`/audit/production${url}/${id}/attend`,auditor,{note:"No"})).status,404);
    await withAuditSnapshot(database => {
        const row=database.prepare("SELECT * FROM audit_report_gateway_provisioning WHERE gateway_id=?").get(gatewayId);
        assert.equal(row.secret_encrypted,undefined);
        assert.equal(JSON.parse(row.report_json).privateIdentity,undefined);
        assert.ok(JSON.parse(row.report_json).aft);
        const alert=database.prepare("SELECT * FROM audit_report_room_alerts WHERE id=?").get(id);
        assert.equal(alert.note,undefined);
        assert.equal(alert.attended_by_user_id,undefined);
        assert.equal(alert.condition_key,undefined);
    });
});

test("worker registra un escaneo sin depender de lecturas HTTP", () => {
    const previous=roomAlertsReport().generatedAt;
    startRoomAlerts();
    stopRoomAlerts();
    assert.ok(roomAlertsReport().generatedAt>=previous);
});

after(async()=>{
    stopRoomAlerts();
    await new Promise(resolve=>server.close(resolve));
    db.close();
    fs.rmSync(directory,{recursive:true,force:true});
});
