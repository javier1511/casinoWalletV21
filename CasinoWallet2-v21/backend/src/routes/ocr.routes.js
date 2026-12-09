import { Router } from "express";
const router = Router();
import {
    ocrApi,
    createOcrSession,
    getOcrSessionResult,
} from "../controllers/ocr.controller.js";
import { verifyToken, limitRequests } from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import fileUpload from "express-fileupload";
const upload = fileUpload({ limits: { fileSize: 8 * 1024 * 1024, files: 2, fields: 2, parts: 4 }, abortOnLimit: true });
router.post("/", verifyToken, requirePermission("clients_manage"), limitRequests("ocr", 12), upload, ocrApi);
router.post("/sessions", verifyToken, requirePermission("clients_manage"), limitRequests("ocrSessionCreate", 20), createOcrSession);
router.get("/sessions/:sessionId/result", verifyToken, requirePermission("clients_manage"), limitRequests("ocrSessionResult", 60), getOcrSessionResult);
export default router;
