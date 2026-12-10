const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadPanel = () => import("../GatewayInstallationPanel.js");

test("generadores de scripts de reprovisionamiento y comando microSD producen salida valida", async () => {
    const {
        buildMicrosdCommand,
        buildBashReprovisionScript,
        buildPowerShellReprovisionScript,
        formatEnvVariables,
    } = await loadPanel();

    const cmd = buildMicrosdCommand({ drive: "F:\\", sshUser: "pi", tft: true });
    assert.equal(
        cmd,
        "npm run preparar:microsd -- --bootfs F:\\ --usuario pi --config casino-node.env --pantalla-tft --aplicar",
    );

    const env = formatEnvVariables({
        DEVICE_ID: "raspberry-casino-003",
        GATEWAY_SHARED_SECRET: "a".repeat(64),
        GATEWAY_ASSIGNED_IP: "192.168.1.106",
        PORT: "3001",
        API_URL: "http://192.168.1.104:5000/gateway",
    });
    const sh = buildBashReprovisionScript({
        deviceId: "raspberry-casino-003",
        ip: "192.168.1.106",
        apiUrl: "http://192.168.1.104:5000/gateway",
        envContent: env,
        sshUser: "casino",
        allowIdentityChange: true,
    });
    assert.match(sh, /\/opt\/casino-node\/\.env/);
    assert.match(sh, /\/boot\/firmware\/casino-node\.env/);
    assert.match(sh, /systemctl enable --now casino-node\.service/);
    assert.match(sh, /machine-binding\.\*\.bak\.json/);
    assert.doesNotMatch(sh, /mv \/opt\/casino-node\/data\/machine-binding\.json/);

    const ps1 = buildPowerShellReprovisionScript({
        deviceId: "raspberry-casino-003",
        ip: "192.168.1.106",
        apiUrl: "http://192.168.1.104:5000/gateway",
        envContent: env,
        sshUser: "casino",
        allowIdentityChange: true,
    });
    assert.match(ps1, /ssh -T -p \$RpiPort/);
    assert.match(ps1, /192\.168\.1\.106/);
});

test("Gateways integra pestaña de Instalación, aviso en Diagnóstico y asistente de reprovisionamiento SSH", () => {
    const gatewaysJs = read("gateways.js");
    const panelJs = read("GatewayInstallationPanel.js");
    const stylesCss = read("styles.css");

    assert.match(gatewaysJs, /import GatewayInstallationPanel from "\.\/GatewayInstallationPanel\.js"/);
    assert.match(gatewaysJs, /parraf:\s*"Instalación"/);
    assert.match(gatewaysJs, /initialTab:\s*"installation"/);
    assert.match(gatewaysJs, /Abrir asistente de instalación \/ reprovisionamiento/);
    assert.match(gatewaysJs, /Identidad e historial pendiente sin vínculo local/);
    assert.match(gatewaysJs, /Traslado conciliado en curso/);
    assert.match(gatewaysJs, /hasBindingConflict/);
    assert.match(gatewaysJs, /activeInstallationPanel\.updateGateway\(liveGateway\)/);

    assert.match(panelJs, /\/installation\/probe/);
    assert.match(panelJs, /\/reprovision\/ssh/);
    assert.match(panelJs, /\/reprovision\/credentials/);
    assert.match(panelJs, /Permitir cambio de Device ID/);
    assert.match(panelJs, /Actualizar también paquete casino-node/);

    assert.match(stylesCss, /\.gw-install__stepper/);
    assert.match(stylesCss, /\.gw-install__diag-callout/);
    assert.match(stylesCss, /\.gateways__modal-menu--active/);
});
