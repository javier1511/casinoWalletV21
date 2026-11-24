'use strict';

// Una sola ejecución. Cada prueba usa archivos desechables, sin .env de operación.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  spawnSync
} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const gateway = path.resolve(process.argv[2] || process.env.CASINO_GATEWAY_SOURCE || path.join(root, '../casino-node'));
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'casino-suite-v3-'));
const backendSandbox = path.join(directory, 'backend');
const gatewaySandbox = path.join(directory, 'casino-node');
const report = {
  version: 'CW2-INTEGRATED-BUILD-MOBILE-V4',
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  groups: [],
  scope: 'Servicios, HTTP/HMAC y SQLite reales. Motor SAS y datos de jugadores simulados.'
};
const destination = path.join(root, 'reporte_recuperacion.json');
const environment = {
  ...process.env,
  ALLOW_LEGACY_BEARER: "1",
  NODE_ENV: "test",
  SESSION_COOKIE_SECURE: "0",
  SALES_REQUIRE_IDEMPOTENCY: "0",
  CASINO_ALLOW_CREATE_DB: "1",
  AFT_INTENT_PATH: '',
  AFT_JOURNAL_PATH: '',
  DOTENV_CONFIG_PATH: path.join(directory, 'sin-configuracion-operativa.env')
};
function run(name, command, args, cwd, expectedCount) {
  console.log('\n=== ' + name + ' ===');
  const result = spawnSync(command, args, {
    cwd,
    env: environment,
    encoding: 'utf8',
    shell: false,
    timeout: 150000,
    maxBuffer: 24 * 1024 * 1024
  });
  const log = (result.stdout || '') + (result.stderr || '');
  // Node.js 22/24 puede emitir tanto "# tests" como "ℹ tests".
  const parsedCount = log.match(/(?:#|ℹ)\s+tests\s+(\d+)/u)?.[1];
  const parsedPass = log.match(/(?:#|ℹ)\s+pass\s+(\d+)/u)?.[1];
  const parsedFail = log.match(/(?:#|ℹ)\s+fail\s+(\d+)/u)?.[1];
  const count = parsedCount == null ? Number(expectedCount || 0) : Number(parsedCount);
  const passed = parsedPass == null ? (expectedCount && result.status === 0 ? count : 0) : Number(parsedPass);
  const failed = parsedFail == null ? (result.status === 0 ? 0 : 1) : Number(parsedFail);
  const entry = {
    name,
    tests: count,
    passed,
    failed,
    status: result.status === 0 && count > 0 && passed === count && failed === 0 ? 'PASS' : 'FAIL',
    error: result.error?.message || null,
    exitCode: result.status
  };
  report.groups.push(entry);
  fs.writeFileSync(path.join(root, 'reporte_' + report.groups.length + '_recuperacion.log'), log);
  console.log(`${entry.status}: ${passed}/${count}`);
  if (entry.status === 'FAIL') {
    if (!count) console.error('El proceso no reportó pruebas. No se acepta PASS: 0/0.');
    console.log(log.slice(-16000));
  }
}
function copySources(source, target, names) {
  fs.mkdirSync(target, {
    recursive: true
  });
  for (const name of names) fs.cpSync(path.join(source, name), path.join(target, name), {
    recursive: true
  });
  fs.copyFileSync(path.join(source, 'package.json'), path.join(target, 'package.json'));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(target, 'node_modules'), 'junction');
}
try {
  if (!fs.existsSync(path.join(root, 'node_modules/better-sqlite3'))) throw Error('Ejecuta npm ci en backend antes de las pruebas');
  if (!fs.existsSync(path.join(gateway, 'tests/gateway.test.mjs'))) throw Error('Falta casino-node junto a backend. Usa el ZIP completo extraído, o configura CASINO_GATEWAY_SOURCE.');
  copySources(root, backendSandbox, ['src', 'tests']);
  // Copiamos páginas fuente en el sandbox para auditar enlaces y fechas sin tocar la instalación.
  const frontendRoot = path.join(directory, 'frontend');
  fs.mkdirSync(frontendRoot, { recursive: true });
  for (const file of fs.readdirSync(path.resolve(root, '../frontend'))) {
    if (!/\.(js|html|css)$/.test(file)) continue;
    fs.copyFileSync(path.resolve(root, '../frontend', file), path.join(frontendRoot, file));
  }
  copySources(gateway, gatewaySandbox, ['gateway', 'config', 'security', 'tests', 'routes', 'modules']);
  fs.copyFileSync(path.join(gateway, 'sas_engine.c'), path.join(gatewaySandbox, 'sas_engine.c'));
  run('Evidencia AFT, importes y firmas', process.execPath, ['--test', 'tests/evidence.test.mjs'], backendSandbox);
  run('Promociones, horarios, categorías, reglas y fechas', process.execPath, ['--test', 'tests/promotions-rules-matrix.test.mjs'], backendSandbox);
  run('Inventario estático de rutas GET, POST y PUT', process.execPath, ['--test', 'tests/routes-contracts.test.mjs'], backendSandbox);
  run('Backend, saldos, recuperación, concurrencia, RFID sin PIN y lotes', process.execPath, ['--test', 'tests/recovery.test.mjs'], backendSandbox);
  run('Despacho, diagnóstico automático y circuito HTTP/RFID integrado', process.execPath, ['--test', 'tests/dispatch.test.mjs'], backendSandbox);
  run('Gateway: persistencia, procesos y reinicio', process.execPath, ['--test', 'tests/gateway.test.mjs'], gatewaySandbox);
  run('Sesiones web, comprobantes, idempotencia y resolución excepcional', process.execPath, ['--test', 'tests/integrated.test.mjs'], backendSandbox);
  run('Gateway: cuarentena administrativa y envíos tardíos', process.execPath, ['--test', 'tests/quarantine.test.mjs'], gatewaySandbox);
  if (process.platform !== 'win32' && spawnSync('gcc', ['--version'], {
    stdio: 'ignore',
    shell: false
  }).status === 0) {
    const binary = path.join(directory, 'parser-tests');
    const build = spawnSync('gcc', ['-O0', '-Wall', '-Wextra', '-ffunction-sections', '-fdata-sections', '-Itests/stub', 'tests/parser-test.c', '-Wl,--gc-sections', '-o', binary], {
      cwd: gatewaySandbox,
      encoding: 'utf8',
      shell: false,
      timeout: 60000
    });
    if (build.status !== 0) throw Error('La compilación de pruebas C falló: ' + build.stderr);
    run('Parser C con FTDI simulado', binary, [], gatewaySandbox, 8);
  } else report.groups.push({
    name: 'Parser C',
    status: 'NOT_RUN',
    reason: 'Requiere GCC/Linux. No cuenta como aprobado.'
  });
} catch (error) {
  report.groups.push({
    name: 'Ejecutor',
    status: 'FAIL',
    error: error.message,
    failed: 1,
    tests: 0,
    passed: 0
  });
  console.error(error.message);
} finally {
  fs.rmSync(directory, {
    recursive: true,
    force: true
  });
  report.passed = report.groups.reduce((sum, group) => sum + (group.passed || 0), 0);
  report.failed = report.groups.reduce((sum, group) => sum + (group.failed || 0), 0);
  report.notRun = report.groups.filter(group => group.status === 'NOT_RUN').map(group => group.name);
  report.hardwareAft = 'NOT_RUN';
  report.productionApproved = false;
  fs.writeFileSync(destination, JSON.stringify(report, null, 2));
  console.log(`\nRESULTADO: ${report.passed} aprobadas, ${report.failed} fallidas. No ejecutadas: ${report.notRun.join(', ') || 'ninguna de esta batería'}`);
  console.log('Reporte:', destination);
  console.log('No es una certificación del hardware ni de todas las combinaciones de negocio.');
  process.exitCode = report.failed ? 1 : 0;
}
