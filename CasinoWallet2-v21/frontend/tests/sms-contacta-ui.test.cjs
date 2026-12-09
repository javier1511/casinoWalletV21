"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontendDir = path.resolve(__dirname, "..");

test("CRM y Marketing integran envío SMS vía Contacta.mx con confirmación explícita", () => {
    const crm = fs.readFileSync(path.join(frontendDir, "crm.js"), "utf8");
    const marketing = fs.readFileSync(path.join(frontendDir, "marketing.js"), "utf8");

    assert.doesNotMatch(crm, /SMS · sin configurar/);
    assert.match(crm, /\/sms\/send/);
    assert.match(crm, /confirmOperation/);

    assert.match(marketing, /\/sms\/messages\/\$\{m\.id\}\/send/);
    assert.match(marketing, /confirmOperation/);
});
