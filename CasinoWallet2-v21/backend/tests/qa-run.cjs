/* =========================================================
   EJECUTAR MATRICES DE PROMOCIONES Y REGLAS

   Uso, desde backend:
       node tests/qa-run.cjs

   Cada archivo de integración crea una SQLite nueva en el
   directorio temporal. Nunca usa CASINO_DB_PATH de producción.
   No contacta a la IGT: utiliza respuestas SAS sintéticas.
   Exit 1 significa que se reprodujeron defectos, no que haya
   que borrar datos ni volver a acreditar una promoción.
========================================================= */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const backend = path.resolve(__dirname, '..');
const output = path.resolve(process.env.QA_OUT || path.join(backend, 'qa-results'));
const suites = fs.readdirSync(__dirname)
    .filter(name => /^qa-.*\.test\.mjs$/.test(name))
    .sort();
fs.mkdirSync(output, { recursive: true });
let failures = 0;
for (const name of suites) {
    console.log(`Ejecutando ${name}`);
    const log = fs.openSync(path.join(output, name.replace('.test.mjs', '.tap')), 'w');
    const result = spawnSync(process.execPath, ['--test', path.join(__dirname, name)], {
        cwd: backend,
        env: { ...process.env, QA_OUT: output },
        stdio: ['ignore', log, log],
        timeout: 300000
    });
    fs.closeSync(log);
    if (result.status !== 0) failures++;
    console.log(result.status === 0 ? 'APROBADA' : 'FALLOS: revisar el log, no modificar saldos');
}
console.log(`Resultados: ${output}`);
console.log(`Archivos de pruebas con fallos: ${failures} / ${suites.length}`);
process.exitCode = failures ? 1 : 0;
