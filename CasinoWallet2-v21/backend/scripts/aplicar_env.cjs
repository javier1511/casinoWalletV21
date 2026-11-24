'use strict';

const fs = require('node:fs'),
  path = require('node:path');
// Debe ejecutarse desde el proyecto de destino, con Node detenido.
try {
  const input = path.resolve(process.argv[2] || '');
  if (!process.argv[2] || !fs.statSync(input).isFile()) throw Error('Indica backend.env o raspberry.env');
  const target = path.resolve('.env');
  if (input === target) throw Error('El archivo de entrada debe ser independiente de .env');
  const incoming = fs.readFileSync(input, 'utf8').trim().split(/\r?\n/).filter(line => line && !line.startsWith('#'));
  const key = line => line.match(/^([A-Z_][A-Z0-9_]*)=/)?.[1];
  if (incoming.some(line => !key(line))) throw Error('Configuración inválida');
  const names = new Set(incoming.map(key));
  let lines = [];
  if (fs.existsSync(target)) {
    lines = fs.readFileSync(target, 'utf8').split(/\r?\n/);
    fs.copyFileSync(target, `${target}.respaldo-${Date.now()}`, fs.constants.COPYFILE_EXCL);
  }
  const data = [...lines.filter(line => !names.has(key(line))), ...incoming, ''].join('\n');
  const temp = target + '.tmp-' + process.pid;
  fs.writeFileSync(temp, data, {
    mode: 0o600,
    flag: 'wx'
  });
  fs.renameSync(temp, target);
  console.log('Configuración aplicada sin mostrar secretos:', target);
  console.log('Reinicia únicamente esta aplicación para cargarla.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
