import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceRequestAllowed as allowed } from "../scripts/iniciar_recuperacion_controlada.mjs";

const config={sessionId:1,deviceId:"test-raspberry",gatewayIp:"192.168.1.106"};
const browser=(method,url,lookup)=>allowed({address:"127.0.0.1",method,url},config,lookup);
const gateway=(method,url,device="test-raspberry",address="::ffff:192.168.1.106")=>allowed({address,method,url,device},config);

test("maintenance permits only selected session SAS proposals and authenticated approval routes",()=>{
    assert.equal(browser("GET","/operacionesSas.html"),true);
    assert.equal(browser("POST","/api/auth/signin"),true);
    assert.equal(browser("POST","/api/recovery/sessions/1/settlement-preview"),true);
    assert.equal(browser("POST","/api/recovery/sessions/2/settlement-preview"),false);
    const approve="/api/recovery/settlements/test-id/approve";
    assert.equal(browser("POST",approve,()=>({session_id:1,mode:"sas"})),true);
    assert.equal(browser("POST",approve,()=>({session_id:1,mode:"administrative_credit"})),false);
    assert.equal(browser("POST",approve,()=>({session_id:2,mode:"sas"})),false);
    assert.equal(browser("POST","/api/audit/exclusions"),false);
    assert.equal(browser("POST","/api/machines/1/rfid"),false);
    assert.equal(browser("PUT","/api/gateway/1/authorization"),false);
});

test("LAN can only reach signed protocol routes from the assigned Raspberry address",()=>{
    assert.equal(gateway("GET","/api/health",undefined),true);
    assert.equal(gateway("POST","/gateway/register"),true);
    assert.equal(gateway("POST","/gateway/heartbeat"),true);
    assert.equal(gateway("POST","/gateway/commands/1/dispatch-report"),true);
    assert.equal(gateway("POST","/gateway/heartbeat","other-device"),false);
    assert.equal(gateway("POST","/gateway/heartbeat","test-raspberry","192.168.1.107"),false);
    assert.equal(gateway("POST","/machines/1/rfid"),false);
    assert.equal(gateway("POST","/gateway/loyalty/redeem"),false);
    assert.equal(gateway("GET","/maintenance/status"),false);
    assert.equal(gateway("GET","/api/recovery/sessions"),false);
});
