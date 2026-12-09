const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Panel de permisos por rol está integrado en Webpack, menú, RoleHome y PageSession sin duplicados", () => {
    const webpackCfg = read("webpack.config.cjs");
    assert.match(webpackCfg, /"permisos\.html":\s*\["\.\/permisos\.js"\]/);

    const menu = read("menuItems.js");
    assert.match(menu, /Permisos por rol/);
    assert.match(menu, /\.\/permisos\.html/);
    assert.match(menu, /Reporte fiscal/);
    assert.match(menu, /\.\/reporteFiscal\.html/);
    // Estado y bloqueo de tarjetas aparece una sola vez en el menú (sin duplicarlo en Clientes)
    assert.equal((menu.match(/seguridadTarjetas\.html/g) || []).length, 1);

    const roleHome = read("RoleHome.js");
    assert.match(roleHome, /export function canAccessPage/);
    assert.match(roleHome, /"permisos\.html"/);
    assert.match(roleHome, /\["moderator",\s*"\.\/saludSala\.html"\]/);
    assert.match(roleHome, /\["systems",\s*"\.\/gateways\.html"\]/);

    const pageSession = read("PageSession.js");
    assert.match(pageSession, /canAccessPage\(role, page, address\.searchParams, permissions\)/);

    const permisosHtml = read("permisos.html");
    assert.match(permisosHtml, /id="permisos-role-tabs"/);
    assert.match(permisosHtml, /id="permisos-save-btn"/);
    assert.match(permisosHtml, /src="\.\/permisos\.js"/);
});
