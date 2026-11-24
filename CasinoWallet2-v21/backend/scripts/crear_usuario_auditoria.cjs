"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const readline = require("node:readline/promises");
const { Writable } = require("node:stream");
const bcrypt = require("bcryptjs");

const createAuditUser = async () => {
    const [role, username] = process.argv.slice(2);
    if (!["auditor", "superadmin"].includes(role) || !/^\S{3,64}$/.test(username ?? "")) {
        throw new Error("Uso: npm --prefix backend run setup:audit-user -- auditor|superadmin nombre");
    }

    const terminal = Boolean(process.stdin.isTTY);
    const muted = new Writable({
        write(_chunk, _encoding, done) {
            done();
        },
    });
    const input = readline.createInterface({ input: process.stdin, output: muted, terminal });
    let password;
    try {
        if (terminal) {
            process.stderr.write("Contraseña de la cuenta (mínimo 12 caracteres): ");
        }
        password = await input.question("");
    } finally {
        input.close();
        if (terminal) {
            process.stderr.write("\n");
        }
    }
    if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
        throw new Error("Usa una contraseña de al menos 12 caracteres y hasta 72 bytes.");
    }

    const source = (file) => import(pathToFileURL(path.join(__dirname, "../src", file)).href);
    const { default: db } = await source("database/db.js");
    try {
        const { getCurrentDateTime } = await source("utils/dateTime.js");
        const { date, time } = getCurrentDateTime();
        const result = db.prepare(`
            INSERT INTO users (username, password, role, created_date, created_time, updated_date, updated_time)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(username) DO NOTHING
        `).run(username, bcrypt.hashSync(password, 12), role, date, time, date, time);
        if (result.changes !== 1) {
            throw new Error("Ese nombre ya existe. Usa un nombre nuevo.");
        }
        console.log(`Cuenta ${role} creada con el identificador ${result.lastInsertRowid}.`);
    } finally {
        db.close();
    }
};

createAuditUser().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
