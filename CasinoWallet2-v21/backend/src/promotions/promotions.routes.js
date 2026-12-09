import {
    getPromotionReplay,
    updatePromotionReplay,
} from "./replay/promotionReplay.controller.js";
import {
    verifyToken,
    allowRoles,
    reauthenticate,
    limitRequests,
} from "../security/sessionAuth.js";
import { requirePermission } from "../security/rolePermissions.service.js";
import { Router } from "express";
import {
    changePromotionCatalogStatus,
    deleteUnusedPromotion,
} from "./promotionManagement.controller.js";
import {
    createPromotion,
    assignPromotionToClient,
    getActivePromotions,
    getAllPromotionByDate,
} from "../promotions/promotions.controller.js";
import {
    getClientPromotions,
    getActivePromotion,
    activateClientPromotion,
    cancelClientPromotion,
    syncClientPromotions,
} from "../promotions/clientPromotions.controller.js";
import { promotionReportByDate } from "./clientePromotionReportByDate.controller.js";
const router = Router();
router.use(verifyToken);

/* =========================================================
   PROMOTIONS
========================================================= */

router.post("/", requirePermission("promotions_manage"), createPromotion);
router.get(
    "/",
    requirePermission("promotions_view", "promotions_manage", "marketing_campaigns"),
    getActivePromotions,
);
router.get(
    "/allPromotions",
    requirePermission("promotions_view", "promotions_manage", "marketing_campaigns"),
    getAllPromotionByDate,
);
/* Una autorización de administrador; se aplica limitación de peticiones. */
router.patch(
    "/:promotionId/catalog-status",
    allowRoles("admin"),
    limitRequests("promotion-catalog", 10),
    reauthenticate,
    changePromotionCatalogStatus,
);
router.delete(
    "/:promotionId",
    allowRoles("admin"),
    limitRequests("promotion-catalog", 10),
    reauthenticate,
    deleteUnusedPromotion,
);

/* =========================================================
   REPORTS
========================================================= */

router.get(
    "/clients/reportByDate",
    requirePermission("promotions_view", "promotions_manage"),
    promotionReportByDate,
);

/* =========================================================
   ASSIGN PROMOTION
========================================================= */

router.post(
    "/:promotionId/clients/:clientId/assign",
    requirePermission("cashier_sales", "promotions_view", "promotions_manage"),
    assignPromotionToClient,
);

/* =========================================================
   CLIENT PROMOTIONS
========================================================= */

router.get(
    "/clients/:clientId",
    requirePermission("cashier_sales", "promotions_view", "promotions_manage"),
    getClientPromotions,
);
router.post(
    "/clients/:clientId/sync",
    requirePermission("cashier_sales", "promotions_view", "promotions_manage"),
    syncClientPromotions,
);
router.get(
    "/clients/:clientId/active",
    requirePermission("cashier_sales", "promotions_view", "promotions_manage"),
    getActivePromotion,
);
router.post(
    "/clients/:clientId/:clientPromotionId/activate",
    requirePermission("cashier_sales", "promotions_view", "promotions_manage"),
    activateClientPromotion,
);
router.post(
    "/clients/:clientId/:clientPromotionId/cancel",
    requirePermission("promotions_manage"),
    cancelClientPromotion,
);
/* Subsaldo jugable: consulta autenticada y cambio con una aprobación administrativa. */
router.get(
    "/clients/:clientId/:clientPromotionId/replay",
    requirePermission("promotions_view", "promotions_manage"),
    getPromotionReplay,
);
router.post(
    "/clients/:clientId/:clientPromotionId/replay-policy",
    allowRoles("admin"),
    limitRequests("promotion-replay-policy", 10),
    reauthenticate,
    updatePromotionReplay,
);
export default router;
