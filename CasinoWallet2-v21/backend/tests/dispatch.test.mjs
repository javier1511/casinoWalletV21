/* La integración con Raspberry necesita el proyecto casino-node junto al backend.
   El resto de pruebas SAS usa simuladores incluidos en este repositorio. */
import test from "node:test";
import fs from "node:fs";
const gateway = new URL("../../../casino-node/gateway/server/server.service.js", import.meta.url);
if (fs.existsSync(gateway)) {
    await import("./dispatch.integration.mjs");
} else {
    test("integración CasinoWallet2 + casino-node", { skip: "Falta casino-node: coloca su versión correspondiente junto a CasinoWallet2 para ejecutar esta integración" }, () => {});
}
