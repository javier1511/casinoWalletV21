import test from "node:test";
import assert from "node:assert/strict";
import { gatewayApiUrlForIp, nextGatewayDeviceId, gatewayNetworkVariables } from "../src/gateway/gatewayProvisioningDefaults.js";

test("elige la interfaz de la misma red, no localhost ni otra tarjeta",()=>{
    const interfaces={wifi:[{address:"192.168.100.29",netmask:"255.255.255.0",family:"IPv4",internal:false}],ethernet:[{address:"192.168.1.99",netmask:"255.255.255.0",family:"IPv4",internal:false}],loop:[{address:"127.0.0.1",netmask:"255.0.0.0",family:"IPv4",internal:true}]};
    assert.equal(gatewayApiUrlForIp("192.168.1.68",{interfaces,port:4000,configured:""}),"http://192.168.1.99:4000/gateway");
    assert.throws(()=>gatewayApiUrlForIp("192.168.5.5",{interfaces,configured:""}),/única IP/);
    assert.throws(()=>gatewayApiUrlForIp("192.168.1.68",{interfaces:{...interfaces,other:[{address:"192.168.1.10",netmask:"255.255.255.0",family:"IPv4",internal:false}]},configured:""}),/única IP/);
    assert.equal(gatewayApiUrlForIp("192.168.5.5",{interfaces,configured:"https://backend.example/gateway"}),"https://backend.example/gateway");
    assert.throws(()=>gatewayApiUrlForIp("192.168.1.68",{interfaces,configured:"http://localhost:4000/gateway"}),/accesible/);
});

test("ID consecutivo y configuración DHCP segura por defecto",()=>{
    assert.equal(nextGatewayDeviceId(["raspberry-casino-001","Raspberry-Casino-002","otro"]),"raspberry-casino-003");
    assert.equal(nextGatewayDeviceId(["raspberry-casino-003","raspberry-casino-099"]),"raspberry-casino-100");
    assert.deepEqual(gatewayNetworkVariables("192.168.1.68"),{NETWORK_MODE:"dhcp"});
    assert.deepEqual(gatewayNetworkVariables("192.168.1.68",{networkMode:"static",prefix:24,gateway:"192.168.1.254",dns:"192.168.1.254"}),{NETWORK_MODE:"static",NETWORK_PREFIX:"24",NETWORK_GATEWAY:"192.168.1.254",NETWORK_DNS:"192.168.1.254"});
    assert.throws(()=>gatewayNetworkVariables("192.168.1.68",{networkMode:"static",prefix:24,gateway:"192.168.2.254",dns:"192.168.2.254"}),/subred válida/);
});
