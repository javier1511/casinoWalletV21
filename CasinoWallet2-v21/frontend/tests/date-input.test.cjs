const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const frontendDir = path.resolve(__dirname, "..");

test("DateFormat valida fechas reales de calendario, convierte DD/MM/AAAA <-> ISO y respeta America/Mexico_City", async () => {
    const mod = await import(pathToFileURL(path.join(frontendDir, "DateFormat.js")).href);
    assert.equal(mod.isValidIsoDate("2026-11-30"), true);
    assert.equal(mod.isValidIsoDate("2024-02-29"), true);
    assert.equal(mod.isValidIsoDate("2026-11-31"), false);
    assert.equal(mod.isValidIsoDate("2027-02-29"), false);
    assert.equal(mod.formatDate("2026-11-30"), "30/11/2026");
    assert.equal(mod.formatDate("2026-11-30T17:05:00Z"), "30/11/2026");
    assert.equal(mod.toIsoDate("30/11/2026"), "2026-11-30");
    assert.equal(mod.toIsoDate("31/11/2026"), "");
    assert.equal(mod.toIsoDate("2026-11-31"), "");
    assert.equal(mod.toIsoDate("2026-11-30T17:05:00-06:00"), "2026-11-30");
    // 2026-12-01T02:00:00Z es 2026-11-30 20:00 en America/Mexico_City
    assert.equal(mod.todayMexicoIso(new Date("2026-12-01T02:00:00Z")), "2026-11-30");
});

test("styles.css no fija date-input-picker en top:0/left:0 y Time/registro usan America/Mexico_City", () => {
    const css = fs.readFileSync(path.join(frontendDir, "styles.css"), "utf8");
    const pickerBlock = css.match(/input\.date-input-picker\[type="date"\]\s*\{[^}]+\}/);
    assert.ok(pickerBlock);
    assert.doesNotMatch(pickerBlock[0], /\btop:\s*0\b/);
    assert.doesNotMatch(pickerBlock[0], /\bleft:\s*0\b/);
    assert.match(css, /\.date-input-popover\s*\{/);

    const timeJs = fs.readFileSync(path.join(frontendDir, "Time.js"), "utf8");
    const registroJs = fs.readFileSync(path.join(frontendDir, "registro.js"), "utf8");
    assert.match(timeJs, /timeZone:\s*"America\/Mexico_City"/);
    assert.match(registroJs, /timeZone:\s*"America\/Mexico_City"/);
});
