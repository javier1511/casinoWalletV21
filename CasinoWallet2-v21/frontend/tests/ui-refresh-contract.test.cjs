/* Contratos estructurales; interacción real en tests/ui/browser.cjs. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const parser = require('@babel/parser');
test('todos los módulos del frontend tienen sintaxis válida',()=>{
 for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.js'))) parser.parse(read(file),{sourceType:'module'});
});
test('todas las referencias locales de HTML existen',()=>{
 for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.html'))){
  for(const match of read(file).matchAll(/(?:src|href)=["']([^"'#?]+\.(?:js|css|png|html))["']/g)){
   if(!/^https?:/.test(match[1]))assert.ok(fs.existsSync(path.resolve(root,match[1])),file+': '+match[1]);
  }
 }
});
test('los estilos propios tienen una sola fuente',()=>{
 assert.deepEqual(fs.readdirSync(root).filter(f=>f.endsWith('.css')),['styles.css']);
});
test('los reportes ya no llaman al generador genérico de tablas ni a recentDates',()=>{
 for(const file of fs.readdirSync(root).filter(f=>f.endsWith('.js'))){assert.doesNotMatch(read(file),/\brecentDates\s*\(|\btable\s*\(/,file);}
});
test('fecha inicial mayor que final se rechaza',async()=>{
 const source=read('ReportFilters.js');const {validateReportDates}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 assert.ok(validateReportDates('',''));assert.ok(validateReportDates('2026-02-30','2026-03-01'));assert.ok(validateReportDates('2026-10-21','2026-10-20'));assert.equal(validateReportDates('2026-10-20','2026-10-20'),'');
});
test('cada página funcional entra al empaquetado con su JavaScript', () => {
 const config = require('../webpack.config.cjs')({}, {mode:'production'});
 for (const file of fs.readdirSync(root).filter(name => name.endsWith('.html'))) {
  if (/http-equiv=["']refresh["']/i.test(read(file))) continue;
  const name = path.basename(file, '.html');
  const sources = [...read(file).matchAll(/<script[^>]*src=["']([^"']+)["']/gi)]
    .map(match => match[1]).filter(source => !/^https?:/.test(source));
  assert.ok(sources.length, `${file}: falta la entrada funcional`);
  for (const source of sources) assert.ok(config.entry[name].includes("./" + source.replace(/^\.\//, "")), `${file}: no se empaqueta ${source}`);
 }
});
