/* Valida únicamente estado y vigencia de campaña. Categoría, antigüedad y
   días de entrega se evalúan en las reglas, una sola vez al otorgar. */
const evaluatePromotion = ({ promotion, client, currentDate, currentTime }) => {
    /* =====================================================
     STATUS
  ===================================================== */

    if (promotion.status !== "active") {
        return {
            eligible: false,
            reason: "PROMOTION_NOT_ACTIVE",
        };
    }

    /* =====================================================
     CAMPAIGN DATE
  ===================================================== */

    if (currentDate < promotion.valid_from_date) {
        return {
            eligible: false,
            reason: "PROMOTION_NOT_STARTED",
        };
    }
    if (currentDate > promotion.valid_until_date) {
        return {
            eligible: false,
            reason: "PROMOTION_EXPIRED",
        };
    }

    /* =====================================================
     ELIGIBLE
  ===================================================== */

    return {
        eligible: true,
        reason: null,
    };
};
export { evaluatePromotion };
