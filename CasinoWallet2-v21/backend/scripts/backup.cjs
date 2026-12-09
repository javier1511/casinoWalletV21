'use strict';

const fs = require('node:fs'),
  path = require('node:path');
const root = path.resolve(__dirname, '..');
require('dotenv').config({
  path: path.join(root, '.env'),
  quiet: true
});
(async () => {
  const { pathToFileURL } = require('node:url');
  const { databasePath: file } = await import(pathToFileURL(path.join(root, 'src/config/databasePath.js')));
  const destination = path.resolve(process.argv[2] || path.join(path.dirname(file), 'respaldos', `casino_${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`));
  if (fs.existsSync(destination)) throw new Error('El respaldo ya existe; no se sobrescribe.');
  const auditDestination = destination + '.audit.sqlite';
  if (fs.existsSync(auditDestination)) throw new Error('El respaldo B ya existe; no se sobrescribe.');
  fs.mkdirSync(path.dirname(destination), {
    recursive: true
  });
  const Database = require('better-sqlite3'),
    db = new Database(file, {
      readonly: true,
      fileMustExist: true
    });
  try {
    await db.backup(destination);
    console.log('Respaldo SQLite consistente:', destination);
    if (fs.existsSync(file + '.audit.sqlite')) {
      const registry = new Database(file + '.audit.sqlite', { readonly: true, fileMustExist: true });
      try {
        await registry.backup(auditDestination);
        if (process.platform !== 'win32') fs.chmodSync(auditDestination, 0o600);
        console.log('Respaldo de B (auditoría):', auditDestination);
      } finally { registry.close(); }
    }
  } finally {
    db.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
