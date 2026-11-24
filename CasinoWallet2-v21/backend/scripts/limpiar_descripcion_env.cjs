/* Retira sólo la descripción administrativa. Conserva credenciales e IDs técnicos. */
const fs = require("node:fs");
const path = require("node:path");
const filename = path.resolve(__dirname, "../.env");
if (!fs.existsSync(filename)) {
    console.log("No hay .env que limpiar.");
} else {
    const original = fs.readFileSync(filename, "utf8");
    const fields = new Set([
        "MACHINE_NAME", "GATEWAY_NAME", "MACHINE_SERIAL_NUMBER", "SERIAL_NUMBER",
        "MACHINE_ZONE", "ZONE", "MACHINE_MANUFACTURER", "MANUFACTURER",
        "MACHINE_MODEL", "MODEL", "NAME", "serial_number", "zone", "manufacturer", "model", "name",
    ]);
    const lines = original.match(/[^\n]*\n|[^\n]+$/g) || [];
    let removed = 0;
    const result = lines.filter(line => {
        const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (match && fields.has(match[1])) { removed++; return false; }
        return true;
    }).join("");
    if (removed) {
        const backup = filename + ".metadata-" + new Date().toISOString().replace(/[:.]/g, "-") + ".bak";
        fs.copyFileSync(filename, backup, fs.constants.COPYFILE_EXCL);
        fs.writeFileSync(filename, result);
        console.log("Campos descriptivos retirados:", removed);
        console.log("Respaldo local:", backup);
    } else {
        console.log(".env ya está limpio. No se modificó.");
    }
}
