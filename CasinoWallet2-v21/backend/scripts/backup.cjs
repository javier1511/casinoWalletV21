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
  const { gatewayRegistryPath } = await import(pathToFileURL(path.join(root, 'src/database/gatewayRegistry.js')));
  const destination = path.resolve(process.argv[2] || path.join(path.dirname(file), 'respaldos', `casino_${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`));
  if (fs.existsSync(destination)) throw new Error('El respaldo ya existe; no se sobrescribe.');
  const registryDestination = destination + '.gateway-registry.sqlite';
  if (fs.existsSync(registryDestination)) throw new Error('El respaldo del registro de gateways ya existe; no se sobrescribe.');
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
    if (fs.existsSync(gatewayRegistryPath)) {
      const registry = new Database(gatewayRegistryPath, { readonly: true, fileMustExist: true });
      try {
        await registry.backup(registryDestination);
        if (process.platform !== 'win32') fs.chmodSync(registryDestination, 0o600);
        console.log('Respaldo del registro técnico cifrado:', registryDestination);
      } finally { registry.close(); }
    }
  } finally {
    db.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
