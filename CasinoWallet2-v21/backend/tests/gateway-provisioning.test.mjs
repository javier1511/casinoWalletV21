import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "gateway-provisioning-"));
Object.assign(process.env,{CASINO_DB_PATH:path.join(directory,"test.sqlite"),CASINO_FINANCIAL_TEST:"1",NODE_ENV:"test",GATEWAY_KEYS_JSON:"{}",GATEWAY_URLS_JSON:"{}",GATEWAY_PROVISIONING_KEY:"isolated-test-only-secret-".repeat(3)});
const {default:db} = await import("../src/database/db.js");
const {default:gateways} = await import("../src/gateway/gateway.service.js");
const {createGatewayCredentials,acceptGatewayDiagnostic,prepareGatewayTransfer,requestGatewayDiagnostic} = await import("../src/gateway/gatewayProvisioning.service.js");
const {saveGatewayMachineConfiguration} = await import("../src/gateway/gatewayMachineConfiguration.service.js");
const {gatewayConfig,verifyGateway} = await import("../src/security/gatewayAuth.js");
const {requestHeaders,responseSignature} = await import("../src/security/signedTransport.js");
const {default:express} = await import("express");
const {receiveDiagnostic} = await import("../src/gateway/gatewayProvisioning.controller.js");
const instance = db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
const app = express();
app.use(express.json({verify(req,res,buffer){req.rawBody=buffer.toString("utf8");}}));
const router=express.Router();
router.post("/provisioning/status",verifyGateway,receiveDiagnostic);
router.post("/heartbeat",verifyGateway,(_req,res)=>res.json({ok:true}));
app.use("/gateway",router);
const server=app.listen(0,"127.0.0.1");
await new Promise(resolve=>server.once("listening",resolve));
after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();fs.rmSync(directory,{recursive:true,force:true});});

const created = createGatewayCredentials({deviceId:"pi-provision-test",ip:"192.168.50.120"},null);
const secret=created.variables.GATEWAY_SHARED_SECRET;
const id=created.gatewayId;
const checks=Object.fromEntries(["engine","ftdi","sas","rfid","display","touch","calibration","history"].map(key=>[key,true]));
const identity={serialNumber:"SLOT-A123",gameId:"A2",gameName:"Test game",sasVersion:"602"};
const report={deviceId:created.deviceId,ip:created.ip,identity,checks};
const signed = async (route,payload) => {
    const pathname=`/gateway/${route}`, body=JSON.stringify(payload);
    const headers=requestHeaders(secret,created.deviceId,"POST",pathname,body);
    const result=await fetch(`http://127.0.0.1:${server.address().port}${pathname}`,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body});
    const raw=await result.text();
    assert.equal(result.headers.get("x-gateway-response-signature"),responseSignature(secret,headers["X-Gateway-Nonce"],result.status,raw));
    return {status:result.status,body:JSON.parse(raw)};
};

test("credencial cifrada, IP única, sin exposición en listado",()=>{
    assert.match(secret,/^[a-f0-9]{64}$/);
    assert.equal(gatewayConfig(created.deviceId).secret,secret);
    assert.equal(gatewayConfig(created.deviceId).url,"http://192.168.50.120:3001");
    const stored=db.prepare("SELECT secret_encrypted FROM gateway_registry.credentials WHERE device_id=?").get(created.deviceId);
    assert.notEqual(stored.secret_encrypted,secret);
    assert.ok(!JSON.stringify(gateways.getAllGateways()).includes(secret));
    assert.throws(()=>createGatewayCredentials({deviceId:"pi-other",ip:created.ip},null),/IP ya está asignada/);
    assert.throws(()=>createGatewayCredentials({deviceId:"pi-other",ip:"127.0.0.1"},null),/IPv4 privada/);
});

test("diagnóstico firmado antes de autorizar, ID autoincremental y zona obligatoria",async()=>{
    let status=await signed("provisioning/status",report);
    assert.equal(status.status,200);
    assert.equal(status.body.data.canOperate,false);
    assert.equal((await signed("heartbeat",{deviceId:created.deviceId})).status,403);
    assert.throws(()=>gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"}),/Completa/);
    assert.throws(()=>saveGatewayMachineConfiguration(id,{serial_number:"otra",zone:"A",manufacturer:"IGT",name:"Test"},null),/serie debe coincidir/);
    const saved=saveGatewayMachineConfiguration(id,{serial_number:identity.serialNumber,zone:"A",manufacturer:"IGT",name:"Test"},null);
    assert.ok(saved.machine_id>0);
    assert.equal(saved.provisioning.ready,true);
    const incomplete=await signed("provisioning/status",{...report,checks:{...checks,calibration:false}});
    assert.equal(incomplete.body.data.ready,false);
    assert.throws(()=>gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"}),/diagnóstico/);
    await signed("provisioning/status",report);
    gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"});
    status=await signed("provisioning/status",report);
    assert.equal(status.body.data.canOperate,true);
    assert.equal(status.body.data.backendInstanceId,instance);
    assert.equal((await signed("heartbeat",{deviceId:created.deviceId})).status,200);
});

test("reporte no disponible temporalmente bloquea operación sin perder autorización",async()=>{
    const status=await signed("provisioning/status",{...report,checks:{...checks,calibration:false}});
    assert.equal(status.body.data.authorizationStatus,"authorized");
    assert.equal(status.body.data.canOperate,false);
    assert.equal((await signed("heartbeat",{deviceId:created.deviceId})).status,403);
    await signed("provisioning/status",report);
});

test("otra máquina suspende autorización y conserva identidad anterior",async()=>{
    const before=gateways.getGatewayById(id);
    const change=await signed("provisioning/status",{...report,identity:{...identity,serialNumber:"SLOT-OTHER"}});
    assert.equal(change.body.data.authorizationStatus,"pending");
    assert.equal(change.body.data.canOperate,false);
    const after=gateways.getGatewayById(id);
    assert.equal(after.machine_id,before.machine_id);
    assert.equal(after.serial_number,before.serial_number);
    assert.throws(()=>saveGatewayMachineConfiguration(id,{serial_number:"SLOT-OTHER",zone:"A",manufacturer:"IGT",name:"Otro"},null),/otra máquina/);
});

test("registro técnico se conserva en archivo independiente de la base operativa",()=>{
    assert.ok(fs.existsSync(path.join(directory,"gateway-registry.sqlite")));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM gateway_registry.credentials").get().n,1);
    assert.equal(acceptGatewayDiagnostic(id,report,instance).authorizationStatus,"pending");
    const script=`
        import assert from 'node:assert/strict';
        const { default:db }=await import('./backend/src/database/db.js');
        const { gatewayConfig }=await import('./backend/src/security/gatewayAuth.js');
        const { default:gateways }=await import('./backend/src/gateway/gateway.service.js');
        assert.equal(gatewayConfig(process.env.TEST_DEVICE).secret,process.env.TEST_SECRET);
        const gateway=gateways.registerGateway({deviceId:process.env.TEST_DEVICE});
        assert.equal(gateway.authorization_status,'pending');
        const data=gateways.getGatewayById(gateway.id);
        assert.equal(data.provisioning.assignedIp,'192.168.50.120');
        assert.equal(data.machine_id,null);
        db.close();
    `;
    const worker=spawnSync(process.execPath,["--input-type=module","-e",script],{cwd:fileURLToPath(new URL("../..",import.meta.url)),env:{...process.env,CASINO_DB_PATH:path.join(directory,"new-accounting.sqlite"),TEST_DEVICE:created.deviceId,TEST_SECRET:secret},encoding:"utf8"});
    assert.equal(worker.status,0,worker.stderr);
});

test("traslado administrativo preserva máquina anterior y espera confirmación de nueva identidad",async()=>{
    const previous=gateways.getGatewayById(id);
    const binding={backendInstanceId:instance,machineId:previous.machine_id,serialNumber:previous.serial_number};
    const moved={...report,identity:{...identity,serialNumber:"SLOT-NEXT"},binding,checks:{...checks,history:false}};
    await signed("provisioning/status",{...moved,transferSafe:false});
    assert.throws(()=>prepareGatewayTransfer(id,"Revisión anterior completada",null),/sin evidencia pendiente/);
    await signed("provisioning/status",{...moved,transferSafe:true});
    assert.ok(prepareGatewayTransfer(id,"Revisión anterior completada",null));
    const old=db.prepare("SELECT * FROM machines WHERE id=?").get(previous.machine_id);
    assert.equal(old.gateway_id,null);
    assert.equal(old.serial_number,previous.serial_number);
    const next=saveGatewayMachineConfiguration(id,{serial_number:"SLOT-NEXT",zone:"B",manufacturer:"IGT",name:"Nueva"},null);
    assert.ok(next.machine_id>previous.machine_id);
    assert.equal(next.provisioning.ready,false);
    assert.throws(()=>gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"}),/diagnóstico/);
    const renewed=await signed("provisioning/status",{...moved,checks,binding:{backendInstanceId:instance,machineId:next.machine_id,serialNumber:"SLOT-NEXT"}});
    assert.equal(renewed.body.data.transfer,null);
    assert.equal(renewed.body.data.ready,true);
    assert.equal(renewed.body.data.canOperate,false);
    gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"});
    assert.equal(gateways.getGatewayById(id).authorization_status,"authorized");
});

test("recalibración remota requiere gateway pendiente y nueva verificación de puntos",async()=>{
    assert.throws(()=>requestGatewayDiagnostic(id,true),/Coloca el gateway en pendiente/);
    gateways.updateGatewayAuthorization(id,{authorizationStatus:"pending"});
    requestGatewayDiagnostic(id,true);
    const gateway=gateways.getGatewayById(id);
    const requested=gateway.provisioning.recalibrationRequestedAt;
    assert.ok(Number.isSafeInteger(requested));
    assert.equal(gateway.provisioning.ready,false);
    const binding={backendInstanceId:instance,machineId:gateway.machine_id,serialNumber:gateway.serial_number};
    const observed={...report,identity:{...identity,serialNumber:gateway.serial_number},binding};
    const stale=await signed("provisioning/status",observed);
    assert.equal(stale.body.data.ready,false);
    assert.ok(stale.body.data.missing.includes("calibration"));
    const fresh=await signed("provisioning/status",{...observed,calibrationRequestId:requested});
    assert.equal(fresh.body.data.ready,true);
    gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"});
});
