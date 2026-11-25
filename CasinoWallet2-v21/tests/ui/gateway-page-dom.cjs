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
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    let gateway = {id:1,device_id:"PI-001",name:"PI-001",authorization_status:"pending",configuration_complete:false};
    let saves=0;
    w.testFetch=async(url,options={})=>{
        if(url.endsWith("/machine-configuration")) {
            const fields=JSON.parse(options.body); saves++;
            gateway={...gateway,...fields,machine_name:fields.name,configuration_complete:true,machine_id:1};
            return {ok:true,json:async()=>({data:{gateway}})};
        }
        if(url.endsWith("/provisioning/credentials")) {
            const fields=JSON.parse(options.body);
            assert.equal(fields.deviceId,"pi-test-002");assert.equal(fields.ip,"192.168.1.120");
            return {ok:true,json:async()=>({data:{variables:{DEVICE_ID:fields.deviceId,GATEWAY_SHARED_SECRET:"fixture-only-value",GATEWAY_ASSIGNED_IP:fields.ip,PORT:"3001",GATEWAY_PROVISIONING:"true"}}})};
        }
        if(url.endsWith("/gateway/1")) return {ok:true,json:async()=>({data:{gateway}})};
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
    row.click();
    const tab=text=>[...w.document.querySelectorAll(".gateways__modal-menu")].find(node=>node.textContent===text);
    tab("Autorización").click();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,true);
    tab("Datos de máquina").click();
    for(const [name,value] of Object.entries({serial_number:"SERIE-1",zone:"A",manufacturer:"IGT",name:"IGT-001"}))w.document.querySelector(`[name="${name}"]`).value=value;
    w.document.querySelector(".gateway__machine-form").dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
    await flush();await flush();
    assert.equal(saves,1);
    tab("Autorización").click();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,false);
    gateway={...gateway,provisioning:{ready:false,missing:["calibration"],assignedIp:"192.168.1.120",report:{identity:{serialNumber:"SERIE-1"},checks:{calibration:false}}}};
    tab("Diagnóstico").click();await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container").textContent,/Calibración/);
    tab("Autorización").click();await flush();await flush();
    assert.equal(w.document.querySelector('#authorizationStatus option[value="authorized"]').disabled,true);
    [...w.document.querySelectorAll("button")].find(button=>button.textContent==="Crear credencial de Raspberry").click();
    const form=w.document.querySelector("#gatewayProvisioningForm");
    for(const [field,value] of Object.entries({deviceId:"pi-test-002",ip:"192.168.1.120",apiUrl:"http://server:3000/gateway"}))form.elements[field].value=value;
    form.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));await flush();await flush();
    assert.match(w.document.querySelector(".gateway__modal-main-container textarea").value,/DEVICE_ID=pi-test-002/);
    assert.match(w.document.querySelector(".gateway__modal-main-container textarea").value,/API_URL=http:\/\/server:3000\/gateway/);
    console.log("Página gateways: columnas alineadas, autorización bloqueada antes y habilitada después de guardar.");
    dom.window.close();
})().catch(error=>{console.error(error);process.exitCode=1;});
