import { Router } from "express";
const router = Router();
import {
    createClient,
    updateClientById,
} from "../controllers/register.controller.js";
import { validateCardAvailability } from "../middlewares/rfidValidation.js";
import { checkDuplicateCurp } from "../middlewares/checkDuplicateCurp.js";
import { checkDuplicateCelular } from "../middlewares/checkDuplicateCelular.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
router.post(
    "/",
    verifyToken,
    validateCardAvailability,
    checkDuplicateCurp,
    checkDuplicateCelular,
    createClient,
);
router.put("/update/:id", verifyToken, updateClientById);
export default router;
