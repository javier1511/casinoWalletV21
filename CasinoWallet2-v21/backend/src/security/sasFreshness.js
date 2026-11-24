/* =========================================================
   FRESCURA DE CONSULTAS SAS

   Las dos computadoras pueden tener relojes ligeramente distintos.
   Una respuesta firmada a una lectura LP1F nueva se valida con
   su prueba del motor y tiempos MONOTÓNICOS, no con Date.now()
   de Windows menos updatedAt de la Raspberry.

   Nunca modifica fechas SAS ni importes financieros.
========================================================= */

const isValidDuration = (duration, max) => {
    return Number.isFinite(duration) && duration >= 0 && duration <= max;
};
const sameReading = (expected, actual) => {
    return (
        Boolean(expected?.rawResponseHex) &&
        expected.rawResponseHex === actual?.rawResponseHex &&
        expected.updatedAt === actual?.updatedAt
    );
};
export const verifiedAccountingRefresh = ({ reply, requestId, elapsedMs }) => {
    const data = reply?.data;
    const accounting = data?.accounting;
    const sas = data?.sas;
    const proof = data?.refreshProof;
    if (
        reply?.ok !== true ||
        sas?.online !== true ||
        !accounting?.verified ||
        !(Number(accounting.value) > 0) ||
        !sas.accounting?.verified ||
        !sameReading(accounting, sas.accounting)
    ) {
        throw new Error("SAS_ACCOUNTING_NOT_VERIFIED");
    }
    if (
        !proof ||
        proof.source !== "LP1F_ENGINE_RESPONSE" ||
        proof.requestId !== requestId ||
        !sameReading(proof, accounting) ||
        !isValidDuration(proof.elapsedMs, 6000) ||
        !isValidDuration(elapsedMs, 10000)
    ) {
        throw new Error("SAS_ACCOUNTING_FRESH_PROOF_REQUIRED");
    }
    return accounting;
};
export const verifiedSettlementReadings = (snapshot) => {
    const proof = snapshot?.readProof;
    const sas = snapshot?.sas;
    if (
        !proof ||
        proof.source !== "LP1F_METERS_AFT74_FRESH" ||
        !isValidDuration(proof.elapsedMs, 17000) ||
        !sas?.online ||
        !sas.accounting?.verified ||
        !sas.aftStatus?.credit?.verified ||
        !sameReading(proof.accounting, sas.accounting) ||
        !sameReading(proof.credit, sas.aftStatus.credit) ||
        !["coinIn", "coinOut", "gamesPlayed", "updatedAt"].every((key) => {
            return proof.meters?.[key] === sas.meters?.[key];
        })
    ) {
        throw new Error("SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED");
    }
    return true;
};
