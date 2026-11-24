import { Router } from "express";
import {
    replaceRfid,
    getClientByRfid,
} from "../controllers/rfid.controller.js";
import {
    verifyToken,
    allowRoles,
    reauthenticate,
    limitRequests,
} from "../security/sessionAuth.js";
const router = Router();
router.use(verifyToken);
router.get("/:card_uid", getClientByRfid);
router.post(
    "/replace",
    allowRoles("admin", "moderator"),
    limitRequests("replaceCard", 10),
    reauthenticate,
    replaceRfid,
);
export default router;
