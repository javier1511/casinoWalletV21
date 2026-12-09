import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import bcrypt from "bcryptjs";
import { insert } from "./helpers.mjs";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cw-identiflow-ocr-"));
process.env.CASINO_DB_PATH = path.join(directory, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.NODE_ENV = "test";
process.env.ALLOW_LEGACY_BEARER = "0";
process.env.DOTENV_CONFIG_PATH = path.join(directory, "absent.env");
process.env.GATEWAY_KEYS_JSON = "{}";
process.env.GATEWAY_URLS_JSON = "{}";

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const {
    parseCurp,
    calculateCurpCheckDigit,
    calculateCurpFromData,
    parseClaveElector,
    splitAddressLines,
} = await import("../src/services/identiflowOcr.service.js");

const password = "Identiflow-Test-Password-123!";
const adminId = insert(db, "users", {
    username: "admin_ocr",
    password: bcrypt.hashSync(password, 4),
    role: "admin",
    created_date: "2026-12-07",
    created_time: "12:00:00",
    updated_date: "2026-12-07",
    updated_time: "12:00:00",
});
assert.ok(adminId);

// Mock IdentiFlow server (handles both :4030 OCR and :4040 validación paths)
const identiflowCalls = [];
let mockBehavior = {
    frontalStatus: 200,
    frontalBody: null,
    traseroStatus: 200,
    traseroBody: null,
    validarStatus: 200,
    validarBody: { ok: true, veredicto: "CONSISTENTE" },
    curpStatus: 200,
    curpBody: { ok: true, estatus: "VALIDO" },
    sessionCreateStatus: 201,
    sessionCreateBody: null,
    sessionResultStatus: 200,
    sessionResultBody: null,
};

const readBody = (req) =>
    new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });

const mockIdentiflow = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const url = new URL(req.url, "http://127.0.0.1");
    identiflowCalls.push({
        method: req.method,
        pathname: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        apiKey: req.headers["x-api-key"] || null,
        contentType: req.headers["content-type"] || null,
        byteLength: raw.length,
        jsonBody: (req.headers["content-type"] || "").includes("application/json")
            ? JSON.parse(raw.toString("utf8"))
            : null,
    });

    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/api/ocr/ine/encuadrar") {
        const lado = url.searchParams.get("lado");
        if (lado === "frontal") {
            res.statusCode = mockBehavior.frontalStatus;
            res.end(JSON.stringify(mockBehavior.frontalBody));
            return;
        }
        if (lado === "trasero") {
            res.statusCode = mockBehavior.traseroStatus;
            res.end(JSON.stringify(mockBehavior.traseroBody));
            return;
        }
    }
    if (url.pathname === "/api/autenticidad/validar") {
        res.statusCode = mockBehavior.validarStatus;
        res.end(JSON.stringify(mockBehavior.validarBody));
        return;
    }
    if (url.pathname === "/api/autenticidad/curp") {
        res.statusCode = mockBehavior.curpStatus;
        res.end(JSON.stringify(mockBehavior.curpBody));
        return;
    }
    if (url.pathname === "/api/sesiones" && req.method === "POST") {
        res.statusCode = mockBehavior.sessionCreateStatus;
        res.end(JSON.stringify(mockBehavior.sessionCreateBody));
        return;
    }
    if (/^\/api\/sesiones\/[^/]+\/resultado$/.test(url.pathname) && req.method === "GET") {
        res.statusCode = mockBehavior.sessionResultStatus;
        res.end(JSON.stringify(mockBehavior.sessionResultBody));
        return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

await new Promise((resolve) => mockIdentiflow.listen(0, "127.0.0.1", resolve));
const mockBase = `http://127.0.0.1:${mockIdentiflow.address().port}`;

const appServer = app.listen(0, "127.0.0.1");
await new Promise((resolve) => appServer.once("listening", resolve));
const appBase = `http://127.0.0.1:${appServer.address().port}`;

const signinRes = await fetch(`${appBase}/api/auth/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin_ocr", password }),
});
assert.equal(signinRes.status, 200);
const signinData = await signinRes.json();
const cookie = signinRes.headers
    .getSetCookie()
    .find((v) => v.startsWith("cw_session=") && !v.startsWith("cw_session=;"))
    .split(";")[0];
const csrf = signinData.csrfToken;

after(async () => {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => mockIdentiflow.close(resolve));
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
});

const postOcrForm = async ({ front = true, back = true, mime = "image/jpeg" } = {}) => {
    const form = new FormData();
    const sampleBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    if (front) form.append("FrontFile", new Blob([sampleBytes], { type: mime }), "frente.jpg");
    if (back) form.append("BackFile", new Blob([sampleBytes], { type: mime }), "reverso.jpg");
    const response = await fetch(`${appBase}/api/ocr`, {
        method: "POST",
        headers: {
            cookie,
            "x-csrf-token": csrf,
        },
        body: form,
    });
    const body = await response.json();
    return { status: response.status, body };
};

test("CURP cálculo y parseo RENAPO: siglos 1900/2000, género H->M y M->F, antisonantes, nombres compuestos y dígito verificador", () => {
    const calc1992 = calculateCurpFromData({
        nombres: "MARIANA",
        apellidoPaterno: "ORTEGA",
        apellidoMaterno: "LUNA",
        fechaNacimiento: "1992-05-14",
        genero: "F",
        entidadCodigo: "DF",
    });
    assert.ok(calc1992);
    assert.equal(calc1992.base16, "OELM920514MDFRNR");
    assert.equal(calc1992.differentiator, "0");
    assert.equal(calc1992.checkDigit, calculateCurpCheckDigit(calc1992.clave.slice(0, 17)));

    const parsed1992 = parseCurp(calc1992.clave);
    assert.equal(parsed1992.formatoValido, true);
    assert.equal(parsed1992.digitoVerificadorValido, true);
    assert.equal(parsed1992.fechaNacimiento, "1992-05-14");
    assert.equal(parsed1992.genero, "F");
    assert.equal(parsed1992.entidadCodigo, "DF");
    assert.equal(parsed1992.entidadNombre, "Ciudad de México");

    const calc2004 = calculateCurpFromData({
        nombres: "JOSE LUIS",
        apellidoPaterno: "DE LA CRUZ",
        apellidoMaterno: "NUÑEZ",
        fechaNacimiento: "2004-02-29",
        genero: "M",
        entidadCodigo: "JC",
    });
    assert.ok(calc2004);
    assert.equal(calc2004.differentiator, "A");
    const parsed2004 = parseCurp(calc2004.clave);
    assert.equal(parsed2004.formatoValido, true);
    assert.equal(parsed2004.digitoVerificadorValido, true);
    assert.equal(parsed2004.fechaNacimiento, "2004-02-29");
    assert.equal(parsed2004.genero, "M");
    assert.equal(parsed2004.entidadNombre, "Jalisco");

    const antisonante = calculateCurpFromData({
        nombres: "ALBERTO",
        apellidoPaterno: "BACA",
        apellidoMaterno: "CASTRO",
        fechaNacimiento: "1988-10-12",
        genero: "M",
        entidadCodigo: "NL",
    });
    assert.ok(antisonante.clave.startsWith("BXCA"));

    const invalidDate = parseCurp("OELM010229MDFRNR00");
    assert.equal(invalidDate.formatoValido, false);

    const elector = parseClaveElector("ORLNMR92051409M100");
    assert.equal(elector.fechaNacimiento, "1992-05-14");
    assert.equal(elector.entidadCodigo, "DF");
    assert.equal(elector.genero, "F");

    const addr = splitAddressLines({ domicilio: "C HIDALGO 123\nCOL CENTRO 06000\nCUAUHTEMOC, CDMX" });
    assert.deepEqual(addr, {
        direccion_1: "C HIDALGO 123",
        direccion_2: "COL CENTRO 06000",
        direccion_3: "CUAUHTEMOC, CDMX",
    });

    const sessionAddr = splitAddressLines({
        direccionLinea1: "AV JUAREZ 120",
        direccionLinea2: "COL CENTRO 64000",
        direccionLinea3: "MONTERREY, NL",
    });
    assert.deepEqual(sessionAddr, {
        direccion_1: "AV JUAREZ 120",
        direccion_2: "COL CENTRO 64000",
        direccion_3: "MONTERREY, NL",
    });
});

test("POST /api/ocr integra IdentiFlow frontal + trasero + validación cruzada + derivación CURP (fecha y género)", async () => {
    const validCurp = calculateCurpFromData({
        nombres: "MARIANA",
        apellidoPaterno: "ORTEGA",
        apellidoMaterno: "LUNA",
        fechaNacimiento: "1992-05-14",
        genero: "F",
        entidadCodigo: "DF",
    }).clave;

    identiflowCalls.length = 0;
    mockBehavior = {
        frontalStatus: 200,
        frontalBody: {
            ok: true,
            ocr: {
                nombres: "MARIANA",
                apellidoPaterno: "ORTEGA",
                apellidoMaterno: "LUNA",
                curp: validCurp,
                rfc: "OELM9205148K2",
                claveElector: "ORLNMR92051409M100",
                vigencia: "2032",
                domicilio: "AV REFORMA 222\nCOL JUAREZ 06600\nCUAUHTEMOC CDMX",
                restriccionesIne: { domicilioOculto: false, advertencias: [] },
            },
        },
        traseroStatus: 200,
        traseroBody: {
            ok: true,
            ocr: {
                cic: "123456789",
                ocrNumero: "0123456789012",
                curp: validCurp,
            },
        },
        validarStatus: 200,
        validarBody: { ok: true, veredicto: "CONSISTENTE" },
        curpStatus: 200,
        curpBody: { ok: true },
    };

    const prev = {
        key: process.env.IDENTIFLOW_API_KEY,
        ocr: process.env.IDENTIFLOW_OCR_URL,
        val: process.env.IDENTIFLOW_VALIDACION_URL,
    };
    process.env.IDENTIFLOW_API_KEY = "ck_live_test_identiflow";
    process.env.IDENTIFLOW_OCR_URL = mockBase;
    process.env.IDENTIFLOW_VALIDACION_URL = mockBase;

    try {
        const res = await postOcrForm({ front: true, back: true });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.ok, true);
        assert.equal(res.body.provider, "identiflow");
        assert.deepEqual(res.body.cliente, {
            nombre: "MARIANA",
            primer_apellido: "ORTEGA",
            segundo_apellido: "LUNA",
            direccion_1: "AV REFORMA 222",
            direccion_2: "COL JUAREZ 06600",
            direccion_3: "CUAUHTEMOC CDMX",
            curp: validCurp,
            nacimiento: "1992-05-14",
            genero: "F",
        });
        assert.equal(res.body.identiflow.cic, "123456789");
        assert.equal(res.body.identiflow.ocrNumero, "0123456789012");
        assert.equal(res.body.identiflow.curp.origen, "ocr_frontal");
        assert.equal(res.body.identiflow.curp.calculado, false);
        assert.equal(res.body.identiflow.curp.coincideBase, true);
        assert.equal(res.body.identiflow.curp.digitoVerificadorValido, true);
        assert.equal(res.body.identiflow.autenticidad.disponible, true);
        assert.deepEqual(res.body.identiflow.advertencias, []);

        const frontCall = identiflowCalls.find((c) => c.pathname === "/api/ocr/ine/encuadrar" && c.query.lado === "frontal");
        const backCall = identiflowCalls.find((c) => c.pathname === "/api/ocr/ine/encuadrar" && c.query.lado === "trasero");
        const validCall = identiflowCalls.find((c) => c.pathname === "/api/autenticidad/validar");
        assert.ok(frontCall && frontCall.query.conOcr === "1" && frontCall.apiKey === "ck_live_test_identiflow");
        assert.ok(backCall && backCall.query.conOcr === "1" && backCall.apiKey === "ck_live_test_identiflow");
        assert.ok(validCall && validCall.jsonBody.traseroOcr.cic === "123456789");
    } finally {
        if (prev.key === undefined) delete process.env.IDENTIFLOW_API_KEY;
        else process.env.IDENTIFLOW_API_KEY = prev.key;
        if (prev.ocr === undefined) delete process.env.IDENTIFLOW_OCR_URL;
        else process.env.IDENTIFLOW_OCR_URL = prev.ocr;
        if (prev.val === undefined) delete process.env.IDENTIFLOW_VALIDACION_URL;
        else process.env.IDENTIFLOW_VALIDACION_URL = prev.val;
    }
});

test("POST /api/ocr calcula el CURP automáticamente cuando el OCR lo omite (respaldo claveElector) y tolera caída de :4040", async () => {
    mockBehavior = {
        frontalStatus: 200,
        frontalBody: {
            ok: true,
            ocr: {
                nombres: "CARLOS",
                apellidoPaterno: "MENDOZA",
                apellidoMaterno: "RUIZ",
                claveElector: "MNRZCR90081514H100",
                vigencia: "2031",
                restriccionesIne: { domicilioOculto: true, advertencias: [] },
            },
        },
        traseroStatus: 200,
        traseroBody: {
            ok: true,
            ocr: {
                cic: "987654321",
                ocrNumero: "9988776655443",
            },
        },
        validarStatus: 503,
        validarBody: { ok: false, code: "PROCESAMIENTO_INCOMPLETO", error: "No disponible" },
        curpStatus: 200,
        curpBody: { ok: true },
    };

    process.env.IDENTIFLOW_API_KEY = "ck_live_test_identiflow";
    process.env.IDENTIFLOW_OCR_URL = mockBase;
    process.env.IDENTIFLOW_VALIDACION_URL = mockBase;

    try {
        const res = await postOcrForm({ front: true, back: true });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.cliente.nacimiento, "1990-08-15");
        assert.equal(res.body.cliente.genero, "M");
        assert.equal(res.body.cliente.direccion_1, "");
        assert.match(res.body.cliente.curp, /^MERC900815HJC/);
        assert.equal(res.body.identiflow.curp.origen, "calculado");
        assert.equal(res.body.identiflow.curp.calculado, true);
        assert.equal(res.body.identiflow.curp.digitoVerificadorValido, true);
        assert.equal(res.body.identiflow.autenticidad.disponible, false);
        assert.ok(res.body.identiflow.advertencias.some((w) => /calculado automáticamente/i.test(w)));
        assert.ok(res.body.identiflow.advertencias.some((w) => /domicilio oculto/i.test(w)));
    } finally {
        delete process.env.IDENTIFLOW_API_KEY;
        delete process.env.IDENTIFLOW_OCR_URL;
        delete process.env.IDENTIFLOW_VALIDACION_URL;
    }
});

test("POST /api/ocr valida ambas imágenes, falta de clave y errores de IdentiFlow (422)", async () => {
    delete process.env.IDENTIFLOW_API_KEY;
    delete process.env.OCR_API_KEY;
    const noKey = await postOcrForm({ front: true, back: true });
    assert.equal(noKey.status, 503);
    assert.equal(noKey.body.code, "IDENTIFLOW_NOT_CONFIGURED");

    process.env.IDENTIFLOW_API_KEY = "ck_live_test_identiflow";
    process.env.IDENTIFLOW_OCR_URL = mockBase;
    process.env.IDENTIFLOW_VALIDACION_URL = mockBase;

    try {
        const missingBack = await postOcrForm({ front: true, back: false });
        assert.equal(missingBack.status, 400);
        assert.equal(missingBack.body.code, "IMAGEN_REQUERIDA");

        const badMime = await postOcrForm({ front: true, back: true, mime: "text/plain" });
        assert.equal(badMime.status, 400);
        assert.equal(badMime.body.code, "IMAGEN_INVALIDA");

        mockBehavior.traseroStatus = 422;
        mockBehavior.traseroBody = { ok: false, code: "OCR_SIN_DATOS", error: "Reverso ilegible" };
        const unreadable = await postOcrForm({ front: true, back: true });
        assert.equal(unreadable.status, 422);
        assert.equal(unreadable.body.code, "OCR_SIN_DATOS");
    } finally {
        delete process.env.IDENTIFLOW_API_KEY;
        delete process.env.IDENTIFLOW_OCR_URL;
        delete process.env.IDENTIFLOW_VALIDACION_URL;
    }
});

test("POST /api/ocr/sessions y GET /api/ocr/sessions/:sessionId/result integran Sesiones Popup INE (:3000) y COOP", async () => {
    const validCurp = calculateCurpFromData({
        nombres: "MARIA ELENA",
        apellidoPaterno: "LOPEZ",
        apellidoMaterno: "RAMIREZ",
        fechaNacimiento: "1990-05-14",
        genero: "F",
        entidadCodigo: "DF",
    }).clave;

    process.env.IDENTIFLOW_API_KEY = "ck_live_session_test";
    process.env.IDENTIFLOW_SESSIONS_URL = mockBase;

    try {
        identiflowCalls.length = 0;
        mockBehavior.sessionCreateStatus = 201;
        mockBehavior.sessionCreateBody = {
            ok: true,
            sessionId: "ifs_8f4c1a2e-9b7d-4e3a-91d2-4a6f2e8c1b90",
            sessionUrl: "http://localhost:14800/sesion.html#s=ifs_8f4c1a2e-9b7d-4e3a-91d2-4a6f2e8c1b90&t=ift_secret",
            expiresAt: "2026-12-08T05:10:00.000Z",
            ttlMinutes: 20,
            session: {
                sessionId: "ifs_8f4c1a2e-9b7d-4e3a-91d2-4a6f2e8c1b90",
                estado: "PENDIENTE_FRENTE",
                externalRef: "CW-TEST-001",
            },
        };

        const createRes = await fetch(`${appBase}/api/ocr/sessions`, {
            method: "POST",
            headers: {
                cookie,
                "x-csrf-token": csrf,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                externalRef: "CW-TEST-001",
                parentOrigin: "http://localhost:5000",
            }),
        });
        assert.equal(createRes.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
        assert.equal(createRes.status, 201);
        const created = await createRes.json();
        assert.equal(created.ok, true);
        assert.equal(created.sessionId, "ifs_8f4c1a2e-9b7d-4e3a-91d2-4a6f2e8c1b90");
        assert.equal(created.popupOrigin, "http://localhost:14800");
        assert.equal(created.estado, "PENDIENTE_FRENTE");

        const createCall = identiflowCalls.find((c) => c.pathname === "/api/sesiones");
        assert.ok(createCall);
        assert.equal(createCall.apiKey, "ck_live_session_test");
        assert.equal(createCall.jsonBody.externalRef, "CW-TEST-001");
        assert.equal(createCall.jsonBody.parentOrigin, "http://localhost:5000");

        // Estado en progreso antes de finalizar
        mockBehavior.sessionResultStatus = 200;
        mockBehavior.sessionResultBody = {
            ok: true,
            sessionId: created.sessionId,
            estado: "PENDIENTE_REVERSO",
            externalRef: "CW-TEST-001",
        };
        const pendingRes = await fetch(`${appBase}/api/ocr/sessions/${created.sessionId}/result`, {
            headers: { cookie },
        });
        assert.equal(pendingRes.status, 200);
        const pending = await pendingRes.json();
        assert.equal(pending.completed, false);
        assert.equal(pending.sesion.estado, "PENDIENTE_REVERSO");

        // Resultado completado
        mockBehavior.sessionResultBody = {
            ok: true,
            sessionId: created.sessionId,
            estado: "COMPLETADO",
            externalRef: "CW-TEST-001",
            folio: "KYC-675A1B2C3D4E5F6789012345",
            profileId: "675a1b2c3d4e5f6789012345",
            ineArchivada: true,
            completedAt: "2026-12-08T04:53:12.000Z",
            datos: {
                nombre: "MARIA ELENA",
                primerApellido: "LOPEZ",
                segundoApellido: "RAMIREZ",
                curp: validCurp,
                rfc: "LORM900514AB1",
                fechaNacimiento: "1990-05-14",
                genero: "Femenino",
                celular: "55 1234 5678",
                direccionLinea1: "CALLE HIDALGO 45",
                direccionLinea2: "COL CENTRO 06000",
                direccionLinea3: "CUAUHTEMOC, CDMX",
            },
        };
        const doneRes = await fetch(`${appBase}/api/ocr/sessions/${created.sessionId}/result`, {
            headers: { cookie },
        });
        assert.equal(doneRes.status, 200);
        const done = await doneRes.json();
        assert.equal(done.ok, true);
        assert.equal(done.completed, true);
        assert.equal(done.cliente.nombre, "MARIA ELENA");
        assert.equal(done.cliente.primer_apellido, "LOPEZ");
        assert.equal(done.cliente.segundo_apellido, "RAMIREZ");
        assert.equal(done.cliente.curp, validCurp);
        assert.equal(done.cliente.nacimiento, "1990-05-14");
        assert.equal(done.cliente.genero, "F");
        assert.equal(done.cliente.celular, "5512345678");
        assert.equal(done.cliente.direccion_1, "CALLE HIDALGO 45");
        assert.equal(done.cliente.direccion_2, "COL CENTRO 06000");
        assert.equal(done.cliente.direccion_3, "CUAUHTEMOC, CDMX");
        assert.equal(done.identiflow.rfc, "LORM900514AB1");
        assert.equal(done.identiflow.sesion.folio, "KYC-675A1B2C3D4E5F6789012345");
        assert.equal(done.identiflow.sesion.ineArchivada, true);

        // Errores mapeados: 410 expirada, 403 origen no autorizado, 400 ID inválido
        mockBehavior.sessionResultStatus = 410;
        mockBehavior.sessionResultBody = { ok: false, code: "SESION_EXPIRADA", error: "Expiró" };
        const expiredRes = await fetch(`${appBase}/api/ocr/sessions/${created.sessionId}/result`, {
            headers: { cookie },
        });
        assert.equal(expiredRes.status, 410);
        assert.equal((await expiredRes.json()).code, "SESION_EXPIRADA");

        mockBehavior.sessionCreateStatus = 403;
        mockBehavior.sessionCreateBody = { ok: false, code: "ORIGIN_NOT_ALLOWED", error: "Origen no autorizado" };
        const badOriginRes = await fetch(`${appBase}/api/ocr/sessions`, {
            method: "POST",
            headers: { cookie, "x-csrf-token": csrf, "Content-Type": "application/json" },
            body: JSON.stringify({ parentOrigin: "http://otro.local" }),
        });
        assert.equal(badOriginRes.status, 403);
        assert.equal((await badOriginRes.json()).code, "ORIGIN_NOT_ALLOWED");

        const badIdRes = await fetch(`${appBase}/api/ocr/sessions/bad/result`, {
            headers: { cookie },
        });
        assert.equal(badIdRes.status, 400);
        assert.equal((await badIdRes.json()).code, "SESION_INVALIDA");
    } finally {
        delete process.env.IDENTIFLOW_API_KEY;
        delete process.env.IDENTIFLOW_SESSIONS_URL;
    }
});
