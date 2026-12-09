"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const frontendDir = path.resolve(__dirname, "..");

test("CurpCalculator deriva nacimiento, género (H->M, M->F), entidad y calcula CURP RENAPO", async () => {
    const mod = await import("file://" + path.join(frontendDir, "CurpCalculator.js").replace(/\\/g, "/"));
    const curpMujer = mod.calculateCurpFromData({
        nombres: "MARIANA",
        apellidoPaterno: "ORTEGA",
        apellidoMaterno: "LUNA",
        fechaNacimiento: "1992-05-14",
        genero: "F",
        entidadCodigo: "DF",
    });
    assert.ok(curpMujer && curpMujer.startsWith("OELM920514MDFRNR0"));
    const parsedMujer = mod.parseCurp(curpMujer);
    assert.equal(parsedMujer.formatoValido, true);
    assert.equal(parsedMujer.digitoVerificadorValido, true);
    assert.equal(parsedMujer.fechaNacimiento, "1992-05-14");
    assert.equal(parsedMujer.genero, "F");
    assert.equal(parsedMujer.entidadNombre, "Ciudad de México");

    const curpHombre2000 = mod.calculateCurpFromData({
        nombres: "JOSE CARLOS",
        apellidoPaterno: "PEREZ",
        apellidoMaterno: "LOPEZ",
        fechaNacimiento: "2003-11-05",
        genero: "M",
        entidadCodigo: "TS",
    });
    const parsedHombre = mod.parseCurp(curpHombre2000);
    assert.equal(parsedHombre.formatoValido, true);
    assert.equal(parsedHombre.digitoVerificadorValido, true);
    assert.equal(parsedHombre.fechaNacimiento, "2003-11-05");
    assert.equal(parsedHombre.genero, "M");
    assert.equal(parsedHombre.entidadNombre, "Tamaulipas");
});

test("IdentiFlow reemplaza por completo a TuIdentidad en frontend y backend", () => {
    const registroJs = fs.readFileSync(path.join(frontendDir, "registro.js"), "utf8");
    const ocrCtrl = fs.readFileSync(path.join(root, "backend/src/controllers/ocr.controller.js"), "utf8");
    const ocrSvc = fs.readFileSync(path.join(root, "backend/src/services/identiflowOcr.service.js"), "utf8");

    assert.match(ocrCtrl, /FrontFile/);
    assert.match(ocrCtrl, /BackFile/);
    assert.match(registroJs, /IdentiFlow/);
    assert.match(registroJs, /parseCurp/);
    assert.match(registroJs, /\/ocr\/sessions/);
    assert.match(registroJs, /identiflow-session/);
    assert.match(registroJs, /identiflow:session\.completed/);
    assert.match(registroJs, /ev\.origin !== activeCaptureSession\.popupOrigin/);
    assert.doesNotMatch(registroJs, /ineFrontal|ineBack/);

    const registroHtml = fs.readFileSync(path.join(frontendDir, "registro.html"), "utf8");
    assert.match(registroHtml, /id="ineSessionStartButton"/);
    assert.match(registroHtml, /id="ineSessionLiveBar"/);
    assert.match(registroHtml, /id="ineSessionCheckButton"/);
    assert.doesNotMatch(registroHtml, /registro__OCR-button|registro__OCR-inputs-container/);

    for (const content of [registroJs, ocrCtrl, ocrSvc]) {
        assert.doesNotMatch(content, /tuidentidad/i);
        assert.doesNotMatch(content, /IneOcr/i);
        assert.doesNotMatch(content, /firstLastName|secondLastName|addressLine1|dateOfBirth/);
    }
});
