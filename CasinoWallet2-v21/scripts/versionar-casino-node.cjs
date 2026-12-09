"use strict";

const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

function updateLockVersion(lock, version) {
    if (!/^2\.0\.0-rc\.[1-9]\d*$/.test(version) || !lock.packages?.[""] || lock.name !== "casino-node-gateway") throw new Error("Versión o lock de casino-node inválido.");
    return { ...lock, version, packages: { ...lock.packages, "": { ...lock.packages[""], version } } };
}

function updateVersion(version, projectRoot = root) {
    const file = relative => path.join(projectRoot,relative);
    const read = relative => fs.readFileSync(file(relative),"utf8");
    const pkg = JSON.parse(read("casino-node/package.json"));
    const lock = JSON.parse(read("casino-node/package-lock.json"));
    const next = updateLockVersion(lock,version);
    const planned = new Map([
        ["casino-node/package.json",JSON.stringify({...pkg,version},null,2)+"\n"],
        ["casino-node/package-lock.json",JSON.stringify(next,null,2)+"\n"],
        ["casino-node/.env.example",read("casino-node/.env.example").replace(/^GATEWAY_VERSION=.*$/m,`GATEWAY_VERSION=${version}`)],
        ["casino-node/config/env.js",read("casino-node/config/env.js").replace(/gatewayVersion: process\.env\.GATEWAY_VERSION \?\? "[^"]+"/,`gatewayVersion: process.env.GATEWAY_VERSION ?? "${version}"`)],
        ["backend/src/gateway/gatewayProvisioningDefaults.js",read("backend/src/gateway/gatewayProvisioningDefaults.js").replace(/export const gatewayReleaseVersion = "[^"]+";/,`export const gatewayReleaseVersion = "${version}";`)],
        ["backend/tests/gateway-provisioning.test.mjs",read("backend/tests/gateway-provisioning.test.mjs").replace(/assert\.equal\(created\.variables\.GATEWAY_VERSION,"[^"]+"\);/,`assert.equal(created.variables.GATEWAY_VERSION,"${version}");`)],
    ]);
    if (Object.entries(lock.packages).some(([name,data])=>JSON.stringify(data.integrity)!==JSON.stringify(next.packages[name]?.integrity))) throw new Error("La versión no puede modificar la integridad de dependencias.");
    for(const [relative,content] of planned)fs.writeFileSync(file(relative),content);
    return version;
}

if(require.main===module){
    try { console.log(`Versión preparada: ${updateVersion(process.argv[2]??"")}. Ejecuta empaquetar:casino-node después de las pruebas.`); }
    catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={updateLockVersion,updateVersion};
