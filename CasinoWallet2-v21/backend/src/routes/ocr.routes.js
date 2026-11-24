import { Router } from "express";
const router = Router();
import { ocrApi } from "../controllers/ocr.controller.js";
router.post("/", ocrApi);
export default router;
