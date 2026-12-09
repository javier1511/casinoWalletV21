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
const {heartbeatGateway} = await import("../src/gateway/gateway.controller.js");
const instance = db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").get().value;
const app = express();
app.use(express.json({verify(req,res,buffer){req.rawBody=buffer.toString("utf8");}}));
const router=express.Router();
router.post("/provisioning/status",verifyGateway,receiveDiagnostic);
router.post("/heartbeat",verifyGateway,heartbeatGateway);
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
    assert.equal(created.variables.GATEWAY_VERSION,"2.0.0-rc.14");
    assert.match(secret,/^[a-f0-9]{64}$/);
    assert.equal(gatewayConfig(created.deviceId).secret,secret);
    assert.equal(gatewayConfig(created.deviceId).url,"http://192.168.50.120:3001");
    const stored=db.prepare("SELECT secret_encrypted FROM gateway_credentials WHERE device_id=?").get(created.deviceId);
    assert.notEqual(stored.secret_encrypted,secret);
    assert.ok(!JSON.stringify(gateways.getAllGateways()).includes(secret));
    assert.throws(()=>createGatewayCredentials({deviceId:"pi-other",ip:created.ip},null),/IP ya está asignada/);
    assert.throws(()=>createGatewayCredentials({deviceId:"pi-other",ip:"127.0.0.1"},null),/IPv4 privada/);
});

test("diagnóstico firmado antes de autorizar, ID autoincremental y zona obligatoria",async()=>{
    let status=await signed("provisioning/status",report);
    assert.equal(status.status,200);
    assert.equal(status.body.data.canOperate,false);
    const identified=gateways.getGatewayById(id);
    assert.ok(identified.machine_id>0);
    assert.equal(identified.machine_name,"IGT-SLOT-A123");
    assert.equal(identified.serial_number,identity.serialNumber);
    assert.equal(identified.zone,null);
    assert.ok(identified.provisioning.missing.includes("zone"));
    assert.equal((await signed("provisioning/status",report)).body.data.machineId,identified.machine_id);
    assert.equal((await signed("heartbeat",{deviceId:created.deviceId})).status,403);
    assert.throws(()=>gateways.updateGatewayAuthorization(id,{authorizationStatus:"authorized"}),/Completa/);
    assert.throws(()=>saveGatewayMachineConfiguration(id,{serial_number:"otra",zone:"A",manufacturer:"IGT",name:"Test"},null),/serie debe coincidir/);
    const saved=saveGatewayMachineConfiguration(id,{serial_number:identity.serialNumber,zone:"A",manufacturer:"IGT",name:"Test"},null);
    assert.ok(saved.machine_id>0);
    assert.equal(saved.machine_id,identified.machine_id);
    assert.equal(saved.machine_name,"IGT-SLOT-A123");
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

test("diagnóstico AFT conserva únicamente campos operativos y no cambia los requisitos de autorización", async()=>{
    const updatedAt = new Date().toISOString();
    const aft = {
        success:true, availableTransfers:0, transferToMachine:false, transferFromMachine:false,
        inHouseEnabled:true, anyAftEnabled:true, aftStatus:0x96, gameLockStatus:0, hostCashoutStatus:0, updatedAt,
    };
    const status=await signed("provisioning/status",{...report,aft:{...aft,rawResponseHex:"fixture",cardUid:"fixture",privateField:"fixture"}});
    assert.equal(status.status,200);
    assert.equal(status.body.data.authorizationStatus,"authorized");
    assert.equal(status.body.data.canOperate,true);
    assert.equal(status.body.data.ready,true);
    assert.deepEqual(status.body.data.missing,[]);
    assert.deepEqual(gateways.getGatewayById(id).provisioning.report.aft,aft);
    const invalid=await signed("provisioning/status",{...report,aft:{success:"yes",availableTransfers:-1,transferToMachine:1,transferFromMachine:"false",aftStatus:256,gameLockStatus:1.5,hostCashoutStatus:{},updatedAt:"not-a-date"}});
    assert.deepEqual(invalid.body.data.report.aft,Object.fromEntries(Object.keys(aft).map(field=>[field,null])));
    assert.equal(invalid.body.data.canOperate,true);
    const previousGateway=await signed("provisioning/status",report);
    assert.equal(previousGateway.body.data.report.aft,null);
    assert.equal(previousGateway.body.data.canOperate,true);
});

test("heartbeat firmado de gateway anterior conserva diagnóstico AFT sin renovar el aprovisionamiento", async()=>{
    const updatedAt = new Date().toISOString();
    const aft = {
        success:true, availableTransfers:3, transferToMachine:true, transferFromMachine:true,
        inHouseEnabled:true, anyAftEnabled:true, aftStatus:0x80, gameLockStatus:0, hostCashoutStatus:0, updatedAt,
    };
    const before=gateways.getGatewayById(id).provisioning;
    const heartbeat={deviceId:created.deviceId,sas:{online:true,sasAddress:1,aftStatus:{...aft,cardUid:"fixture",rawResponseHex:"fixture"}}};
    assert.equal((await signed("heartbeat",heartbeat)).status,200);
    let after=gateways.getGatewayById(id).provisioning;
    assert.deepEqual(after.report,{...before.report,aft});
    assert.equal(after.reportedAt,before.reportedAt);
    assert.equal(after.ready,true);
    assert.equal((await signed("provisioning/status",report)).status,200);
    assert.deepEqual(gateways.getGatewayById(id).provisioning.report.aft,aft);
    const stale={...heartbeat,sas:{...heartbeat.sas,aftStatus:{...aft,availableTransfers:0,updatedAt:new Date(Date.now()-61000).toISOString()}}};
    assert.equal((await signed("heartbeat",stale)).status,200);
    assert.deepEqual(gateways.getGatewayById(id).provisioning.report.aft,aft);
    await signed("provisioning/status",{...report,aft:null});
    assert.equal(gateways.getGatewayById(id).provisioning.report.aft,null);
    assert.equal((await signed("heartbeat",stale)).status,200);
    assert.equal(gateways.getGatewayById(id).provisioning.report.aft,null);
    assert.equal((await signed("heartbeat",heartbeat)).status,200);
    assert.equal((await signed("heartbeat",{...heartbeat,sas:{...heartbeat.sas,online:false}})).status,200);
    assert.equal(gateways.getGatewayById(id).provisioning.report.aft,null);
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

test("A conserva credenciales cifradas y al seleccionar una A nueva no traslada autorizaciones",()=>{
    assert.equal(fs.existsSync(path.join(directory,"gateway-registry.sqlite")),false);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM gateway_credentials").get().n,1);
    assert.equal(acceptGatewayDiagnostic(id,report,instance).authorizationStatus,"pending");
    const isolated=path.join(directory,"setup","backend");
    fs.mkdirSync(path.join(isolated,"src/database"),{recursive:true});
    fs.mkdirSync(path.join(isolated,"scripts"));
    fs.cpSync(fileURLToPath(new URL("../src/database/",import.meta.url)),path.join(isolated,"src/database"),{recursive:true});
    fs.copyFileSync(new URL("../scripts/crear_base_nueva.cjs",import.meta.url),path.join(isolated,"scripts/crear_base_nueva.cjs"));
    fs.writeFileSync(path.join(isolated,"package.json"),'{"type":"module"}');
    fs.writeFileSync(path.join(isolated,"database.config.json"),JSON.stringify({schemaVersion:20,path:path.join(directory,"test.sqlite")}));
    const target=path.join(directory,"new-accounting.sqlite");
    const setup=spawnSync(process.execPath,[path.join(isolated,"scripts/crear_base_nueva.cjs"),target],{env:{...process.env,NODE_PATH:fileURLToPath(new URL("../node_modules",import.meta.url))},encoding:"utf8"});
    assert.equal(setup.status,0,setup.stderr);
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
    const worker=spawnSync(process.execPath,["--input-type=module","-e",script],{cwd:fileURLToPath(new URL("../..",import.meta.url)),env:{...process.env,CASINO_DB_PATH:target,TEST_DEVICE:created.deviceId,TEST_SECRET:secret},encoding:"utf8"});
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

test("serie y nombre no se duplican entre gateways ni por edición directa",()=>{
    const original=gateways.getGatewayById(id);
    const other=createGatewayCredentials({deviceId:"pi-duplicate-test",ip:"192.168.50.121"},null);
    const result=acceptGatewayDiagnostic(other.gatewayId,{...report,deviceId:other.deviceId,ip:other.ip,identity:{...identity,serialNumber:original.serial_number.toLowerCase()}},instance);
    assert.equal(result.machineId,null);
    assert.ok(result.missing.includes("machine_identity"));
    const newIdentity={...identity,serialNumber:"SLOT-NEW-UNIQUE"};
    const next=acceptGatewayDiagnostic(other.gatewayId,{...report,deviceId:other.deviceId,ip:other.ip,identity:newIdentity},instance);
    assert.ok(next.machineId>original.machine_id);
    assert.throws(()=>db.prepare("UPDATE machines SET name=? WHERE id=?").run(` ${original.machine_name.toLowerCase()} `,next.machineId),/MACHINE_NAME_DUPLICATE/);
    assert.throws(()=>db.prepare("UPDATE machines SET serial_number=? WHERE id=?").run(original.serial_number.toLowerCase(),next.machineId),/MACHINE_SERIAL_DUPLICATE/);
});

test("alta automática produce dos identificadores distintos y archivo completo",()=>{
    const first=createGatewayCredentials({ip:"192.168.50.130",apiUrl:"http://192.168.50.10:4000/gateway"},null);
    const second=createGatewayCredentials({ip:"192.168.50.131",apiUrl:"http://192.168.50.10:4000/gateway"},null);
    assert.equal(first.deviceId,"raspberry-casino-001");
    assert.equal(second.deviceId,"raspberry-casino-002");
    assert.equal(first.variables.NETWORK_MODE,"dhcp");
    assert.equal(first.variables.API_URL,"http://192.168.50.10:4000/gateway");
    assert.equal(first.variables.PORT,"3001");
    assert.throws(()=>createGatewayCredentials({deviceId:"Raspberry-Casino-001",ip:"192.168.50.132"},null),/identificador ya existe/);
});

test("diagnóstico devuelve el controlador GPIO y registra la fecha de comprobación",()=>{
    const requested=requestGatewayDiagnostic(id,false);
    assert.ok(Number.isSafeInteger(requested));
    const prepared={...report,hardware:{display:{connector:"card0-SPI-1",preferredMode:"480x320",gpioPanel:{driver:"ili9486",compatible:["waveshare,rpi-lcd-35"]}},touch:{name:"ADS7846 Touchscreen",identifier:"platform-test",gpioTouch:{driver:"ads7846",compatible:["ti,ads7846"]}}}};
    const status=acceptGatewayDiagnostic(id,prepared,instance);
    assert.equal(status.diagnosticRequestedAt,requested);
    assert.equal(status.report.hardware.display.gpioDriver,"ili9486");
    assert.equal(status.report.hardware.touch.gpioCompatible,"ti,ads7846");
});

test("una identidad detectada con historial de otra instancia sugiere nombre sin crear máquina antes del traslado", () => {
    const created = createGatewayCredentials({ deviceId: "pi-historical-preview", ip: "192.168.50.140" }, null);
    const gatewayId = created.gatewayId;
    assert.equal(gateways.getGatewayById(gatewayId).provisioning.suggestedMachineName, null);
    const detectedIdentity = { serialNumber: "000013E91879", manufacturer: "Novomatic" };
    const observed = {
        deviceId: created.deviceId,
        ip: created.ip,
        identity: detectedIdentity,
        binding: { backendInstanceId: "previous-instance", machineId: 91, serialNumber: detectedIdentity.serialNumber },
        checks,
        transferSafe: false,
    };
    const status = acceptGatewayDiagnostic(gatewayId, observed, instance);
    const expected = "NOVOMATIC-000013E91879";
    assert.equal(status.machineId, null);
    assert.equal(status.suggestedMachineName, expected);
    assert.equal(status.requiresTransfer, true);
    assert.equal(status.report.checks.history, false);
    assert.equal(status.canOperate, false);
    for (const gateway of [gateways.getGatewayById(gatewayId), gateways.getAllGateways().find(row => row.id === gatewayId)]) {
        assert.equal(gateway.machine_id, null);
        assert.equal(gateway.machine_name, null);
        assert.equal(gateway.provisioning.suggestedMachineName, expected);
        assert.equal(gateway.provisioning.requiresTransfer, true);
        assert.equal(gateway.provisioning.ready, false);
    }
    const payload = { serial_number: detectedIdentity.serialNumber, zone: "A", manufacturer: detectedIdentity.manufacturer, name: `${expected} (pendiente)` };
    assert.throws(() => saveGatewayMachineConfiguration(gatewayId, payload, null), error => error.status === 409 && /traslado/.test(error.message));
    assert.equal(db.prepare("SELECT COUNT(*) n FROM machines WHERE gateway_id=?").get(gatewayId).n, 0);
    assert.throws(() => gateways.updateGatewayAuthorization(gatewayId, { authorizationStatus: "authorized" }), /Completa/);
    assert.throws(() => prepareGatewayTransfer(gatewayId, "Historial conciliado anteriormente", null), /sin evidencia pendiente/);
    acceptGatewayDiagnostic(gatewayId, { ...observed, transferSafe: true }, instance);
    prepareGatewayTransfer(gatewayId, "Historial conciliado anteriormente", null);
    const pending = gateways.getGatewayById(gatewayId);
    assert.equal(pending.provisioning.requiresTransfer, false);
    assert.equal(pending.provisioning.suggestedMachineName, expected);
    const saved = saveGatewayMachineConfiguration(gatewayId, payload, null);
    assert.ok(saved.machine_id > 0);
    assert.equal(saved.machine_name, expected);
    assert.equal(saved.provisioning.suggestedMachineName, null);
    assert.equal(saved.provisioning.ready, false);
    assert.throws(() => gateways.updateGatewayAuthorization(gatewayId, { authorizationStatus: "authorized" }), /diagnóstico/);
});
