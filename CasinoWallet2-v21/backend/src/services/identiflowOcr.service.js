import crypto from "node:crypto";

const CURP_REGEX = /^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/;
const CLAVE_ELECTOR_REGEX = /^[A-Z]{6}(\d{6})(\d{2})([HM])\d{3}$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE_REGEX = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const CHECK_DIGIT_ALPHABET = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";

export const ALLOWED_OCR_MIME_TYPES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
]);

const ENTIDADES_POR_CODIGO = {
    AS: "Aguascalientes",
    BC: "Baja California",
    BS: "Baja California Sur",
    CC: "Campeche",
    CL: "Coahuila",
    CM: "Colima",
    CS: "Chiapas",
    CH: "Chihuahua",
    DF: "Ciudad de México",
    DG: "Durango",
    GT: "Guanajuato",
    GR: "Guerrero",
    HG: "Hidalgo",
    JC: "Jalisco",
    MC: "Estado de México",
    MN: "Michoacán",
    MS: "Morelos",
    NT: "Nayarit",
    NL: "Nuevo León",
    OC: "Oaxaca",
    PL: "Puebla",
    QT: "Querétaro",
    QR: "Quintana Roo",
    SP: "San Luis Potosí",
    SL: "Sinaloa",
    SR: "Sonora",
    TC: "Tabasco",
    TS: "Tamaulipas",
    TL: "Tlaxcala",
    VZ: "Veracruz",
    YN: "Yucatán",
    ZS: "Zacatecas",
    NE: "Nacido en el Extranjero",
};

const ENTIDADES_POR_CLAVE_INE = {
    "01": "AS", "02": "BC", "03": "BS", "04": "CC", "05": "CL", "06": "CM",
    "07": "CS", "08": "CH", "09": "DF", "10": "DG", "11": "GT", "12": "GR",
    "13": "HG", "14": "JC", "15": "MC", "16": "MN", "17": "MS", "18": "NT",
    "19": "NL", "20": "OC", "21": "PL", "22": "QT", "23": "QR", "24": "SP",
    "25": "SL", "26": "SR", "27": "TC", "28": "TS", "29": "TL", "30": "VZ",
    "31": "YN", "32": "ZS", "87": "NE",
};

const PARTICULAS_NOMBRE = new Set([
    "DA", "DAS", "DE", "DEL", "DER", "DI", "DIE", "DD", "EL", "LA",
    "LOS", "LAS", "LE", "LES", "MAC", "MC", "VAN", "VON", "Y",
]);

const NOMBRES_COMUNES = new Set(["MARIA", "MA", "MA.", "JOSE", "J", "J."]);

const PALABRAS_ANTISONANTES = new Set([
    "BACA", "BAKA", "BUEI", "BUEY", "CACA", "CACO", "CAGA", "CAGO", "CAKA",
    "CAKO", "COGE", "COGI", "COJA", "COJE", "COJI", "COJO", "COLA", "CULO",
    "FALO", "FETO", "GETA", "GUEI", "GUEY", "JETA", "JOTO", "KACA", "KACO",
    "KAGA", "KAGO", "KAKA", "KAKO", "KOGE", "KOGI", "KOJA", "KOJE", "KOJI",
    "KOJO", "KOLA", "KULO", "LILO", "LOCA", "LOCO", "LOKA", "LOKO", "MAME",
    "MAMO", "MEAR", "MEAS", "MEON", "MIAR", "MION", "MOCO", "MOKO", "MULA",
    "MULO", "NACA", "NACO", "PEDA", "PEDO", "PENE", "PIPI", "PITO", "POPO",
    "PUTA", "PUTO", "QULO", "RATA", "ROBA", "ROBE", "ROBO", "RUIN", "SENO",
    "TETA", "VACA", "VAGA", "VAGO", "VAKA", "VUEI", "VUEY", "WUEI", "WUEY",
]);

const cleanText = (value) => {
    if (value === undefined || value === null) return "";
    return String(value).replace(/\s+/g, " ").trim();
};

const stripAccentsUpper = (value) =>
    cleanText(value)
        .replace(/ñ/gi, "X")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase();

const isRealCalendarDate = (year, month, day) => {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() + 1 === month &&
        date.getUTCDate() === day
    );
};

export const normalizeIsoDate = (value) => {
    const raw = cleanText(value);
    if (!raw) return "";
    const iso = raw.match(ISO_DATE_REGEX);
    if (iso) {
        const y = Number(iso[1]), m = Number(iso[2]), d = Number(iso[3]);
        return isRealCalendarDate(y, m, d) ? `${iso[1]}-${iso[2]}-${iso[3]}` : "";
    }
    const dmy = raw.match(DMY_DATE_REGEX);
    if (dmy) {
        const d = Number(dmy[1]), m = Number(dmy[2]), y = Number(dmy[3]);
        return isRealCalendarDate(y, m, d) ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : "";
    }
    return "";
};

export const normalizeClientGender = (value, { fromMexicanId = true } = {}) => {
    const raw = stripAccentsUpper(value);
    if (!raw) return "";
    if (["H", "HOMBRE", "MASCULINO", "MALE"].includes(raw)) return "M";
    if (["F", "FEMENINO", "FEMALE", "MUJER"].includes(raw)) return "F";
    if (raw === "M") return fromMexicanId ? "F" : "M";
    return "";
};

export const calculateCurpCheckDigit = (curp17) => {
    const normalized = cleanText(curp17).toUpperCase();
    if (normalized.length < 17) return null;
    let sum = 0;
    for (let i = 0; i < 17; i += 1) {
        const idx = CHECK_DIGIT_ALPHABET.indexOf(normalized[i]);
        if (idx === -1) return null;
        sum += idx * (18 - i);
    }
    return String((10 - (sum % 10)) % 10);
};

export const parseCurp = (rawCurp) => {
    const clave = cleanText(rawCurp).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!CURP_REGEX.test(clave)) {
        return {
            clave,
            formatoValido: false,
            digitoVerificadorValido: false,
            digitoVerificadorEsperado: null,
            fechaNacimiento: "",
            genero: "",
            sexoCurp: "",
            entidadCodigo: "",
            entidadNombre: "",
        };
    }
    const yy = Number(clave.slice(4, 6));
    const mm = Number(clave.slice(6, 8));
    const dd = Number(clave.slice(8, 10));
    const sigloChar = clave[16];
    const century = /\d/.test(sigloChar) ? 1900 : 2000;
    const year = century + yy;
    const fechaNacimiento = isRealCalendarDate(year, mm, dd)
        ? `${String(year).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`
        : "";
    const sexoCurp = clave[10];
    const genero = sexoCurp === "H" ? "M" : sexoCurp === "M" ? "F" : "";
    const entidadCodigo = clave.slice(11, 13);
    const entidadNombre = ENTIDADES_POR_CODIGO[entidadCodigo] || "";
    const digitoVerificadorEsperado = calculateCurpCheckDigit(clave.slice(0, 17));
    const digitoVerificadorValido =
        Boolean(fechaNacimiento) &&
        Boolean(entidadNombre) &&
        digitoVerificadorEsperado === clave[17];

    return {
        clave,
        formatoValido: Boolean(fechaNacimiento) && Boolean(entidadNombre),
        digitoVerificadorValido,
        digitoVerificadorEsperado,
        fechaNacimiento,
        genero,
        sexoCurp,
        entidadCodigo,
        entidadNombre,
    };
};

const extractSignificantWord = (raw, { skipCommonFirstName = false } = {}) => {
    const words = stripAccentsUpper(raw)
        .replace(/[^A-Z\s.]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
    const filtered = words.filter((w) => !PARTICULAS_NOMBRE.has(w.replace(/\./g, "")));
    const list = filtered.length > 0 ? filtered : words;
    if (list.length === 0) return "";
    if (skipCommonFirstName && list.length > 1 && NOMBRES_COMUNES.has(list[0])) {
        return list[1].replace(/\./g, "");
    }
    return list[0].replace(/\./g, "");
};

const firstInternalVowel = (word) => {
    const match = word.slice(1).match(/[AEIOU]/);
    return match ? match[0] : "X";
};

const firstInternalConsonant = (word) => {
    const match = word.slice(1).match(/[BCDFGHJKLMNPQRSTVWXYZ]/);
    return match ? match[0] : "X";
};

const normalizeEntidadCode = (value) => {
    const raw = stripAccentsUpper(value);
    if (!raw) return "";
    if (ENTIDADES_POR_CODIGO[raw]) return raw;
    if (ENTIDADES_POR_CLAVE_INE[raw]) return ENTIDADES_POR_CLAVE_INE[raw];
    for (const [code, name] of Object.entries(ENTIDADES_POR_CODIGO)) {
        if (stripAccentsUpper(name) === raw) return code;
    }
    return "";
};

export const parseClaveElector = (rawClave) => {
    const clave = cleanText(rawClave).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const match = clave.match(CLAVE_ELECTOR_REGEX);
    if (!match) return null;
    const [, yymmdd, ineState, sexoId] = match;
    const yy = Number(yymmdd.slice(0, 2));
    const mm = Number(yymmdd.slice(2, 4));
    const dd = Number(yymmdd.slice(4, 6));
    const currentTwoDigitYear = new Date().getUTCFullYear() % 100;
    const year = yy <= currentTwoDigitYear ? 2000 + yy : 1900 + yy;
    const fechaNacimiento = isRealCalendarDate(year, mm, dd)
        ? `${String(year).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`
        : "";
    const entidadCodigo = ENTIDADES_POR_CLAVE_INE[ineState] || "";
    return {
        clave,
        fechaNacimiento,
        entidadCodigo,
        entidadNombre: ENTIDADES_POR_CODIGO[entidadCodigo] || "",
        genero: sexoId === "H" ? "M" : sexoId === "M" ? "F" : "",
        sexoCurp: sexoId,
    };
};

export const calculateCurpFromData = ({
    nombres,
    apellidoPaterno,
    apellidoMaterno,
    fechaNacimiento,
    genero,
    entidadCodigo,
    homoclave = null,
}) => {
    const paterno = extractSignificantWord(apellidoPaterno);
    const materno = extractSignificantWord(apellidoMaterno);
    const nombre = extractSignificantWord(nombres, { skipCommonFirstName: true });
    const fechaIso = normalizeIsoDate(fechaNacimiento);
    const entidad = normalizeEntidadCode(entidadCodigo);
    const gen = normalizeClientGender(genero, { fromMexicanId: false });
    const sexoCurp = gen === "M" ? "H" : gen === "F" ? "M" : "";

    if (!paterno || !nombre || !fechaIso || !sexoCurp || !entidad) {
        return null;
    }

    let prefix4 = `${paterno[0] || "X"}${firstInternalVowel(paterno)}${materno[0] || "X"}${nombre[0] || "X"}`;
    if (PALABRAS_ANTISONANTES.has(prefix4)) {
        prefix4 = `${prefix4[0]}X${prefix4.slice(2)}`;
    }

    const year = Number(fechaIso.slice(0, 4));
    const yymmdd = `${fechaIso.slice(2, 4)}${fechaIso.slice(5, 7)}${fechaIso.slice(8, 10)}`;
    const consonants = `${firstInternalConsonant(paterno)}${materno ? firstInternalConsonant(materno) : "X"}${firstInternalConsonant(nombre)}`;
    const base16 = `${prefix4}${yymmdd}${sexoCurp}${entidad}${consonants}`;
    const differentiator = homoclave && /^[A-Z0-9]$/.test(String(homoclave).toUpperCase())
        ? String(homoclave).toUpperCase()
        : year >= 2000 ? "A" : "0";
    const curp17 = `${base16}${differentiator}`;
    const checkDigit = calculateCurpCheckDigit(curp17);
    if (checkDigit === null) return null;

    return {
        clave: `${curp17}${checkDigit}`,
        base16,
        differentiator,
        checkDigit,
        fechaNacimiento: fechaIso,
        genero: gen,
        entidadCodigo: entidad,
        entidadNombre: ENTIDADES_POR_CODIGO[entidad] || "",
    };
};

export const splitAddressLines = (ocr = {}, { allowConfirmedAddress = false } = {}) => {
    const confirmedExplicit = [
        cleanText(
            ocr.direccionLinea1 ||
                ocr.direccion_linea_1 ||
                ocr.direccion_1 ||
                ocr.direccion1 ||
                ocr.domicilioLinea1 ||
                ocr.calle,
        ),
        cleanText(
            ocr.direccionLinea2 ||
                ocr.direccion_linea_2 ||
                ocr.direccion_2 ||
                ocr.direccion2 ||
                ocr.domicilioLinea2 ||
                ocr.colonia,
        ),
        cleanText(
            ocr.direccionLinea3 ||
                ocr.direccion_linea_3 ||
                ocr.direccion_3 ||
                ocr.direccion3 ||
                ocr.domicilioLinea3 ||
                [ocr.municipio, ocr.estado, ocr.codigoPostal].filter(Boolean).join(" "),
        ),
    ];
    if (ocr?.restriccionesIne?.domicilioOculto && !allowConfirmedAddress) {
        return { direccion_1: "", direccion_2: "", direccion_3: "" };
    }
    if (confirmedExplicit.some(Boolean)) {
        return {
            direccion_1: confirmedExplicit[0] || "",
            direccion_2: confirmedExplicit[1] || "",
            direccion_3: confirmedExplicit[2] || "",
        };
    }
    if (ocr?.restriccionesIne?.domicilioOculto) {
        return { direccion_1: "", direccion_2: "", direccion_3: "" };
    }

    let lines = [];
    if (Array.isArray(ocr.domicilioLineas)) {
        lines = ocr.domicilioLineas.map(cleanText).filter(Boolean);
    } else if (ocr.domicilio && typeof ocr.domicilio === "object") {
        const d = ocr.domicilio;
        lines = [
            cleanText(d.linea1 || d.calle || d.calleYNumero),
            cleanText(d.linea2 || d.colonia),
            cleanText(d.linea3 || [d.municipio || d.localidad, d.estado, d.codigoPostal || d.cp].filter(Boolean).join(", ")),
        ].filter(Boolean);
    } else if (typeof ocr.domicilio === "string" && ocr.domicilio.trim()) {
        const rawLines = ocr.domicilio
            .split(/\r?\n/)
            .map(cleanText)
            .filter(Boolean);
        lines = rawLines.length > 1
            ? rawLines
            : ocr.domicilio.split(",").map(cleanText).filter(Boolean);
    }

    return {
        direccion_1: lines[0] || "",
        direccion_2: lines[1] || "",
        direccion_3: lines.slice(2).join(", ") || "",
    };
};

export const getIdentiflowConfig = (env = process.env) => ({
    apiKey: cleanText(env.IDENTIFLOW_API_KEY),
    sessionsUrl: cleanText(env.IDENTIFLOW_SESSIONS_URL || "http://127.0.0.1:3000").replace(/\/+$/, ""),
    ocrUrl: cleanText(env.IDENTIFLOW_OCR_URL || "http://127.0.0.1:4030").replace(/\/+$/, ""),
    validationUrl: cleanText(env.IDENTIFLOW_VALIDACION_URL || "http://127.0.0.1:4040").replace(/\/+$/, ""),
    validateAuthenticity: cleanText(env.IDENTIFLOW_VALIDAR_AUTENTICIDAD || "1") !== "0",
    consultCurp: cleanText(env.IDENTIFLOW_CONSULTAR_CURP || "0") === "1",
    timeoutMs: Number(env.IDENTIFLOW_TIMEOUT_MS) > 0 ? Number(env.IDENTIFLOW_TIMEOUT_MS) : 30000,
});

const parseJsonSafe = async (response) => {
    const text = await response.text();
    if (!text) return {};
    try {
        return JSON.parse(text);
    } catch {
        return { message: text.slice(0, 240) };
    }
};

const createIdentiflowError = (status, code, message, details = null) =>
    Object.assign(new Error(message), {
        isIdentiflowError: true,
        status,
        code,
        details,
    });

const mapIdentiflowHttpError = (status, body, ladoLabel) => {
    const code = body?.code || null;
    const remoteMsg = cleanText(body?.error || body?.message);
    if (status === 401) {
        return createIdentiflowError(502, code || "INVALID_API_KEY", "Credencial de IdentiFlow inválida o revocada. Verifica IDENTIFLOW_API_KEY.");
    }
    if (status === 402) {
        return createIdentiflowError(402, code || "INSUFFICIENT_TOKENS", remoteMsg || "Cuenta de IdentiFlow sin saldo o habilitación comercial.");
    }
    if (status === 403) {
        if (code === "SESSION_POPUP_DISABLED") {
            return createIdentiflowError(403, code, remoteMsg || "Las sesiones popup de captura INE están deshabilitadas para tu empresa en IdentiFlow.");
        }
        if (code === "ORIGIN_NOT_ALLOWED") {
            return createIdentiflowError(403, code, remoteMsg || "El origen web de CasinoWallet no está autorizado en allowedOrigins de IdentiFlow.");
        }
        return createIdentiflowError(403, code || "CLIENT_SUSPENDED", remoteMsg || "Cuenta de IdentiFlow inactiva o sin permisos.");
    }
    if (status === 404) {
        return createIdentiflowError(404, code || "NO_ENCONTRADO", remoteMsg || "La sesión de captura INE no existe o ya no está disponible.");
    }
    if (status === 410) {
        return createIdentiflowError(410, code || "SESION_EXPIRADA", remoteMsg || "La sesión de captura INE expiró. Inicia una nueva captura.");
    }
    if (status === 413) {
        return createIdentiflowError(413, code || "TAMANO_IMAGEN", remoteMsg || `La imagen ${ladoLabel} supera el límite de 5 MiB permitido por IdentiFlow.`);
    }
    if (status === 422 || status === 400) {
        return createIdentiflowError(status, code || "OCR_SIN_DATOS", remoteMsg || `No se pudieron leer datos claros en el INE ${ladoLabel}. Toma una captura más nítida.`);
    }
    if (status >= 500) {
        return createIdentiflowError(503, code || "PROCESAMIENTO_INCOMPLETO", remoteMsg || `IdentiFlow no pudo procesar el INE ${ladoLabel} en este momento.`);
    }
    return createIdentiflowError(status || 502, code || "IDENTIFLOW_ERROR", remoteMsg || `Error de IdentiFlow al procesar el INE ${ladoLabel}.`);
};

const extractOcrPayload = (payload) => {
    if (!payload || typeof payload !== "object") return {};
    if (payload.ocr && typeof payload.ocr === "object") return payload.ocr;
    if (payload.datos && typeof payload.datos === "object") return payload.datos;
    return payload;
};

export const callIdentiflowOcrSide = async (file, lado, config, fetchImpl = fetch) => {
    const ladoLabel = lado === "trasero" ? "trasero" : "frontal";
    const endpoint = `${config.ocrUrl}/api/ocr/ine/encuadrar?lado=${ladoLabel}&conOcr=1`;
    let response;
    try {
        response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                "X-Api-Key": config.apiKey,
                "Content-Type": file.mimetype,
            },
            body: file.data,
            signal: AbortSignal.timeout(config.timeoutMs),
        });
    } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        throw createIdentiflowError(
            503,
            timedOut ? "IDENTIFLOW_TIMEOUT" : "IDENTIFLOW_UNAVAILABLE",
            timedOut
                ? `Tiempo de espera agotado al consultar IdentiFlow OCR (${ladoLabel}).`
                : `No se pudo conectar con IdentiFlow OCR (${ladoLabel}). Verifica que el servicio esté activo.`,
        );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok || data?.ok === false) {
        throw mapIdentiflowHttpError(response.status, data, ladoLabel);
    }
    return {
        raw: data,
        ocr: extractOcrPayload(data),
    };
};

const callIdentiflowValidation = async (pathSuffix, payload, config, fetchImpl = fetch) => {
    const endpoint = `${config.validationUrl}${pathSuffix}`;
    try {
        const response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                "X-Api-Key": config.apiKey,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(Math.min(config.timeoutMs, 12000)),
        });
        const data = await parseJsonSafe(response);
        if (!response.ok || data?.ok === false) {
            return {
                disponible: false,
                status: response.status,
                codigo: data?.code || "VALIDATION_ERROR",
                mensaje: cleanText(data?.error || data?.message) || `HTTP ${response.status}`,
            };
        }
        return {
            disponible: true,
            status: response.status,
            resultado: data,
        };
    } catch (error) {
        return {
            disponible: false,
            status: 503,
            codigo: error?.name === "TimeoutError" ? "VALIDATION_TIMEOUT" : "VALIDATION_UNAVAILABLE",
            mensaje: "Servicio de validación cruzada de IdentiFlow no disponible.",
        };
    }
};

export const buildIdentiflowClientResult = ({
    frontalOcr = {},
    traseroOcr = {},
    autenticidad = null,
    consultaCurp = null,
    allowConfirmedAddress = false,
}) => {
    const advertencias = [];
    const nombre = cleanText(frontalOcr.nombres || frontalOcr.nombre || traseroOcr.nombres || traseroOcr.nombre);
    const primerApellido = cleanText(frontalOcr.apellidoPaterno || frontalOcr.primerApellido || traseroOcr.apellidoPaterno || traseroOcr.primerApellido);
    const segundoApellido = cleanText(frontalOcr.apellidoMaterno || frontalOcr.segundoApellido || traseroOcr.apellidoMaterno || traseroOcr.segundoApellido);
    const claveElectorRaw = cleanText(frontalOcr.claveElector || traseroOcr.claveElector);
    const claveElectorInfo = parseClaveElector(claveElectorRaw);

    const curpFrontal = parseCurp(frontalOcr.curp);
    const curpTrasero = parseCurp(traseroOcr.curp);

    if (curpFrontal.formatoValido && curpTrasero.formatoValido && curpFrontal.clave !== curpTrasero.clave) {
        advertencias.push("El CURP detectado en el anverso difiere del reverso; verifica la credencial.");
    }

    let curpOrigen = "ausente";
    let curpParsed = null;
    let curpCalculado = false;

    if (curpFrontal.formatoValido) {
        curpOrigen = "ocr_frontal";
        curpParsed = curpFrontal;
    } else if (curpTrasero.formatoValido) {
        curpOrigen = "ocr_trasero";
        curpParsed = curpTrasero;
    }

    const ocrFecha = normalizeIsoDate(
        frontalOcr.fechaNacimiento || traseroOcr.fechaNacimiento || claveElectorInfo?.fechaNacimiento,
    );
    const ocrGenero = normalizeClientGender(
        frontalOcr.sexo || frontalOcr.genero || traseroOcr.sexo || traseroOcr.genero,
        { fromMexicanId: true },
    ) || claveElectorInfo?.genero || "";
    const ocrEntidad = normalizeEntidadCode(
        frontalOcr.entidadNacimiento || frontalOcr.entidad || frontalOcr.estadoNacimiento || claveElectorInfo?.entidadCodigo,
    );

    const calculated = calculateCurpFromData({
        nombres: nombre,
        apellidoPaterno: primerApellido,
        apellidoMaterno: segundoApellido,
        fechaNacimiento: curpParsed?.fechaNacimiento || ocrFecha,
        genero: curpParsed?.genero || ocrGenero,
        entidadCodigo: curpParsed?.entidadCodigo || ocrEntidad,
        homoclave: curpParsed?.clave?.[16] || null,
    });

    if (!curpParsed && calculated) {
        curpParsed = parseCurp(calculated.clave);
        curpOrigen = "calculado";
        curpCalculado = true;
        advertencias.push("CURP calculado automáticamente a partir de los datos del INE; confirma los últimos 2 dígitos (homoclave) contra la credencial física.");
    }

    const curpClave = curpParsed?.clave || cleanText(frontalOcr.curp || traseroOcr.curp).toUpperCase();
    const nacimiento = curpParsed?.fechaNacimiento || ocrFecha || "";
    const genero = curpParsed?.genero || ocrGenero || "";

    const coincideBase = Boolean(
        curpParsed?.formatoValido &&
        calculated?.base16 &&
        curpParsed.clave.slice(0, 16) === calculated.base16,
    );

    if (curpParsed?.formatoValido && calculated?.base16 && !coincideBase) {
        advertencias.push("El cálculo base del CURP no coincide exactamente con el nombre/apellidos leídos por OCR; revisa ortografía antes de registrar.");
    }
    if (curpParsed?.formatoValido && !curpParsed.digitoVerificadorValido) {
        advertencias.push("El dígito verificador del CURP no pasó la comprobación RENAPO; confirma los 18 caracteres con el INE.");
    }

    const restriccionesIne = frontalOcr.restriccionesIne || { domicilioOculto: false, advertencias: [] };
    if (restriccionesIne.domicilioOculto) {
        advertencias.push("La credencial tiene domicilio oculto; captura la dirección manualmente si es necesaria.");
    }
    if (Array.isArray(restriccionesIne.advertencias)) {
        for (const item of restriccionesIne.advertencias) {
            const msg = cleanText(item);
            if (msg) advertencias.push(msg);
        }
    }

    const address = splitAddressLines(frontalOcr, { allowConfirmedAddress });
    const rawCelular = cleanText(frontalOcr.celular || frontalOcr.telefono || frontalOcr.mobile).replace(/\D/g, "");
    const celular =
        rawCelular.length === 12 && rawCelular.startsWith("52")
            ? rawCelular.slice(2)
            : rawCelular;

    return {
        ok: true,
        provider: "identiflow",
        cliente: {
            nombre,
            primer_apellido: primerApellido,
            segundo_apellido: segundoApellido,
            direccion_1: address.direccion_1,
            direccion_2: address.direccion_2,
            direccion_3: address.direccion_3,
            curp: curpClave,
            nacimiento,
            genero,
            ...(celular ? { celular } : {}),
        },
        identiflow: {
            frontal: frontalOcr,
            trasero: traseroOcr,
            curp: {
                clave: curpClave,
                origen: curpOrigen,
                calculado: curpCalculado,
                formatoValido: Boolean(curpParsed?.formatoValido),
                digitoVerificadorValido: Boolean(curpParsed?.digitoVerificadorValido),
                digitoVerificadorEsperado: curpParsed?.digitoVerificadorEsperado || null,
                baseCalculada: calculated?.base16 || null,
                coincideBase: calculated ? coincideBase : null,
                fechaNacimiento: nacimiento,
                genero,
                entidadCodigo: curpParsed?.entidadCodigo || ocrEntidad || "",
                entidadNombre: curpParsed?.entidadNombre || ENTIDADES_POR_CODIGO[ocrEntidad] || "",
                ...(consultaCurp ? { consulta: consultaCurp } : {}),
            },
            claveElector: claveElectorRaw || null,
            rfc: cleanText(frontalOcr.rfc || traseroOcr.rfc) || null,
            vigencia: cleanText(frontalOcr.vigencia || traseroOcr.vigencia) || null,
            cic: cleanText(traseroOcr.cic || frontalOcr.cic) || null,
            ocrNumero: cleanText(traseroOcr.ocrNumero || traseroOcr.ocr || frontalOcr.ocrNumero) || null,
            restriccionesIne,
            ...(autenticidad ? { autenticidad } : {}),
            advertencias,
        },
    };
};

export const processIneWithIdentiflow = async ({
    frontFile,
    backFile,
    env = process.env,
    fetchImpl = fetch,
}) => {
    const config = getIdentiflowConfig(env);
    if (!config.apiKey) {
        throw createIdentiflowError(503, "IDENTIFLOW_NOT_CONFIGURED", "IdentiFlow OCR no está configurado (falta IDENTIFLOW_API_KEY).");
    }

    const [frontalRes, traseroRes] = await Promise.all([
        callIdentiflowOcrSide(frontFile, "frontal", config, fetchImpl),
        callIdentiflowOcrSide(backFile, "trasero", config, fetchImpl),
    ]);

    let autenticidad = null;
    if (config.validateAuthenticity && Object.keys(frontalRes.ocr).length > 0 && Object.keys(traseroRes.ocr).length > 0) {
        autenticidad = await callIdentiflowValidation(
            "/api/autenticidad/validar",
            { frontalOcr: frontalRes.ocr, traseroOcr: traseroRes.ocr },
            config,
            fetchImpl,
        );
    }

    let consultaCurp = null;
    const preliminary = buildIdentiflowClientResult({
        frontalOcr: frontalRes.ocr,
        traseroOcr: traseroRes.ocr,
        autenticidad,
    });

    if (config.consultCurp && preliminary.identiflow.curp.formatoValido) {
        const referenceId = `CW-CURP-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        consultaCurp = await callIdentiflowValidation(
            "/api/autenticidad/curp",
            { curp: preliminary.cliente.curp, referenceId },
            config,
            fetchImpl,
        );
        preliminary.identiflow.curp.consulta = consultaCurp;
    }

    return preliminary;
};

const SESSION_ID_REGEX = /^[A-Za-z0-9_-]{6,120}$/;
const EXTERNAL_REF_REGEX = /^[A-Za-z0-9._-]{1,80}$/;

const buildDefaultExternalRef = () => {
    const stamp = new Date()
        .toLocaleDateString("sv-SE", { timeZone: "America/Mexico_City" })
        .replace(/-/g, "");
    return `CW-REG-${stamp}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
};

const parseHttpOrigin = (rawUrl) => {
    const cleaned = cleanText(rawUrl);
    if (!cleaned) return "";
    try {
        const parsed = new URL(cleaned);
        if (!["http:", "https:"].includes(parsed.protocol)) return "";
        return parsed.origin;
    } catch {
        return "";
    }
};

export const createIdentiflowCaptureSession = async ({
    externalRef = "",
    parentOrigin = "",
    env = process.env,
    fetchImpl = fetch,
} = {}) => {
    const config = getIdentiflowConfig(env);
    if (!config.apiKey) {
        throw createIdentiflowError(
            503,
            "IDENTIFLOW_NOT_CONFIGURED",
            "IdentiFlow no está configurado (falta IDENTIFLOW_API_KEY).",
        );
    }

    const cleanedRef = cleanText(externalRef);
    const resolvedRef = cleanedRef
        ? (EXTERNAL_REF_REGEX.test(cleanedRef)
              ? cleanedRef
              : (() => {
                    throw createIdentiflowError(
                        400,
                        "REFERENCIA_INVALIDA",
                        "La referencia externa debe ser alfanumérica (máx. 80 caracteres, sin datos personales).",
                    );
                })())
        : buildDefaultExternalRef();

    const resolvedParentOrigin = parseHttpOrigin(parentOrigin);
    if (parentOrigin && !resolvedParentOrigin) {
        throw createIdentiflowError(400, "ORIGIN_INVALIDO", "El origen de la ventana padre no es una URL HTTP/HTTPS válida.");
    }

    const endpoint = `${config.sessionsUrl}/api/sesiones`;
    let response;
    try {
        response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                "X-Api-Key": config.apiKey,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                externalRef: resolvedRef,
                ...(resolvedParentOrigin ? { parentOrigin: resolvedParentOrigin } : {}),
            }),
            signal: AbortSignal.timeout(Math.min(config.timeoutMs, 15000)),
        });
    } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        throw createIdentiflowError(
            503,
            timedOut ? "IDENTIFLOW_TIMEOUT" : "IDENTIFLOW_UNAVAILABLE",
            timedOut
                ? "Tiempo de espera agotado al crear la sesión de captura INE en IdentiFlow."
                : "No se pudo conectar con el servicio de sesiones de captura INE de IdentiFlow (:3000).",
        );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok || data?.ok === false) {
        throw mapIdentiflowHttpError(response.status, data, "de sesión");
    }

    const sessionId = cleanText(data.sessionId || data.session?.sessionId);
    const sessionUrl = cleanText(data.sessionUrl);
    const popupOrigin = parseHttpOrigin(sessionUrl);
    if (!sessionId || !sessionUrl || !popupOrigin) {
        throw createIdentiflowError(
            502,
            "IDENTIFLOW_INVALID_SESSION",
            "IdentiFlow devolvió una sesión de captura incompleta (falta sessionId o sessionUrl).",
        );
    }

    return {
        ok: true,
        provider: "identiflow",
        sessionId,
        sessionUrl,
        popupOrigin,
        expiresAt: data.expiresAt || null,
        ttlMinutes: data.ttlMinutes ?? null,
        externalRef: cleanText(data.session?.externalRef || data.externalRef || resolvedRef),
        estado: cleanText(data.session?.estado || data.estado || "PENDIENTE_FRENTE"),
    };
};

export const buildIdentiflowSessionResult = (remote = {}) => {
    const estado = cleanText(remote.estado || remote.session?.estado || "").toUpperCase();
    const sesion = {
        sessionId: cleanText(remote.sessionId || remote.session?.sessionId),
        estado: estado || "PENDIENTE",
        externalRef: cleanText(remote.externalRef || remote.session?.externalRef) || null,
        folio: cleanText(remote.folio) || null,
        profileId: cleanText(remote.profileId) || null,
        ineArchivada: Boolean(remote.ineArchivada),
        completedAt: remote.completedAt || null,
    };

    if (estado !== "COMPLETADO") {
        return {
            ok: true,
            provider: "identiflow",
            completed: false,
            sesion,
        };
    }

    const datos =
        remote.datos && typeof remote.datos === "object"
            ? remote.datos
            : remote.session?.datos && typeof remote.session.datos === "object"
              ? remote.session.datos
              : {};
    const datosExtraidos =
        remote.datosExtraidos && typeof remote.datosExtraidos === "object"
            ? remote.datosExtraidos
            : remote.session?.datosExtraidos && typeof remote.session.datosExtraidos === "object"
              ? remote.session.datosExtraidos
              : {};
    const datosConfirmados =
        remote.datosConfirmados && typeof remote.datosConfirmados === "object"
            ? remote.datosConfirmados
            : remote.session?.datosConfirmados && typeof remote.session.datosConfirmados === "object"
              ? remote.session.datosConfirmados
              : {};
    const remoteFrontal =
        remote.frontalOcr && typeof remote.frontalOcr === "object"
            ? remote.frontalOcr
            : remote.ocr?.frontal && typeof remote.ocr.frontal === "object"
              ? remote.ocr.frontal
              : remote.frente && typeof remote.frente === "object"
                ? remote.frente
                : {};
    const remoteTrasero =
        remote.traseroOcr && typeof remote.traseroOcr === "object"
            ? remote.traseroOcr
            : remote.ocr?.trasero && typeof remote.ocr.trasero === "object"
              ? remote.ocr.trasero
              : remote.reverso && typeof remote.reverso === "object"
                ? remote.reverso
                : {};

    const mergedFrontal = {
        ...remoteFrontal,
        ...datosExtraidos,
        ...datosConfirmados,
        ...datos,
    };
    const normalized = buildIdentiflowClientResult({
        frontalOcr: mergedFrontal,
        traseroOcr: remoteTrasero,
        autenticidad: remote.autenticidad || null,
        allowConfirmedAddress: true,
    });

    if (datos.rfc && !normalized.identiflow.rfc) {
        normalized.identiflow.rfc = cleanText(datos.rfc);
    }

    return {
        ...normalized,
        completed: true,
        sesion,
        identiflow: {
            ...normalized.identiflow,
            sesion,
        },
    };
};

export const getIdentiflowCaptureSessionResult = async ({
    sessionId,
    env = process.env,
    fetchImpl = fetch,
} = {}) => {
    const cleanedId = cleanText(sessionId);
    if (!SESSION_ID_REGEX.test(cleanedId)) {
        throw createIdentiflowError(400, "SESION_INVALIDA", "El identificador de sesión de IdentiFlow no es válido.");
    }

    const config = getIdentiflowConfig(env);
    if (!config.apiKey) {
        throw createIdentiflowError(
            503,
            "IDENTIFLOW_NOT_CONFIGURED",
            "IdentiFlow no está configurado (falta IDENTIFLOW_API_KEY).",
        );
    }

    const endpoint = `${config.sessionsUrl}/api/sesiones/${encodeURIComponent(cleanedId)}/resultado`;
    let response;
    try {
        response = await fetchImpl(endpoint, {
            method: "GET",
            headers: {
                "X-Api-Key": config.apiKey,
            },
            signal: AbortSignal.timeout(Math.min(config.timeoutMs, 15000)),
        });
    } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        throw createIdentiflowError(
            503,
            timedOut ? "IDENTIFLOW_TIMEOUT" : "IDENTIFLOW_UNAVAILABLE",
            timedOut
                ? "Tiempo de espera agotado al consultar el resultado de la sesión INE en IdentiFlow."
                : "No se pudo conectar con el servicio de sesiones de captura INE de IdentiFlow (:3000).",
        );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok || data?.ok === false) {
        throw mapIdentiflowHttpError(response.status, data, "de sesión");
    }

    return buildIdentiflowSessionResult({
        ...data,
        sessionId: data.sessionId || cleanedId,
    });
};
