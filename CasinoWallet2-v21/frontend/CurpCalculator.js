const CURP_REGEX = /^[A-Z]{4}\d{6}[HMX][A-Z]{5}[A-Z0-9]\d$/;
const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const CHECK_DIGIT_ALPHABET = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";

export const CURP_ENTIDADES = {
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

const PARTICULAS = new Set([
    "DA", "DAS", "DE", "DEL", "DER", "DI", "DIE", "DD", "EL", "LA",
    "LOS", "LAS", "LE", "LES", "MAC", "MC", "VAN", "VON", "Y",
]);

const NOMBRES_COMUNES = new Set(["MARIA", "MA", "MA.", "JOSE", "J", "J."]);

const ANTISONANTES = new Set([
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

const isRealDate = (year, month, day) => {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() + 1 === month &&
        date.getUTCDate() === day
    );
};

const stripAccentsUpper = (value) =>
    String(value ?? "")
        .replace(/ñ/gi, "X")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .toUpperCase();

export const calculateCurpCheckDigit = (curp17) => {
    const clean = String(curp17 ?? "").trim().toUpperCase();
    if (clean.length < 17) return null;
    let sum = 0;
    for (let i = 0; i < 17; i += 1) {
        const idx = CHECK_DIGIT_ALPHABET.indexOf(clean[i]);
        if (idx === -1) return null;
        sum += idx * (18 - i);
    }
    return String((10 - (sum % 10)) % 10);
};

export const parseCurp = (rawCurp) => {
    const clave = String(rawCurp ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!CURP_REGEX.test(clave)) {
        return {
            clave,
            formatoValido: false,
            digitoVerificadorValido: false,
            fechaNacimiento: "",
            genero: "",
            entidadCodigo: "",
            entidadNombre: "",
        };
    }
    const yy = Number(clave.slice(4, 6));
    const mm = Number(clave.slice(6, 8));
    const dd = Number(clave.slice(8, 10));
    const century = /\d/.test(clave[16]) ? 1900 : 2000;
    const year = century + yy;
    const fechaNacimiento = isRealDate(year, mm, dd)
        ? `${String(year).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`
        : "";
    const genero = clave[10] === "H" ? "M" : clave[10] === "M" ? "F" : "";
    const entidadCodigo = clave.slice(11, 13);
    const entidadNombre = CURP_ENTIDADES[entidadCodigo] || "";
    const expectedDigit = calculateCurpCheckDigit(clave.slice(0, 17));
    const formatoValido = Boolean(fechaNacimiento) && Boolean(entidadNombre);
    return {
        clave,
        formatoValido,
        digitoVerificadorValido: formatoValido && expectedDigit === clave[17],
        fechaNacimiento,
        genero,
        entidadCodigo,
        entidadNombre,
    };
};

const extractWord = (raw, { skipCommonFirstName = false } = {}) => {
    const words = stripAccentsUpper(raw)
        .replace(/[^A-Z\s.]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
    const filtered = words.filter((w) => !PARTICULAS.has(w.replace(/\./g, "")));
    const list = filtered.length > 0 ? filtered : words;
    if (list.length === 0) return "";
    if (skipCommonFirstName && list.length > 1 && NOMBRES_COMUNES.has(list[0])) {
        return list[1].replace(/\./g, "");
    }
    return list[0].replace(/\./g, "");
};

const firstInternalVowel = (word) => (word.slice(1).match(/[AEIOU]/) || ["X"])[0];
const firstInternalConsonant = (word) => (word.slice(1).match(/[BCDFGHJKLMNPQRSTVWXYZ]/) || ["X"])[0];

export const calculateCurpFromData = ({
    nombres,
    apellidoPaterno,
    apellidoMaterno,
    fechaNacimiento,
    genero,
    entidadCodigo,
    homoclave = null,
}) => {
    const paterno = extractWord(apellidoPaterno);
    const materno = extractWord(apellidoMaterno);
    const nombre = extractWord(nombres, { skipCommonFirstName: true });
    const match = String(fechaNacimiento ?? "").trim().match(ISO_DATE_REGEX);
    const entidad = String(entidadCodigo ?? "").trim().toUpperCase();
    const gen = String(genero ?? "").trim().toUpperCase();
    const sexoCurp = gen === "M" ? "H" : gen === "F" ? "M" : "";
    if (!paterno || !nombre || !match || !sexoCurp || !CURP_ENTIDADES[entidad]) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isRealDate(year, month, day)) return null;

    let prefix4 = `${paterno[0] || "X"}${firstInternalVowel(paterno)}${materno[0] || "X"}${nombre[0] || "X"}`;
    if (ANTISONANTES.has(prefix4)) {
        prefix4 = `${prefix4[0]}X${prefix4.slice(2)}`;
    }
    const yymmdd = `${match[1].slice(2, 4)}${match[2]}${match[3]}`;
    const consonants = `${firstInternalConsonant(paterno)}${materno ? firstInternalConsonant(materno) : "X"}${firstInternalConsonant(nombre)}`;
    const base16 = `${prefix4}${yymmdd}${sexoCurp}${entidad}${consonants}`;
    const diff = homoclave && /^[A-Z0-9]$/.test(String(homoclave).toUpperCase())
        ? String(homoclave).toUpperCase()
        : year >= 2000 ? "A" : "0";
    const curp17 = `${base16}${diff}`;
    const checkDigit = calculateCurpCheckDigit(curp17);
    if (checkDigit === null) return null;
    return `${curp17}${checkDigit}`;
};
