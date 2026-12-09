import { Router } from "express";
import {
    replaceRfid,
    getClientByRfid,
} from "../controllers/rfid.controller.js";
import {
    verifyToken,
    reauthenticate,
    limitRequests,
} from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
const router = Router();
router.use(verifyToken);
router.get(
    "/:card_uid",
    requirePermission("cashier_sales", "clients_manage", "loyalty_program", "cards_security"),
    getClientByRfid,
);
router.post(
    "/replace",
    requirePermission("cards_security"),
    limitRequests("replaceCard", 10),
    reauthenticate,
    replaceRfid,
);
export default router;
