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

router.post("/", allowRoles("admin", "moderator"), createPromotion);
router.get("/", getActivePromotions);
router.get("/allPromotions", getAllPromotionByDate);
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

router.get("/clients/reportByDate", promotionReportByDate);

/* =========================================================
   ASSIGN PROMOTION
========================================================= */

router.post("/:promotionId/clients/:clientId/assign", assignPromotionToClient);

/* =========================================================
   CLIENT PROMOTIONS
========================================================= */

router.get("/clients/:clientId", getClientPromotions);
router.post("/clients/:clientId/sync", syncClientPromotions);
router.get("/clients/:clientId/active", getActivePromotion);
router.post(
    "/clients/:clientId/:clientPromotionId/activate",
    activateClientPromotion,
);
router.post(
    "/clients/:clientId/:clientPromotionId/cancel",
    allowRoles("admin", "moderator"),
    cancelClientPromotion,
);
/* Subsaldo jugable: consulta autenticada y cambio con una aprobación administrativa. */
router.get("/clients/:clientId/:clientPromotionId/replay", getPromotionReplay);
router.post(
    "/clients/:clientId/:clientPromotionId/replay-policy",
    allowRoles("admin"),
    limitRequests("promotion-replay-policy", 10),
    reauthenticate,
    updatePromotionReplay,
);
export default router;
