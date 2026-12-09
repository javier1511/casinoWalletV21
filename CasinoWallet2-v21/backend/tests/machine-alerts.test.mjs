import test from "node:test";
import assert from "node:assert/strict";
import { machineOperationalAlert } from "../src/operations/machineAlert.service.js";

const now = Date.parse("2026-11-27T18:00:00Z");
const idle = { door_open:null, sas_online:1, active_sessions:0 };
const unavailable = { success:true, transferToMachine:false, inHouseEnabled:true, anyAftEnabled:true, updatedAt:new Date(now-1000).toISOString() };

test("puerta abierta explícita se alerta incluso durante una sesión activa",()=>{
    assert.equal(machineOperationalAlert({...idle,door_open:1,active_sessions:1},null,null,now).code,"SAS_DOOR_OPEN");
});

test("máquina libre con AFT no disponible alerta sin inventar estado de puerta",()=>{
    const alert=machineOperationalAlert(idle,unavailable,now-1000,now);
    assert.equal(alert.code,"AFT_LOAD_UNAVAILABLE");
    assert.match(alert.message,/revisar puerta\/gabinete/);
    assert.doesNotMatch(alert.message,/Puerta abierta/);
});

test("AFT temporal durante juego, vencido, sin respuesta o disponible no es una falsa alerta",()=>{
    assert.equal(machineOperationalAlert({...idle,active_sessions:1},unavailable,now-1000,now),null);
    assert.equal(machineOperationalAlert(idle,{...unavailable,updatedAt:new Date(now-61000).toISOString()},now-1000,now),null);
    assert.equal(machineOperationalAlert(idle,unavailable,now-121000,now),null);
    assert.equal(machineOperationalAlert(idle,{...unavailable,success:false},now-1000,now),null);
    assert.equal(machineOperationalAlert({...idle,door_open:0},{...unavailable,transferToMachine:true},now-1000,now),null);
});
