import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Auditoría estática del contrato de rutas: NO reemplaza pruebas HTTP con SQLite.
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = directory => fs.readdirSync(directory, { withFileTypes:true }).flatMap(entry => {
  const absolute = path.join(directory, entry.name);
  if (entry.isDirectory()) return walk(absolute);
  return entry.name.endsWith('.js') ? [absolute] : [];
});
const js = walk(path.join(backend, 'src'));
const routes = js.flatMap(file => {
  const source = fs.readFileSync(file,'utf8');
  return [...source.matchAll(/\brouter\.(get|post|put)\s*\(\s*['"`]([^'"`]+)['"`]/g)].map(match => ({ method:match[1].toUpperCase(), route:match[2], file:path.relative(backend,file) }));
});

for (const [verb,min] of [['GET',40],['POST',30],['PUT',5]]) {
  test(`rutas ${verb} registradas y presentes (inventario estático)`, () => {
    const set = routes.filter(r=>r.method===verb);
    assert.ok(set.length >= min, `Esperadas al menos ${min} rutas ${verb}; encontradas ${set.length}`);
    assert.ok(set.every(r=>r.route.startsWith('/')));
  });
}

test('módulos esenciales y operaciones financieras siguen registrados', () => {
  const content = files => files.map(f=>fs.readFileSync(path.join(backend,'src',f),'utf8')).join('\n');
  const auth = content(['routes/auth.routes.js']);
  const promo = content(['promotions/promotions.routes.js']);
  const recovery = content(['recovery/recovery.routes.js']);
  for (const route of ['/signin','/signup','/session','/signout']) assert.ok(auth.includes(`"${route}"`) || auth.includes(`'${route}'`));
  for (const route of ['/clients/:clientId/sync','/clients/:clientId/:clientPromotionId/activate']) assert.ok(promo.includes(route));
  assert.match(recovery, /reconcile-loads/);
  assert.match(auth, /post\(\s*['"]\/signup['"],\s*verifyAccountToken,\s*allowRoles\(ROLES.ADMIN\),\s*checkRolesExisted,\s*checkDuplicateUsername,\s*signUp/);
});

test('frontend mantiene reportes restaurados y pantallas de uso cotidiano', () => {
  const frontend = path.resolve(backend, '../frontend');
  for (const file of ['registro.html','ventas.html','reporteDiario.html','reporteMensual.html','cashiersReport.html','clients.html','gateways.html','modifyMachine.js','DateInput.js','ChartLibrary.js']) {
    assert.ok(fs.existsSync(path.join(frontend,file)), `Falta ${file}`);
  }
});

test('el frontend no usa una API localhost incrustada en JavaScript de pantalla', () => {
  const frontend = path.resolve(backend, '../frontend');
  for (const name of fs.readdirSync(frontend).filter(name=>name.endsWith('.js') && name !== 'webpack.config.cjs')) {
    const body = fs.readFileSync(path.join(frontend,name),'utf8');
    assert.doesNotMatch(body, /fetch\s*\(\s*[`'"]https?:\/\/(?:localhost|127\.0\.0\.1):4000/);
  }
});
console.log(`Auditoría ESTÁTICA de ${routes.length} rutas: GET ${routes.filter(r=>r.method==='GET').length}, POST ${routes.filter(r=>r.method==='POST').length}, PUT ${routes.filter(r=>r.method==='PUT').length}. No se efectuaron solicitudes HTTP en esta auditoría.`);
