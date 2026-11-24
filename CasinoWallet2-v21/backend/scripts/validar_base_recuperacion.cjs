'use strict';

// Lee la base elegida, obtiene una copia consistente y migra SOLO esa copia.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  pathToFileURL
} = require('node:url');
const Database = require('better-sqlite3');
(async () => {
  let source, db, directory;
  try {
    if (!process.argv[2]) throw new Error('Indica la ruta de la SQLite existente entre comillas.');
    const sourceFile = fs.realpathSync(path.resolve(process.argv[2]));
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'casino-migration-copy-'));
    const copy = path.join(directory, 'copia.sqlite');
    source = new Database(sourceFile, {
      readonly: true,
      fileMustExist: true
    });
    await source.backup(copy);
    source.close();
    source = null;
    process.env.CASINO_DB_PATH = copy;
    process.env.CASINO_FINANCIAL_TEST = '1';
    const modulePath = path.resolve(__dirname, '../src/database/db.js');
    db = (await import(pathToFileURL(modulePath).href)).default;
    const integrity = db.pragma('integrity_check', {
      simple: true
    });
    const foreignKeys = db.pragma('foreign_key_check');
    if (integrity !== 'ok' || foreignKeys.length) throw new Error('La copia no supera las comprobaciones de integridad.');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
    const report = {
      generatedAt: new Date().toISOString(),
      mode: 'SOURCE_READ_ONLY_COPY_MIGRATED',
      integrity,
      foreignKeyErrors: foreignKeys.length,
      tables,
      recoveryTablesCreated: tables.includes('financial_recoveries') && tables.includes('client_card_security'),
      machineSessions: db.prepare('SELECT COUNT(*) AS n FROM machine_sessions').get().n,
      cancelledWithRegisteredFunds: db.prepare(`SELECT COUNT(*) AS n FROM machine_sessions s WHERE s.status='cancelled' AND EXISTS (
                SELECT 1 FROM machine_fund_loads f WHERE f.machine_session_id=s.id AND f.status='completed')`).get().n,
      activeWithPendingLoad: db.prepare(`SELECT COUNT(*) AS n FROM machine_sessions s WHERE s.status='active' AND EXISTS (
                SELECT 1 FROM machine_fund_loads f WHERE f.machine_session_id=s.id AND f.status IN ('pending','processing'))`).get().n,
      note: 'La migración en copia no concilia transferencias ni autoriza devolver fondos.'
    };
    const out = path.resolve(__dirname, '../reporte_migracion_recuperacion.json');
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    console.log('Reporte:', out);
    console.log('Sin escrituras sobre la base de origen. La copia temporal se elimina.');
  } catch (error) {
    console.error('MIGRACIÓN EN COPIA NO APROBADA:', error.message);
    process.exitCode = 1;
  } finally {
    if (source?.open) source.close();
    if (db?.open) db.close();
    if (directory) fs.rmSync(directory, {
      recursive: true,
      force: true
    });
  }
})();
