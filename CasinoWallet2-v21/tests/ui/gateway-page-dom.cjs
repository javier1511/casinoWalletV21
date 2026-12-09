const { JSDOM } = require("jsdom");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname,"../../frontend");
const flush = () => new Promise(resolve=>setImmediate(resolve));
(async()=>{
    const dom = new JSDOM(fs.readFileSync(path.join(root,"gateways.html"),"utf8"),{url:"http://localhost",runScripts:"outside-only"});
    const w = dom.window;
    let liveRefresh,
        refreshStopped=false,
        listRequests=0;
    Object.defineProperty(w.document,"visibilityState",{configurable:true,value:"visible"});
    const setInterval=w.setInterval.bind(w);
    w.setInterval=(callback,delay,...args)=>{
        if(delay===15000){liveRefresh=callback;return 15000;}
        return setInterval(callback,delay,...args);
    };
    const clearInterval=w.clearInterval.bind(w);
    w.clearInterval=id=>{if(id===15000){refreshStopped=true;return;}clearInterval(id);};
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    const aft={success:true,availableTransfers:0,transferToMachine:false,transferFromMachine:false,inHouseEnabled:true,anyAftEnabled:true,aftStatus:0x96,gameLockStatus:0,hostCashoutStatus:0,updatedAt:new Date().toISOString()};
    let gateway = {id:1,device_id:"PI-001",name:"PI-001",authorization_status:"pending",configuration_complete:false,door_open:null,provisioning:{ready:true,missing:[],reportedAt:Date.now(),report:{aft}}};
    let saves=0;
    w.testFetch=async(url,options={})=>{
        if(url.endsWith("/machine-configuration")) {
            const fields=JSON.parse(options.body); saves++;
            assert.equal(fields.name, "");
            assert.equal(fields.serial_number, "000013E91879");
            assert.equal(fields.manufacturer, "Novomatic");
            assert.equal(fields.model, "Modelo capturado");
            assert.equal(fields.zone, "A");
            const machineName = "NOVOMATIC-000013E91879";
            gateway={...gateway,...fields,name:machineName,machine_name:machineName,configuration_complete:true,machine_id:1,provisioning:{...gateway.provisioning,suggestedMachineName:null,requiresTransfer:false}};
            return {ok:true,json:async()=>({data:{gateway}})};
        }
        if (url.endsWith("/transfer")) {
            const { reason } = JSON.parse(options.body);
            assert.equal(reason, "Verifiqué el historial anterior");
            gateway = { ...gateway, provisioning: { ...gateway.provisioning, requiresTransfer: false, transfer: { id: 1 }, missing: ["transfer_confirmation"] } };
            return { ok: true, json: async () => ({ message: "Traslado preparado" }) };
        }
        if(url.endsWith("/provisioning/credentials")) {
            const fields=JSON.parse(options.body);
            assert.equal(fields.deviceId, undefined);
            assert.equal(fields.apiUrl, undefined);
            assert.equal(fields.ip, "192.168.1.120");
            assert.equal(fields.autoBackend, true);
            gateway={...gateway,device_id:"raspberry-casino-002",configuration_complete:false,provisioning:{assignedIp:fields.ip,ready:false,missing:["diagnostic_freshness"]}};
            return {ok:true,json:async()=>({data:{gatewayId:1,variables:{DEVICE_ID:"raspberry-casino-002",GATEWAY_SHARED_SECRET:"fixture-only-value",GATEWAY_ASSIGNED_IP:fields.ip,PORT:"3001",GATEWAY_PROVISIONING:"true",API_URL:"http://192.168.1.10:3000/gateway",NETWORK_MODE:"dhcp"}}})};
        }
        if(url.endsWith("/gateway/1")) return {ok:true,json:async()=>({data:{gateway}})};
        listRequests++;
        return {ok:true,json:async()=>({data:{gateways:[gateway]}})};
    };
    const stubs={"PageSession.js":"export {};", "menuItems.js":"export default function() {}", "ApiFetch.js":"export const apiFetch=(...args)=>globalThis.testFetch(...args);", "config.js":'export const API_URL="http://localhost/api";'};
    const modules=new Map();
    function moduleAt(file){
        if(modules.has(file))return modules.get(file);
        const m=new vm.SourceTextModule(stubs[path.basename(file)]??fs.readFileSync(file,"utf8"),{context:dom.getInternalVMContext(),identifier:file});
        modules.set(file,m);return m;
    }
    const main=moduleAt(path.join(root,"gateways.js"));
    await main.link((specifier,reference)=>moduleAt(path.resolve(path.dirname(reference.identifier),specifier)));
    await main.evaluate(); await flush();
    const row=w.document.querySelector(".gateways__data-row");
    assert.ok(row);
    assert.equal(row.children.length,w.document.querySelector(".gateways__headers-container").children.length);
    assert.match(row.querySelector(".gateways__operator-alert").textContent,/Transferencias AFT no disponibles/);
    assert.match(row.querySelector(".gateways__operator-alert").textContent,/Puerta sin confirmación; revisar gabinete/);
    row.click();
    assert.match(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Transferencias AFT no disponibles/);
    assert.ok(liveRefresh);
    gateway={...gateway,door_open:0,provisioning:{...gateway.provisioning,report:{aft:{...aft,availableTransfers:3,transferToMachine:true,transferFromMachine:true}}}};
    liveRefresh();await flush();await flush();
    assert.equal(w.document.querySelector(".gateways__operator-alert--detail"),null);
    assert.equal(w.document.querySelector(".gateways__data-row .gateways__operator-alert"),null);
    assert.equal(w.document.querySelector("[data-gateway-live-door]").textContent,"Cerrada");
    gateway={...gateway,door_open:null,provisioning:{...gateway.provisioning,report:{aft}}};
    liveRefresh();await flush();await flush();
    assert.match(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Transferencias AFT no disponibles/);
    const beforeHidden=listRequests;
    Object.defineProperty(w.document,"visibilityState",{configurable:true,value:"hidden"});
    liveRefresh();await flush();await flush();
    assert.equal(listRequests,beforeHidden);
    Object.defineProperty(w.document,"visibilityState",{configurable:true,value:"visible"});
    const tab=text=>[...w.document.querySelectorAll(".gateways__modal-menu")].find(node=>node.textContent===text);
    tab("Autorización").click();await flush();await flush();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,true);
    tab("Datos de máquina").click();
    const machineForm=w.document.querySelector(".gateway__machine-form");
    machineForm.elements.zone.value="A";
    machineForm.elements.model.value="Modelo capturado";
    machineForm.elements.model.dispatchEvent(new w.Event("input"));
    gateway = { ...gateway, machine_id: null, machine_name: null, provisioning: {
        ...gateway.provisioning,
        suggestedMachineName: "NOVOMATIC-000013E91879",
        requiresTransfer: true,
        ready: false,
        missing: ["history", "machine_identity"],
        report: { ...gateway.provisioning.report, identity: { serialNumber: "000013E91879", manufacturer: "Novomatic", model: "Modelo detectado" }, checks: { history: false }, binding: { machineId: 91 }, transferSafe: true },
    } };
    liveRefresh();await flush();await flush();
    assert.equal(w.document.querySelector(".gateway__machine-form"),machineForm);
    assert.equal(machineForm.elements.name.value,"NOVOMATIC-000013E91879 (pendiente)");
    assert.equal(machineForm.elements.serial_number.value, "000013E91879");
    assert.equal(machineForm.elements.manufacturer.value, "Novomatic");
    assert.equal(machineForm.elements.zone.value, "A");
    assert.equal(machineForm.elements.model.value, "Modelo capturado");
    assert.match(w.document.querySelector(".gateways__data-row").textContent,/NOVOMATIC-000013E91879 \(pendiente\)/);
    assert.equal(machineForm.querySelector('button[type="submit"]').disabled,true);
    assert.equal(machineForm.querySelector("[data-gateway-machine-transfer-instruction]").hidden,false);
    machineForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
    await flush();await flush();
    assert.equal(saves,0);
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector("[data-gateway-diagnostic-summary]").textContent,/NOVOMATIC-000013E91879 \(pendiente\)/);
    const prepareTransfer = w.document.querySelector("[data-gateway-transfer-form]");
    prepareTransfer.querySelector("textarea").value = "Verifiqué el historial anterior";
    prepareTransfer.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
    await flush();await flush();
    assert.equal(w.document.querySelector(".gateway__machine-form"),machineForm);
    assert.equal(machineForm.querySelector('button[type="submit"]').disabled,false);
    assert.equal(machineForm.querySelector("[data-gateway-machine-transfer-instruction]").hidden,true);
    assert.equal(machineForm.elements.model.value, "Modelo capturado");
    assert.equal(machineForm.elements.zone.value, "A");
    machineForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
    await flush();await flush();
    assert.equal(saves,1);
    assert.equal(machineForm.elements.name.value,"NOVOMATIC-000013E91879");
    tab("Autorización").click();await flush();await flush();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,true);
    gateway={...gateway,provisioning:{...gateway.provisioning,ready:true,missing:[],transfer:null}};
    liveRefresh();await flush();await flush();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,false);
    const authorizationSelect=w.document.querySelector("#authorizationStatus");
    authorizationSelect.value="disabled";
    const disabledReason=w.document.querySelector("#disabledReason");
    disabledReason.value="Revisión del equipo";
    gateway={...gateway,provisioning:{ready:false,missing:["calibration"],assignedIp:"192.168.1.120"}};
    liveRefresh();await flush();await flush();
    assert.equal(authorizationSelect.querySelector('[value="authorized"]').disabled,true);
    assert.equal(authorizationSelect.value,"disabled");
    assert.equal(disabledReason.value,"Revisión del equipo");
    assert.match(w.document.querySelector("[data-gateway-diagnostic-instruction]").textContent,/Calibración/);
    gateway={...gateway,provisioning:{...gateway.provisioning,ready:true,missing:[]}};
    liveRefresh();await flush();await flush();
    assert.equal(authorizationSelect.querySelector('[value="authorized"]').disabled,false);
    assert.equal(w.document.querySelector("[data-gateway-diagnostic-instruction]").hidden,true);
    assert.equal(authorizationSelect.value,"disabled");
    assert.equal(disabledReason.value,"Revisión del equipo");
    gateway={...gateway,provisioning:{ready:false,missing:["diagnostic_freshness"],assignedIp:"192.168.1.120"}};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector("[data-gateway-diagnostic-summary]").textContent,/esperando el primer diagnóstico/);
    gateway={...gateway,provisioning:{...gateway.provisioning,reportedAt:Date.now(),missing:["calibration"],report:{identity:{serialNumber:"SERIE-1"},checks:{calibration:false}}}};
    liveRefresh();await flush();await flush();
    assert.doesNotMatch(w.document.querySelector("[data-gateway-diagnostic-summary]").textContent,/esperando el primer diagnóstico/);
    assert.match(w.document.querySelector("[data-gateway-diagnostic-summary]").textContent,/SERIE-1/);
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Calibración/);
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Carga AFT: Sin comprobación/);
    gateway={...gateway,provisioning:{...gateway.provisioning,reportedAt:Date.now(),report:{...gateway.provisioning.report,aft}}};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Carga AFT: No disponible/);
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Transferencias disponibles \(LP74\): 0x00/);
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Estado AFT: 0x96/);
    assert.match(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Puerta sin confirmación; revisar gabinete/);
    gateway.provisioning.report.aft={...aft,availableTransfers:3,transferToMachine:true,transferFromMachine:true};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Carga AFT: Habilitada/);
    assert.equal(w.document.querySelector(".gateways__operator-alert--detail"),null);
    gateway.door_open=1;
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Puerta abierta/);
    assert.doesNotMatch(w.document.querySelector(".gateways__operator-alert--detail").textContent,/AFT/);
    gateway.door_open=0;
    gateway.provisioning.report.aft={...aft,availableTransfers:1,transferToMachine:true};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Retiro AFT no disponible/);
    assert.doesNotMatch(w.document.querySelector(".gateways__operator-alert--detail").textContent,/Puerta/);
    gateway.provisioning.report.aft={...aft,availableTransfers:1,transferToMachine:true,updatedAt:new Date(Date.now()-61000).toISOString()};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Carga AFT: Sin comprobación/);
    assert.equal(w.document.querySelector(".gateways__operator-alert--detail"),null);
    gateway.provisioning.report={...gateway.provisioning.report,binding:{machineId:1},transferSafe:true,checks:{history:false}};
    liveRefresh();await flush();await flush();
    const transferReason=w.document.querySelector("[data-gateway-transfer-form] textarea");
    transferReason.value="Verifiqué el historial de la máquina";
    gateway={...gateway,provisioning:{...gateway.provisioning,reportedAt:Date.now()}};
    liveRefresh();await flush();await flush();
    assert.equal(w.document.querySelector("[data-gateway-transfer-form] textarea"),transferReason);
    assert.equal(transferReason.value,"Verifiqué el historial de la máquina");
    tab("Autorización").click();await flush();await flush();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,true);
    [...w.document.querySelectorAll("button")].find(button=>button.textContent==="Crear credencial de Raspberry").click();
    const form=w.document.querySelector("#gatewayProvisioningForm");
    form.elements.ip.value = "192.168.1.120";
    form.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container textarea").value,/DEVICE_ID=raspberry-casino-002/);
    assert.match(w.document.querySelector(".gateway__modal-main-container textarea").value,/API_URL=http:\/\/192\.168\.1\.10:3000\/gateway/);
    assert.match(w.document.querySelector(".gateway__modal-main-container textarea").value,/NETWORK_MODE=dhcp/);
    [...w.document.querySelectorAll("button")].find(button=>button.textContent==="Continuar al diagnóstico").click();
    await flush();await flush();
    assert.match(w.document.querySelector("[data-gateway-diagnostic-summary]").textContent,/esperando el primer diagnóstico/);
    w.dispatchEvent(new w.Event("pagehide"));
    assert.equal(refreshStopped,true);
    console.log("Página gateways: columnas alineadas, autorización bloqueada antes y habilitada después de guardar.");
    dom.window.close();
})().catch(error=>{console.error(error);process.exitCode=1;});
