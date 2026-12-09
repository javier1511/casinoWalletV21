const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Administración de usuarios y cambio de contraseñas quedan integrados en menú, Webpack, guardias y UI", () => {
    const menu = read("menuItems.js");
    assert.match(menu, /Administración de usuarios/);
    assert.match(menu, /\.\/usuarios\.html/);
    assert.match(menu, /Mi cuenta y contraseña/);

    const roleHome = read("RoleHome.js");
    assert.match(roleHome, /usuarios\.html/);
    const session = read("PageSession.js");
    assert.match(session, /canAccessPage/);

    const webpackCfg = read("webpack.config.cjs");
    assert.match(webpackCfg, /"usuarios\.html":\s*\["\.\/usuarios\.js"\]/);

    const usuariosHtml = read("usuarios.html");
    assert.match(usuariosHtml, /id="users-create-btn"/);
    assert.match(usuariosHtml, /id="users-table-container"/);
    assert.match(usuariosHtml, /src="\.\/usuarios\.js"/);

    const usuariosJs = read("usuarios.js");
    assert.match(usuariosJs, /\/users\/\$\{item\.id\}\/password/);
    assert.match(usuariosJs, /\/users\/\$\{item\.id\}\/status/);
    assert.match(usuariosJs, /authorizeAdministrator/);
    assert.match(usuariosJs, /confirmOperation/);

    const cuentaHtml = read("cuenta.html");
    assert.match(cuentaHtml, /id="password-form"/);
    assert.match(cuentaHtml, /data-toggle-password="currentPassword"/);
    assert.match(cuentaHtml, /id="account-admin-shortcut"/);

    const cuentaJs = read("cuenta.js");
    assert.match(cuentaJs, /\/auth\/password/);
    assert.match(cuentaJs, /data-toggle-password/);
});
