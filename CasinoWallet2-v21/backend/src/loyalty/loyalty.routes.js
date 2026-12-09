import { Router } from "express";
import { verifyAccountToken, allowRoles } from "../security/sessionAuth.js";
import { ROLES } from "../config/roles.js";
import {
    requirePermission,
    requirePermissionOrRoles,
} from "../security/rolePermissions.service.js";
import {
    getSettings,
    updateSettings,
    getSegments,
    getSegmentById,
    createSegment,
    updateSegment,
    getCampaignOptions,
    getCampaigns,
    getCampaignRaffleTickets,
    downloadCampaignRaffleTicket,
    createCampaign,
    updateCampaign,
    getActivities,
    createActivity,
    addActivityParticipant,
    getMessages,
    createMarketingMessage,
    updateMarketingMessage,
    getRewards,
    createReward,
    updateReward,
    getClientPoints,
    assignPoints,
    getRedemptions,
    deliverRedemption,
    redeem,
    getReports,
} from "./loyalty.controller.js";

const router = Router();
router.use(verifyAccountToken);
const marketingGuard = requirePermission("marketing_campaigns");
const segmentsGuard = requirePermission("crm_rules", "marketing_campaigns");
const loyaltyGuard = requirePermission("loyalty_program");
const controls = allowRoles(ROLES.ADMIN);
const loyaltyRead = requirePermissionOrRoles(["loyalty_program"], [ROLES.SUPERADMIN]);

router.get("/settings", controls, getSettings);
router.put("/settings", controls, updateSettings);
router.get("/segments", segmentsGuard, getSegments);
router.post("/segments", segmentsGuard, createSegment);
router.get("/segments/:id", segmentsGuard, getSegmentById);
router.put("/segments/:id", segmentsGuard, updateSegment);
router.get("/campaigns/options", marketingGuard, getCampaignOptions);
router.get("/campaigns", requirePermission("marketing_campaigns", "loyalty_program"), getCampaigns);
router.get("/campaigns/:id/raffle-tickets", requirePermission("marketing_campaigns", "loyalty_program"), getCampaignRaffleTickets);
router.get("/raffle-tickets/:id/pdf", requirePermission("marketing_campaigns", "loyalty_program"), downloadCampaignRaffleTicket);
router.post("/campaigns", marketingGuard, createCampaign);
router.put("/campaigns/:id", marketingGuard, updateCampaign);
router.get("/activities", marketingGuard, getActivities);
router.post("/activities", marketingGuard, createActivity);
router.post("/activities/:id/participants", marketingGuard, addActivityParticipant);
router.get("/messages", marketingGuard, getMessages);
router.post("/messages", marketingGuard, createMarketingMessage);
router.put("/messages/:id", marketingGuard, updateMarketingMessage);
router.get("/rewards", loyaltyGuard, getRewards);
router.post("/rewards", loyaltyGuard, createReward);
router.put("/rewards/:id", loyaltyGuard, updateReward);
router.get("/clients/:id", loyaltyRead, getClientPoints);
router.post("/assign", allowRoles(ROLES.ADMIN, ROLES.SUPERADMIN), assignPoints);
router.get("/redemptions", loyaltyGuard, getRedemptions);
router.post("/redemptions/:id/deliver", loyaltyGuard, deliverRedemption);
router.post("/redeem", loyaltyGuard, redeem);
router.get("/reports", loyaltyGuard, getReports);

export default router;
