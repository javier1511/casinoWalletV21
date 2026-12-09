import { Router } from "express";
import {
    verifyToken,
    allowRoles,
    limitRequests,
} from "../security/sessionAuth.js";
import { ROLES } from "../config/roles.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import {
    getSmsStatus,
    checkSmsBalance,
    sendSmsEndpoint,
    sendMarketingMessageSms,
} from "../controllers/sms.controller.js";

const router = Router();
router.use(verifyToken);

router.get("/status", requirePermission("marketing_campaigns", "crm_rules"), getSmsStatus);
router.get("/balance", allowRoles(ROLES.ADMIN), checkSmsBalance);
router.post(
    "/send",
    requirePermission("marketing_campaigns", "crm_rules"),
    limitRequests("smsSend", 30),
    sendSmsEndpoint,
);
router.post(
    "/messages/:id/send",
    requirePermission("marketing_campaigns"),
    limitRequests("smsCampaignSend", 10),
    sendMarketingMessageSms,
);

export default router;
