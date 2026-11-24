'use strict';

// Genera configuración independiente; nunca imprime ni sobrescribe secretos existentes.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');
const args = process.argv.slice(2),
  options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i]?.startsWith('--') || !args[i + 1]) throw Error('Usa --device ID --machine 1 --gateway http://IP_RASPBERRY:3001 --api http://IP_BACKEND:4000');
  options[args[i].slice(2)] = args[i + 1];
}
try {
  const device = options.device,
    machine = Number(options.machine),
    gateway = new URL(options.gateway),
    api = new URL(options.api);
  if (!/^[\w-]{1,100}$/.test(device || '') || !Number.isSafeInteger(machine) || machine < 1) throw Error('DEVICE_ID o MACHINE_ID inválido');
  if (![gateway, api].every(url => ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/')) throw Error('Indica solo origen HTTP/HTTPS, sin ruta ni credenciales');
  const backend = path.resolve(__dirname, '..');
  const current = fs.existsSync(path.join(backend, '.env')) ? dotenv.parse(fs.readFileSync(path.join(backend, '.env'))) : {};
  const keys = JSON.parse(current.GATEWAY_KEYS_JSON || '{}'),
    urls = JSON.parse(current.GATEWAY_URLS_JSON || '{}');
  const secret = keys[device] && keys[device].length >= 32 ? keys[device] : crypto.randomBytes(48).toString('hex');
  keys[device] = secret;
  urls[device] = gateway.origin;
  const jwt = current.JWT_SECRET && current.JWT_SECRET.length >= 32 ? current.JWT_SECRET : crypto.randomBytes(48).toString('hex');
  const directory = path.join(backend, 'config_recuperacion_' + Date.now());
  fs.mkdirSync(directory, {
    mode: 0o700
  });
  fs.writeFileSync(path.join(directory, 'backend.env'), `JWT_SECRET=${jwt}\nGATEWAY_KEYS_JSON='${JSON.stringify(keys)}'\nGATEWAY_URLS_JSON='${JSON.stringify(urls)}'\n`, {
    mode: 0o600
  });
  fs.writeFileSync(path.join(directory, 'raspberry.env'), `DEVICE_ID=${device}\nMACHINE_ID=${machine}\nSAS_ADDRESS=1\nAPI_URL=${api.origin}/gateway\nGATEWAY_SHARED_SECRET=${secret}\nSAS_ENGINE_PATH=./sas_engine_recuperacion\n`, {
    mode: 0o600
  });
  fs.copyFileSync(path.join(__dirname, 'aplicar_env.cjs'), path.join(directory, 'aplicar_env.cjs'));
  console.log('Configuración generada en:', directory);
  console.log('backend.env: aplicar SOLO en backend. raspberry.env: aplicar SOLO en la Raspberry.');
  console.log('No subas estos archivos a Git ni los compartas. Utiliza VPN o HTTPS; HMAC no cifra el contenido.');
} catch (error) {
  console.error('CONFIGURACIÓN NO GENERADA:', error.message);
  process.exitCode = 1;
}
