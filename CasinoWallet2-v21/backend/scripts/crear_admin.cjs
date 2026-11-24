'use strict';

const fs = require('node:fs'),
  path = require('node:path');
const {
  pathToFileURL
} = require('node:url');
const readline = require('node:readline/promises');
(async () => {
  const root = path.resolve(__dirname, '..');
  process.chdir(root);
  require('dotenv').config();
  const {
    default: db
  } = await import(pathToFileURL(path.join(root, 'src/database/db.js')));
  try {
    if (db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) throw Error('Ya existe un administrador. Usa el registro autenticado de usuarios.');
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    console.log('Solo inicialización local. La contraseña se verá en esta terminal.');
    const username = (await rl.question('Usuario administrador: ')).trim(),
      password = await rl.question('Contraseña (mínimo 12 caracteres): ');
    rl.close();
    if (!username || password.length < 12 || Buffer.byteLength(password, "utf8") > 72) throw Error('Usuario o contraseña inválidos');
    const now = new Date(),
      date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(now),
      time = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Mexico_City',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).format(now);
    const hash = require('bcryptjs').hashSync(password, 12);
    db.prepare("INSERT INTO users(username,password,role,created_date,created_time,updated_date,updated_time) VALUES (?,?,'admin',?,?,?,?)").run(username, hash, date, time, date, time);
    console.log('Administrador creado. No se crearon saldos ni movimientos.');
  } finally {
    db.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
