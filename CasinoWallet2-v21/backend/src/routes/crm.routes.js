import { Router } from "express";
const router = Router();
import { crm, updateClientsCategory } from "../controllers/crm.controller.js";
router.get("/", crm);
router.put("/updateCategory", updateClientsCategory);
export default router;
