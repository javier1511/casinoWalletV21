import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-manual-gateway-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
const { default: db } = await import("../src/database/db.js");
const { default: gateways } = await import("../src/gateway/gateway.service.js");
const { default: app } = await import("../src/app.js");
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/session9-sanitized.json", import.meta.url)));
for (const row of fixture.users) insert(db, "users", row);
const password = "Manual-gateway-test-123!";
db.prepare("UPDATE users SET password=?").run(bcrypt.hashSync(password, 4));
const admin = db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
const origin = `http://127.0.0.1:${server.address().port}/api`;
let cookie, csrf;
async function request(route, method = "GET", body, authenticated = true) {
    const headers = {"content-type":"application/json"};
    if (authenticated && cookie) { headers.cookie = cookie; headers["x-csrf-token"] = csrf; }
    const response = await fetch(origin + route, {method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {})});
    return { status: response.status, data: await response.json(), response };
}
const signin = await request("/auth/signin", "POST", {username:admin.username,password}, false);
assert.equal(signin.status,200);
cookie = signin.response.headers.getSetCookie().find(value => value.startsWith("cw_session=") && !value.startsWith("cw_session=;")).split(";")[0];
csrf = signin.data.csrfToken;
const gateway = gateways.registerGateway({deviceId:"manual-pi", name:"ENV-NAME", serialNumber:"PI-SERIAL"});
const route = `/gateway/${gateway.id}/machine-configuration`;
const valid = {serial_number:"IGT-serial-001", zone:"Zona A", manufacturer:"IGT", name:"Máquina 001"};

test("gateway pendiente visible sin máquina ni datos del .env", async () => {
    const response = await request(`/gateway/${gateway.id}`);
    assert.equal(response.status,200);
    const row = response.data.data.gateway;
    assert.equal(row.configuration_complete,false);
    assert.equal(row.machine_id,null);
    assert.equal(row.serial_number,null);
    assert.notEqual(row.name,"ENV-NAME");
    const heartbeat = gateways.heartbeatGateway({deviceId:"manual-pi", machineName:"ENV-NAME", sas:{online:false}});
    assert.equal(db.prepare("SELECT COUNT(*) n FROM machines").get().n,0);
    assert.ok(heartbeat);
    const denied = await request(`/gateway/${gateway.id}/authorization`,"PUT",{authorizationStatus:"authorized"});
    assert.equal(denied.status,409);
});
test("captura requiere autenticación y cada campo obligatorio válido", async () => {
    assert.equal((await request(route,"PUT",valid,false)).status,401);
    for (const field of ["serial_number","zone","manufacturer","name"]) {
        for (const value of [undefined,"", "   ", {}, "x".repeat(101), "bad\u0001value"]) {
            const response = await request(route,"PUT",{...valid,[field]:value});
            assert.equal(response.status,400,field + ": " + JSON.stringify(response.data));
        }
    }
    assert.equal(db.prepare("SELECT COUNT(*) n FROM machines").get().n,0);
});
test("guardar, autorizar, re-registrar y heartbeat conservan la captura manual", async () => {
    const saved = await request(route,"PUT",valid);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    const row = saved.data.data.gateway;
    assert.equal(row.configuration_complete,true);
    assert.equal(row.model,null);
    assert.equal(row.zone,valid.zone);
    const authorized = await request(`/gateway/${gateway.id}/authorization`,"PUT",{authorizationStatus:"authorized"});
    assert.equal(authorized.status,200,JSON.stringify(authorized.data));
    gateways.registerGateway({deviceId:"manual-pi",name:"replacement",serialNumber:"wrong"});
    gateways.heartbeatGateway({deviceId:"manual-pi",machineName:"replacement",sas:{online:false}});
    const updated = gateways.getGatewayById(gateway.id);
    assert.equal(updated.machine_name,valid.name);
    assert.equal(updated.serial_number,valid.serial_number);
    assert.equal(updated.authorization_status,"authorized");
    const edit = await request(route,"PUT",{...valid,model:"  ",zone:"Zona B"});
    assert.equal(edit.status,200);
    assert.equal(edit.data.data.gateway.machine_id,row.machine_id);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM machines").get().n,1);
    const incomplete = await request(`/machines/${row.machine_id}`,"PUT",{name:""});
    assert.equal(incomplete.status,409,JSON.stringify(incomplete.data));
    const other = gateways.registerGateway({deviceId:"other-pi"});
    assert.equal((await request(`/gateway/${other.id}/machine-configuration`,"PUT",valid)).status,409);
    assert.equal((await request(`/gateway/999999/machine-configuration`,"PUT",valid)).status,404);
});
after(async()=>{ await new Promise(resolve=>server.close(resolve)); db.close(); fs.rmSync(directory,{recursive:true,force:true}); });
