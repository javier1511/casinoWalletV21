import fs from "node:fs";
import { createHash } from "node:crypto";

export const readSchema = () => fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
export const readAuditSchema = () => fs.readFileSync(new URL("./schemaAudit.sql", import.meta.url), "utf8");
// Instantánea publicada anterior al editor de tickets. Las migraciones
// históricas leen su revisión congelada, no las adiciones posteriores.
export const readFiscal20261202Schema = () => fs.readFileSync(new URL("./migrations/schemaFiscal20261202.sql", import.meta.url), "utf8");
export const readReceiptTemplates20261203Schema = () => fs.readFileSync(new URL("./migrations/schemaReceiptTemplates20261203.sql", import.meta.url), "utf8");
export const schemaRevision = (source = readSchema()) => createHash("sha256")
    .update(source.replace(/\r\n/g, "\n"))
    .digest("hex");

// El esquema canónico contiene declaraciones DDL con nombre al inicio de línea.
// Las migraciones antiguas pueden recuperar una declaración sin mantener otra
// copia de la definición. Los cuerpos de los triggers conservan sus semicolons.
export function schemaObjects(source = readSchema()) {
    const pattern = /^[ \t]*CREATE[ \t]+(?:UNIQUE[ \t]+)?(TABLE|INDEX|TRIGGER|VIEW)[ \t]+(?:IF[ \t]+NOT[ \t]+EXISTS[ \t]+)?(?:"([^"]+)"|([A-Za-z_][A-Za-z_0-9]*))(?=[\s(])/gim;
    const matches = [...source.matchAll(pattern)];
    return matches.map((match, index) => ({
        type: match[1].toLowerCase(),
        name: match[2] || match[3],
        sql: source.slice(match.index, matches[index + 1]?.index ?? source.length).trim(),
    }));
}

export function schemaStatement(name, type = "table") {
    const object = schemaObjects().find(item => item.type === type && item.name === name);
    if (!object) throw new Error(`SCHEMA_OBJECT_NOT_FOUND: ${type} ${name}`);
    return object.sql;
}
