// Copia de revisión estática: nunca se abre el directorio de producción en
// Antigravity. No se copian bases, configuraciones privadas ni archivos de uso.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const root = path.resolve(__dirname, "..");
const output = fs.mkdtempSync(path.join(os.tmpdir(), "CasinoWallet-QA-"));
const sources = ["backend/src", "backend/tests", "backend/scripts", "backend/package.json", "backend/package-lock.json", "backend/babel.config.cjs", "frontend", "casino-node", "tests/ui", "docs", "scripts", "AGENTS.md", "package.json", "package-lock.json"];
const excludedDirectories = new Set(["node_modules", "build", "dist", ".git", ".agents", ".codex", ".aws", "data", "qa-results", "logs", "coverage", "tmp", "temp", "release", "releases", "dist-packages", "assets", "public", "__pycache__", "backups", "backup"]);
const sourceExtensions = new Set([".js", ".cjs", ".mjs", ".ts", ".html", ".css", ".sql", ".md", ".json", ".sh", ".py", ".c", ".cpp", ".h", ".hpp", ".ps1", ".yaml", ".yml", ".toml", ".service"]);
const secretSignatures = /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|AIza[0-9A-Za-z_-]{35}|AQ\.[A-Za-z0-9_-]{35,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:gh[pousr]_[a-zA-Z0-9]{35,}|github_pat_[a-zA-Z0-9_]{40,})\b/;
const localRedactions = JSON.parse(process.env.CW_QA_REDACTIONS_JSON || "[]");
if (!Array.isArray(localRedactions) || !localRedactions.every(item => typeof item === "string" && item.length >= 4)) throw new Error("INVALID_QA_REDACTIONS");
const macAddress = /\b(?:[0-9A-F]{2}:){5}[0-9A-F]{2}\b/gi;
const credentialLiteral = /((?:password|secret|api[_-]?key|token)\s*[:=]\s*)(["'])([^"'\r\n]{16,})\2/gi;
const copied = new Set();
const excluded = [];
const anonymized = [];

function copySource(file) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return;
    const name = path.basename(file).toLowerCase();
    if (stat.isDirectory()) {
        if (excludedDirectories.has(name)) return;
        for (const child of fs.readdirSync(file)) copySource(path.join(file, child));
        return;
    }
    const relative = path.relative(root, file);
    if (copied.has(relative) || !sourceExtensions.has(path.extname(name)) || name.startsWith(".env") ||
        /credential|secret|expediente|(^|[._-])(private|id_rsa|id_ed25519)([._-]|$)/i.test(name) || stat.size > 3000000) return;
    let content = fs.readFileSync(file, "utf8");
    if (content.includes("\0") || secretSignatures.test(content)) {
        excluded.push(relative);
        return;
    }
    const before = content;
    for (const value of localRedactions) content = content.replaceAll(value, /^[A-F0-9]{8}$/i.test(value) ? "0000ABCD" : "DATO_FICTICIO_QA");
    content = content.replace(macAddress, "02:00:00:00:00:01");
    content = content.replace(credentialLiteral, (_, prefix, quote, value) => `${prefix}${quote}${"X".repeat(value.length)}${quote}`);
    if (content !== before) anonymized.push(relative);
    const destination = path.join(output, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content, "utf8");
    copied.add(relative);
}
for (const source of sources) {
    const file = path.join(root, source);
    if (fs.existsSync(file)) copySource(file);
}
fs.writeFileSync(path.join(output, "REVISION-QA.md"), [
    "# CasinoWallet — copia para revisión estática",
    "Esta carpeta no es una instalación ejecutable. Revisar únicamente los archivos de esta copia y no ejecutar comandos, modificar archivos, acceder a otros directorios, consultar bases operativas o enviar datos a otras aplicaciones.",
    "El encargo es comprobar la calidad y corrección de la lógica de negocio, consistencia A/B, contratos y cobertura de pruebas. No desarrollar exploits ni procedimientos de ataque. Las sugerencias requieren verificación en el proyecto original.",
    "Se omitieron dependencias instaladas, archivos generados, configuraciones privadas, credenciales, bases y datos de operaciones. Algunas constantes de ejemplo se anonimizaron; no considerarlas defectos del código original.",
    `Archivos de código/documentación: ${copied.size}. Archivos con ejemplos anonimizados: ${anonymized.length}. Archivos omitidos por firma de secreto: ${excluded.length}.`,
    "## Archivos con ejemplos anonimizados",
    ...anonymized.map(file => `- ${file.replaceAll("\\", "/")}`),
    "## Archivos omitidos por firma sensible",
    ...excluded.map(file => `- ${file.replaceAll("\\", "/")}`),
].join("\n") + "\n");
console.log(JSON.stringify({ output, files: copied.size, anonymized: anonymized.length, excluded: excluded.length }));
