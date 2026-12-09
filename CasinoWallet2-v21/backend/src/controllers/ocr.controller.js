import {
    ALLOWED_OCR_MIME_TYPES,
    createIdentiflowCaptureSession,
    getIdentiflowCaptureSessionResult,
    getIdentiflowConfig,
    processIneWithIdentiflow,
} from "../services/identiflowOcr.service.js";

const MAX_IDENTIFLOW_IMAGE_BYTES = 5 * 1024 * 1024;

const isValidUpload = (file) =>
    Boolean(
        file &&
            !Array.isArray(file) &&
            !file.truncated &&
            file.size > 0 &&
            ALLOWED_OCR_MIME_TYPES.has(file.mimetype),
    );

export const ocrApi = async (req, res) => {
    try {
        const config = getIdentiflowConfig();
        if (!config.apiKey) {
            return res.status(503).json({
                ok: false,
                code: "IDENTIFLOW_NOT_CONFIGURED",
                message: "IdentiFlow OCR no está configurado (falta IDENTIFLOW_API_KEY).",
            });
        }

        const frontFile = req.files?.FrontFile;
        const backFile = req.files?.BackFile;
        if (!frontFile || !backFile) {
            return res.status(400).json({
                ok: false,
                code: "IMAGEN_REQUERIDA",
                message: "Las imágenes frontal y trasera del INE son requeridas.",
            });
        }

        if (!isValidUpload(frontFile) || !isValidUpload(backFile)) {
            return res.status(400).json({
                ok: false,
                code: "IMAGEN_INVALIDA",
                message: "Selecciona imágenes válidas (JPG, PNG o WEBP) para el anverso y reverso del INE.",
            });
        }

        if (frontFile.size > MAX_IDENTIFLOW_IMAGE_BYTES || backFile.size > MAX_IDENTIFLOW_IMAGE_BYTES) {
            return res.status(413).json({
                ok: false,
                code: "TAMANO_IMAGEN",
                message: "Cada imagen del INE debe pesar máximo 5 MB.",
            });
        }

        const result = await processIneWithIdentiflow({ frontFile, backFile });
        return res.status(200).json(result);
    } catch (error) {
        if (error?.isIdentiflowError) {
            return res.status(error.status || 502).json({
                ok: false,
                code: error.code || "IDENTIFLOW_ERROR",
                message: error.message,
            });
        }
        console.error("[OCR IDENTIFLOW]", error?.message || error);
        return res.status(500).json({
            ok: false,
            code: "OCR_INTERNAL_ERROR",
            message: "No se pudo procesar la identificación con IdentiFlow.",
        });
    }
};

const handleIdentiflowControllerError = (res, error, fallbackMessage) => {
    if (error?.isIdentiflowError) {
        return res.status(error.status || 502).json({
            ok: false,
            code: error.code || "IDENTIFLOW_ERROR",
            message: error.message,
        });
    }
    console.error("[OCR IDENTIFLOW SESSION]", error?.message || error);
    return res.status(500).json({
        ok: false,
        code: "OCR_SESSION_INTERNAL_ERROR",
        message: fallbackMessage,
    });
};

export const createOcrSession = async (req, res) => {
    try {
        const requestOrigin =
            req.body?.parentOrigin ||
            req.get("origin") ||
            `${req.protocol}://${req.get("host")}`;
        const result = await createIdentiflowCaptureSession({
            externalRef: req.body?.externalRef,
            parentOrigin: requestOrigin,
        });
        return res.status(201).json(result);
    } catch (error) {
        return handleIdentiflowControllerError(
            res,
            error,
            "No se pudo iniciar la sesión de captura INE en IdentiFlow.",
        );
    }
};

export const getOcrSessionResult = async (req, res) => {
    try {
        const result = await getIdentiflowCaptureSessionResult({
            sessionId: req.params.sessionId,
        });
        return res.status(200).json(result);
    } catch (error) {
        return handleIdentiflowControllerError(
            res,
            error,
            "No se pudo consultar el resultado de la sesión INE en IdentiFlow.",
        );
    }
};
