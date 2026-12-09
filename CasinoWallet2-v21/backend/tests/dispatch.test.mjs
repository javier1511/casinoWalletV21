/* La integración con Raspberry necesita el proyecto casino-node en el workspace.
   El resto de pruebas SAS usa simuladores incluidos en este repositorio. */
import test from "node:test";
import { gatewayFixtureRoot } from "./dispatch-fixture-path.mjs";
if (gatewayFixtureRoot) {
    await import("./dispatch.integration.mjs");
} else {
    test("integración CasinoWallet2 + casino-node", { skip: "Falta casino-node: coloca su versión correspondiente junto a CasinoWallet2 para ejecutar esta integración" }, () => {});
}
