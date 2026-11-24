/* =========================================================
   ATRIBUCIÓN DE CARTERAS EN EL CIERRE

   La falta de atribución NO impide consultar o recuperar
   una transferencia física mediante AFT.

   Sí impide acreditar carteras y wagering antes de que
   su distribución esté demostrada o aprobada.
========================================================= */

export const requiresSourceSettlementReview = ({
    source,
    wageredAmount,
    attribution,
}) => {
    if (source !== "mixed" || !(wageredAmount > 0)) {
        return false;
    }
    return (
        attribution?.coinInComplete !== true ||
        attribution?.coinOutComplete !== true ||
        !attribution?.endingCreditBySource
    );
};
