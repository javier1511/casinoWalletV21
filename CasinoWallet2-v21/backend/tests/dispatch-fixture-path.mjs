import fs from "node:fs";

// Preferir el gateway de esta copia del proyecto. También admitir el layout
// histórico con casino-node como repositorio hermano.
export const gatewayFixtureRoot = [
    new URL("../../casino-node/", import.meta.url),
    new URL("../../../casino-node/", import.meta.url),
].find(root => fs.existsSync(new URL("gateway/server/server.service.js", root)));

export function gatewayFixtureUrl(relative) {
    if (!gatewayFixtureRoot) throw new Error("Falta casino-node para la integración simulada.");
    return new URL(relative, gatewayFixtureRoot);
}
