import { createHash } from "node:crypto";

/* Nombre técnico de una unidad física, no el nombre del juego ni de la
   Raspberry. El número de serie completo se conserva en su propia columna. */
export const managedMachineName = (manufacturer, serial) => {
    const brand = String(manufacturer || "MAQ").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "MAQ";
    const identity = String(serial).trim().toUpperCase();
    const name = `${brand}-${identity}`;
    if (name.length <= 100) return name;
    const suffix = createHash("sha256").update(name).digest("hex").slice(0, 12).toUpperCase();
    return `${name.slice(0, 87)}-${suffix}`;
};
export const findMachineBySerial = (db, serial, exceptId = -1) => db.prepare(`
    SELECT id, gateway_id, name
    FROM machines
    WHERE TRIM(serial_number) = ? COLLATE NOCASE AND id <> ?
    LIMIT 1
`).get(serial.trim(), exceptId);
export const findMachineByName = (db, name, exceptId = -1) => db.prepare(`
    SELECT id FROM machines WHERE TRIM(name) = ? COLLATE NOCASE AND id <> ? LIMIT 1
`).get(name.trim(), exceptId);
export const uniqueManagedMachineName = (db, manufacturer, serial, exceptId = -1) => {
    const base = managedMachineName(manufacturer, serial);
    if (!findMachineByName(db, base, exceptId)) return base;
    // Una instalación histórica puede haber utilizado manualmente el mismo
    // texto. No se renombra esa máquina, ni se reutiliza su nombre.
    const suffix = createHash("sha256").update(serial.trim().toUpperCase()).digest("hex").slice(0, 12).toUpperCase();
    const alternative = `${base.slice(0, 87)}-${suffix}`;
    if (!findMachineByName(db, alternative, exceptId)) return alternative;
    throw Object.assign(new Error("El nombre técnico ya está ocupado; revisa las máquinas existentes."), {
        status: 409
    });
};
