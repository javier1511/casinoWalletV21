const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
let count = 0;
for (const name of fs.readdirSync(root).filter(name => name.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(root, name), "utf8");
  if (!/name=["']viewport["']/.test(html)) throw new Error("Falta viewport: " + name);
  for (const match of html.matchAll(/(?:href|src)=["'](\.?\/?[^"'#?]+\.(?:js|css|html|png))["']/g)) {
    if (/^https?:/.test(match[1])) continue;
    if (!fs.existsSync(path.resolve(root, match[1]))) throw new Error(`Ruta inexistente en ${name}: ${match[1]}`);
  }
  const entry = "./" + path.basename(name, ".html") + ".js";
  const scripts = [...html.matchAll(/<script[^>]*src=["']([^"']+)["']/gi)].map(match => match[1]);
  if (!/http-equiv=["']refresh["']/i.test(html) && !scripts.some(source => !/^https?:/.test(source))) throw new Error(`Falta el script de la página ${name}: ${entry}`);
  count++;
}
console.log(`HTML y referencias locales: ${count} páginas verificadas`);
